---
name: edu-run
description: "Hand a goal to Edu's orchestrator: Edu writes a spec with requirements and checks using your playbook, you approve it, the team builds, and Edu verifies. Triggers: 'run with edu', 'orchestrate this', 'have the team build', 'let edu handle it', 'edu run'; 'orquesta', 'orquesta esto', 'haz que el equipo', 'que el equipo construya', 'que edu lo haga', 'corre con edu'."
---

# Edu run

## When

- Multi-step/multi-role goals needing a playbook spec and Edu verification. For a single delegated task, use `edu-crew`.

## Steps

1. Call `edu_orchestrate` with verbatim `goal` (plus `playbook` or `mode: solo|crew` only if asked). MCP never auto-approves; only a person runs `edu run --detach --yes` in a terminal.
2. Show job id, **spec path**, requirements (`R1`…), checks, and `edu watch`.
3. Ask the user to approve the spec and **STOP**. Never approve on their behalf.
   - Approved: `edu_crew_approve(jobId, requestId, approve: true)` (`requestId` from `edu_orchestrate` or `edu_crew_status`; recorded as host LLM; planner-invented checks still need human approval via `edu crew approve` or Edu Deck).
   - Rejected: `edu_crew_approve(..., approve: false)`; ask what to adjust and offer a new run.
4. Poll `edu_crew_status(jobId)` until `done`, `failed`, or `cancelled`, doing useful work between polls (no tight loops). Handle any further `awaiting-approval` via step 3; call `edu_crew_cancel` if the user asks to stop.
5. Fetch final report with `edu_crew_result(jobId)`.

## Show the user

- Outcome label, verification summary (each check pass/fail; unchecked work is `inferred`/`hypothesis`), files changed, open items, spec path, and failure attribution if failed.

## Failure handling

- Missing `edu_orchestrate`: run `edu setup` (update Edu if `< 0.3`) and restart.
- No spec path: report tool output and suggest `edu run "<goal>"` in a terminal.
- Failed job: show last output and attribution; ask to retry, adjust spec, or take over.
