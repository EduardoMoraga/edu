/**
 * The persistent side of Edu's OAuth 2.1 authorization server: registered clients and issued tokens, kept in
 * `<eduHome>/oauth-store.json`.
 *
 * - Only SHA-256 hashes of tokens and client secrets are stored; a leaked file grants nothing by itself.
 * - The file is written atomically (temporary file, then rename) with mode 0600, and a file others can read is
 *   refused on load (POSIX), as the Bearer token file is.
 * - A corrupt file is refused rather than replaced: starting fresh would silently forget every revocation.
 * - Expired tokens are pruned on every save. Used refresh tokens are kept until they expire, so a replay is
 *   recognized as reuse and revokes its whole family.
 *
 * One server process owns a store: writes are serialized in-process, not across processes.
 *
 * This file lives in the Edu home, beside `profile.json`, never inside a brain: a read-only server still writes it,
 * and still writes no note, cache or ledger.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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

export interface OAuthStoreOptions {
  platform?: NodeJS.Platform;
  now?: () => number;
}

export class OAuthStore {
  private clients = new Map<string, ClientRecord>();
  private tokens = new Map<string, TokenRecord>();
  private queue: Promise<void> = Promise.resolve();
  private readonly now: () => number;

  private constructor(readonly path: string, private readonly platform: NodeJS.Platform, now: () => number) {
    this.now = now;
  }

  /** Opens (or starts) the store in an Edu home. Throws on a corrupt or over-shared file. */
  static async open(home: string, options: OAuthStoreOptions = {}): Promise<OAuthStore> {
    const store = new OAuthStore(join(home, OAUTH_STORE_FILE), options.platform ?? process.platform, options.now ?? Date.now);
    await store.load();
    return store;
  }

  private async load(): Promise<void> {
    let text: string;
    try { text = await readFile(this.path, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`${OAUTH_STORE_FILE} cannot be read`);
    }
    if (this.platform !== 'win32' && ((await stat(this.path)).mode & 0o077)) {
      throw new Error(`${this.path} must be readable only by its owner (chmod 600)`);
    }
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

  /** Writes the current state atomically; calls are serialized so the last write wins with everything in it. */
  private persist(): Promise<void> {
    const run = async () => {
      const now = this.now();
      for (const [hash, token] of this.tokens) if (token.expires_at <= now) this.tokens.delete(hash);
      const body: StoreFile = { version: STORE_VERSION, clients: Object.fromEntries(this.clients), tokens: Object.fromEntries(this.tokens) };
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const temp = `${this.path}.${randomBytes(6).toString('hex')}.tmp`;
      try {
        await writeFile(temp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
        if (this.platform !== 'win32') await chmod(temp, 0o600);
        await rename(temp, this.path);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  clientCount(): number { return this.clients.size; }
  client(id: string): ClientRecord | undefined { return this.clients.get(id); }

  async addClient(client: ClientRecord): Promise<void> {
    this.clients.set(client.client_id, client);
    await this.persist();
  }

  /** A live token by its plaintext value; expired ones read as missing. */
  token(value: string): TokenRecord | undefined {
    const record = this.tokens.get(hashSecret(value));
    if (!record || record.expires_at <= this.now()) return undefined;
    return record;
  }

  async addTokens(entries: readonly (readonly [value: string, record: TokenRecord])[]): Promise<void> {
    for (const [value, record] of entries) this.tokens.set(hashSecret(value), record);
    await this.persist();
  }

  /** Marks a refresh token used and stores its successors in one write. */
  async rotate(used: string, successors: readonly (readonly [value: string, record: TokenRecord])[]): Promise<void> {
    const record = this.tokens.get(hashSecret(used));
    if (record) record.used = true;
    for (const [value, next] of successors) this.tokens.set(hashSecret(value), next);
    await this.persist();
  }

  /** Removes one token. */
  async revokeToken(value: string): Promise<void> {
    if (this.tokens.delete(hashSecret(value))) await this.persist();
  }

  /** Removes every token of a family (all access and refresh tokens from one authorization). */
  async revokeFamily(family: string): Promise<void> {
    let changed = false;
    for (const [hash, token] of this.tokens) if (token.family === family) { this.tokens.delete(hash); changed = true; }
    if (changed) await this.persist();
  }
}
