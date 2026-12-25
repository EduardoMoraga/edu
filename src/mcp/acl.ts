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

const SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$sid = [System.Security.Principal.SecurityIdentifier]',
  '$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  '$inheritOnly = [System.Security.AccessControl.PropagationFlags]::InheritOnly',
  '$out = foreach ($p in @($env:EDU_ACL_PATHS | ConvertFrom-Json)) {',
  '  $acl = Get-Acl -LiteralPath $p',
  '  $rules = foreach ($r in $acl.GetAccessRules($true, $true, $sid)) {',
  '    @{ sid = $r.IdentityReference.Value; type = $r.AccessControlType.ToString(); inheritOnly = (($r.PropagationFlags -band $inheritOnly) -ne 0) }',
  '  }',
  '  @{ path = $p; owner = $acl.GetOwner($sid).Value; user = $user; rules = @($rules) }',
  '}',
  'ConvertTo-Json -InputObject @($out) -Compress -Depth 5',
].join('; ');

const asArray = <T>(value: T | T[] | null | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];

/** The default reader: one PowerShell run for all paths. Paths travel in the environment, never in the script. */
export const readWindowsAcls: AclReader = paths => new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], {
    env: { ...process.env, EDU_ACL_PATHS: JSON.stringify(paths) }, timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024,
  }, (error, stdout) => {
    if (error) { reject(new Error('PowerShell Get-Acl failed')); return; }
    try {
      const infos = asArray(JSON.parse(stdout) as AclInfo | AclInfo[]).map(info => ({ ...info, rules: asArray(info.rules) }));
      if (infos.length !== paths.length || infos.some(info => typeof info.owner !== 'string' || typeof info.user !== 'string')) throw new Error('unexpected');
      resolve(infos);
    } catch { reject(new Error('PowerShell Get-Acl returned unreadable output')); }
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
