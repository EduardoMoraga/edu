import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseFrontmatter } from '../brain/frontmatter.js';
import type { RouteCandidate, RouteKind, RouteSource } from './route.js';

/** Where candidates live, nearest first: a project entry shadows a global one, a global one a bundled one. */
export interface CatalogRoots { projectRoot: string; globalRoot: string; templatesDir: string }

const PLAYBOOK_NAME = /^[a-z0-9][a-z0-9_-]*$/i;

/** The quoted phrases after `Triggers:` in a description, in order and without repeats. */
export function triggersOf(description: string): string[] {
  const start = description.search(/\bTriggers:/i);
  if (start < 0) return [];
  const phrases = [...description.slice(start).matchAll(/'([^']+)'|"([^"]+)"/g)].map(match => (match[1] ?? match[2])!.trim());
  return [...new Set(phrases.filter(Boolean))];
}

function candidate(kind: RouteKind, source: RouteSource, path: string, markdown: string, expectedName?: string): RouteCandidate | undefined {
  let meta: Record<string, unknown> | undefined;
  try { meta = parseFrontmatter(markdown)?.meta; } catch { return undefined; }
  const { name, description } = meta ?? {};
  if (typeof name !== 'string' || typeof description !== 'string' || !name || !description.trim()) return undefined;
  if (expectedName !== undefined && name !== expectedName) return undefined;
  return { kind, name, description, triggers: triggersOf(description), source, path };
}

async function readText(path: string): Promise<string | undefined> {
  try { return await readFile(path, 'utf8'); } catch { return undefined; }
}

async function names(directory: string): Promise<string[]> {
  try { return (await readdir(directory)).sort(); } catch { return []; }
}

async function scanPlaybooks(source: RouteSource, root: string): Promise<RouteCandidate[]> {
  const directory = join(root, 'playbooks');
  const found: RouteCandidate[] = [];
  for (const file of await names(directory)) {
    const name = file.slice(0, -'.md'.length);
    if (!file.endsWith('.md') || !PLAYBOOK_NAME.test(name)) continue;
    const path = join(directory, file), markdown = await readText(path);
    // loadPlaybook finds a playbook by file name and requires the same name inside, so only those can be chosen.
    const entry = markdown === undefined ? undefined : candidate('playbook', source, path, markdown, name);
    if (entry) found.push(entry);
  }
  return found;
}

async function scanSkills(source: RouteSource, root: string): Promise<RouteCandidate[]> {
  const directory = join(root, 'skills');
  const found: RouteCandidate[] = [];
  for (const folder of await names(directory)) {
    const path = join(directory, folder, 'SKILL.md'), markdown = await readText(path);
    const entry = markdown === undefined ? undefined : candidate('skill', source, path, markdown);
    if (entry) found.push(entry);
  }
  return found;
}

/**
 * Every playbook and skill a task could be routed to. An entry that cannot be read, or whose frontmatter lacks a
 * name and description, is left out: routing only advises, and loadPlaybook still reports a broken playbook by name.
 * A workspace without its own `.edu` has the global home as its project root; that root counts once, as global.
 */
export async function buildCatalog(roots: CatalogRoots, kinds: readonly RouteKind[] = ['playbook', 'skill']): Promise<RouteCandidate[]> {
  const projectIsGlobal = resolve(roots.projectRoot) === resolve(roots.globalRoot);
  const layers: Array<[RouteSource, string]> = [
    ...(projectIsGlobal ? [] : [['project', roots.projectRoot] as [RouteSource, string]]),
    ['global', roots.globalRoot],
    ['bundled', roots.templatesDir],
  ];
  const catalog: RouteCandidate[] = [];
  for (const kind of kinds) {
    const shadowed = new Set<string>();
    for (const [source, root] of layers) {
      for (const entry of await (kind === 'playbook' ? scanPlaybooks : scanSkills)(source, root)) {
        if (shadowed.has(entry.name)) continue;
        shadowed.add(entry.name);
        catalog.push(entry);
      }
    }
  }
  return catalog;
}
