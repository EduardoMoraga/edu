import { queryStopwords, stem, stopwords, tokenize } from '../brain/lexicon.js';

export type RouteKind = 'playbook' | 'skill';
export type RouteSource = 'project' | 'global' | 'bundled';

export interface RouteCandidate {
  kind: RouteKind;
  name: string;
  description: string;
  /** Quoted phrases after `Triggers:` in the description. */
  triggers: string[];
  source: RouteSource;
  path: string;
}

export interface Route { candidate: RouteCandidate; score: number; matched: string[] }

export interface RouteReport {
  task: string;
  /** The playbook an unnamed run uses: the best playbook route, else `default`. */
  playbook: string;
  picks: { playbook: Route | null; skill: Route | null };
  /** Every scored candidate; present only when asked for. */
  routes?: Route[];
}

export const TRIGGER_SCORE = 3;
export const TERM_SCORE = 1;
export const MIN_ROUTE_SCORE = 2;
export const DEFAULT_PLAYBOOK = 'default';

interface Word { word: string; stem: string }
const analyze = (text: string): Word[] => tokenize(text).map(word => ({ word, stem: stem(word) }));
const isFunctionWord = (word: string) => stopwords.has(word) || queryStopwords.has(word);

const containsRun = (haystack: readonly string[], needle: readonly string[]) =>
  needle.length > 0 && haystack.some((_, start) => needle.every((item, offset) => haystack[start + offset] === item));

const byKind = (kind: RouteKind) => (kind === 'playbook' ? 0 : 1);
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Scores every candidate against the task, with no model call. A quoted trigger phrase found in the task adds
 * TRIGGER_SCORE; each distinct task term (function words aside) that the description also uses adds TERM_SCORE.
 * Case, accents and light inflection are ignored. Candidates that match nothing are left out; order is
 * score, then playbooks before skills, then name, so the same inputs always give the same list.
 */
export function routeTask(task: string, catalog: readonly RouteCandidate[]): Route[] {
  const words = analyze(task);
  const taskStems = words.map(item => item.stem);
  const terms = new Map<string, string>();
  for (const { word, stem: root } of words) if (!isFunctionWord(word) && !terms.has(root)) terms.set(root, word);
  const routes: Route[] = [];
  for (const candidate of catalog) {
    const phrases = candidate.triggers.filter(phrase => containsRun(taskStems, analyze(phrase).map(item => item.stem)));
    const vocabulary = new Set(analyze(candidate.description).map(item => item.stem));
    const shared = [...terms].filter(([root]) => vocabulary.has(root)).map(([, word]) => word);
    const score = phrases.length * TRIGGER_SCORE + shared.length * TERM_SCORE;
    if (score > 0) routes.push({ candidate, score, matched: [...phrases, ...shared] });
  }
  return routes.sort((a, b) => b.score - a.score || byKind(a.candidate.kind) - byKind(b.candidate.kind) || byName(a.candidate.name, b.candidate.name));
}

/** The best route of one kind, when it reaches MIN_ROUTE_SCORE. `routes` must come from routeTask. */
export function pickRoute(routes: readonly Route[], kind: RouteKind): Route | null {
  const best = routes.find(route => route.candidate.kind === kind);
  return best && best.score >= MIN_ROUTE_SCORE ? best : null;
}

export function routeReport(task: string, catalog: readonly RouteCandidate[], options: { all?: boolean } = {}): RouteReport {
  const routes = routeTask(task, catalog);
  const picks = { playbook: pickRoute(routes, 'playbook'), skill: pickRoute(routes, 'skill') };
  return { task, playbook: picks.playbook?.candidate.name ?? DEFAULT_PLAYBOOK, picks, ...(options.all ? { routes } : {}) };
}
