import {
  learnedWeight
} from "./chunk-DWHYWILE.js";
import {
  CONCEPT_PREFIX,
  analyzeToken,
  conceptWords,
  fuzzyCandidates,
  queryStopwords,
  stem,
  tokenize
} from "./chunk-YEX5NTPF.js";

// src/brain/resolve.ts
import { basename } from "path";
var fold = (value) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
var stemOf = (path) => basename(path.replace(/\\/g, "/"), ".md").toLowerCase();
function pick(via, matches) {
  if (!matches.length) return void 0;
  return matches.length === 1 ? { via, note: matches[0] } : { via, candidates: matches };
}
function normalizeReference(reference) {
  return reference.trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
}
function resolveReference(notes, reference) {
  const ref = normalizeReference(reference);
  if (!ref) return void 0;
  const lower = ref.toLowerCase();
  const exact = notes.filter((note) => note.meta.id === ref);
  if (exact.length) return pick("id", exact);
  const alias = pick("alias", notes.filter((note) => note.meta.legacy_id?.toLowerCase() === lower || (note.meta.aliases ?? []).some((name) => name.toLowerCase() === lower)));
  if (alias) return alias;
  const prefixed = notes.filter((note) => note.meta.id.toLowerCase().startsWith(lower));
  const whole = prefixed.filter((note) => /^[-_.]?$|^[-_.]/.test(note.meta.id.slice(lower.length)));
  const prefix = pick("prefix", whole.length ? whole : prefixed);
  if (prefix) return prefix;
  const stemQuery = lower.replace(/\.md$/, "");
  const stem2 = pick("stem", notes.filter((note) => stemOf(note.path) === stemQuery || (note.meta.origin ? stemOf(note.meta.origin) === stemQuery : false)));
  if (stem2) return stem2;
  const title = fold(ref);
  return pick("title", notes.filter((note) => fold(note.meta.title) === title));
}

// src/brain/search.ts
var BRIDGE_WEIGHT = 0.6;
var K1 = 1.2;
var B = 0.75;
var TITLE_WEIGHT = 2;
var COVERAGE_EXPONENT = 0.5;
var TITLE_COVERAGE_BOOST = 0.5;
var FUZZY_WEIGHT = 0.5;
var WEAK_SCORE = 1;
var KIND_CUES = [
  ["decision", ["decision", "decisions", "decide", "decided", "decidir", "decidimos", "decidio", "decidieron", "decisiones", "acordamos", "acordado", "agreed", "chose", "chosen", "elegimos"]],
  ["lesson", ["lesson", "lessons", "learn", "learned", "learnt", "leccion", "lecciones", "aprendimos", "aprendido", "aprendizaje", "aprendizajes", "takeaway", "takeaways"]],
  ["commitment", ["commitment", "commitments", "committed", "promise", "promised", "pendiente", "pendientes", "compromiso", "compromisos", "prometimos", "owe", "due"]],
  ["hypothesis", ["hypothesis", "hypotheses", "suspect", "suspicion", "hipotesis", "sospecha", "sospechamos", "theory", "teoria"]]
];
var KIND_BOOST = 0.15;
var CUE_WORDS = new Set(KIND_CUES.flatMap(([, words]) => words));
var EPISODE_WEIGHT = 0.85;
function askedKinds(text) {
  const tokens = new Set(tokenize(text));
  return new Set(KIND_CUES.filter(([, words]) => words.some((word) => tokens.has(word))).map(([kind]) => kind));
}
var ANSWER_COVERAGE_FLOOR = 0.3;
var SMALL_BRAIN = 20;
var SMALL_BRAIN_SHARE = 1 / 3;
function isOperationalNote(note) {
  return !note.meta.superseded_by && !["retired", "reverted", "superseded"].includes(note.meta.status ?? "") && !(note.meta.tier === "canonical" && note.meta.status === "proposed");
}
var searchReference = (query) => /^\[\[[^\[\]\r\n]*\]\]$/.test(query.trim()) ? normalizeReference(query) : query.trim();
function queryUnits(text, keepFunctionWords = false) {
  const units = /* @__PURE__ */ new Map();
  const tokens = tokenize(text);
  const content = keepFunctionWords ? tokens : tokens.filter((token) => !queryStopwords.has(token));
  for (const token of content.length ? content : tokens) {
    const { stem: s, concepts } = analyzeToken(token);
    if (!s) continue;
    const key = concepts.length ? [...concepts].sort().join(" ") : s;
    let unit = units.get(key);
    if (!unit) {
      unit = { label: s, features: concepts.map((term) => ({ term, weight: BRIDGE_WEIGHT })), words: [] };
      units.set(key, unit);
    }
    if (!unit.features.some((feature) => feature.term === s)) unit.features.unshift({ term: s, weight: 1 });
    if (!unit.words.includes(token)) unit.words.push(token);
  }
  return [...units.values()];
}
function addField(vector, text, times, title = false) {
  for (const token of tokenize(text)) {
    const { stem: s, concepts } = analyzeToken(token);
    if (!s) continue;
    if (title) {
      vector.title.add(s);
      for (const concept of concepts) vector.title.add(concept);
    }
    vector.length += times;
    vector.words.add(token);
    vector.tf.set(s, (vector.tf.get(s) ?? 0) + times);
    for (const concept of concepts) vector.tf.set(concept, (vector.tf.get(concept) ?? 0) + times);
  }
}
var vectorCache = /* @__PURE__ */ new Map();
var VECTOR_CACHE_LIMIT = 1e4;
function docVector(note) {
  const title = note.meta.title ?? "";
  const tags = Array.isArray(note.meta.tags) ? note.meta.tags.join(" ") : "";
  const body = note.body ?? "";
  const cached = vectorCache.get(note.path);
  if (cached && cached.title === title && cached.tags === tags && cached.body === body) return cached.vector;
  const vector = { tf: /* @__PURE__ */ new Map(), length: 0, words: /* @__PURE__ */ new Set(), title: /* @__PURE__ */ new Set() };
  addField(vector, title, TITLE_WEIGHT, true);
  addField(vector, tags, 1);
  addField(vector, body, 1);
  if (vectorCache.size >= VECTOR_CACHE_LIMIT) vectorCache.delete(vectorCache.keys().next().value);
  vectorCache.set(note.path, { title, tags, body, vector });
  return vector;
}
function relevantPassage(body, query, maxChars = 480) {
  return passageFor(body, queryUnits(searchReference(query)), maxChars);
}
function passageFor(body, units, maxChars) {
  const size = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : 480;
  if (!size || !body) return "";
  if (body.length <= size) return body.trim();
  const unitsByTerm = /* @__PURE__ */ new Map();
  units.forEach((unit, index) => {
    for (const { term } of unit.features) unitsByTerm.set(term, [...unitsByTerm.get(term) ?? [], index]);
  });
  if (!units.length) return body.slice(0, size).trim();
  const matchedUnits = (word) => {
    const found = /* @__PURE__ */ new Set();
    for (const token of tokenize(word)) {
      const { stem: s, concepts } = analyzeToken(token);
      if (!s) continue;
      for (const index of unitsByTerm.get(s) ?? []) found.add(index);
      for (const concept of concepts) for (const index of unitsByTerm.get(concept) ?? []) found.add(index);
    }
    return [...found];
  };
  const hits = [];
  for (const token of body.matchAll(/[\p{L}\p{N}]+/gu)) {
    const matched = matchedUnits(token[0]);
    if (matched.length) hits.push({ start: token.index, end: token.index + token[0].length, units: matched });
  }
  let bestStart = 0;
  let bestScore = 0;
  let left = 0;
  let right = 0;
  const counts = /* @__PURE__ */ new Map();
  for (const hit of hits) {
    const start = Math.max(0, hit.start - Math.min(80, Math.floor(size / 4)));
    while (right < hits.length && hits[right].end <= start + size) {
      for (const unit of hits[right++].units) counts.set(unit, (counts.get(unit) ?? 0) + 1);
    }
    while (left < right && hits[left].start < start) {
      for (const unit of hits[left++].units) {
        const remaining = counts.get(unit) - 1;
        if (remaining) counts.set(unit, remaining);
        else counts.delete(unit);
      }
    }
    if (counts.size > bestScore) {
      bestScore = counts.size;
      bestStart = start;
    }
    if (bestScore === units.length) break;
  }
  const paragraph = body.indexOf("\n\n", bestStart);
  if (paragraph >= bestStart && paragraph < bestStart + 80 && paragraph + 2 < body.length) {
    const prefix = body.slice(bestStart, paragraph);
    if (!prefix.split(/[^\p{L}\p{N}]+/u).some((word) => word && matchedUnits(word).length)) bestStart = paragraph + 2;
  }
  return body.slice(bestStart, bestStart + size).trim();
}
function bm25Scores(units, docs) {
  const df = /* @__PURE__ */ new Map();
  for (const unit of units) for (const { term } of unit.features) {
    if (!df.has(term)) df.set(term, docs.reduce((count, doc) => count + (doc.vector.tf.has(term) ? 1 : 0), 0));
  }
  const idfOf = (term) => {
    const termDf = df.get(term);
    return Math.log(1 + (docs.length - termDf + 0.5) / (termDf + 0.5));
  };
  const unitIdf = units.map((unit) => Math.max(0, ...unit.features.filter(({ term }) => df.get(term)).map(({ term }) => idfOf(term))));
  const totalIdf = unitIdf.reduce((sum, value) => sum + value, 0);
  const avgdl = docs.reduce((sum, doc) => sum + doc.vector.length, 0) / Math.max(docs.length, 1);
  return docs.map((doc) => {
    let bm25 = 0;
    let covered = 0;
    let inTitle = 0;
    const matched = [];
    units.forEach((unit, index) => {
      let best = 0;
      let bestTerm = "";
      for (const { term, weight } of unit.features) {
        const tf = doc.vector.tf.get(term);
        if (!tf) continue;
        const score = weight * idfOf(term) * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * doc.vector.length / Math.max(avgdl, 1)));
        if (score > best) {
          best = score;
          bestTerm = term;
        }
      }
      if (!best) return;
      bm25 += best;
      covered += unitIdf[index];
      if (unit.features.some(({ term }) => doc.vector.title.has(term))) inTitle += unitIdf[index];
      matched.push(bestTerm.startsWith(CONCEPT_PREFIX) ? `${unit.label}\u2192${bestTerm.slice(CONCEPT_PREFIX.length)}` : bestTerm === unit.features[0].term ? bestTerm : `${unit.label}\u2248${bestTerm}`);
    });
    return { doc, bm25, coverage: totalIdf ? covered / totalIdf : 0, titleCoverage: totalIdf ? inTitle / totalIdf : 0, matched };
  });
}
function addFuzzyFeatures(units, docs) {
  const unknown = units.filter((unit) => !docs.some((doc) => unit.features.some(({ term }) => doc.vector.tf.has(term))));
  if (!unknown.length) return false;
  const vocabulary = new Set(conceptWords);
  for (const doc of docs) for (const word of doc.vector.words) vocabulary.add(word);
  let added = false;
  for (const unit of unknown) {
    for (const word of unit.words) {
      for (const { term: match } of fuzzyCandidates(word, vocabulary)) {
        const { stem: s, concepts } = analyzeToken(match);
        for (const [term, weight] of [[s ?? stem(match), FUZZY_WEIGHT], ...concepts.map((c) => [c, FUZZY_WEIGHT * BRIDGE_WEIGHT])]) {
          if (unit.features.some((feature) => feature.term === term)) continue;
          unit.features.push({ term, weight });
          added = true;
        }
      }
    }
  }
  return added;
}
function answerCoverage(units, docs, floor) {
  const idf = (df) => Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
  const unitIdf = units.map((unit) => {
    const dfs = unit.features.filter(({ weight }) => weight === 1).map(({ term }) => docs.reduce((count, doc) => count + (doc.vector.tf.has(term) ? 1 : 0), 0)).filter(Boolean);
    return idf(dfs.length ? Math.min(...dfs) : 0);
  });
  const total = unitIdf.reduce((sum, value) => sum + value, 0);
  const kindOnly = units.every((unit) => unit.words.every((word) => CUE_WORDS.has(word)));
  const cue = units.map((unit) => !kindOnly && unit.words.every((word) => CUE_WORDS.has(word)));
  const content = cue.filter((isCue) => !isCue).length;
  const small = docs.length < SMALL_BRAIN && content > 0;
  return {
    floor: small ? SMALL_BRAIN_SHARE : floor,
    of: (vector) => {
      const weight = units.map((unit) => Math.max(0, ...unit.features.filter(({ term }) => vector.tf.has(term)).map((feature) => feature.weight)));
      const matched = weight.filter((value, index) => value && !cue[index]).length;
      if (small) return matched / content;
      if (!total) return 0;
      return weight.reduce((sum, value, index) => sum + (cue[index] && !matched ? 0 : value * unitIdf[index]), 0) / total;
    }
  };
}
var NAMED_SCORE = 1e6;
function rankNotes(query, notes, now = /* @__PURE__ */ new Date(), limit = 10, options = {}) {
  const reference = searchReference(query);
  if (!reference) return [];
  const units = queryUnits(reference, options.similarity);
  const key = reference.toLocaleLowerCase("en");
  const named = (note) => [note.meta.id, note.meta.legacy_id, ...Array.isArray(note.meta.aliases) ? note.meta.aliases : []].some((name) => typeof name === "string" && name.toLocaleLowerCase("en") === key);
  const docs = [];
  for (const note of notes) {
    try {
      const isNamed = named(note);
      if (options.includeHistory || isOperationalNote(note) || isNamed) docs.push({ note, vector: docVector(note), named: isNamed });
    } catch {
    }
  }
  let scored = bm25Scores(units, docs);
  const hitsOf = (rows) => rows.filter((row) => row.matched.length || row.doc.named);
  const lexical = hitsOf(scored);
  const top = Math.max(0, ...lexical.map((row) => row.bm25));
  if ((lexical.length < limit || top < WEAK_SCORE) && addFuzzyFeatures(units, docs)) scored = bm25Scores(units, docs);
  const kinds = askedKinds(reference);
  const ranked = hitsOf(scored).map(({ doc: { note, named: isNamed }, bm25, coverage, titleCoverage, matched }) => {
    const w = learnedWeight(note.meta.usage, now, void 0, note.meta.created);
    if (isNamed) return { note, score: NAMED_SCORE, why: `Named by id or alias "${query.trim()}"; learned weight ${w.toFixed(2)}.`, reason: { named: query.trim(), weight: w } };
    const shape = options.similarity ? 1 : Math.pow(coverage, COVERAGE_EXPONENT) * (1 + TITLE_COVERAGE_BOOST * titleCoverage) * (kinds.has(note.meta.kind ?? "") ? 1 + KIND_BOOST : 1) * (note.meta.tier === "episodic" ? EPISODE_WEIGHT : 1);
    return { note, score: bm25 * shape * (0.5 + w), why: `Matched ${matched.join(", ")}; learned weight ${w.toFixed(2)}.`, reason: { matched, weight: w } };
  });
  let ordered = ranked.sort((a, b) => b.score - a.score || a.note.meta.id.localeCompare(b.note.meta.id));
  if ((options.minAnswerCoverage ?? 0) > 0 && ordered.length && !ordered.some((hit) => hit.score >= NAMED_SCORE)) {
    const coverage = answerCoverage(units, docs, options.minAnswerCoverage);
    if (coverage.of(docVector(ordered[0].note)) < coverage.floor) return [];
    ordered = ordered.filter((hit) => coverage.of(docVector(hit.note)) >= coverage.floor / 2);
  }
  return ordered.slice(0, Math.max(0, options.depth ?? limit)).map((hit) => {
    if (options.includePassages === false) return hit;
    return withPassage(hit, passageFor(hit.note.body, units, 480));
  });
}
function withPassage(hit, passage) {
  if (!passage) return hit;
  return { ...hit, why: `${hit.why} Passage: ${JSON.stringify(passage)}`, ...hit.reason ? { reason: { ...hit.reason, passage } } : {} };
}
var RRF_K = 60;
var MAX_QUERY_VARIANTS = 4;
function queryVariants(queries) {
  const seen = /* @__PURE__ */ new Set();
  const variants = [];
  for (const raw of queries) {
    const query = typeof raw === "string" ? raw.trim() : "";
    const key = query.toLocaleLowerCase("en");
    if (!query || seen.has(key)) continue;
    seen.add(key);
    variants.push(query);
    if (variants.length === MAX_QUERY_VARIANTS) break;
  }
  return variants;
}
function fuseRankings(rankings) {
  const fused = /* @__PURE__ */ new Map();
  rankings.forEach((ranking, variant) => ranking.forEach((hit, index) => {
    const rank = index + 1;
    const named = hit.score >= NAMED_SCORE;
    const entry = fused.get(hit.note);
    if (!entry) {
      fused.set(hit.note, { hit, rrf: 1 / (RRF_K + rank), best: hit.score, variant, named, rank });
      return;
    }
    entry.rrf += 1 / (RRF_K + rank);
    entry.best = Math.max(entry.best, hit.score);
    entry.named ||= named;
    if (rank < entry.rank || rank === entry.rank && hit.score > entry.hit.score) Object.assign(entry, { hit, variant, rank });
  }));
  return [...fused.values()].sort((a, b) => Number(b.named) - Number(a.named) || b.rrf - a.rrf || b.best - a.best || a.hit.note.meta.id.localeCompare(b.hit.note.meta.id)).map(({ hit, rrf, best, variant, named }) => ({ hit, rrf, best, variant, named }));
}
function rankQueries(queries, notes, now = /* @__PURE__ */ new Date(), limit = 10, options = {}) {
  const variants = queryVariants(queries);
  if (variants.length <= 1) return rankNotes(variants[0] ?? "", notes, now, limit, options);
  const rankings = variants.map((query) => rankNotes(query, notes, now, limit, { ...options, includePassages: false, depth: notes.length }));
  return fuseRankings(rankings).slice(0, Math.max(0, limit)).map(({ hit, rrf, named, variant }) => {
    const score = named ? NAMED_SCORE : rrf;
    if (options.includePassages === false) return { ...hit, score };
    return withPassage({ ...hit, score }, relevantPassage(hit.note.body, variants[variant]));
  });
}

export {
  resolveReference,
  ANSWER_COVERAGE_FLOOR,
  isOperationalNote,
  relevantPassage,
  rankNotes,
  rankQueries
};
//# sourceMappingURL=chunk-VSMWTML3.js.map