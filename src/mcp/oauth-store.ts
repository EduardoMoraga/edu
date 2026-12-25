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
 * One server owns a store. A lock file (`oauth-store.lock`, holding the owner's pid, its process start time and a random
 * generation) refuses a second OAuth server on the same home, in this process or another:
 * - it is published whole: the payload is written and flushed to a unique temporary file, then hard-linked to the
 *   lock name, which fails if a lock exists (an exclusive create is the fallback where links are unsupported, and a
 *   lock that does not parse counts as live until it is old);
 * - a lock is never deleted in place. Removing one (a stale lock, or this store's own on close) first renames it to a
 *   unique name and checks it is the very lock that was judged; anything else is put back;
 * - taking over a stale lock (its process is gone) is serialized by a second lock, `oauth-store.lock.reclaim`, so two
 *   openers cannot both judge the same lock stale and each remove what the other then published;
 * - every write first checks the lock still holds this store's generation, so a store whose lock was taken never
 *   overwrites the new owner's file.
 * - The persisted schema is checked in full on load: one malformed client or token refuses the whole file.
 * - After the rename the directory itself is flushed on POSIX, so the new file survives a power cut. A flush the
 *   platform or file system does not support is skipped; a real I/O failure fails the change (memory still matches
 *   the file, which is already in place), so a rotation or revocation is never acknowledged when it may be lost. Until
 *   a later flush succeeds, no answer that rests on it is acknowledged either (`settle`, and every no-op change).
 * - On Windows, where mode bits mean nothing, the Edu home (and through inheritance every file Edu creates there)
 *   and the store file must grant access only to the user, SYSTEM and Administrators.
 *
 * This file lives in the Edu home, beside `profile.json`, never inside a brain: a read-only server still writes it,
 * and still writes no note, cache or ledger.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, link, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { assertOwnerOnlyAcl } from './acl.js';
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
  /** Opens a directory to flush it (POSIX). */
  openDir?(path: string): Promise<{ sync(): Promise<void>; close(): Promise<void> }>;
}

const DEFAULT_IO: StoreIo = {
  open: async (path, flag, mode) => {
    const handle = await open(path, flag, mode);
    return { writeFile: data => handle.writeFile(data, 'utf8'), sync: () => handle.sync(), close: () => handle.close() };
  },
  rename,
  openDir: path => open(path, 'r'),
};

/**
 * Errors that mean a directory cannot be flushed here at all (the platform or file system has no such operation),
 * not that a flush failed: skipped. Anything else (EIO, ENOSPC, EROFS, …) leaves the rename's durability unknown.
 */
const FLUSH_UNSUPPORTED = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EISDIR', 'EBADF', 'ENOSYS']);

/** The new file is in place, but flushing its directory failed: the change may not survive a crash. */
export class StoreDurabilityError extends Error {
  constructor(readonly path: string, readonly code: string) {
    super(`${path} was written, but its folder could not be flushed (${code}); the change may not survive a crash, so it is not acknowledged`);
  }
}

export interface OAuthStoreOptions extends Pick<SecretFileOptions, 'open' | 'uid' | 'acl'> {
  platform?: NodeJS.Platform;
  now?: () => number;
  io?: StoreIo;
  /** Whether the process holding a lock is still running (tests inject one). */
  isAlive?: (pid: number) => boolean;
  /** The pid this store's lock names (tests stand in for other processes). Default: this process. */
  pid?: number;
  /** Tests: runs after a lock was judged stale and before it is taken over (to force the race in between). */
  onStale?: () => Promise<void>;
}

/** Whether a process exists: signal 0 checks without signalling. EPERM means it exists under another user. */
function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * What this process knows about its own locks, shared on `globalThis` so that every copy of this module loaded in the
 * process (bundles, a second module graph) sees the same thing:
 * - `started`: this process's start time (epoch ms). A lock naming this pid with another start time was left by an
 *   earlier process that had the same pid (pids are reused, e.g. pid 1 in a container), and that process is gone.
 * - `released`: generations this process gave up (closed stores, failed starts). A lock naming this pid and start time
 *   is live unless its generation is here: an unknown generation may belong to another module copy or a worker thread.
 */
interface ProcessLocks { started: number; released: Set<string> }
const PROCESS_LOCKS: ProcessLocks = ((globalThis as Record<symbol, unknown>)[Symbol.for('edu.mcp.oauth-store.process-locks')] ??= {
  started: Math.round(Date.now() - process.uptime() * 1000),
  released: new Set<string>(),
}) as ProcessLocks;
/** Two readings of this process's start time (another thread, another module copy) differ by far less than this. */
const START_TOLERANCE_MS = 1_000;

/** A lock that does not parse is live while it is this young (it may be mid-write where links are unsupported). */
const UNPARSABLE_LOCK_GRACE_MS = 10_000;
/** How long an opener waits for another opener's reclaim (a few file operations) before giving up. */
const RECLAIM_WAIT_MS = 3_000;

interface LockBody { pid: number; generation: string; started?: number }
/** A lock as read: its exact text (what removal verifies) and, when it parses, its owner. */
interface LockFile { text: string; body?: LockBody; mtimeMs: number }

async function readLock(path: string): Promise<LockFile | undefined> {
  let text: string;
  let mtimeMs: number;
  try { [text, { mtimeMs }] = await Promise.all([readFile(path, 'utf8'), stat(path)]); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  try {
    const body = JSON.parse(text) as Partial<LockBody>;
    if (Number.isInteger(body.pid) && typeof body.generation === 'string' && (body.started === undefined || Number.isFinite(body.started))) return { text, body: body as LockBody, mtimeMs };
  } catch { /* unparsable */ }
  return { text, mtimeMs };
}

const LINK_UNSUPPORTED = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EINVAL']);

/**
 * Publishes a lock whole, or returns false when one exists. The payload is flushed to a unique temporary file first
 * and hard-linked to the lock name, so no reader ever sees a partial lock.
 */
async function publishLock(path: string, text: string, linkFile: typeof link = link): Promise<boolean> {
  const temp = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(text, 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    try { await linkFile(temp, path); return true; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (code === 'EEXIST') return false;
      if (!LINK_UNSUPPORTED.has(code)) throw error;
    }
    // No hard links here (some network and FAT file systems): an exclusive create, written at once.
    try { await writeFile(path, text, { flag: 'wx', mode: 0o600 }); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
  } finally { await rm(temp, { force: true }).catch(() => undefined); }
}

/**
 * Removes the lock at `path` only if it is still exactly `expected`: it is claimed first by an atomic rename to a
 * unique name and checked there, so a lock that changed meanwhile is put back, never deleted. Exported for tests,
 * which pass `linkFile` to stand in for a file system without hard links.
 */
export async function discardLock(path: string, expected: string, linkFile: typeof link = link): Promise<boolean> {
  const claimed = `${path}.${randomBytes(8).toString('hex')}.stale`;
  try { await rename(path, claimed); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  let keepClaimed = false;
  try {
    // Unreadable: neither judged nor deleted.
    const claimedLock = await readLock(claimed).catch((error: unknown) => { keepClaimed = true; throw error; });
    if (claimedLock?.text === expected) return true;
    // Someone else's lock: put it back whole. publishLock links where it can and creates exclusively where links are
    // unsupported, so a lock published meanwhile is never overwritten (that newer lock then stands). If putting it
    // back fails outright, the claimed copy is kept rather than deleted.
    if (claimedLock) await publishLock(path, claimedLock.text, linkFile).catch(() => { keepClaimed = true; });
    return false;
  } finally { if (!keepClaimed) await rm(claimed, { force: true }).catch(() => undefined); }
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
  private readonly pid: number;
  private closed = false;
  /** A rename landed but its directory flush failed: nothing may be acknowledged until a flush succeeds. */
  private unflushed = false;

  private constructor(readonly path: string, private readonly options: OAuthStoreOptions & { platform: NodeJS.Platform; now: () => number }) {
    this.now = options.now;
    this.io = options.io ?? DEFAULT_IO;
    this.lockPath = join(dirname(path), OAUTH_LOCK_FILE);
    this.pid = options.pid ?? process.pid;
  }

  /**
   * Opens (or starts) the store in an Edu home and takes its lock. Throws when another OAuth server holds the home,
   * and on a corrupt, foreign or over-shared file (the lock is released again).
   */
  static async open(home: string, options: OAuthStoreOptions = {}): Promise<OAuthStore> {
    const store = new OAuthStore(join(home, OAUTH_STORE_FILE), { ...options, platform: options.platform ?? process.platform, now: options.now ?? Date.now });
    if (store.options.platform === 'win32') {
      // Every file Edu creates here (store, temporary files, locks) inherits this folder's rules: they must be the
      // user's alone before anything is written. The store file itself is checked again when it is read.
      await mkdir(home, { recursive: true, mode: 0o700 });
      await assertOwnerOnlyAcl([{ path: home, label: 'The Edu home that holds the OAuth store', directory: true }], options.acl);
    }
    await store.acquire(options.isAlive ?? processAlive);
    try { await store.load(); }
    catch (error) { await store.close(); throw error; }
    return store;
  }

  /** This store's lock payload: its pid, process start and generation, the exact text removal later verifies. */
  private get lockText(): string { return lockPayload(this.pid, this.generation); }

  /**
   * Whether a lock's owner is gone. Another pid: its process has exited. This pid: the lock was left by an earlier
   * process that had the same pid, or by a store this process released. Any other lock naming this process is live,
   * whichever module copy or thread holds it.
   */
  private stale(lock: LockFile, isAlive: (pid: number) => boolean): boolean {
    if (!lock.body) return Date.now() - lock.mtimeMs > UNPARSABLE_LOCK_GRACE_MS;
    const { pid, started, generation } = lock.body;
    if (pid !== this.pid) return !isAlive(pid);
    if (started !== undefined && Math.abs(started - PROCESS_LOCKS.started) > START_TOLERANCE_MS) return true;
    return PROCESS_LOCKS.released.has(generation);
  }

  private refused(lock: LockFile | undefined): Error {
    const holder = lock?.body ? ` (pid ${lock.body.pid})` : '';
    return new Error(`Another edu mcp --http --oauth server already uses this Edu home${holder}. Stop it first; if none is running, delete ${this.lockPath}.`);
  }

  private async acquire(isAlive: (pid: number) => boolean): Promise<void> {
    await mkdir(dirname(this.lockPath), { recursive: true, mode: 0o700 });
    let published = false;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await publishLock(this.lockPath, this.lockText)) {
          published = true;
          if ((await readLock(this.lockPath))?.text !== this.lockText) throw this.refused(await readLock(this.lockPath));
          return;
        }
        const current = await readLock(this.lockPath);
        if (!current) continue;
        if (!this.stale(current, isAlive)) throw this.refused(current);
        await this.options.onStale?.();
        // A lock left by a process that is gone (or a failed start here): one opener at a time takes it over, and
        // only if the lock is still the one judged stale.
        await this.reclaiming(isAlive, async () => {
          const again = await readLock(this.lockPath);
          if (again?.text === current.text) await discardLock(this.lockPath, current.text);
        });
      }
      throw this.refused(await readLock(this.lockPath));
    } catch (error) {
      // A failed start gives its generation up first, so a lock of it left behind reads as stale here, then removes it.
      PROCESS_LOCKS.released.add(this.generation);
      if (published) await discardLock(this.lockPath, this.lockText).catch(() => undefined);
      throw error;
    }
  }

  /** Runs `step` holding the reclaim lock. A reclaim lock whose holder is gone is itself discarded (verified). */
  private async reclaiming(isAlive: (pid: number) => boolean, step: () => Promise<void>): Promise<void> {
    const path = `${this.lockPath}.reclaim`;
    const generation = randomBytes(16).toString('hex');
    const text = lockPayload(this.pid, generation);
    const deadline = Date.now() + RECLAIM_WAIT_MS;
    while (!(await publishLock(path, text))) {
      const holder = await readLock(path);
      if (holder && this.stale(holder, isAlive)) {
        await discardLock(path, holder.text);
        continue;
      }
      if (Date.now() > deadline) throw this.refused(await readLock(this.lockPath));
      await new Promise(done => setTimeout(done, 5 + Math.floor(Math.random() * 10)));
    }
    try { await step(); }
    finally {
      PROCESS_LOCKS.released.add(generation);
      await discardLock(path, text);
    }
  }

  /** Throws unless this store still holds its lock: a store whose lock was taken must not overwrite the new owner. */
  private async assertLockHeld(): Promise<void> {
    if (this.closed || (await readLock(this.lockPath))?.text !== this.lockText) {
      throw new Error(`${this.path} is now owned by another edu mcp --http --oauth server; this one stopped writing it`);
    }
  }

  /** Waits for pending writes and releases the lock (only if it is still this store's). Idempotent. */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.lock;
    this.closed = true;
    // Released first: if removing the lock fails, an opener in this process may take it over.
    PROCESS_LOCKS.released.add(this.generation);
    if ((await readLock(this.lockPath).catch(() => undefined))?.text === this.lockText) await discardLock(this.lockPath, this.lockText).catch(() => undefined);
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
        try { await this.write(draft); }
        catch (error) {
          // The file already holds the draft: memory follows it, and the caller still sees the failure. Until a later
          // flush succeeds, even a change that changes nothing is not acknowledged: it may rest on this one.
          if (error instanceof StoreDurabilityError) { this.state = draft; this.unflushed = true; }
          throw error;
        }
        this.state = draft;
        this.unflushed = false;
      } else if (this.unflushed) {
        // Nothing to write, but what this answer rests on (an earlier revocation, say) may not be durable yet.
        await this.flush();
        this.unflushed = false;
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
      // Checked again right before the rename: the lock may have been taken over while the file was written.
      await this.assertLockHeld();
      await this.io.rename(temp, this.path);
    } catch (error) {
      if (open) await file.close().catch(() => undefined);
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
    // The rename is durable only once the directory entry is: flush the directory (POSIX; Windows has no such call).
    await this.flush();
  }

  /** Flushes the store's directory (POSIX); throws StoreDurabilityError on a real I/O failure. */
  private async flush(): Promise<void> {
    if (this.options.platform !== 'win32') await syncDirectory(dirname(this.path), this.io.openDir ?? DEFAULT_IO.openDir!);
  }

  /**
   * Resolves once every change this store acknowledged or applied is durable: retries a directory flush that failed
   * earlier (throws StoreDurabilityError if it fails again). Call before acknowledging an answer that changes nothing.
   */
  settle(): Promise<void> {
    return this.exclusive(() => ({ result: undefined, changed: false }));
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

  /** The family's live (unexpired) access tokens. */
  familyAccess(family: string): TokenRecord[] {
    const now = this.now();
    return [...this.state.tokens.values()].filter(token => token.family === family && token.kind === 'access' && token.expires_at > now);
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

async function syncDirectory(dir: string, openDir: NonNullable<StoreIo['openDir']>): Promise<void> {
  let handle: Awaited<ReturnType<typeof openDir>> | undefined;
  try { handle = await openDir(dir); await handle.sync(); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error';
    if (!FLUSH_UNSUPPORTED.has(code)) throw new StoreDurabilityError(join(dir, OAUTH_STORE_FILE), code);
  } finally { await handle?.close().catch(() => undefined); }
}

function lockPayload(pid: number, generation: string): string {
  return `${JSON.stringify({ pid, generation, started: PROCESS_LOCKS.started })}\n`;
}

function dropFamily(draft: State, family: string): boolean {
  let changed = false;
  for (const [hash, token] of draft.tokens) if (token.family === family) { draft.tokens.delete(hash); changed = true; }
  return changed;
}
