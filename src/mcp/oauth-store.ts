/**
 * The persistent side of Edu's OAuth 2.1 authorization server: registered clients and issued tokens, kept in
 * `<eduHome>/oauth-store.json`.
 *
 * - Only SHA-256 hashes of tokens and client secrets are stored; a leaked file grants nothing by itself.
 * - The file is written atomically (an exclusively created temporary file, then rename) with mode 0600. On load it
 *   is opened once and checked on that handle (regular file, not a symlink, owned by this user, 0600 on POSIX).
 * - Every check-and-change (refresh consumption above all) runs under one lock, so concurrent requests cannot both
 *   pass a check before either changes the store.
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
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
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

export interface OAuthStoreOptions extends Pick<SecretFileOptions, 'open' | 'uid'> {
  platform?: NodeJS.Platform;
  now?: () => number;
}

type Entries = readonly (readonly [value: string, record: TokenRecord])[];

/** What consuming a refresh token did. `reused`: it had been rotated already, and its family is now revoked. */
export type RefreshOutcome = { status: 'rotated'; record: TokenRecord } | { status: 'unknown' } | { status: 'reused' };

export class OAuthStore {
  private clients = new Map<string, ClientRecord>();
  private tokens = new Map<string, TokenRecord>();
  /** Every mutation runs under this lock: check, change and write, one at a time. */
  private lock: Promise<void> = Promise.resolve();
  private readonly now: () => number;

  private constructor(readonly path: string, private readonly options: OAuthStoreOptions & { platform: NodeJS.Platform; now: () => number }) {
    this.now = options.now;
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
      if (client && client.client_id === id && Array.isArray(client.redirect_uris)) this.clients.set(id, client);
    }
    for (const [hash, token] of Object.entries(parsed.tokens)) {
      if (token && (token.kind === 'access' || token.kind === 'refresh') && typeof token.family === 'string' && Array.isArray(token.scope)) this.tokens.set(hash, token);
    }
  }

  /** Runs a check-and-change under the store lock; the change is written before the lock is released. */
  private exclusive<T>(change: () => { result: T; changed: boolean }): Promise<T> {
    const run = async () => {
      const { result, changed } = change();
      if (changed) await this.write();
      return result;
    };
    const next = this.lock.then(run, run);
    this.lock = next.then(() => undefined, () => undefined);
    return next;
  }

  /** Writes the current state atomically: a new temporary file (created exclusively, 0600), then rename. */
  private async write(): Promise<void> {
    const now = this.now();
    for (const [hash, token] of this.tokens) if (token.expires_at <= now) this.tokens.delete(hash);
    const body: StoreFile = { version: STORE_VERSION, clients: Object.fromEntries(this.clients), tokens: Object.fromEntries(this.tokens) };
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.${randomBytes(12).toString('hex')}.tmp`;
    let created = false;
    try {
      // 'wx' = O_CREAT|O_EXCL: never write through a file or symlink someone planted at the temporary name.
      await writeFile(temp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      created = true;
      if (this.options.platform !== 'win32') await chmod(temp, 0o600);
      await rename(temp, this.path);
    } catch (error) {
      if (created) await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  clientCount(): number { return this.clients.size; }
  client(id: string): ClientRecord | undefined { return this.clients.get(id); }

  addClient(client: ClientRecord): Promise<void> {
    return this.exclusive(() => { this.clients.set(client.client_id, client); return { result: undefined, changed: true }; });
  }

  /** A live token by its plaintext value; expired ones read as missing. Used refresh tokens are still found. */
  token(value: string): TokenRecord | undefined {
    const record = this.tokens.get(hashSecret(value));
    if (!record || record.expires_at <= this.now()) return undefined;
    return record;
  }

  addTokens(entries: Entries): Promise<void> {
    return this.exclusive(() => {
      for (const [value, record] of entries) this.tokens.set(hashSecret(value), record);
      return { result: undefined, changed: true };
    });
  }

  /**
   * Consumes a refresh token atomically, under the lock: of two concurrent uses only the first rotates; the second
   * sees a used token, which is reuse, and revokes the whole family (the first one's successors included).
   *
   * `successors` validates the live record (it may throw, leaving the token unconsumed) and returns the new tokens.
   * Rotation also revokes the family's earlier access tokens, so a narrower refresh really narrows access.
   */
  consumeRefresh(value: string, successors: (record: TokenRecord) => Entries): Promise<RefreshOutcome> {
    return this.exclusive<RefreshOutcome>(() => {
      const hash = hashSecret(value);
      const record = this.tokens.get(hash);
      if (!record || record.kind !== 'refresh' || record.expires_at <= this.now()) return { result: { status: 'unknown' }, changed: false };
      if (record.used) return { result: { status: 'reused' }, changed: this.dropFamily(record.family) };
      const next = successors(record);
      record.used = true;
      for (const [other, token] of this.tokens) if (token.family === record.family && token.kind === 'access') this.tokens.delete(other);
      for (const [secret, token] of next) this.tokens.set(hashSecret(secret), token);
      return { result: { status: 'rotated', record }, changed: true };
    });
  }

  /** Removes one token. */
  revokeToken(value: string): Promise<void> {
    return this.exclusive(() => ({ result: undefined, changed: this.tokens.delete(hashSecret(value)) }));
  }

  /** Removes every token of a family (all access and refresh tokens from one authorization). */
  revokeFamily(family: string): Promise<void> {
    return this.exclusive(() => ({ result: undefined, changed: this.dropFamily(family) }));
  }

  private dropFamily(family: string): boolean {
    let changed = false;
    for (const [hash, token] of this.tokens) if (token.family === family) { this.tokens.delete(hash); changed = true; }
    return changed;
  }
}
