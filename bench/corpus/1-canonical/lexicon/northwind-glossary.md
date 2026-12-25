---
id: "K-northwind-glossary"
tier: "canonical"
kind: "lexicon"
title: "Northwind Telemetry Glossary"
status: "accepted"
band: "verified"
created: "2026-02-16T10:00:00.000Z"
tags: ["glossary", "lexicon", "terminology"]
links: ["K-loom-billing-metering", "K-harbor-query-engine"]
---

Shared internal definitions across engineering and product:

- **Ingestion Unit (IU):** 1 GiB of compressed telemetry payload OR 10,000 active custom metric series per day, whichever is greater.
- **Hot Tier:** NVMe-backed ClickHouse storage serving the latest 14 days of queries.
- **Cold Archive:** Immutable S3 storage holding raw telemetry older than 90 days.
- **Burn Rate:** Rate at which a service consumes its monthly error budget relative to a steady-state baseline (1x = budget exhausted in 30 days).
- **Tenant Shard:** Dedicated ClickHouse and Kafka partition assignment isolating enterprise traffic.
