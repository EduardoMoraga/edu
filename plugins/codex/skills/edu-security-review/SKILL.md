---
name: edu-security-review
description: "Review application changes for security risks in auth, APIs, user input, uploads, payments, secrets, and sensitive data. Triggers: 'security review', 'revisión de seguridad'."
---

# Edu security review

## When

- Review a code change that crosses a trust boundary or handles a sensitive operation.
- Check agent configuration with `edu-security-scan` when available.

## Steps

1. Identify the changed entry points, callers, protected data, and trust boundaries.
   Trace untrusted input through validation to storage, output, and privileged operations.
2. Check the controls that apply to those paths:
   - **Identity and access.** Verify sessions or tokens server-side. Enforce role, object,
     and tenant access before sensitive reads and writes. Check row-level policies where
     applicable. For cookie-authenticated writes, verify CSRF protection and cookie settings.
   - **Input and output.** Validate type, length, and allowed values at the boundary. Check
     upload sizes, content types, and storage paths. Parameterize queries and allowlist dynamic
     identifiers. Encode output by context and sanitize rich HTML before rendering.
   - **Secrets and privacy.** Check for hardcoded credentials, unsafe client exposure, and
     sensitive fields in logs or errors. Record locations with values redacted. Recommend
     rotation for exposed credentials.
   - **Abuse and dependencies.** Check rate and resource limits on public or costly operations,
     restrictive CORS where needed, and the lockfile and existing dependency scan.
3. Verify findings against the code and relevant tests. Check that unauthorized requests
   are denied, invalid input is rejected, and sensitive fields stay out of responses.
   Use local fixtures and the project's existing defensive checks.

## Show the user

- For each finding, give severity, file and line, affected path, impact, and a focused fix.
  State what you verified and list controls you could not check.
