# ECC integration in Edu 7.1

Edu 7.1 adapts a small set of engineering workflows from [ECC](https://github.com/affaan-m/ECC). The skills load on demand. The quality hooks require opt-in, and footprint measurements guide changes to the package and startup context.

## Scope and ownership

| Owner | Worktree branch | Deliverable |
| --- | --- | --- |
| Claude | `ecc-claude` | Port TDD and security review as compact, host-neutral Edu skills. |
| Codex | `ecc-codex` | Add an opt-in quality profile with a bounded format/typecheck hook and a guard against clearly destructive commands. Test POSIX and Windows behavior. |
| Antigravity (agy) | `ecc-agy` | Port the agent-config security scan, measure package and startup footprint, and trim overhead where behavior is preserved. |

Integrate the three branches into `feat/ecc-integration`. Use the existing template and plugin build paths for skills. Use Node and TypeScript for hooks so they can run on macOS, Linux, and Windows. Measure package bytes, hook and skill counts, and startup context before and after the trim.

## What stays in ECC

- **Memory, continuous learning, and instincts.** Edu's brain already governs memory through layers, claim bands, and owner approval for canonical changes. A second memory store would split ownership and create competing records.
- **Session-start context loading.** Edu's brief already supplies startup context. A second loader would repeat context and add work to every session.
- **The full hook catalog, shell helpers, and long skill examples.** They would increase maintenance and package size for behavior outside this release. The TDD skill uses the project's runner and coverage policy, and the security review focuses on controls relevant to the change.

ECC attribution and its MIT license are recorded in [Third-party notices](../THIRD_PARTY_NOTICES.md).
