# Changelog

All notable changes to Edu (`edu-agent`) are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Entries before 6.0 are short summaries of the release
commits and of each version's README.

## [8.0.1] - 2026-12-26

### Fixed

- **One Edu MCP server in Claude Code and Antigravity.** `edu setup` and plugin installs could leave
  Edu registered twice, once by the plugin's own MCP declaration and once in the host's user-level
  MCP config. Setup now reconciles both: when the user-level config already registers `edu`, the
  plugin declaration is moved aside into `<brain>/backups/plugin-mcp-dedupe/`, and the user-level
  registration stays with its profile pin. When there is no user-level registration, the plugin
  declaration is the one Edu server; it is restored if an earlier run moved it aside, and pinned
  with `--home` and `--profile` when the bound profile is not the default personal home. A Windows
  upgrade no longer fails when the Claude plugin MCP file was moved aside. (#57)

## [8.0.0] - 2026-12-25

Edu v8: one portable brain for every agent and every machine. The same Markdown vault is served
over local stdio or remote Streamable HTTP, packaged for one-click desktop installs, and kept
separate per profile.

### Added

- **Portable MCP over Streamable HTTP.** `edu mcp --http` serves the brain remotely with
  fail-closed defaults: loopback bind, read-only unless `--readwrite`, Bearer token required off
  loopback, strict Host/Origin checks, and one exact `--cors-origin` (never `*`). `--remote <host>`
  is a one-flag preset for a private Tailscale address. (#46, #52)
- **Built-in OAuth 2.1 authorization server.** `edu mcp --http --oauth` lets Claude mobile, Claude
  web and other remote MCP connectors authorize without a shared static token. Grants are scoped,
  revocable and persisted so a revoked grant stays revoked across restarts. (#50)
- **Desktop bundle.** `npm run build:mcpb` builds `dist/edu.mcpb` for Claude Desktop, and
  `edu doctor` checks portable MCP readiness. (#45)
- **Answer-coverage floor for recall.** When the best candidate covers too little of the question,
  recall returns no notes instead of unrelated ones. On the held-out off-topic set it rejects
  90.0% of queries. (#46)
- **Reproducible benchmark.** `bench/run.ts` records cold start, recall quality, latency and brief
  compression on a fixed synthetic brain, with the report in `docs/BENCHMARK.md`. (#49)
- **Migration guide.** `docs/MIGRATION-7-to-8.md` covers the upgrade from 7.1.0, including backups
  and explicit `--home` and `--profile` for Codex. (#44)

### Changed

- **Bilingual showcase README.** English and Spanish READMEs with a hero banner, a live demo GIF,
  a 67-second tour video, Mermaid flow diagrams, a 60-second quickstart and a comparison table. (#54)
- **Security hardening.** Guidance and instruction files are read only when they are regular files
  inside the brain; symlinks, directories and FIFOs are refused, and tier scans stay inside the
  brain. (#51)
- **Simpler MCP CLI.** Grouped help, the `--remote` preset, and removal of dead CLI code. (#52)

### Fixed

- **Tests stay isolated.** Vitest runs use throwaway homes and never touch the real `~/.claude`,
  `~/.codex` or other host configuration. (#48)
- **End-to-end coverage.** Portable installs, MCP hosts, concurrent writes and Git sync are
  exercised on macOS, Linux and Windows with synthetic brains. (#47)

## [7.1.0] - 2026-12-08

More capable, lighter and faster: three skills and an opt-in quality profile adapted from ECC
(Everything Claude Code, MIT), plus a smaller package and a leaner session start.

### Added

- **`edu-tdd` skill.** Red, green, refactor with test evidence, adapted from ECC's `tdd-workflow`
  at under a tenth of its size.
- **`edu-security-review` skill.** A defensive, change-scoped security review, adapted from ECC's
  `security-review`.
- **`edu-security-scan` skill.** A read-only audit of agent configuration (Claude Code, Codex, Pi,
  OpenCode, Antigravity and `.edu/`) for exposed secrets, risky permissions and hook injection,
  adapted from ECC's `security-scan`. Secrets are always redacted.
- **Opt-in quality hooks.** `edu hook quality-profile <host>` prints project settings for Claude
  Code, Codex and Antigravity. They add a Stop hook that runs the project's format check (or
  formatter) and typecheck scripts (seven seconds each, never blocks the turn) only when the Git
  checkout changed since its last check, and a guard that denies recursive deletes of a filesystem
  root, home, the checkout root, their parent directories or `.git` on POSIX, PowerShell, cmd and
  MSYS. The guard is a best-effort safety net, not a sandbox: it reads literal commands, including
  common wrappers, conditionals, subshells and `cd`, but not scripts, other deletion tools or paths
  built at run time. Off by default: the standard plugin hook files are unchanged. See
  `docs/guides/quality-hooks.md` for its known limits.
- **`scripts/footprint.mjs`.** Measures package size, plugin sizes, hooks, skills and the bytes
  injected at session start.

### Changed

- **Lighter package.** The npm tarball is about 4% smaller compressed and 11% smaller unpacked:
  build-only template sources no longer ship, and repeated skill prose was removed.
- **Leaner session start.** The injected core is about 7% smaller, and CLI subcommands load lazily,
  so hooks and quick commands start fewer modules.

### Not adopted from ECC

- ECC's memory, continuous learning and session-start context loading. Edu's brain keeps owning
  memory, with bands, layers and owner approval.

## [7.0.0] - 2026-11-29

One shared brain for every coding agent: a profile binds home, brain and remote to one session, and every agent writes through the same harness.

### Highlights

- **Profiles and isolation.** A session binds home, brain and remote to one profile. `edu join`
  attaches a profile to its vault. Sync isolates each profile's scheduler and push. `edu doctor`
  reports brain copies and profile isolation. The project walk stops at another home's `.edu`.
- **Presence and fair writes.** Per-profile presence, a turn lock for brain writes, and a journal
  per agent.
- **A brief that fits.** A configurable token budget with ranked selection. The default is 2400
  tokens and lists at least five decisions and five lessons.
- **Spanish routing.** `edu route` sends Spanish tasks through the bilingual lexicon, and routes a
  task to the right playbook or skill.
- **Agent identity.** Edu names the writing agent from observed evidence, not a guess from
  `CURSOR_AGENT`.
- **Review panel.** `edu crew review` runs two or more independent reviewers in parallel and
  merges their findings.
- **CLI doors.** Personal and Cheil CLI templates for hosts without MCP.
- **Recorded corrections.** `edu doctor` can run a recorded correction as a check.

### Fixed

- Windows CI timing flakes in the crew timeout fake, the sync fixture and detached-worker cleanup.
- A flaky crew test that did not wait until a refused decision file was gone.

## [6.0.0] - 2026-11-16

Upgrading from 5.x? Read [Upgrade to Edu 6.0](docs/guides/upgrade-6.0.md) first.

### Highlights

- **Edu Deck for Claude Code.** A side pane with a live tree of the session's agents and a control
  for each, plus Edu's brain, crew jobs and this session's note. Crew runs waiting for approval get
  Approve and Reject buttons pinned to the gate you saw. [Guide](docs/guides/claude-code-deck.md)
- **Safer by default.** Verified updates, approvals bound to one gate, an autonomy ceiling for MCP
  callers, an allowlisted environment for agent CLIs, and planner-proposed checks that need a
  person.
- **Memory you can trust.** Creating a note never overwrites one, broken notes are quarantined
  instead of breaking recall, every transitive note states its claim band, and search covers every
  script.
- **Sync keeps both sides.** A real conflict publishes your version beside upstream's instead of
  hiding it on a branch, and `edu sync --install --replace-legacy` retires a hand-made scheduler.
- **Reliable crews.** Per-job timeouts, `edu crew cancel`, liveness checks, whole-process-tree
  kills on every platform, and CLI failures reported as failures.

### Breaking changes

Each item links to its migration step in the [upgrade guide](docs/guides/upgrade-6.0.md).

- **Updates and installs are verified.** `edu update`, `install.sh` and `install.ps1` install only
  packages that match the release's `SHA256SUMS`, downloaded from
  `https://github.com/EduardoMoraga/edu/releases/download/<tag>/`. Releases older than 6.0 have no
  `SHA256SUMS`. *Migration:* add `--allow-unverified` (installers: `EDU_ALLOW_UNVERIFIED=1`) to
  install one. [Details](docs/guides/upgrade-6.0.md#verified-updates)
- **Claim bands are required.** MCP `edu_remember` rejects a transitive note without `band`.
  *Migration:* pass `verified`, `inferred` or `hypothesis`; `edu brain remember` defaults to
  `hypothesis`. [Details](docs/guides/upgrade-6.0.md#claim-bands-are-required)
- **Approvals name their gate.** MCP `edu_crew_approve` requires `requestId`; `edu_orchestrate` no
  longer accepts `autoApprove`; decision files from before 6.0 are ignored. *Migration:* read the
  `requestId` from `edu_orchestrate` or `edu_crew_status`; decide pending 5.x approvals before
  upgrading. [Details](docs/guides/upgrade-6.0.md#approvals-name-their-gate)
- **MCP `autonomy: "full"` is refused** until a person raises `crew.maxAutonomy` (default `auto`)
  in the global config. *Migration:* set it in `~/.edu/config.json`, or dispatch from a terminal.
  [Details](docs/guides/upgrade-6.0.md#crew-settings-live-in-the-global-config)
- **Agent CLIs get an allowlisted environment.** Variables such as `GITHUB_TOKEN` or
  `SSH_AUTH_SOCK` no longer reach them. *Migration:* list them in `crew.env.passthrough` in the
  global config. [Details](docs/guides/upgrade-6.0.md#what-agent-clis-receive)
- **Unregistered checks need a person.** `edu run --yes` no longer runs checks the planner proposed
  that are not in `.edu/harness/checks.json`. *Migration:* register them with `edu checks add`, or
  pass `--allow-unregistered-checks`.
  [Details](docs/guides/upgrade-6.0.md#unregistered-checks-need-a-person)
- **MCP never creates a brain.** `edu_project_use` and MCP roots accept only registered workspaces
  and folders that already have `.edu/`. *Migration:* run `edu init` in the folder first.
  [Details](docs/guides/upgrade-6.0.md#mcp-never-creates-a-brain)
- **Headless `ask` no longer writes on Codex and Pi**, and read-only dispatch to OpenCode or agy is
  refused. *Migration:* use `--autonomy auto` for jobs that must edit files; use claude, codex or
  pi for read-only work. [Details](docs/guides/upgrade-6.0.md#autonomy-means-the-same-on-every-cli)
- **Headless crew jobs time out after 60 minutes.** *Migration:* pass `--timeout <minutes>` or set
  `crew.timeoutMinutes` (1 to 1440). [Details](docs/guides/upgrade-6.0.md#crew-jobs-time-out)
- **Pane agents are crew workers.** An agent Edu starts in a herdr pane gets `EDU_CREW_JOB`, like a
  headless one, so its Edu tools only read: it cannot approve gates, dispatch agents or write
  memory. *Migration:* approve and remember from your own session or terminal.
  [Details](docs/guides/upgrade-6.0.md#approvals-name-their-gate)
- **A repository's checks need your acceptance.** Checks committed in `.edu/harness/checks.json` run
  only after `edu checks accept` pins that exact set in your global home; any change un-registers
  it. *Migration:* run `edu checks accept` once per workspace you trust.
  [Details](docs/guides/upgrade-6.0.md)
- **Detached runs always stop at the spec gate** (`edu run --detach`, `edu_orchestrate`) unless the
  global config sets `approvals: auto`; a project's `approvals` can only be stricter.
  `edu crew dispatch` from a terminal is capped by `crew.maxAutonomy` too.
- **Every read-only step needs a CLI that enforces read-only.** Explorer and other read-only steps
  move to claude, codex or pi, or the run stops before approval.
- **Orchestrations and pane jobs time out** (gate waits are limited separately). The timeout
  resolves request → workspace config → global config → 60 minutes.
- **`edu crew dispatch|status|cancel` print for people.** *Migration:* scripts add `--json`.
- **MCP titles are capped at 300 characters, and `due` must be an ISO date.**
- **`npm test` runs only the unit and contract tests.** *Migration (contributors):* run
  `npm run test:perf` or `npm run test:all` for the wall-clock budgets.
  [Details](docs/guides/upgrade-6.0.md#test-scripts-for-contributors)

### Added

- Edu Deck for Claude Code, rebuilt on [Agent Tree](https://github.com/MikeGT4/agent-tree)'s live
  agent tree, with Tree, Edu, Reports, Files, Log, Usage and Help tabs.
- `edu deck --json --session <id>` reports the Edu note a host session opened.
- `edu crew cancel <id>` stops the job's whole process tree (or closes its pane) and marks it
  `cancelled`. MCP: `edu_crew_cancel`.
- `edu crew dispatch --timeout <minutes>` and `crew.timeoutMinutes` (default 60). MCP:
  `timeoutMinutes` on `edu_crew_dispatch`.
- `edu crew approve|reject --request <id> --via cli|deck`.
- `crew.maxAutonomy` and `crew.env.passthrough` in the global config.
- `edu run --allow-unregistered-checks`.
- `edu brain approve --yes` for scripts.
- `edu update --allow-unverified`; `--json` reports `verified`.
- `edu sync --install --replace-legacy [--yes]`; `edu sync --status` lists conflict copies
  (JSON `conflictCopies`) and legacy sync agents.
- `edu help <command>`. Setup, crew and watch commands are grouped in `edu --help`.
- `edu doctor` uses the installer's drift check, names drifted files, checks that `edu` is on
  `PATH`, and finds untracked plugin registrations, a moved or missing package root and corrupt
  records (JSON `problems`).
- `edu install --json` lists the values it kept under `notes`.
- A machine-local parse cache (`.edu-local/notes-cache.json`) for faster cold starts.
- npm scripts `test:perf`, `test:all`, `test:coverage` and `test:deck`, and a coverage ratchet.
- A release workflow that publishes `edu-agent-<version>.tgz`, `edu-agent.tgz` and `SHA256SUMS`
  with build provenance.

### Changed

- Every approval gate has a fresh `requestId`, and each decision records who made it: `cli`,
  `deck` or `host-llm`. A `host-llm` approval does not count as human intervention.
- The lead planner, the reviewer and `review()` run only on a CLI that enforces read-only (claude,
  codex or pi), or stop with a message.
- Pi read-only uses `--tools read,grep,find,ls`. Pi reads its prompt from stdin; OpenCode and herdr
  get `--` before the prompt. Codex, agy and OpenCode put system instructions first and label the
  task.
- In pane mode (herdr), autonomy passes as each CLI's own flags, and a prompt is sent exactly once.
- OpenCode `auto` and `full` pass `--auto`, which approves every permission OpenCode's config does
  not deny, so headless runs no longer stall on a prompt nobody can answer. `ask` keeps OpenCode's
  own config.
- `edu brain remember` without `--band` writes `hypothesis` and says so; old notes without a band
  show as `unbanded`.
- `edu_recall` shows only whole hits that fit the budget, says how many it left out, and records
  use only for the hits it showed.
- Feedback is deduplicated per session, note and verdict; advisory feedback can lower a lesson's
  rank but never retires a proven lesson.
- Search indexes every script (`\p{L}\p{N}`, with bigrams for CJK). Slugs are ASCII and at most 80
  characters, with a short hash when letters were dropped. Token estimates err high.
- `edu uninstall` keeps edits made after install (for example a Claude Code login, permissions, MCP
  servers or Codex trust entries) and removes only Edu's part. It runs as one transaction with
  rollback.
- Drift compares only Edu's own block or keys, so lines outside it, or Codex rewriting
  `config.toml`, are no longer drift.
- Setup never overwrites a `statusLine`, agent or `mcpServers.edu` you set yourself; it says "Kept
  your own …".
- JSON configs keep their indentation and line endings; CRLF files get CRLF blocks. Every parse
  error names the file.
- `CODEX_HOME` and `PI_CODING_AGENT_DIR` are honoured.
- The Pi and OpenCode decks back off while `edu deck --json` fails (pause doubling up to one
  minute); the Claude Code deck waits up to five minutes.
- The package ships without source maps (1.16 MB to 0.50 MB packed). `bench`, `eval` and
  `experiment` load lazily, so `edu --version` no longer loads the MCP SDK.
- Check output is capped at the first 4 K and last 12 K characters per stream.
- `edu watch` shows `awaiting-approval` jobs, and a job's final status wins over its stream.
- CI: read-only token by default, pinned actions, Dependabot, job timeouts, Node 24 and 26 on
  Ubuntu.

### Fixed

- Creating a note no longer overwrites an existing file, including accepted canonical notes: a
  taken path gets `-2`, `-3`.
- One note with invalid frontmatter no longer breaks recall: it is quarantined and reported by
  `edu brain lint` (kind `unreadable`) and the brief. Numeric titles, ids and tags are read as text.
- Maintenance re-reads notes under the lock, so it no longer reverts concurrent edits.
  `rejectCanonical` takes the lock. A never-used note ages from its creation date.
- Control and bidi characters are stripped from titles and NUL bytes from bodies.
- A forged `session` in `edu_remember` is ignored.
- Sync: a real conflict no longer hides local work behind a branch; the local version is published
  beside upstream's as `<name>.conflict-<host>-<sha>.md`. Add/add conflicts are handled the same
  way; counter-only conflicts merge by maximum and newest date.
- Claude `is_error`, Codex `error.message`, OpenCode errors, empty output and exit 0 without a
  final result now count as failures, quoting what the CLI printed. Chat fails a turn that never
  ended.
- A crew worker that died no longer stays `running`; `--resume` accepts a run whose owner process
  is dead. Job updates take a lock, and a finished status never changes.
- Closing the terminal no longer orphans agents: Edu kills their process trees on SIGINT, SIGTERM,
  SIGHUP and exit (`taskkill /t /f` on Windows).
- Codex error messages are kept and OpenCode reasoning tokens are counted.
- Windows: file operations retry on EBUSY/EPERM; concurrent installs wait on
  `~/.edu-install.lock` (up to 120 s); `\\?\UNC\` paths compare correctly.
- Setup works when HOME or a config path goes through a symlink.
- A failed native plugin setup undoes its partial registration; registrations are recorded before
  they run.
- `edu uninstall --purge-brain` removes an empty brain folder instead of failing, and uninstall
  leaves no empty `~/.edu`.
- `scripts/smoke-install.sh` no longer waits on a terminal prompt.
- An approval decision can no longer be lost: it is written atomically and exactly one taker
  claims it (before, a worker could read a half-written decision, discard it and wait forever).
- Upgrading from 5.x works when HOME or `EDU_HOME` goes through a symlink (macOS `/var`).
- `edu crew cancel` says so when it cannot verify the worker (for example `ps` is blocked) and
  prints the exact kill command, instead of claiming the pid was reused.
- `edu init` and `edu doctor` point to `edu setup`; `edu brain lint` and `recall` summaries follow
  the chosen language.

### Security

- Release integrity: updaters accept only `https://github.com/EduardoMoraga/edu/releases/download/<tag>/`,
  verify `SHA256SUMS`, and install the verified local file. A 6.0+ release without `SHA256SUMS` is
  refused.
- Crew workers (`EDU_CREW_JOB`) can never approve crew gates or canonical notes, through MCP, the CLI
  or decision files. The Codex plugin forwards `EDU_CREW_JOB` to Edu's MCP server, so Codex workers
  run in worker mode. Agents in herdr panes get `EDU_CREW_JOB` too, so they run in worker mode.
- Agent CLIs receive an allowlisted environment instead of every secret in the parent's.
- The Claude Code Edu Deck starts `edu` by its argument list only (no `cmd /c` fallback) and passes
  only plain ids. Codex `notify` on Windows runs through Node instead of `cmd /c`, so message text
  cannot inject commands.
- MCP: workspaces and roots cannot create brains, an MCP server closes only sessions it opened or
  that live in its brain, error messages show paths relative to the brain and no session ids,
  and `waitSeconds` is capped at 600.
- Backup folders contain a `.gitignore` with `*`.
- A project config can no longer weaken the global safety policy: detached workers get the job's
  brain in `EDU_CREW_BRAIN` and the parent's policy in `EDU_CREW_POLICY` (with a digest of the job
  record, so an edited queued job is refused), while `EDU_HOME` stays the global home.
- Approval gates and decisions live in the global home (`.edu-local/approvals/`), not in the
  workspace, so a sandboxed worker cannot forge a human approval. `by` is attribution only.
- `edu crew dispatch`, `edu crew cancel` and `edu run --detach` refuse inside a crew worker.
- `edu_session_open` reuses only open sessions of its own brain.
- Past episodes reach the next brief quoted, short and on one line, as data rather than
  instructions.
- On Windows, `edu crew cancel` checks the worker's full command line (CIM) before signalling, so a
  reused pid running another `node.exe` is never killed.
- Residual risk, documented: an unsandboxed agent running as the same user can still act as the
  user.
- hono and `@hono/node-server` updated for npm audit advisories. The remaining esbuild advisory (low
  severity, dev server only) needs tsup 9.

## [5.0.1] - 2026-11-08

### Fixed

- `edu setup` on Windows accepts the extended `\\?\C:\…` marketplace path Codex reports, instead of
  refusing a genuine Edu registration as a manual conflict.

## [5.0.0] - 2026-11-08

Memory that costs less context, finds more, and is safe to share between machines and agents.
[What changed and how it was measured](docs/edu-5.0.md)

### Added

- `edu bench`: retrieval, context-cost and brief-stability benchmarks; `edu bench activation` for a
  live agent.
- Bilingual ES/EN recall: light stemming, a term bridge and a fuzzy fallback.
- Compiled memory: `edu_remember` with `links` and `supersedes`, `0-index/catalog.md`,
  `0-index/log.md`, `edu brain lint` and `edu dream`.
- Safe sharing: hash-guarded writes (`expected_hash`), provenance on every note, secret redaction,
  `edu join` and `edu brain share`.
- `edu sync --install` on Windows (Task Scheduler).

### Changed

- The session brief is cache-stable, and MCP tool definitions are about 30% smaller.
- Recall and injection counts go to a machine-local exposure ledger instead of the notes.
- `edu create` proposes every extracted canonical note for approval.
- `edu setup --yes` configures every detected CLI.

## [4.1.0] - 2026-11-07

### Added

- `edu sync`: one Git sync for every machine. Generated files and counter-only conflicts resolve to
  upstream; a real conflict goes to a `sync-conflict/` branch. `--install` schedules it (systemd or
  launchd); `--status` and `edu doctor` show the last run.

### Fixed

- Current Codex plugins are accepted and the global brain resolves correctly.

## [4.0.0] - 2026-10-29

[What changed and how it was verified](docs/edu-4.0.md)

### Added

- `edu brain tidy`: a reviewable plan for empty sessions, stale hypotheses and broken import links;
  `--apply` runs it with a backup.

### Fixed

- Claude Code (`SessionEnd`) and Pi (`session_shutdown`) close the session note they opened at start.

## [3.0.0-rc.1] - 2026-10-26

Release candidate. [Migration and limits](docs/edu-3.0-migration.md)

- Bounded crew artifacts with paginated MCP retrieval, explicit builder/advisor/reviewer routing,
  run-local execution budgets, fresh-approval goal resume, an optional-integration preflight, and
  Windows reliability fixes.

## [2.1.0] - 2026-10-22

- Usage records keep whether a measurement is complete; reader scheduling respects capabilities.
- Declared skill bundles install with ownership checks and rollback.
- Experiments compare explicitly approved commands on frozen inputs.
- Upgrades from the published 0.10.2 and 2.0.0-rc.1 releases are verified in CI.

## [2.0.0-rc.1] - 2026-10-20

Release candidate.

- Bounded, actionable recall and context budgets; read-only briefs.
- Structured learning consolidation; verified credit kept apart from opinions.
- Session lessons over MCP and a memory-only MCP profile.
- Upgrades back up managed files; shared filesystem operations are serialized across processes.

There is no 1.x release: versions go from 0.10.2 to 2.0.0-rc.1.

## [0.1.0 – 0.10.2] - 2026-10-09 to 2026-10-11

Twenty-three tags in three days built the first public Edu:

- 0.1 to 0.6: the second brain with learned recall and importers, headless adapters for claude,
  codex, pi, opencode and agy, the live TUI, crew dispatch over MCP (headless or herdr panes),
  native plugins with `edu setup`, playbook-driven `edu run`, `edu vault`, `edu doctor --context`
  and `edu detach`, and the first Edu Decks for Claude Code, Pi and OpenCode.
- 0.7.0: self-maintaining memory. 0.8.1 and 0.9.1: Obsidian Bases. 0.9.2: fast maintenance and
  correct imports. 0.9.3: fast session start and Windows-safe writes. 0.9.4: Pi on Windows.
- 0.10.0: faithful Albert import, note lookup by id, alias or title, and `edu brief`. 0.10.1 and
  0.10.2: Windows fixes.

[7.0.0]: https://github.com/EduardoMoraga/edu/compare/v6.0.0...v7.0.0
[6.0.0]: https://github.com/EduardoMoraga/edu/compare/v5.0.1...v6.0.0
[5.0.1]: https://github.com/EduardoMoraga/edu/releases/tag/v5.0.1
[5.0.0]: https://github.com/EduardoMoraga/edu/releases/tag/v5.0.0
[4.1.0]: https://github.com/EduardoMoraga/edu/releases/tag/v4.1.0
[4.0.0]: https://github.com/EduardoMoraga/edu/releases/tag/v4.0.0
[3.0.0-rc.1]: https://github.com/EduardoMoraga/edu/releases/tag/v3.0.0-rc.1
[2.1.0]: https://github.com/EduardoMoraga/edu/releases/tag/v2.1.0
[2.0.0-rc.1]: https://github.com/EduardoMoraga/edu/releases/tag/v2.0.0-rc.1
[0.1.0 – 0.10.2]: https://github.com/EduardoMoraga/edu/compare/v0.1.0...v0.10.2
