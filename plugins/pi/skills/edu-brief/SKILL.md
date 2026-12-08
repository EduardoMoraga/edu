---
name: edu-brief
description: "Load the compact Edu session brief: identity, open commitments and hypotheses, recorded lessons, recent sessions. Triggers: start of a session, 'brief me', 'catch me up', 'where were we', 'what do you remember?'; 'ponme al día', 'dónde quedamos', 'qué recuerdas', 'resumen de contexto'."
---

# Edu brief

## When

- Start of a session (before planning), or when asked what Edu remembers / where work stands.

## Steps

1. Reuse an injected brief; call `edu_brief` only if absent or explicitly refreshing (`maxTokens` only on requested resize). In Pi, `/edu-refresh` refreshes the cached brief on the next prompt and tools live under `mcp__edu__edu_*`.
2. Retain an injected Edu session id; else call `edu_session_open(title, source)` and keep its exact returned id per workspace for `edu_session_close(id, summary)`. At close, optionally add `lessons` if the schema supports it (max 3 observed, candidate/inferred, not proof; omit if none; no secrets, duplicates, invented evidence ids, or second reflection LLM or crew call).
3. Check `edu_capabilities` for actual support (unavailable = unknown). Run one `edu_recall` if today's goal needs more detail.

## Show the user

- 2–5 bullets: open commitments (with due dates), open hypotheses, relevant lessons, last session summary.
- Cite note ids (`[[C-…]]`) and claim bands; say "nothing recorded yet" if empty.

## Failure handling

- `edu_brief` unavailable: run `edu brief` (or `edu brief <goal>`) in a shell, then tell the user to run `edu setup` and restart this CLI.
- No brain found: suggest `edu init --global` (or `edu init` for a project brain) and continue without memory.
