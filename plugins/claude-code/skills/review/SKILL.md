---
name: edu-review
description: "Get an independent, cross-vendor review of substantial changes or an explicitly requested review through Edu. Triggers: 'review this', 'second opinion', 'is this ready', 'cross review', before a substantial commit or PR; 'revisa esto', 'segunda opinión', 'está listo', 'revisión cruzada', antes de un commit o PR sustancial."
---

# Edu review

## When

- Review substantial changes before calling them done, committing, or opening a PR.
- Do not auto-spawn for every trivial task; verify small understood changes locally.
- The user asks for a second opinion on the work in progress.

## Steps

1. Check there is something to review: a diff (`git status` / `git diff`) or a plan or spec
   file in the workspace. If the tree is clean, ask which base to compare against (for
   example `main`).
2. Call `edu_crew_review` with `base` (default: the working-tree diff against `HEAD`) or
   with `plan` (a file path) to review a plan. Add `reviewers` (how many) or `clis` (which)
   only if the user asked. Edu runs two independent read-only reviewers at once: other
   vendors first, then your own CLI as a fresh instance.
3. `edu_crew_review` returns findings directly (nothing to poll) as one merged list, built
   without a model. Read `summary` first, then `findings`: each says which `reviewers`
   raised it (its agreement count), its highest severity, and how the others worded it.
   `panel` has each reviewer's own answer, its error if it failed, and its raw text if it
   gave no readable findings. `note` says how much to trust the counts.
4. Verify each finding against the code before acting on it, whatever its count. A finding
   several reviewers raised is stronger evidence, not proof. Fix confirmed issues, or
   explain why a finding does not apply.

## Show the user

- Who reviewed, and any reviewer that failed or answered without readable findings.
- Findings ranked as returned (agreement first), each with its agreement (`2/2 codex+claude`),
  severity, file:line and whether you confirmed it.
- The `note`, when there is one.
- What you changed in response, and what remains open.

## Failure handling

- `edu_crew_review` is missing: tell the user to run `edu setup`, then restart this CLI.
- Only one reviewer ran (one read-only CLI installed, or the others failed): the result still
  counts, but say it is weaker evidence than a panel's. If that reviewer is your own vendor,
  say so too.
- All reviewers failed: report each error; do not retry in a loop.
- No read-only CLI is installed: tell the user to install claude, codex or pi.
