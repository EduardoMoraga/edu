---
name: edu-review
description: "Get an independent, cross-vendor review of substantial changes or an explicitly requested review through Edu. Triggers: 'review this', 'second opinion', 'is this ready', 'cross review', before a substantial commit or PR; 'revisa esto', 'segunda opinión', 'está listo', 'revisión cruzada', antes de un commit o PR sustancial."
---

# Edu review

## When

- Before calling substantial changes done, committing, or opening a PR, or when the user asks for a second opinion. Verify small understood changes locally.

## Steps

1. Confirm there is a diff (`git status`/`git diff`) or plan/spec file; if clean, ask which base ref to compare (e.g. `main`).
2. Call `edu_crew_review` with `base` (default: working tree vs `HEAD`) or `plan` (file path). Pass `reviewers`/`clis` only if asked. Runs two independent read-only reviewers (other vendors first).
3. `edu_crew_review` returns findings directly: read `summary`, then `findings` (ranked by reviewer agreement, highest severity), `panel` (per-reviewer errors/raw text), and `note`.
4. Verify every finding against the code before acting — multi-reviewer agreement is stronger evidence, not proof. Fix confirmed issues or explain why not applicable.

## Show the user

- Reviewers that ran/failed, findings with agreement (`2/2 codex+claude`), severity, `file:line`, verification status, `note`, changes made, and open items.

## Failure handling

- Missing `edu_crew_review`: run `edu setup` and restart.
- Only one reviewer ran: it still counts, but report it as weaker evidence than a panel and say if it was your own vendor.
- All reviewers failed: report each error; do not retry in a loop. No read-only CLI installed: suggest installing claude, codex, or pi.
