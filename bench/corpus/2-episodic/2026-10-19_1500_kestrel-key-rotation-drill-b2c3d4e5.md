---
id: "2026-10-19-kestrel-key-rotation-drill-b2c3d4e5"
tier: "episodic"
kind: "session"
title: "Kestrel Emergency Key Rotation Game-Day Drill"
status: "closed"
band: "verified"
created: "2026-10-19T15:00:00.000Z"
tags: ["session", "game-day", "kestrel", "jwks", "security"]
links: ["K-kestrel-auth-gateway", "L-postmortem-2026-10-kestrel-jwks-cache-expiry"]
---

Simulated a compromised Ed25519 signing key in staging following the October JWKS postmortem.

- Published new key in `/.well-known/jwks.json`, switched Kestrel active signer, and revoked the old `kid` after 15 minutes.
- Harbor, Cinder, and Loom all detected the unknown `kid` and refreshed JWKS automatically within 1.8 seconds; zero 401 errors observed.
- Next drill scheduled for January 2027.
