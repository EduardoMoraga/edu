# Opt in to quality hooks

Enable Edu's two quality hooks per trusted project. The standard Edu plugins leave both hooks off.

1. Run the command for your host and copy the JSON into the project file shown below.
   If the file already exists, append the handlers under the matching events in Claude Code or Codex.
   In Antigravity, add the `edu-quality` group alongside existing groups.

   | Host | Command | Project file |
   | --- | --- | --- |
   | Claude Code | `edu hook quality-profile claude` | `.claude/settings.local.json` |
   | Codex | `edu hook quality-profile codex` | `.codex/hooks.json` |
   | Antigravity | `edu hook quality-profile agy` | `.agents/hooks.json` |

2. Start a new session with `edu` on PATH. In Codex, review and trust the two entries in `/hooks`.
   The same JSON is shipped as `quality-hooks.opt-in.json` in each plugin directory.

## What runs

- **Stop.** Edu runs up to two npm scripts from the nearest applicable `package.json` in the
  checkout. It picks the first available formatter from `format:check`, `format`, `fmt` and
  the first type check from `typecheck`, `type-check`, `type:check`, `check:types`.
  It allows seven seconds per script, reports failures without holding the session open, and skips
  projects without matching scripts. In a Git checkout it runs only when tracked or untracked files
  changed since its last check in the session, or differ from the last commit at the session's first
  stop, so a turn that edits nothing costs no script run. Outside Git it runs at every stop. In Antigravity, it also skips canceled or errored runs and
  sends script failures to the hook's stderr. When a project provides only a formatter that edits
  files, enable the profile only if you want those edits to run automatically in that checkout.
- **Before a shell tool call.** Edu blocks recognizable recursive deletes of a filesystem root,
  your home directory, a Git checkout root, their parent directories, or Git metadata. It covers common
  `rm -rf`, PowerShell `Remove-Item -Recurse -Force`, and cmd `del /s /q` forms.
  Scoped cleanup such as `rm -rf ./dist` is allowed. The guard only recognizes direct commands
  and common literal paths. Keep host permissions for scripts, dynamic shell expressions and other
  tool calls.

Remove the two handlers, or the `edu-quality` group in Antigravity, to turn the profile off.

[Claude Code hooks](https://code.claude.com/docs/en/hooks) ·
[Codex hooks](https://learn.chatgpt.com/docs/hooks) ·
[Antigravity hooks](https://antigravity.google/docs/hooks/)
