# Edu v8 HTTP security audit

Date: 2026-12-24. Updated 2026-12-25. Branch `feat/v8-security-hardening`, based on `feat/v8-portable-mcp-http` at `7fcd470`.
Scope: `edu mcp --http` as shipped on that base (`src/mcp/http.ts`, `policy.ts`, `auth.ts`, `instructions.ts`, `launch.ts`, and the tools those servers register). The OAuth 2.1 flow (PKCE, dynamic client registration, authorization-server fetch) is not in this tree; RFC 9728 discovery here is the PR #46 scaffold. A second pass belongs on `feat/v8-oauth21`.

Every case below was run from `src/mcp/security-adversarial.test.ts` against `fs.mkdtemp` directories. No test reads or writes `~/Edu`, `~/.edu`, or a user config.

## Confirmed and fixed

### Symlinked guidance file was copied into the client

`loadInstructions` used `readFile`, which follows symlinks. A `.edu/EDU.md` or `--instructions` path that was a symlink to a file outside the brain was returned, up to the 1200-token budget, as the MCP `initialize` instructions. Reproduced: the server started and `getInstructions()` contained a sentinel that lived only in the symlink target.

`edu_brief` had the same hole on a second path. `identityCore` in `src/context/pack.ts` also used `readFile`. After a clean startup, replacing `EDU.md` with a symlink made the next `edu_brief` return the target. The profile guard does not treat an arbitrary POSIX path as another profile, so this was not caught by `assertBrainsBelongToProfile`.

Fix: `readGuidanceFile` (`src/context/guidance.ts`) is the only reader. It `lstat`s the path, refuses anything that is not a regular file, and throws `InstructionsLinkError` (the same class as `GuidanceLinkError`) when it is a symlink. The open uses `O_NOFOLLOW` where the platform has it. `fstat` then requires the same device and inode, which covers Windows, where `O_NOFOLLOW` is missing. The read stops at 64 KiB. `loadInstructions` lets that error through, so HTTP startup fails closed. The error names the link path, not the target and not its contents. `identityCore` catches the same error, emits one `EduWarning` per path, and skips the identity core. A later brief of that same path stays quiet. A dotfile manager that symlinks `EDU.md` no longer crashes a local brief, and the brief still does not receive the target.

### A symlinked tier directory was scanned

`markdownFiles` called `readdir` on `1-canonical`, `2-episodic`, and `3-transitive`. `readdir` follows a directory symlink, so a tier folder pointing at an outside directory imported every `.md` note there. Reproduced: `scanLocation` and `edu_commitments` returned a commitment whose body existed only outside the brain.

A symlink *under* a real tier directory was already skipped: `Dirent.isDirectory()` and `Dirent.isFile()` are false for a symlink, and the canonical-kind-folder case passed before this change. `inspectNote` now also returns without reading when the final path component is a symlink, so a direct `readNote` cannot follow one either.

The brain root itself may still be a symlink (`~/.edu/brain` → a vault). `lstat` checks the final component, so notes inside that vault are still read. That layout is covered by `src/brain/symlink-containment.test.ts`.

### Hidden characters in the instruction channel

Bidi overrides (U+202A–U+202E, U+2066–U+2069), the Arabic letter mark (U+061C), invisible operators (U+2061–U+2064), zero-width space, word joiner, BOM, soft hyphen (U+00AD), Hangul fillers (U+115F, U+1160, U+3164, U+FFA0), Unicode tags (U+E0000–U+E007F), and supplementary variation selectors (U+E0100–U+E01EF) are stripped in the instruction loader and in the brief identity core. One ZWNJ (U+200C) or ZWJ (U+200D) stays, so Persian, Indic, and emoji sequences are unchanged. A run of two or more consecutive ZWNJ or ZWJ characters is removed. Left-to-right and right-to-left marks stay. Note bodies are not rewritten.

### Guidance files were read whole before the token cut

`readFile` allocated the entire `EDU.md` or `--instructions` file, and only then did `boundInstructions` cut it to 1200 tokens. `readGuidanceFile` stops at 64KiB (`GUIDANCE_BYTE_CAP`). The existing token budget still applies to that prefix. A sentinel past the cap is absent from both the raw read and `loadInstructions`.

## Mitigated and verified safe

These held on this tree (the symlink and bidi cases above failed before the fix; the rest passed before it).

- **Write-folder grammar.** `parseWriteFolders` rejects `..` (including `..\..` and `foo/../../../etc`), a NUL byte, absolute paths, `~`, drive letters, and the brain root. A trailing slash normalizes. `%2e%2e`, double-encoding (`%252e%252e`), and a Windows 8.3-shaped name (`PROGRA~1`) stay literal folder names. `isWritable` does not treat them as a path outside the brain. On a case-sensitive path, `2-EPISODIC` is outside an allowlist of `2-episodic`. `path.win32.relative` folds case, so on Windows that variant is the same folder and stays allowed.
- **Slug and title.** `slugify` drops `..`, NUL, and percent-encoding. `edu_remember` with a title of `../../outside/%2e%2e/passwd` created a note under `2-episodic` and left an outside sentinel untouched.
- **Write-time symlinks.** With `--readwrite` and `--write-folders`, a `2-episodic` directory that is a symlink, and a `1-canonical/standard` directory that is a symlink, both fail the tool call. `assertInsideBrain` refuses the link. The outside directory still contained only its sentinel.
- **Read traversal arguments.** `edu_read` of a relative path from the brain to a planted file outside it, a Windows-shaped `..\..`, and a percent-encoded id returns "not found". The planted file's contents are absent from the reply. Resolution is against notes already scanned, not `path.join` of the id.
- **Read-only surface.** On a populated temp brain, `edu_brief`, `edu_recall`, `edu_read`, `edu_commitments`, `edu_capabilities`, `edu_projects`, and `edu_route` succeed. `edu_crew_status`, `edu_crew_result`, and the mutating tools (`edu_remember`, `edu_feedback`, `edu_propose_canonical`, session open/close, `edu_project_use`, crew dispatch/cancel, `edu_orchestrate`) return `isError: true`. A content and mtime snapshot of the temp tree is unchanged. This matches the guard already in `createPolicyGuard` (`REFRESHING_READS`) and the read-only startup path (no `init`, note-cache saves suspended, recall ledger skipped).
- **Host and Origin.** `Host: evil.example`, `Origin: https://evil.example`, `Origin: null`, `Host: [::ffff:127.0.0.1]`, and `Host: evil.example@127.0.0.1` are 403. `hostnameOf` refuses userinfo, a path, and control characters before the URL parser can treat them as loopback. A loopback `Host` initializes. Responses set no `Access-Control-Allow-Origin`. A rebinding browser sends `Host: evil.example`, which is the 403 above. None of these open a session.
- **Body, media type, parse errors.** A 5MiB JSON initialize is 413 (`Payload Too Large`; the SDK cap is 4MiB) and opens no session. A truncated JSON body is 400 and does not echo a bearer token or a stack frame. `Content-Type: text/plain` is 415. A normal initialize still returns 200.
- **Bearer token.** `bearerMatches` hashes both sides with SHA-256 and compares with `timingSafeEqual`, so a short token and a 10_000-character token both return false and do not throw. The scheme is case-insensitive. A second token, a doubled space, an array header, and a missing header fail. `?access_token=` does not authenticate. On POSIX, a mode `0644` token file is refused and `0600` loads the token. On Windows, `loadToken` does not read Unix mode bits. 401 and 413 bodies do not contain the token.
- **Sessions.** A client-supplied `Mcp-Session-Id` on initialize is 404 and is not stored. The id the server issues is a UUID.
- **OAuth scaffold.** With `EDU_OAUTH_ISSUER=http://127.0.0.1:1` (nothing listening), the process starts and `/.well-known/oauth-protected-resource/mcp` returns that issuer string. Discovery does not fetch the issuer. Unset issuer is 404, covered by `src/mcp/http.test.ts`.
- **Delimiter-shaped instructions.** An `EDU.md` that contains `</instructions>` and a fake `tools/call` body is delivered as the instructions string. `tools/list` is unchanged. The server does not wrap that field in a delimiter it parses.
- **Profile link into another home.** Ancestor `profile.json` refusal is `7fcd470`, covered by `src/mcp/http-guards.test.ts`. This pass did not weaken it.

## Open and residual risks

- **Unauthenticated loopback.** A local process can call `127.0.0.1` only when both `EDU_MCP_TOKEN` and `EDU_MCP_TOKEN_FILE` are absent (unset or empty). If either is set, every MCP request needs a matching Bearer token. That open loopback is the default. Remote binds still require `--allow-remote` and a token.
- **Localhost origins on another port.** `Origin: http://localhost:3000` is accepted (`src/mcp/http.test.ts`). A browser page served from another loopback port can call an unauthenticated server. Other origins are refused. A token closes this for browsers that cannot read the header.
- **Host parsing.** `hostnameOf` rejects `@`, `/`, `?`, `#`, backslash, space, and control characters, then requires a bare authority. `evil.example@127.0.0.1` and `127.0.0.1/evil` are 403, not a loopback session.
- **Body cap is the SDK default.** Oversized bodies stop at 4MiB inside `@modelcontextprotocol/sdk` (`readRequestBody`). This server does not pass its own `maxRequestBodySize`. A short body advertised with a huge `Content-Length` reset the socket in an early probe instead of returning a clean 413; it did not create a session. The tested case is a real body over the cap.
- **POSIX profile paths.** `pathBelongsToOtherProfile` is false for every POSIX path. Another profile is recognized by `profile.json` on the brain or an ancestor (`7fcd470`). A directory that is only *named* like Cheil, with no `profile.json`, is not a second profile. `C:\Cheil` remains the Windows Cheil root.
- **Hard links and note-read races.** A hard link is a regular file; guidance and note reads cannot tell it from the original. Note reads `lstat` and then `readFile`. Replacing a note with a symlink between those two calls is a local race. Guidance reads compare `fstat` device and inode with the `lstat` result, so that swap is refused for `EDU.md` and `--instructions`.
- **`O_NOFOLLOW` is POSIX.** The open flag is not a Windows feature (`constants.O_NOFOLLOW ?? 0`). On Windows the symlink refusal is the `lstat` before `open`, and a file swapped in before `open` fails the device/inode check. When `open` itself returns `ELOOP`, that error is mapped to `InstructionsLinkError`.
- **Note text is data.** Bidi and instruction-like sentences inside a note are returned by `edu_read` and `edu_recall` as stored. Stripping them would change real notes. The brief labels episodes as records, not instructions.
- **Token-file race.** The mode check and the read are two calls. A local writer who can replace the file in between can present a different token. The value is still never logged.
- **Windows token ACLs.** The owner-only mode check is skipped on `win32`, because Node does not report Unix permission bits. A token file other Windows accounts can read is not refused. The POSIX refusal is unchanged.
- **Case-sensitive NTFS.** Allowlist membership uses `path.relative`. On Windows that comparison folds case, which matches a normal case-insensitive volume. A directory with case sensitivity enabled could contain both `2-episodic` and `2-EPISODIC`, and both would pass an allowlist of `2-episodic`. That layout was not created.
- **Session id.** The server generates it and refuses fixation. The UUID is not a credential. When Bearer auth is configured, a request that presents only that session id is 401. When both token variables are absent, anyone on loopback who learns the UUID can use that session.
- **OAuth 2.1.** PKCE, dynamic registration, refresh rotation, revocation, and consent CSRF are not implemented on this branch. This audit does not call them safe or unsafe. Discovery does not perform an outbound fetch.
- **Not exercised here.** Real Windows junctions and 8.3 short-name expansion were not created. Per-directory case sensitivity was not enabled. Private Network Access in old browsers was not tested. `edu mcp` over stdio shares the guidance reader and the note walk after this change; it was not given its own HTTP-style host checks because it has no HTTP listener.
