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
  stop, so a turn that edits nothing costs no script run. Work committed before the first stop is not
  checked. The last checked state stays in a private per-user temp folder. Outside Git it runs at
  every stop. In Antigravity, it also skips canceled or errored runs and sends script failures to the
  hook's stderr. When a project provides only a formatter that edits
  files, enable the profile only if you want those edits to run automatically in that checkout.
- **Before a shell tool call.** A best-effort safety net, not a sandbox. Edu denies recursive deletes
  it can read in the command text when they target a filesystem root, your home directory, a Git
  checkout root, their parent directories, or Git metadata: `rm -r`, PowerShell `Remove-Item -Recurse`,
  and cmd `rd /s` or `del /s`, with or without force flags. It reads wrappers such as `sudo` or
  `env`, conditionals, subshells and script blocks, `bash -c`, `cmd /c`, `powershell -Command`,
  redirects, here-documents, line continuations, simple globs and `Get-ChildItem | Remove-Item`.
  After `cd`, `pushd` or `Set-Location` followed by `;` or a new line, it checks both folders, since
  the change may have failed. On Windows it reads each command as PowerShell or cmd and as Git Bash.
  Scoped cleanup such as `rm -rf ./dist` or `cd dist && rm -rf *` is allowed.

  Known limits. The guard does not see deletes:
  - inside scripts, aliases, functions, `eval`, `xargs`, `find -delete`, `git clean` or other tools;
  - of paths built at run time: variables other than home and the working directory, command
    substitution, `Resolve-Path`, `env -S` or `-EncodedCommand`;
  - through globs in a parent folder (`/h*/edu`), extended globs, Windows short names (`EDU~1`),
    symbolic links or junctions;
  - in commands nested more than three shells deep or longer than 128 KB.

  Keep host permission rules for anything that must never run.

Remove the two handlers, or the `edu-quality` group in Antigravity, to turn the profile off.

[Claude Code hooks](https://code.claude.com/docs/en/hooks) ·
[Codex hooks](https://learn.chatgpt.com/docs/hooks) ·
[Antigravity hooks](https://antigravity.google/docs/hooks/)
