# Portable E2E tests

Run `npm run build && npm run test:e2e` on Node 22 with Git and npm available.
The install test downloads runtime dependencies from npm. It extracts the desktop
bundle with unzip on Linux/macOS and Windows' built-in tar.exe on Windows.

Each case uses temporary homes, host configs and working directories. The default
run uses loopback HTTP and a local bare repository. The separate Vitest config
enables these tests and prints a JSON host matrix. The unit project skips them.

## Opt-in checks

- Set `EDU_E2E_HOSTS=claude,codex,agy,grok` or a comma-separated subset.
  Each installed CLI registers a read-only server. Claude checks connection health
  and Grok lists tools. Codex and agy report the enabled registration. The SDK
  calls `edu_brief` at each registered URL. No model prompts or logins are needed.
- Set `EDU_E2E_GIT_REMOTE` to an **empty disposable bare repository** for a
  second round-trip. Both clones run locally. The remote can be on another
  machine. The test pushes a random `edu-e2e-*` branch and deletes it during
  teardown. The server must permit both operations. Use an absolute path or
  file URL under the system temp directory, credential-free HTTPS, or
  `ssh://user@host/absolute/path.git`. SSH uses the agent via `SSH_AUTH_SOCK`
  and a trusted known_hosts entry supplied as text in `EDU_E2E_GIT_KNOWN_HOSTS`.
  It does not load user SSH configs or keys from disk.
