---
id: "D-disable-autoscaling-on-clickhouse-keepers"
tier: "transitive"
kind: "decision"
title: "Keep ClickHouse Keeper on 3 fixed dedicated nodes"
status: "active"
band: "verified"
created: "2026-06-01T12:00:00.000Z"
tags: ["decision", "clickhouse", "keeper", "reliability"]
links: ["K-harbor-query-engine"]
---

Disabled Kubernetes HPA and cluster autoscaling for the **ClickHouse Keeper** consensus ensemble. Keeper runs exclusively on 3 dedicated, anti-affine nodes with local NVMe snapshots.

## Rationale
- Raft consensus quorum requires stable odd-numbered membership; dynamic scaling events during node churn triggered unnecessary leader elections and risked split-brain stalls on replicated MergeTree metadata.
- Keeper memory and CPU footprint stays predictable below 2 vCPU / 4 GiB RAM per node.
