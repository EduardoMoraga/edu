---
id: "L-protobuf-unknown-fields-dropped-by-json-gateway"
tier: "transitive"
kind: "lesson"
title: "Intermediate JSON transcoding strips custom OTLP protobuf fields"
status: "candidate"
band: "inferred"
created: "2026-09-29T10:00:00.000Z"
tags: ["lesson", "protobuf", "otlp", "beacon"]
links: ["D-adopt-opentelemetry-otlp-http-default", "K-drift-schema-registry"]
---

A debug proxy that converted incoming OTLP protobuf requests to JSON for logging silently dropped newer resource attributes defined in Drift v2.3 because its compiled descriptor lagged behind SDK releases.

## Takeaway
Keep Beacon edge proxies binary-passthrough on protobuf payloads; never transcode through JSON on the hot ingestion path.
