/**
 * The persistent side of Edu's OAuth 2.1 authorization server: registered clients and issued tokens, kept in
 * `<eduHome>/oauth-store.json`.
 *
 * - Only SHA-256 hashes of tokens and client secrets are stored; a leaked file grants nothing by itself.
 * - The file is written atomically (an exclusively created temporary file, then rename) with mode 0600. On load it
 *   is opened once and checked on that handle (regular file, not a symlink, owned by this user, 0600 on POSIX).
 * - Every check-and-change (refresh consumption above all) runs under one lock, so concurrent requests cannot both
 *   pass a check before either changes the store. Each change is a transaction on a staged copy that becomes live
 *   only once written: memory never holds what the file does not.
 * - A corrupt file is refused rather than replaced: starting fresh would silently forget every revocation.
 * - Expired tokens are pruned on every save. Used refresh tokens are kept until they expire, so a replay is
 *   recognized as reuse and revokes its whole family.
 *
 * One server owns a store. A lock file (`oauth-store.lock`, created exclusively, holding the owner's pid and a random
 * generation) refuses a second OAuth server on the same home, in this process or another; a lock left by a process
 * that is gone is taken over. Every write first checks the lock still holds this store's generation, so a store
 * whose lock was taken never overwrites the new owner's file.
 * - The persisted schema is checked in full on load: one malformed client or token refuses the whole file.
 * - After the rename the directory itself is flushed on POSIX, so the new file survives a power cut.
 *
 * This file lives in the Edu home, beside `profile.json`, never inside a brain: a read-only server still writes it,
 * and still writes no note, cache or ledger.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readOwnerOnlyFile, type SecretFileOptions } from './auth.js';

export const OAUTH_STORE_FILE = 'oauth-store.json';
export const OAUTH_LOCK_FILE = 'oauth-store.lock';
const STORE_VERSION = 1;

export const CLIENT_AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;
export type ClientAuthMethod = typeof CLIENT_AUTH_METHODS[number];

export interface ClientRecord {
  client_id: string;
  /** SHA-256 (hex) of the secret, for `client_secret_post` and `client_secret_basic` clients. */
  client_secret_hash?: string;
  redirect_uris: string[];
  client_name?: string;
  token_endpoint_auth_method: ClientAuthMethod;
  grant_types: string[];
  issued_at: number;
}

export interface TokenRecord {
  kind: 'access' | 'refresh';
  /** Every token issued from one authorization code shares a family; reuse or revocation removes all of it. */
  family: string;
  client_id: string;
  scope: string[];
  /** RFC 8707 audience: the canonical MCP resource the token is good for. */
  resource: string;
  profile: string;
  /** Epoch milliseconds. */
  expires_at: number;
  /** Refresh tokens: set once rotated. Presenting a used refresh token is reuse. */
  used?: boolean;
}

interface StoreFile {
  version: number;
  clients: Record<string, ClientRecord>;
  tokens: Record<string, TokenRecord>;
}

export const hashSecret = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

/** A URL-safe random secret with a recognizable prefix (it tells access, refresh and static tokens apart). */
export const newSecret = (prefix: string, bytes = 32): string => `${prefix}${randomBytes(bytes).toString('base64url')}`;

/** The file operations a write needs (tests inject failures). */
export interface StoreIo {
  /** Opens the temporary file; called with flag 'wx' (O_CREAT|O_EXCL) and mode 0600. */
  open(path: string, flag: 'wx', mode: number): Promise<{ writeFile(data: string): Promise<void>; sync(): Promise<void>; close(): Promise<void> }>;
  rename(from: string, to: string): Promise<void>;
}

const DEFAULT_IO: StoreIo = {
  open: async (path, flag, mode) => {
    const handle = await open(path, flag, mode);
    return { writeFile: data => handle.writeFile(data, 'utf8'), sync: () => handle.sync(), close: () => handle.close() };
  },
  rename,
};

export interface OAuthStoreOptions extends Pick<SecretFileOptions, 'open' | 'uid'> {
  platform?: NodeJS.Platform;
  now?: () => number;
  io?: StoreIo;
  /** Whether the process holding a lock is still running (tests inject one). */
  isAlive?: (pid: number) => boolean;
}

/** Whether a process exists: signal 0 checks without signalling. EPERM means it exists under another user. */
function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Stores this process holds open, by lock path: a lock naming this pid but missing here was left by a failed start. */
const HELD = new Set<string>();

interface LockBody { pid: number; generation: string }

async function readLock(path: string): Promise<LockBody | undefined> {
  try {
    const body = JSON.parse(await readFile(path, 'utf8')) as Partial<LockBody>;
    return Number.isInteger(body.pid) && typeof body.generation === 'string' ? body as LockBody : undefined;
  } catch { return undefined; }
}

const corrupt = (path: string, what: string) => new Error(`${path} is corrupt (${what}); move it aside to start with no clients and no tokens`);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const HASH = /^[0-9a-f]{64}$/;

/** A persisted client, or undefined when any field is missing or of the wrong type. */
function validClient(id: string, value: unknown): ClientRecord | undefined {
  if (!isRecord(value) || value.client_id !== id || !id) return undefined;
  const method = value.token_endpoint_auth_method;
  if (!CLIENT_AUTH_METHODS.includes(method as ClientAuthMethod)) return undefined;
  const secret = value.client_secret_hash;
  if (method === 'none' ? secret !== undefined : typeof secret !== 'string' || !HASH.test(secret)) return undefined;
  if (!isStrings(value.redirect_uris) || !value.redirect_uris.length || !isStrings(value.grant_types) || !value.grant_types.length) return undefined;
  if (value.client_name !== undefined && typeof value.client_name !== 'string') return undefined;
  if (typeof value.issued_at !== 'number' || !Number.isFinite(value.issued_at)) return undefined;
  return value as unknown as ClientRecord;
}

/** A persisted token, or undefined when any field is missing or of the wrong type. */
function validToken(hash: string, value: unknown): TokenRecord | undefined {
  if (!HASH.test(hash) || !isRecord(value)) return undefined;
  if (value.kind !== 'access' && value.kind !== 'refresh') return undefined;
  for (const field of ['family', 'client_id', 'resource', 'profile'] as const) if (typeof value[field] !== 'string' || !value[field]) return undefined;
  if (!isStrings(value.scope)) return undefined;
  if (typeof value.expires_at !== 'number' || !Number.isFinite(value.expires_at)) return undefined;
  if (value.used !== undefined && typeof value.used !== 'boolean') return undefined;
  return value as unknown as TokenRecord;
}

type Entries = readonly (readonly [value: string, record: TokenRecord])[];

/** What consuming a refresh token did. `reused`: it had been rotated already, and its family is now revoked. */
export type RefreshOutcome = { status: 'rotated'; record: TokenRecord } | { status: 'unknown' } | { status: 'reused'; family: string };

export interface RefreshSteps {
  /** Runs first on a known token: who may present it and where (throws to refuse; nothing changes, nothing is revoked). */
  check(record: TokenRecord): void;
  /** Runs on an unused token: validates the request against it (may throw, leaving it unconsumed) and returns successors. */
  successors(record: TokenRecord): Entries;
}

interface State { clients: Map<string, ClientRecord>; tokens: Map<string, TokenRecord> }

/** A working copy: changes to it touch nothing live until it is written and committed. */
const stage = (state: State): State => ({
  clients: new Map(state.clients),
  tokens: new Map([...state.tokens].map(([hash, token]) => [hash, { ...token, scope: [...token.scope] }])),
});

export class OAuthStore {
  /** The committed state: always what the file on disk holds. */
  private state: State = { clients: new Map(), tokens: new Map() };
  /** Every mutation runs under this lock: check, change and write, one at a time. */
  private lock: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly io: StoreIo;
  readonly lockPath: string;
  private readonly generation = randomBytes(16).toString('hex');
  private closed = false;

  private constructor(readonly path: string, private readonly options: OAuthStoreOptions & { platform: NodeJS.Platform; now: () => number }) {
    this.now = options.now;
    this.io = options.io ?? DEFAULT_IO;
    this.lockPath = join(dirname(path), OAUTH_LOCK_FILE);
  }

  /**
   * Opens (or starts) the store in an Edu home and takes its lock. Throws when another OAuth server holds the home,
   * and on a corrupt, foreign or over-shared file (the lock is released again).
   */
  static async open(home: string, options: OAuthStoreOptions = {}): Promise<OAuthStore> {
    const store = new OAuthStore(join(home, OAUTH_STORE_FILE), { ...options, platform: options.platform ?? process.platform, now: options.now ?? Date.now });
    await store.acquire(options.isAlive ?? processAlive);
    try { await store.load(); }
    catch (error) { await store.close(); throw error; }
    return store;
  }

  private async acquire(isAlive: (pid: number) => boolean): Promise<void> {
    await mkdir(dirname(this.lockPath), { recursive: true, mode: 0o700 });
    const body = JSON.stringify({ pid: process.pid, generation: this.generation });
    for (let attempt = 0; ; attempt += 1) {
      try {
        const handle = await open(this.lockPath, 'wx', 0o600);
        try { await handle.writeFile(`${body}\n`, 'utf8'); await handle.sync(); }
        finally { await handle.close(); }
        HELD.add(this.lockPath);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const holder = await readLock(this.lockPath);
      const running = holder !== undefined && (holder.pid === process.pid ? HELD.has(this.lockPath) : isAlive(holder.pid));
      if (running || attempt > 0) {
        throw new Error(`Another edu mcp --http --oauth server already uses this Edu home${holder ? ` (pid ${holder.pid})` : ''}. Stop it first; if none is running, delete ${this.lockPath}.`);
      }
      // A lock left by a process that is gone (or by a start in this process that failed): take it over, once.
      await rm(this.lockPath, { force: true });
    }
  }

  /** Throws unless this store still holds its lock: a store whose lock was taken must not overwrite the new owner. */
  private async assertLockHeld(): Promise<void> {
    const holder = await readLock(this.lockPath);
    if (this.closed || !holder || holder.pid !== process.pid || holder.generation !== this.generation) {
      throw new Error(`${this.path} is now owned by another edu mcp --http --oauth server; this one stopped writing it`);
    }
  }

  /** Waits for pending writes and releases the lock (only if it is still this store's). Idempotent. */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.lock;
    this.closed = true;
    const holder = await readLock(this.lockPath);
    if (holder?.pid === process.pid && holder.generation === this.generation) await rm(this.lockPath, { force: true }).catch(() => undefined);
    HELD.delete(this.lockPath);
  }

  private async load(): Promise<void> {
    // One handle: the owner, type and mode checked are those of the file read. Edu writes this file itself, so a
    // symlink in its place is refused.
    const text = await readOwnerOnlyFile(this.path, this.path, { ...this.options, noFollow: true });
    if (text === undefined) return;
    let parsed: unknown;
    try { parsed = JSON.parse(text.replace(/^\ufeff/, '')); }
    catch { throw corrupt(this.path, 'not JSON'); }
    // Every record is checked in full; one bad record refuses the file. Skipping it instead could drop a used refresh
    // token (and with it reuse detection), or keep a token with no expiry alive forever.
    if (!isRecord(parsed) || parsed.version !== STORE_VERSION || !isRecord(parsed.clients) || !isRecord(parsed.tokens)) throw corrupt(this.path, 'unknown layout');
    const file = parsed as unknown as StoreFile;
    for (const [id, value] of Object.entries(file.clients)) {
      const client = validClient(id, value);
      if (!client) throw corrupt(this.path, 'a client record is invalid');
      this.state.clients.set(id, client);
    }
    for (const [hash, value] of Object.entries(file.tokens)) {
      const token = validToken(hash, value);
      if (!token) throw corrupt(this.path, 'a token record is invalid');
      this.state.tokens.set(hash, token);
    }
  }

  /**
   * Runs a check-and-change under the store lock, as a transaction: the change works on a staged copy, the copy is
   * written, and only a successful write makes it the live state. A failed write (or a throwing check) leaves memory
   * exactly as the file on disk, so nothing revoked in memory can come back after a restart, and the reverse.
   */
  private exclusive<T>(change: (draft: State) => { result: T; changed: boolean }): Promise<T> {
    const run = async () => {
      if (this.closed) throw new Error('the OAuth store is closed');
      const draft = stage(this.state);
      const { result, changed } = change(draft);
      if (changed) {
        await this.write(draft);
        this.state = draft;
      }
      return result;
    };
    const next = this.lock.then(run, run);
    this.lock = next.then(() => undefined, () => undefined);
    return next;
  }

  /** Writes a state atomically: a new temporary file (created exclusively, 0600), flushed, then renamed over. */
  private async write(draft: State): Promise<void> {
    const now = this.now();
    for (const [hash, token] of draft.tokens) if (token.expires_at <= now) draft.tokens.delete(hash);
    const body: StoreFile = { version: STORE_VERSION, clients: Object.fromEntries(draft.clients), tokens: Object.fromEntries(draft.tokens) };
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await this.assertLockHeld();
    const temp = `${this.path}.${randomBytes(12).toString('hex')}.tmp`;
    // 'wx' = O_CREAT|O_EXCL: never write through a file or symlink someone planted at the temporary name. Once the
    // open succeeds the file is ours, so any later failure (a partial write included) removes it.
    const file = await this.io.open(temp, 'wx', 0o600);
    let open = true;
    try {
      await file.writeFile(`${JSON.stringify(body, null, 2)}\n`);
      await file.sync();
      open = false;
      await file.close();
      if (this.options.platform !== 'win32') await chmod(temp, 0o600);
      await this.io.rename(temp, this.path);
    } catch (error) {
      if (open) await file.close().catch(() => undefined);
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
    // The rename is durable only once the directory entry is: flush the directory (POSIX; Windows has no such call).
    // The file is already in place, so a failure here is not a failed write.
    if (this.options.platform !== 'win32') await syncDirectory(dirname(this.path));
  }

  clientCount(): number { return this.state.clients.size; }
  client(id: string): ClientRecord | undefined { return this.state.clients.get(id); }

  /** Registers a client unless the store already holds `limit` clients (checked under the lock). False when full. */
  addClient(client: ClientRecord, limit = Infinity): Promise<boolean> {
    return this.exclusive((draft) => {
      if (draft.clients.size >= limit) return { result: false, changed: false };
      draft.clients.set(client.client_id, client);
      return { result: true, changed: true };
    });
  }

  /** A live token by its plaintext value; expired ones read as missing. Used refresh tokens are still found. */
  token(value: string): TokenRecord | undefined {
    const record = this.state.tokens.get(hashSecret(value));
    if (!record || record.expires_at <= this.now()) return undefined;
    return record;
  }

  addTokens(entries: Entries): Promise<void> {
    return this.exclusive((draft) => {
      for (const [value, record] of entries) draft.tokens.set(hashSecret(value), record);
      return { result: undefined, changed: true };
    });
  }

  /**
   * Consumes a refresh token atomically, under the lock. In order: an unknown token changes nothing; `check` (client,
   * resource) refuses without revoking anything, so a token presented by the wrong party cannot be used to revoke
   * its family; a used token is reuse and revokes the whole family (of two concurrent uses, the second revokes the
   * first one's successors too); otherwise `successors` validates the request and the token rotates.
   *
   * Rotation also revokes the family's earlier access tokens, so a narrower refresh really narrows access.
   */
  consumeRefresh(value: string, steps: RefreshSteps): Promise<RefreshOutcome> {
    return this.exclusive<RefreshOutcome>((draft) => {
      const record = draft.tokens.get(hashSecret(value));
      if (!record || record.kind !== 'refresh' || record.expires_at <= this.now()) return { result: { status: 'unknown' }, changed: false };
      steps.check(record);
      if (record.used) return { result: { status: 'reused', family: record.family }, changed: dropFamily(draft, record.family) };
      const next = steps.successors(record);
      record.used = true;
      for (const [other, token] of draft.tokens) if (token.family === record.family && token.kind === 'access') draft.tokens.delete(other);
      for (const [secret, token] of next) draft.tokens.set(hashSecret(secret), token);
      return { result: { status: 'rotated', record }, changed: true };
    });
  }

  /** Removes one token. */
  revokeToken(value: string): Promise<void> {
    return this.exclusive(draft => ({ result: undefined, changed: draft.tokens.delete(hashSecret(value)) }));
  }

  /** Removes every token of a family (all access and refresh tokens from one authorization). */
  revokeFamily(family: string): Promise<void> {
    return this.exclusive(draft => ({ result: undefined, changed: dropFamily(draft, family) }));
  }
}

async function syncDirectory(dir: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try { handle = await open(dir, 'r'); await handle.sync(); }
  catch { /* some file systems cannot flush a directory; the rename itself already happened */ }
  finally { await handle?.close().catch(() => undefined); }
}

function dropFamily(draft: State, family: string): boolean {
  let changed = false;
  for (const [hash, token] of draft.tokens) if (token.family === family) { draft.tokens.delete(hash); changed = true; }
  return changed;
}
