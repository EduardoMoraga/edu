---
name: edu-remember
description: "Save something durable to the Edu second brain: a decision, hypothesis, commitment or lesson, or propose a canonical truth. Triggers: 'remember this', 'note that we decided', 'save this lesson', 'I promise to', 'remind me'; 'recuerda esto', 'anota que decidimos', 'guarda esta lección', 'me comprometo a', 'apúntalo', 'anótalo', 'anota esto', 'anota que usamos'."
---

# Edu remember

## When

- A decision, hypothesis, commitment, or reusable lesson emerges, or the user asks Edu to remember something.

## Steps

1. Pick `kind`: `decision` (D-: choice + why), `hypothesis` (H-: claim + how to test), `commitment` (C-: what, `owner`, `due` YYYY-MM-DD), `lesson` (L-: "next time, do X because Y").
2. Call `edu_remember` with `tier: "transitive"`, `kind`, short `title`, one-paragraph `body`, required `band` (`verified` = checked directly, `inferred` = reasoned, `hypothesis` = unproven/default), and optional `tags`. Pass `session` only with your given Edu session id.
3. Stable truths (standards, preferences, domain facts) use `edu_propose_canonical` (accepted only by the human via `edu proposals accept <id>`).

## Show the user

- One line per note: id, kind, title, band (plus `edu proposals accept <id>` for canonical proposals).

## Rules & failures

- One idea per note. Never store secrets or unoffered personal data. Revert decisions with a new `supersedes` decision, never an edit.
- Missing `edu_*` tools: run `edu setup` and restart. Invalid arguments: fix the named field and retry once.
