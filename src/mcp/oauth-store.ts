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
 * One server process owns a store: the lock is in-process, not across processes.
 *
 * This file lives in the Edu home, beside `profile.json`, never inside a brain: a read-only server still writes it,
 * and still writes no note, cache or ledger.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readOwnerOnlyFile, type SecretFileOptions } from './auth.js';

export const OAUTH_STORE_FILE = 'oauth-store.json';
const STORE_VERSION = 1;

export type ClientAuthMethod = 'none' | 'client_secret_post';

export interface ClientRecord {
  client_id: string;
  /** SHA-256 (hex) of the secret, for `client_secret_post` clients. */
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
}

type Entries = readonly (readonly [value: string, record: TokenRecord])[];

/** What consuming a refresh token did. `reused`: it had been rotated already, and its family is now revoked. */
export type RefreshOutcome = { status: 'rotated'; record: TokenRecord } | { status: 'unknown' } | { status: 'reused' };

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

  private constructor(readonly path: string, private readonly options: OAuthStoreOptions & { platform: NodeJS.Platform; now: () => number }) {
    this.now = options.now;
    this.io = options.io ?? DEFAULT_IO;
  }

  /** Opens (or starts) the store in an Edu home. Throws on a corrupt, foreign or over-shared file. */
  static async open(home: string, options: OAuthStoreOptions = {}): Promise<OAuthStore> {
    const store = new OAuthStore(join(home, OAUTH_STORE_FILE), { ...options, platform: options.platform ?? process.platform, now: options.now ?? Date.now });
    await store.load();
    return store;
  }

  private async load(): Promise<void> {
    // One handle: the owner, type and mode checked are those of the file read. Edu writes this file itself, so a
    // symlink in its place is refused.
    const text = await readOwnerOnlyFile(this.path, this.path, { ...this.options, noFollow: true });
    if (text === undefined) return;
    let parsed: StoreFile;
    try { parsed = JSON.parse(text.replace(/^\ufeff/, '')) as StoreFile; }
    catch { throw new Error(`${this.path} is corrupt; move it aside to start with no clients and no tokens`); }
    if (!parsed || parsed.version !== STORE_VERSION || typeof parsed.clients !== 'object' || typeof parsed.tokens !== 'object' || !parsed.clients || !parsed.tokens) {
      throw new Error(`${this.path} is corrupt; move it aside to start with no clients and no tokens`);
    }
    for (const [id, client] of Object.entries(parsed.clients)) {
      if (client && client.client_id === id && Array.isArray(client.redirect_uris)) this.state.clients.set(id, client);
    }
    for (const [hash, token] of Object.entries(parsed.tokens)) {
      if (token && (token.kind === 'access' || token.kind === 'refresh') && typeof token.family === 'string' && Array.isArray(token.scope)) this.state.tokens.set(hash, token);
    }
  }

  /**
   * Runs a check-and-change under the store lock, as a transaction: the change works on a staged copy, the copy is
   * written, and only a successful write makes it the live state. A failed write (or a throwing check) leaves memory
   * exactly as the file on disk, so nothing revoked in memory can come back after a restart, and the reverse.
   */
  private exclusive<T>(change: (draft: State) => { result: T; changed: boolean }): Promise<T> {
    const run = async () => {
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
  }

  clientCount(): number { return this.state.clients.size; }
  client(id: string): ClientRecord | undefined { return this.state.clients.get(id); }

  addClient(client: ClientRecord): Promise<void> {
    return this.exclusive((draft) => { draft.clients.set(client.client_id, client); return { result: undefined, changed: true }; });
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
      if (record.used) return { result: { status: 'reused' }, changed: dropFamily(draft, record.family) };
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

function dropFamily(draft: State, family: string): boolean {
  let changed = false;
  for (const [hash, token] of draft.tokens) if (token.family === family) { draft.tokens.delete(hash); changed = true; }
  return changed;
}
