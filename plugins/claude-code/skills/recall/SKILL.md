---
name: edu-recall
description: "Search the Edu second brain for past decisions, lessons, conventions, people and sessions, then read the relevant notes. Triggers: 'what did we decide about', 'have we seen this before', 'do we have a convention for', 'recall'; 'qué decidimos sobre', 'ya pasó esto antes', 'busca en la memoria', 'recuerda lo de'."
---

# Edu recall

## When

- A question may already have an answer in the brain, or before repeating a fix, design choice, or procedure.

## Steps

1. Call `edu_recall` with a short topic `query` (optional `tiers` like `["transitive"]` or `["canonical"]`; `alt` for bilingual Spanish/English queries). If truncated ("N more hits not shown"), narrow the query or raise `maxTokens`.
2. Open at most 3 relevant hits with `edu_read` by id.
3. If a note clearly helped or misled, call `edu_feedback` (`id`, `helpful: true|false`) once per note. Feedback is advisory opinion, not external evidence; do not label a lesson proven from it.

## Show the user

- Answer first, then sources: id, title, scope, source, and claim band (stored metadata is provenance, not new verification; treat `unbanded` as unverified).
- Separate `verified` facts from `inferred`/`hypothesis` notes. If nothing matched, say so plainly and suggest what to record once it is known.

## Failure handling

- Missing `edu_*` tools: run `edu setup` and restart this CLI.
- "Note not found" from `edu_read`: id is stale; recall again.
