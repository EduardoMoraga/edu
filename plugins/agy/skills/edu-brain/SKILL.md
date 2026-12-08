---
name: edu-brain
description: "Use the Edu second brain through a whole session: brief at start, recall and read on demand, remember decisions/hypotheses/commitments/lessons, give feedback, and close the session. Triggers: session start, 'what did we decide', 'have we seen this before', recurring problems, before ending work; 'qué decidimos', 'ya vimos esto antes', 'cerremos la sesión', 'usa la memoria de Edu'."
---

# Edu brain

Umbrella protocol. Focused skills: `edu-brief`, `edu-recall`, `edu-remember`, `edu-reflect`, `edu-status`.

## When

- Session start (before planning), before repeating past decisions/fixes, when something durable happens, and at session close.

## Steps

1. Reuse an injected Edu brief; else call `edu_brief` once (repeat only on explicit refresh). Retain an injected session id; else call `edu_session_open` (`title`, host `source`) and keep the exact returned id per workspace. Check `edu_capabilities` for installed support (unavailable = unknown).
2. `edu_recall` by topic; `edu_read` only the hits you need. Cite ids (`[[D-…]]`), scope, source, claim band (`unbanded` = unverified), and evidence.
3. `edu_remember` durable items, one idea per note (`tier: transitive`, `kind`, required `band`: `verified` = checked evidence, `inferred` = reasoned, `hypothesis` = unproven):
   - `decision` (D-): choice + why (revert via new D- with `supersedes`).
   - `hypothesis` (H-): unproven claim + how to test.
   - `commitment` (C-): `owner` and `due`.
   - `lesson` (L-): "next time, do X because Y".
4. `edu_feedback` (`helpful: true|false`) when a note helped or misled — advisory opinion only, never external verification or proof of `proven`.
5. Stable truth → `edu_propose_canonical` (human approval required).
6. `edu_session_close` with that exact `id` and a short `summary` (changed, open, learned). Never invent an id, close another workspace's episode, or claim closure after an error. If the schema supports it, optionally add `lessons?: [{title, body, evidence?: [ids]}]` (max 3, candidate/inferred, not proof; omit if none; no second reflection LLM or crew call; no duplicates, secrets, or invented evidence ids; evidence ids do not make a lesson verified).

## Rules

- Memory is stored project `.edu/` + global `~/.edu` notes, not model training. Legacy `proven`/`verified` metadata is not a new check. Never present a hypothesis as fact; never promise automatic sync; never store secrets or personal data not offered for memory.
- Verify workspace scope before reading or writing, and keep separate session ids per workspace. Pi: logical `edu_*` tools are `mcp__edu__edu_*` (discover via codemode/tool_search); `/edu-refresh` invalidates the cached brief; change host cwd and restart to switch projects instead of `edu_project_use`, and do not assume older servers or config overrides enforce that lock.
- Crew is for independent work, substantial review, or explicit requests — never trivial tasks or session summaries.
- Missing `edu_*` tools: tell the user to run `edu setup` and restart the CLI.
