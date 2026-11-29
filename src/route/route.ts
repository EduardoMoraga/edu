import { conceptsOf, queryStopwords, stem, stopwords, tokenize } from '../brain/lexicon.js';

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

export interface Route {
  candidate: RouteCandidate;
  score: number;
  /** The trigger phrases that matched, then the task terms the description shares. */
  matched: string[];
  /** How many leading entries of `matched` are trigger phrases. */
  phrases: number;
}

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

/** What a stem compares as: its lexicon concepts, so a synonym or the other language's word is the same term, else itself. */
const keysOf = (root: string): readonly string[] => { const concepts = conceptsOf(root); return concepts.length ? concepts : [root]; };

const containsRun = (haystack: readonly string[], needle: readonly string[]) =>
  needle.length > 0 && haystack.some((_, start) => needle.every((item, offset) => haystack[start + offset] === item));

const byKind = (kind: RouteKind) => (kind === 'playbook' ? 0 : 1);
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Scores every candidate against the task, with no model call. A quoted trigger phrase found in the task adds
 * TRIGGER_SCORE; each distinct task term (function words aside) that the description also uses adds TERM_SCORE.
 * Terms compare by lexicon concept, so `decidimos` meets `decision`, and two task words of one concept count once.
 * Case, accents and light inflection are ignored. Candidates that match nothing are left out; order is score,
 * then the length of the trigger phrases that matched (the longer phrase is the more specific), then playbooks
 * before skills, then name, so the same inputs always give the same list.
 */
export function routeTask(task: string, catalog: readonly RouteCandidate[]): Route[] {
  const words = analyze(task);
  const taskStems = words.map(item => item.stem);
  const terms = new Map<string, string>();
  for (const { word, stem: root } of words) if (!isFunctionWord(word) && !terms.has(root)) terms.set(root, word);
  const scored: Array<{ route: Route; specificity: number }> = [];
  for (const candidate of catalog) {
    const phrases = candidate.triggers.map(phrase => ({ phrase, stems: analyze(phrase).map(item => item.stem) }))
      .filter(({ stems }) => containsRun(taskStems, stems));
    const vocabulary = new Set(analyze(candidate.description).flatMap(item => keysOf(item.stem)));
    const credited = new Set<string>(), shared: string[] = [];
    for (const [root, word] of terms) {
      const key = keysOf(root).find(candidateKey => vocabulary.has(candidateKey));
      if (key !== undefined && !credited.has(key)) { credited.add(key); shared.push(word); }
    }
    const score = phrases.length * TRIGGER_SCORE + shared.length * TERM_SCORE;
    if (score > 0) scored.push({ route: { candidate, score, matched: [...phrases.map(({ phrase }) => phrase), ...shared], phrases: phrases.length }, specificity: phrases.reduce((sum, { stems }) => sum + stems.length, 0) });
  }
  return scored
    .sort((a, b) => b.route.score - a.route.score || b.specificity - a.specificity || byKind(a.route.candidate.kind) - byKind(b.route.candidate.kind) || byName(a.route.candidate.name, b.route.candidate.name))
    .map(item => item.route);
}

const termsOf = (route: Route) => route.matched.slice(route.phrases);

/**
 * The best route of one kind, when it reaches MIN_ROUTE_SCORE. `routes` must come from routeTask. A term the
 * picked playbook (`claimedBy`) already matched is that playbook's evidence: it no longer counts toward a skill, so
 * "read only" is the research playbook's alone and does not also pick edu-reflect for its `read-only` clause.
 */
export function pickRoute(routes: readonly Route[], kind: RouteKind, claimedBy: Route | null = null): Route | null {
  const claimed = new Set(claimedBy ? termsOf(claimedBy) : []);
  const evidence = (route: Route) => route.score - TERM_SCORE * termsOf(route).filter(term => claimed.has(term)).length;
  return routes.find(route => route.candidate.kind === kind && evidence(route) >= MIN_ROUTE_SCORE) ?? null;
}

export function routeReport(task: string, catalog: readonly RouteCandidate[], options: { all?: boolean } = {}): RouteReport {
  const routes = routeTask(task, catalog);
  const playbook = pickRoute(routes, 'playbook');
  const picks = { playbook, skill: pickRoute(routes, 'skill', playbook) };
  return { task, playbook: playbook?.candidate.name ?? DEFAULT_PLAYBOOK, picks, ...(options.all ? { routes } : {}) };
}
