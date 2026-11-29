import { realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { BrainLocation } from '../core/contracts.js';
import { stopsAtCeiling, withBrainDir } from './location.js';

export interface LocationOptions {
  /** The account's home from the OS, which `HOME` cannot override. Injectable for tests. */
  accountHome?: () => string | undefined;
}

function osAccountHome(): string | undefined {
  try { return userInfo().homedir || undefined; }
  catch { return undefined; }
}

function samePath(file: string): string {
  let real = resolve(file);
  try { real = realpathSync.native(real); } catch { /* missing: keep the spelled path */ }
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/** `.edu` folders that sit directly in a user home. Each is a global home, never a project brain. */
function userHomeRoots(env: NodeJS.ProcessEnv, accountHome: () => string | undefined): Set<string> {
  const homes = [env.HOME, env.USERPROFILE, homedir(), accountHome()].filter((home): home is string => Boolean(home));
  return new Set(homes.map(home => samePath(join(home, '.edu'))));
}

/**
 * The nearest .edu directory overlays a global home, if one exists. The upward search stops at another
 * home's `.edu` (the account's `~/.edu` under a different `EDU_HOME`), so a temp or cheil session never
 * writes into it.
 */
export async function resolveBrainLocations(cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env, options: LocationOptions = {}): Promise<BrainLocation[]> {
  const globalRoot = resolve(env.EDU_HOME || join(env.HOME || homedir(), '.edu'));
  const otherHomes = userHomeRoots(env, options.accountHome ?? osAccountHome);
  otherHomes.delete(samePath(globalRoot));
  const locations: BrainLocation[] = [];
  let current = resolve(cwd);
  while (true) {
    const root = join(current, '.edu');
    try {
      if ((await stat(root)).isDirectory()) {
        if (!otherHomes.has(samePath(root))) locations.push(await withBrainDir({ scope: root === globalRoot ? 'global' : 'project', root }));
        break;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const parent = dirname(current);
    if (parent === current || stopsAtCeiling(parent, env)) break;
    current = parent;
  }
  if (!locations.some(location => location.root === globalRoot)) locations.push(await withBrainDir({ scope: 'global', root: globalRoot }));
  return locations;
}
