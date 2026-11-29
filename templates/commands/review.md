---
description: "Edu review: independent read-only review of the current diff or a plan by several CLIs"
argument-hint: "[base ref, e.g. main | plan file] [cli ...]"
---

Follow the `edu-review` skill. Arguments: $ARGUMENTS

Review substantial changes or an explicit user request; do not auto-spawn reviews
for every trivial task. Findings are advisory until independently checked.

1. Confirm there is something to review (`git status`, `git diff`, or a plan file named in
   the arguments). If the tree is clean, use the base ref from the arguments or ask for one.
2. Call `edu_crew_review` with `base` (or `plan` for a plan or spec file) and, only if CLIs
   were named, `clis`. Edu runs two independent read-only reviewers at once, other vendors
   first, and merges their findings with the reviewers who raised each.
3. Verify each finding against the code. Report findings with their agreement (for example
   `2/2 codex+claude`), severity and file:line, which ones you confirmed, and what you
   changed. If only one reviewer ran, say its evidence is weaker.

If `edu_crew_review` is missing, tell the user to run `edu setup` and restart this CLI.
