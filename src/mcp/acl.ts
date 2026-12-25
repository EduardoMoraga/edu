/**
 * Owner-only access on Windows, where POSIX mode bits say nothing: a secret file (EDU_MCP_TOKEN_FILE, the OAuth
 * store) and the folder it lives in must grant access to no one but the user, SYSTEM and Administrators. A file
 * inherits its folder's inheritable entries, so checking the folder (inheritable entries included) covers the files
 * Edu creates there later: the store's temporary files and its lock files.
 *
 * The access control list is read with PowerShell's Get-Acl, with every identity translated to a SID (names are
 * localized; SIDs are not). When it cannot be read, the check fails closed: an unverified secret is refused.
 */
import { execFile } from 'node:child_process';

export const SID_SYSTEM = 'S-1-5-18';
export const SID_ADMINISTRATORS = 'S-1-5-32-544';
/** CREATOR OWNER: an inheritable entry that becomes the creating user on each new child. */
export const SID_CREATOR_OWNER = 'S-1-3-0';

export interface AclRule {
  sid: string;
  type: 'Allow' | 'Deny';
  /** Applies only to children, not to the object itself (directories). */
  inheritOnly?: boolean;
}

export interface AclInfo {
  path: string;
  /** The object's owner SID. */
  owner: string;
  /** The SID of the user running Edu. */
  user: string;
  rules: AclRule[];
}

/** Reads the access rules of each path, in order (tests inject one). Throws when they cannot be read. */
export type AclReader = (paths: readonly string[]) => Promise<AclInfo[]>;

/**
 * One run for all paths. Written for Windows PowerShell 5.1 (what every Windows has) as well as PowerShell 7:
 * - paths arrive newline-separated (a Windows path cannot hold a line break), not as JSON: 5.1's ConvertFrom-Json
 *   emits an array as one object, which `@(...)` then nests, so every path was read as one;
 * - results are collected in lists and printed as one `{ "items": [...] }` object, so no array is ever unwrapped to a
 *   bare object, whatever the count (one path, one rule, none);
 * - output is UTF-8 where the console allows it (a failure to switch is not fatal), so a path or name outside the
 *   console code page survives.
 */
const SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }',
  '$sid = [System.Security.Principal.SecurityIdentifier]',
  '$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  '$inheritOnly = [System.Security.AccessControl.PropagationFlags]::InheritOnly',
  '$items = New-Object System.Collections.ArrayList',
  'foreach ($p in ($env:EDU_ACL_PATHS -split [char]10)) {',
  '  $acl = Get-Acl -LiteralPath $p',
  '  $rules = New-Object System.Collections.ArrayList',
  '  foreach ($r in $acl.GetAccessRules($true, $true, $sid)) {',
  '    [void]$rules.Add(@{ sid = $r.IdentityReference.Value; type = $r.AccessControlType.ToString(); inheritOnly = (($r.PropagationFlags -band $inheritOnly) -ne 0) })',
  '  }',
  '  [void]$items.Add(@{ path = $p; owner = $acl.GetOwner($sid).Value; user = $user; rules = $rules.ToArray() })',
  '}',
  'ConvertTo-Json -InputObject @{ items = $items.ToArray() } -Compress -Depth 6',
].join('\n');
const ENCODED_SCRIPT = Buffer.from(SCRIPT, 'utf16le').toString('base64');

const asArray = <T>(value: T | T[] | null | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * The reader's output, checked in full: one entry per path, in order, each with string SIDs and Allow/Deny rules.
 * A bare entry or array (another PowerShell's shape) is accepted too. Throws, naming what was wrong, otherwise.
 */
export function parseAclOutput(stdout: string, paths: readonly string[]): AclInfo[] {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()); }
  catch { throw new Error('PowerShell Get-Acl returned unreadable output (not JSON)'); }
  const items = asArray(isRecord(parsed) && 'items' in parsed ? parsed.items as unknown : parsed);
  if (items.length !== paths.length) throw new Error(`PowerShell Get-Acl returned unreadable output (${items.length} entries for ${paths.length} paths)`);
  return items.map((item, index) => {
    if (!isRecord(item) || typeof item.owner !== 'string' || typeof item.user !== 'string' || item.path !== paths[index]) {
      throw new Error(`PowerShell Get-Acl returned unreadable output (entry ${index + 1})`);
    }
    const rules = asArray(item.rules as unknown).map((rule) => {
      if (!isRecord(rule) || typeof rule.sid !== 'string' || (rule.type !== 'Allow' && rule.type !== 'Deny')) {
        throw new Error(`PowerShell Get-Acl returned unreadable output (a rule of entry ${index + 1})`);
      }
      return { sid: rule.sid, type: rule.type, ...(rule.inheritOnly === true ? { inheritOnly: true } : {}) } as AclRule;
    });
    return { path: paths[index]!, owner: item.owner, user: item.user, rules };
  });
}

/** The default reader: PowerShell's Get-Acl. Paths travel in the environment, never in the script. */
export const readWindowsAcls: AclReader = paths => new Promise((resolve, reject) => {
  if (!paths.length) { resolve([]); return; }
  if (paths.some(path => /[\r\n]/.test(path))) { reject(new Error('a path holds a line break')); return; }
  // -EncodedCommand (UTF-16LE, base64): the script reaches PowerShell exactly, with no command-line quoting.
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED_SCRIPT], {
    env: { ...process.env, EDU_ACL_PATHS: paths.join('\n') }, timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8',
  }, (error, stdout) => {
    if (error) { reject(new Error('PowerShell Get-Acl failed')); return; }
    try { resolve(parseAclOutput(stdout, paths)); }
    catch (parseError) { reject(parseError as Error); }
  });
});

/** Why these access rules are not owner-only, or undefined when they are. */
export function aclProblem(info: AclInfo, directory: boolean): string | undefined {
  const trusted = [info.user, SID_SYSTEM, SID_ADMINISTRATORS];
  if (!trusted.includes(info.owner)) return `is owned by another account (${info.owner})`;
  // Deny entries only take access away. On a folder, inheritable entries count too: its new files will carry them.
  const allowed = new Set([...trusted, ...(directory ? [SID_CREATOR_OWNER] : [])]);
  const foreign = [...new Set(info.rules.filter(rule => rule.type === 'Allow' && (directory || !rule.inheritOnly) && !allowed.has(rule.sid)).map(rule => rule.sid))];
  return foreign.length ? `grants access to other accounts (${foreign.join(', ')})` : undefined;
}

export interface AclTarget { path: string; label: string; directory: boolean }

/**
 * Throws unless every target is accessible only to the user, SYSTEM and Administrators. Fails closed: rules that
 * cannot be read refuse the target too.
 */
export async function assertOwnerOnlyAcl(targets: readonly AclTarget[], reader: AclReader = readWindowsAcls): Promise<void> {
  if (!targets.length) return;
  let infos: AclInfo[];
  try { infos = await reader(targets.map(target => target.path)); }
  catch (error) {
    throw new Error(`${targets.map(target => target.label).join(' and ')}: cannot verify its Windows access rules (${(error as Error).message}); refusing to use it unverified`);
  }
  targets.forEach((target, index) => {
    const info = infos[index];
    const problem = info ? aclProblem(info, target.directory) : 'has no readable access rules';
    if (problem) {
      const perm = target.directory ? '(OI)(CI)F' : 'F';
      throw new Error(`${target.label} ${problem}; on Windows it must be accessible only to you, SYSTEM and Administrators. Fix: icacls "${target.path}" /inheritance:r /grant:r "%USERNAME%:${perm}" "*${SID_SYSTEM}:${perm}" "*${SID_ADMINISTRATORS}:${perm}"`);
    }
  });
}
