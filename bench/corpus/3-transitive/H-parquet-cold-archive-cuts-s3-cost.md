---
id: "H-parquet-cold-archive-cuts-s3-cost"
tier: "transitive"
kind: "hypothesis"
title: "Zstd Parquet cold archive may reduce S3 storage cost by 60%"
status: "open"
band: "hypothesis"
created: "2026-11-02T10:00:00.000Z"
tags: ["hypothesis", "s3", "parquet", "cost"]
links: ["K-harbor-query-engine"]
---

Cold archive spans older than 90 days are currently written as gzipped NDJSON files in S3.

## Hypothesis
Compacting cold archive partitions into columnar **Zstd-compressed Parquet** files could cut S3 storage bills by ~60% and speed up ad-hoc compliance scans in Athena by 5–10x.

## Verification Plan
Run a 7-day shadow compactor on one non-EU staging tenant and measure byte ratio, compaction CPU cost, and Athena scan bytes.
