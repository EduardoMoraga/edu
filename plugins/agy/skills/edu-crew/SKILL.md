---
name: edu-crew
description: "Delegate a task to another coding CLI (Claude Code, Codex, Pi, OpenCode, Antigravity) through Edu, wait for it, and summarize the result. Triggers: 'ask codex to', 'have claude do', 'delegate this', 'run this in parallel', 'crew'; 'pídele a codex que', 'que claude haga', 'delega esto', 'en paralelo', 'manda esto al equipo'."
---

# Edu crew

## When

- User names another CLI (`codex: write tests for src/auth`) or work is independent and benefits from a fresh context/vendor.
- Do not auto-spawn for trivial tasks or session summaries; keep small understood work local.

## Steps

1. Parse `<cli>: <task>` (`claude`, `codex`, `pi`, `opencode`, `agy`). If unnamed, pick a different vendor and state which.
2. Call `edu_crew_dispatch` with `cli`, self-contained `task` (goal, files, checks), `mode` (`pane` for herdr, else `headless`), and `autonomy` (`readonly` for claude/codex/pi research/review; `auto` for headless edits since `ask` cannot write headless). Default timeout is 60 min; pass `timeoutMinutes` (1–1440) if longer.
3. Share job id and how to watch (`edu watch` or herdr pane).
4. Poll `edu_crew_status(jobId)` until `done`, `failed`, or `cancelled` (no tight loops); fetch `edu_crew_result(jobId, waitSeconds)`. When the user asks to stop a job, call `edu_crew_cancel(jobId)` (loses unfinished work).

Workers run read-only on Edu tools (no approvals, sub-dispatches, or memory writes): include full context in `task` and record lessons yourself.

## Show the user

- Job id, CLI, status, elapsed time, tokens/cost; short summary of files touched and checks run (`inferred` if unverified).
- Suggest `edu-review` for substantial changes or a requested second opinion.

## Failure handling

- Missing `edu_crew_*`: run `edu setup` (update Edu if `< 0.2`) and restart.
- Target CLI unavailable/logged out: report error, offer another CLI.
- Job failed/timed out: show last output; ask to retry (with higher `timeoutMinutes` if timed out) or take over.
- `autonomy: "full"` blocked: requires a human to raise `crew.maxAutonomy` in global config; do not retry `full`.
