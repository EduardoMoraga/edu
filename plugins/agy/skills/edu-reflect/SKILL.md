---
name: edu-reflect
description: "Review recent Edu sessions and runs to propose lessons, hypotheses, skill changes and canonical proposals: read-only, evidence-linked, never applied without human approval. Triggers: 'reflect', 'weekly review', 'what have we learned', repeated mistakes, after a long run; 'reflexiona', 'revisión semanal', 'qué aprendimos', 'estamos repitiendo el mismo error'."
---

# Edu reflect

## When

- User asks to reflect, a review period ends, the same issue recurs across sessions, a run failed or needed a fix round, or a recalled note misled.

## Steps

1. Read recent episodes: `edu_recall` with `tiers: ["episodic"]`, then `edu_read` on relevant ids.
2. Identify evidence-backed patterns: repeated fixes/procedures, notes that helped or misled.
3. Propose items linked to supporting episodes/runs:
   - new **L-** lessons (`candidate`) and **H-** hypotheses (suggestive, unproven);
   - advisory `edu_feedback` on existing lessons (opinion is not externally verified outcome evidence and cannot prove a lesson);
   - skill diffs/new skills for repeated procedures;
   - canonical proposals backed by external evidence (not just `proven` status or agent agreement).
4. Present proposals with claim bands and wait for human approval before writing (`edu_remember`, `edu_propose_canonical`). For a full pass over runs: `edu reflect --since 7d`, then `edu proposals accept <id>`.

## Rules

- Read-only until approved; no evidence, no proposal; fewer stronger items beat many weak ones.
- Match requested JSON schemas exactly. Missing `edu_*` tools: run `edu setup` and restart this CLI.
