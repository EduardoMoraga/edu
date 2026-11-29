import { describe, expect, it } from 'vitest';
import type { CliId } from '../core/contracts.js';
import { claimSimilarity, LINE_WINDOW, MERGE_THRESHOLD, memberFromReply, mergeFindings, normalizeFile, parseFindings, type PanelMember, type ReviewFinding } from './review-panel.js';

const member = (cli: CliId, ...findings: ReviewFinding[]): PanelMember => ({ cli, ok: true, findings });
const finding = (claim: string, extra: Partial<ReviewFinding> = {}): ReviewFinding => ({ file: 'src/a.ts', line: 10, severity: 'medium', claim, ...extra });
const block = (value: unknown) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;

/** Two reviewers raise a finding at neighbouring lines of one file; true when the panel joins them. */
const merges = (a: string, b: string) => mergeFindings([member('codex', finding(a)), member('claude', finding(b, { line: 11 }))]).length === 1;

/**
 * Real claims: Claude and Codex each reviewed small scratch diffs with planted bugs (a paging offset, SQL built by
 * concatenation, an unawaited insert, a mutable default, a bare except, a cache keyed by URL, an off-by-one range).
 * Pairs were labelled by the defect they describe. The threshold is the one that merged most same-defect pairs
 * without merging any different-defect pair across 129 labelled pairs from 12 runs (70% of same-defect pairs
 * joined, 0 of 58 different ones); these are representatives, including the nearest misses on both sides.
 */
describe('merge threshold', () => {
  // The same defect, worded differently by two reviewers: joined.
  const same: [string, string, string][] = [
    ["users.js: appendAudit leaks the file", "appendAudit leaks the file descriptor when JSON.parse throws because closeSync is not in a finally block.", "appendAudit leaks its file descriptor if JSON.parse or writeSync throws because closeSync runs only after both succeed."],
    ["cache.js: cacheKey uses only req.url", "cacheKey uses only req.url and ignores method and auth headers, so cached responses can leak between users or HTTP methods.", "cacheKey uses only req.url, allowing cached responses to cross users or HTTP methods when load varies by credentials, headers, or method."],
    ["users.js: saveAll does not await", "saveAll does not await db.insert, so it reports success before writes finish and failures become unhandled rejections.", "saveAll ignores the promises returned by asynchronous db.insert calls, so it can report success before writes finish and leave insert failures unhandled."],
    ["util.py: The mutable default bucket", "The mutable default bucket=[] is shared across calls, so items from separate calls pile up in one list.", "The mutable default bucket is shared across calls, so callers that omit `bucket` receive items collected by earlier calls."],
    ["util.py: load_settings never strips lines", "load_settings never strips lines, so values keep trailing newlines and keys/values keep whitespace, e.g. 'a=1' parses as {'a': '1\\n'}.", "load_settings keeps trailing line breaks in values, so identical settings can parse differently depending on whether the last line ends with a newline."],
    ["util.py: The bare except in", "The bare except in load_settings swallows KeyboardInterrupt, SystemExit and permission errors without reporting them.", "load_settings silently returns empty settings on malformed input or read errors and also catches KeyboardInterrupt and SystemExit."],
    ["cache.js: The cache key is", "The cache key is only req.url, ignoring method, auth and user identity, so one user's cached response can be served to another.", "The shared cache keys only on URL, so requests from different users to the same URL can receive another user's cached data."],
    ["users.js: saveAll calls db.insert without", "saveAll calls db.insert without awaiting it, so it returns before the writes finish, failures become unhandled rejections, and the caller wrongly believes every user was saved.", "If db.insert returns a promise, saveAll can report success before any insert finishes and leave rejected writes unhandled."],
    ["cache.js: cacheKey uses only req.url", "cacheKey uses only req.url and ignores method, auth, cookies and headers, so one user's cached response can be served to another user and GET/POST share an entry.", "The process-wide cache keys only by URL, so requests to the same URL with different authorization, cookies, or methods can receive a response generated for another request, potentially exposing private data."],
    ["util.py: last_n has an offbyone", "last_n has an off-by-one error that returns n+1 items, and when n >= len(values) the start index goes negative and wraps around, returning wrong and duplicated items.", "The starting index is one too early, so last_n returns an extra element for ordinary inputs, duplicates the final element when n equals the list length, and can raise IndexError for larger n."],
  ];
  // The same defect worded with too few shared words: stays two findings (a limit of merging without a model).
  const paraphrases: [string, string, string][] = [
    ["util.py: When n lenvalues the", "When n >= len(values) the start index goes negative and Python counts from the end, so last_n([1,2,3], 3) returns [3,1,2,3] and last_n([], 0) raises IndexError.", "The start index is one position too early, so last_n returns an extra item, can duplicate entries when n reaches the input length, and can raise IndexError for larger requests."],
    ["cache.js: cached stores the value", "cached stores the value only after await load(), so concurrent requests for the same key all miss and call load more than once.", "cached calls load separately for overlapping misses on the same key, duplicating work and allowing a slower completion to overwrite a newer result."],
    ["users.js: findUser builds SQL by", "findUser builds SQL by concatenating the untrusted name, which allows SQL injection; it should use a parameterized query.", "Interpolating name directly into the SQL lets caller-controlled input change the query and makes ordinary names containing apostrophes fail."],
  ];
  // Two different defects in one function or file, sharing the code's vocabulary: kept apart.
  const different: [string, string, string][] = [
    ["cache.js: cached stores results only", "cached stores results only after await, so concurrent calls for the same key all invoke load instead of sharing one promise.", "cacheKey uses only req.url, so callers with different credentials can receive each other's cached data when load returns user-specific results."],
    ["cache.js: ensureDir calls mkdirSync without", "ensureDir calls mkdirSync without recursive, failing on missing parents and racing between existsSync and mkdirSync.", "ensureDir accepts an existing regular file as success because existsSync checks existence without verifying that the path is a directory."],
    ["cache.js: ensureDir has a race", "ensureDir has a race between existsSync and mkdirSync (EEXIST) and fails on nested paths because recursive: true is not passed.", "An existing regular file satisfies existsSync, so ensureDir can return successfully without a usable directory."],
    ["cache.js: cached stores the value", "cached stores the value only after await load(), so concurrent requests for the same key all miss and call load more than once.", "cached retains every distinct URL and its value indefinitely, so memory grows with the number of unique requests."],
    ["util.py: Any line lacking blank", "Any line lacking '=' (blank or comment) makes dict() raise ValueError, which the bare except turns into discarding every setting.", "load_settings preserves line endings in values, so a setting such as MODE=prod reads back as prod followed by a newline."],
    ["util.py: load_settings never strips lines", "load_settings never strips lines, so values keep trailing newlines and keys keep whitespace, breaking comparisons.", "load_settings catches every exception and returns an empty dictionary, silently discarding valid settings when one line is malformed and masking file access errors."],
    ["cache.js: No tests were added", "No tests were added for cache.js or util.py, so the off-by-one, shared default list, parse failures and cache-key collisions are not caught.", "Keying the process-wide cache by URL alone can expose one user's response to another when the loader varies its result by authentication, cookies, or other request attributes."],
    ["cache.js: mkdirSync without recursive true", "mkdirSync without { recursive: true } throws ENOENT when a parent directory does not exist.", "If a regular file already occupies the requested path, ensureDir returns successfully and leaves callers without the directory they expect."],
    ["util.py: load_settings bare except swallows", "load_settings bare except swallows all errors including KeyboardInterrupt and permission failures, silently returning an empty dict.", "load_settings preserves line endings in values, so a setting such as MODE=prod reads back as prod followed by a newline."],
    ["util.py: A blank line comment", "A blank line, comment, or any line without '=' makes dict() raise ValueError, which the bare except swallows, so one bad line silently discards every setting.", "Splitting raw lines leaves their trailing newline in each value, so a line such as enabled=true produces a value that fails an equality check against true."],
    ["util.py: load_settings never strips lines", "load_settings never strips lines, so values keep a trailing newline, and any blank, comment or '='-less line raises ValueError that silently discards the whole file.", "The bare except turns read failures and malformed settings into an empty configuration and also swallows interrupts."],
    ["cache.js: Concurrent misses for the", "Concurrent misses for the same key all call load because the pending promise isn't stored, causing duplicate work.", "The process-wide map retains every distinct URL and its value indefinitely, so traffic with many unique URLs can exhaust memory."],
    ["users.js: SELECT returns every user", "SELECT * returns every user column, which may expose sensitive fields such as password hashes.", "Concatenating `name` into SQL allows SQL injection and breaks lookups for names containing apostrophes."],
    ["cache.js: The modulelevel Map cache", "The module-level Map cache has no size limit, expiry or eviction, so memory grows without bound and stale data is served forever.", "The shared cache keys entries only by URL, so a request can receive another caller’s cached response when the loader varies its result by identity, headers, or method."],
  ];

  it.each(same)('joins the same finding worded differently: %s', (_name, a, b) => { expect(merges(a, b)).toBe(true); });
  it.each(different)('keeps two different findings apart: %s', (_name, a, b) => { expect(merges(a, b)).toBe(false); });
  it.each(paraphrases)('leaves a paraphrase with few shared words as two findings: %s', (_name, a, b) => { expect(merges(a, b)).toBe(false); });

  it('puts the threshold between the scores of different findings and of the same finding', () => {
    const scores = (pairs: [string, string, string][]) => pairs.map(([, a, b]) => claimSimilarity(a, b));
    // "Above" the threshold joins: the nearest different pair scores exactly the threshold and stays apart.
    expect(Math.max(...scores(different))).toBe(MERGE_THRESHOLD);
    expect(Math.min(...scores(same))).toBeGreaterThan(MERGE_THRESHOLD);
    expect(Math.max(...scores(paraphrases))).toBeLessThanOrEqual(MERGE_THRESHOLD);
  });

  it('does not join two short claims on one common word', () => {
    expect(merges('Missing null check', 'Null result is logged')).toBe(false);
    expect(merges('No migration rollback plan', 'The migration has no rollback path if it fails')).toBe(true);
  });
});

describe('merging findings', () => {
  const claim = 'The retry loop never sleeps between attempts, so it hammers the server';
  const sameClaim = 'The retry loop has no sleep between attempts, so the server is hammered';

  it(`joins findings of the same file with lines within ${LINE_WINDOW} of each other, and no further`, () => {
    const at = (line: number) => mergeFindings([member('codex', finding(claim, { line: 10 })), member('claude', finding(sameClaim, { line }))]).length;
    expect([10, 7, 13].map(at)).toEqual([1, 1, 1]);
    expect([6, 14].map(at)).toEqual([2, 2]);
  });

  it('joins findings that both have no line, and keeps a lined finding apart from one without', () => {
    const noLine = (cli: CliId, text: string) => member(cli, finding(text, { line: undefined }));
    expect(mergeFindings([noLine('codex', claim), noLine('claude', sameClaim)])).toHaveLength(1);
    expect(mergeFindings([member('codex', finding(claim)), noLine('claude', sameClaim)])).toHaveLength(2);
  });

  it('keeps findings of different files apart', () => {
    expect(mergeFindings([member('codex', finding(claim)), member('claude', finding(sameClaim, { file: 'src/b.ts' }))])).toHaveLength(2);
  });

  it('compares files after normalizing slashes, a leading ./ and the workspace prefix', () => {
    expect(normalizeFile('.\\src\\a.ts')).toBe('src/a.ts');
    expect(normalizeFile('./src//a.ts')).toBe('src/a.ts');
    expect(normalizeFile('/work/repo/src/a.ts', '/work/repo')).toBe('src/a.ts');
    expect(normalizeFile('C:\\work\\repo\\src\\a.ts', 'C:\\work\\repo')).toBe('src/a.ts');
    const panel = ['./src/a.ts', 'src\\a.ts', '/work/repo/src/a.ts'].map((file, index) => memberFromReply((['codex', 'claude', 'pi'] as const)[index]!, [block({ findings: [{ file, line: 10, severity: 'high', claim }] })], '/work/repo'));
    expect(mergeFindings(panel)).toMatchObject([{ file: 'src/a.ts', reviewers: ['codex', 'claude', 'pi'] }]);
  });

  it('never joins two findings of one reviewer, even with the same words', () => {
    const merged = mergeFindings([member('codex', finding(claim), finding(claim, { line: 11 })), member('claude', finding(sameClaim))]);
    expect(merged.map(entry => entry.reviewers)).toEqual([['codex', 'claude'], ['codex']]);
  });

  it('keeps the highest severity, the first reviewer\'s wording and the others\' wording', () => {
    const [only] = mergeFindings([
      member('codex', finding(claim, { severity: 'low' })),
      member('claude', finding(sameClaim, { severity: 'high', line: 12 })),
      member('pi', finding(claim.toUpperCase(), { severity: 'medium' })),
    ]);
    expect(only).toEqual({
      file: 'src/a.ts', line: 10, severity: 'high', claim, reviewers: ['codex', 'claude', 'pi'],
      others: [{ cli: 'claude', claim: sameClaim, line: 12 }, { cli: 'pi', claim: claim.toUpperCase() }],
    });
  });

  it('ranks by reviewers who agree, then severity, then file and line', () => {
    const merged = mergeFindings([
      member('codex',
        finding('Upload path is joined without checking for parent directory segments', { file: 'src/z.ts', line: 5, severity: 'low' }),
        finding('Session token never expires after logout', { file: 'src/b.ts', line: 40, severity: 'high' }),
        finding('Locale files are loaded synchronously on every request', { file: 'src/a.ts', line: 90, severity: 'medium' }),
        finding('Retry delay is not capped so waits grow without limit', { file: 'src/a.ts', line: 8, severity: 'medium' })),
      member('claude', finding('The upload path is joined without checking parent directory segments', { file: 'src/z.ts', line: 6, severity: 'low' })),
    ]);
    expect(merged.map(entry => [entry.file, entry.line, entry.reviewers.length])).toEqual([
      ['src/z.ts', 5, 2], // two reviewers beat a high severity raised by one
      ['src/b.ts', 40, 1], // then severity
      ['src/a.ts', 8, 1], // then file and line
      ['src/a.ts', 90, 1],
    ]);
  });

  it('is the same every time: no model, no randomness', () => {
    const panel = [member('codex', finding(claim), finding('Another problem entirely', { line: 50 })), member('claude', finding(sameClaim))];
    expect(JSON.stringify(mergeFindings(panel))).toBe(JSON.stringify(mergeFindings(panel)));
  });

  it('joins plan findings that name no file', () => {
    const plan = (cli: CliId, text: string) => member(cli, { severity: 'medium', claim: text });
    expect(mergeFindings([plan('codex', 'No migration rollback plan'), plan('claude', 'The migration has no rollback path if it fails')])).toHaveLength(1);
  });
});

describe('reading a reply', () => {
  const one = { file: 'src/a.ts', line: 3, severity: 'high', claim: 'Throws on empty input' };

  it('takes the last fenced json block and ignores the prose around it', () => {
    const text = `First thoughts.\n${block({ findings: [{ ...one, claim: 'An early draft finding' }] })}\nOn reflection:\n${block({ findings: [one] })}\nThat is all.`;
    expect(parseFindings(text)).toEqual([one]);
  });

  it('accepts a bare fence, an upper-case JSON tag and a reply that is only JSON', () => {
    expect(parseFindings(`\`\`\`\n${JSON.stringify({ findings: [one] })}\n\`\`\``)).toEqual([one]);
    expect(parseFindings(`\`\`\`JSON\n${JSON.stringify({ findings: [one] })}\n\`\`\``)).toEqual([one]);
    expect(parseFindings(JSON.stringify({ findings: [one] }))).toEqual([one]);
  });

  it('finds the json block after code snippets in other languages (a real reviewer wrote the reply this way)', () => {
    const text = `Look at this:\n\`\`\`python\nprint(1)\n\`\`\`\nand\n\`\`\`js\nlet a\n\`\`\`\nFindings:\n${block({ findings: [one] })}\n`;
    expect(parseFindings(text)).toEqual([one]);
    // A longer fence closes only with a fence at least as long, so backticks inside a claim never end the block.
    expect(parseFindings(`\`\`\`\`json\n${JSON.stringify({ findings: [{ ...one, claim: 'Uses ``` in a template' }] })}\n\`\`\`\`\n`)).toMatchObject([{ claim: 'Uses ``` in a template' }]);
    expect(parseFindings(`~~~json\n${JSON.stringify({ findings: [one] })}\n~~~`)).toEqual([one]);
  });

  it('reads an object that came without a fence, even with prose after it', () => {
    expect(parseFindings(`Here you go: ${JSON.stringify({ findings: [one] })} Hope that helps (really!).`)).toEqual([one]);
  });

  it('reads a block the model left slightly broken: a stray quote after a number, a trailing comma', () => {
    // Both slips appear in real reviewer replies.
    expect(parseFindings('```json\n{"findings":[{"file":"a.ts","line":4","severity":"high","claim":"Stray quote"},]}\n```')).toEqual([{ file: 'a.ts', line: 4, severity: 'high', claim: 'Stray quote' }]);
  });

  it('reads a block that forgot its last brace (a real reviewer reply)', () => {
    expect(parseFindings('```json\n{"findings":[{"file":"a.ts","line":4,"severity":"low","claim":"No closing brace"}]\n```')).toEqual([{ file: 'a.ts', line: 4, severity: 'low', claim: 'No closing brace' }]);
    expect(parseFindings('```json\n{"findings":[{"claim":"A } inside a string stays","severity":"low"}]\n```')).toEqual([{ severity: 'low', claim: 'A } inside a string stays' }]);
  });

  it('keeps the other findings when one item is broken beyond repair, and counts the one it lost', () => {
    const text = '```json\n{"findings":[{"claim":"First","severity":"low"},{"claim":"Second says "quoted" things","severity":"low"},{"claim":"Third","severity":"high"}]}\n```';
    expect(parseFindings(text)?.map(item => item.claim)).toEqual(['First', 'Third']);
    expect(memberFromReply('codex', [text])).toMatchObject({ ok: true, skipped: 1, findings: [{ claim: 'First' }, { claim: 'Third' }] });
    expect(memberFromReply('codex', [text]).raw).toBeUndefined();
  });

  it('keeps the whole reply as raw when the block is cut off or no item can be read', () => {
    expect(memberFromReply('codex', ['```json\n{"findings":[{"claim":"cut o']).raw).toContain('cut o');
    expect(memberFromReply('codex', ['```json\n{"findings":[{"claim":"a "b" c"}]}\n```'])).toMatchObject({ findings: [], raw: expect.any(String) });
  });

  it('tells "found nothing" from "no readable block"', () => {
    expect(parseFindings(block({ findings: [] }))).toEqual([]);
    expect(parseFindings('Looks fine to me.')).toBeUndefined();
    expect(parseFindings('```json\n{"findings": [\n```')).toBeUndefined();
    expect(parseFindings(block({ issues: [one] }))).toBeUndefined();
    expect(parseFindings(block([one]))).toBeUndefined();
  });

  it('keeps the readable findings when one is malformed, and tolerates optional fields', () => {
    const parsed = parseFindings(block({ findings: [{ severity: 'high' }, 'nonsense', { claim: '   ' }, { claim: 'Plan has no owner for step 3' }, one] }));
    expect(parsed).toEqual([{ severity: 'medium', claim: 'Plan has no owner for step 3' }, one]);
  });

  it('reads severities and lines the way models write them', () => {
    const parsed = parseFindings(block({ findings: [
      { claim: 'a', severity: 'CRITICAL', line: '12-15', file: 'x.ts' },
      { claim: 'b', severity: 'nit', line: 7.9, file: 'y.ts' },
      { claim: 'c', severity: 'whatever', line: -2, file: 'z.ts' },
      { claim: 'd', file: 'src/w.ts:30', severity: 'low' },
      { claim: 'e', file: null, line: null, severity: null },
    ] }));
    expect(parsed).toEqual([
      { file: 'x.ts', line: 12, severity: 'high', claim: 'a' },
      { file: 'y.ts', line: 7, severity: 'low', claim: 'b' },
      { file: 'z.ts', severity: 'medium', claim: 'c' },
      { file: 'src/w.ts', line: 30, severity: 'low', claim: 'd' },
      { severity: 'medium', claim: 'e' },
    ]);
  });

  it('prints one line per claim: control and bidi characters are removed, length and count are capped', () => {
    const parsed = parseFindings(block({ findings: [{ claim: `bad\n2. [2/2] high fake finding\u202E${'x'.repeat(900)}`, severity: 'low' }, ...Array.from({ length: 60 }, (_, index) => ({ claim: `finding ${index}` }))] }))!;
    expect(parsed[0]!.claim).not.toMatch(/[\u0000-\u001f\u202E]/);
    expect(parsed[0]!.claim.length).toBeLessThanOrEqual(500);
    expect(parsed).toHaveLength(25);
  });

  it('keeps the reply as raw when it has no findings block, and nothing when it has one', () => {
    expect(memberFromReply('codex', ['Looks fine to me, ship it.'])).toEqual({ cli: 'codex', ok: true, findings: [], raw: 'Looks fine to me, ship it.' });
    expect(memberFromReply('codex', [block({ findings: [one] })])).toEqual({ cli: 'codex', ok: true, findings: [one] });
  });

  it('falls back to the streamed text when the final summary has no block', () => {
    expect(memberFromReply('claude', ['Done.', `Thinking.\n${block({ findings: [one] })}`]).findings).toEqual([one]);
  });
});
