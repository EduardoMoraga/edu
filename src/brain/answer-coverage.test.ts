import { describe, expect, it } from 'vitest';
import type { Note, NoteMeta } from '../core/contracts.js';
import { ANSWER_COVERAGE_FLOOR, rankNotes, rankQueries } from './search.js';

const now = new Date('2026-12-25T00:00:00Z');
const note = (id: string, title: string, body: string, meta: Partial<NoteMeta> = {}): Note => ({
  path: `/coverage/${id}.md`, body,
  meta: { id, title, tier: 'transitive', kind: 'lesson', status: 'active', tags: [], links: [], created: now.toISOString(), ...meta },
});

const topics: [string, string, string][] = [
  ['D-kafka-compression', 'Kafka zstd compression', 'We decided to compress Kafka topics with zstd to cut cross-zone egress.'],
  ['D-clickhouse-rollups', 'ClickHouse for rollups', 'We decided hourly rollups live in ClickHouse; columnar storage keeps dashboards fast.'],
  ['L-retry-storm', 'Retry storm after outage', 'Clients retried in lockstep after the outage; jittered backoff stopped the storm.'],
  ['L-invoice-timezone', 'Invoice timezone drift', 'Invoices were cut at UTC midnight instead of the customer timezone.'],
  ['K-vault-secrets', 'Secrets in Vault', 'Database credentials rotate through HashiCorp Vault dynamic secrets.'],
  ['K-oncall', 'On-call escalation', 'Page the secondary after fifteen minutes without acknowledgement.'],
  ['K-schema-registry', 'Schema registry', 'Every protobuf schema change passes the registry compatibility check.'],
  ['L-alert-fatigue', 'Alert fatigue', 'Hysteresis on packet loss alerts removed most of the noisy pages.'],
  ['K-jwt-signing', 'JWT signing', 'Service tokens are signed with Ed25519 keys published through JWKS.'],
  ['C-soc2-export', 'SOC2 audit log export', 'Deliver the audit log export for the SOC2 review by March.'],
  ['K-review', 'Code review expectations', 'Reviews answer within one working day and block on missing tests.'],
  ['D-residency', 'EU data residency', 'European telemetry stays in the Frankfurt region for GDPR compliance.'],
  ['K-release', 'Release and rollback policy', 'Every release has a one-command rollback and a canary stage.'],
  ['L-mutations', 'Mutations stall merges', 'Large deletes stalled background merges; partition TTLs replaced them.'],
  ['K-pooling', 'Connection pooling', 'Pooling database connections reduced tail latency at the gateway.'],
  ['K-sampling', 'Adaptive sampling', 'Adaptive sampling keeps every error trace while dropping healthy ones.'],
  ['K-glossary', 'Glossary', 'Beacon is ingestion, Harbor is query, Loom is billing, Kestrel is auth.'],
  ['K-style', 'Writing style', 'Design documents start with the decision and keep sentences short.'],
  ['K-migration', 'Migration playbook', 'Schema migrations run expand, migrate, contract over three releases.'],
  ['K-charter', 'Engineering charter', 'Teams own their services end to end, including the pager.'],
  ['D-otlp', 'OpenTelemetry OTLP', 'We decided agents export traces over OTLP HTTP by default.'],
  ['K-capacity', 'Capacity review', 'Quarterly capacity planning sizes brokers and storage nodes.'],
];
const brain = topics.map(([id, title, body]) => note(id, title, body, { kind: id.startsWith('D-') ? 'decision' : id.startsWith('C-') ? 'commitment' : 'lesson' }));
const ids = (hits: { note: Note }[]) => hits.map(hit => hit.note.meta.id);
const gated = (query: string, notes = brain) => ids(rankNotes(query, notes, now, 5, { includePassages: false, minAnswerCoverage: ANSWER_COVERAGE_FLOOR }));
const plain = (query: string, notes = brain) => ids(rankNotes(query, notes, now, 5, { includePassages: false }));

describe('answer-coverage floor', () => {
  it('keeps exact and paraphrased questions, with the same order as without the floor', () => {
    for (const query of ['Kafka zstd compression egress', 'jittered backoff after an outage', 'who signs service tokens with Ed25519', 'GDPR Frankfurt']) {
      const hits = gated(query);
      expect(hits.length, query).toBeGreaterThan(0);
      expect(hits[0], query).toBe(plain(query)[0]);
      // Filtering only: the hits that stay keep their relative order.
      const base = plain(query);
      expect(hits.map(id => base.indexOf(id)).filter(index => index >= 0), query).toEqual([...hits.map(id => base.indexOf(id)).filter(index => index >= 0)].sort((a, b) => a - b));
    }
    expect(gated('Kafka zstd compression egress')[0]).toBe('D-kafka-compression');
  });

  it('returns nothing for a question whose words the brain mostly does not know', () => {
    expect(plain('Kubernetes Cilium eBPF network policy').length).toBeGreaterThan(0);
    expect(gated('Kubernetes Cilium eBPF network policy')).toEqual([]);
    expect(gated('Salesforce Apex trigger webhook release quota')).toEqual([]);
  });

  it('does not let a kind word answer on its own', () => {
    // "decide" matches every note that says "we decided" (about a third of this question's weight); "Snowflake" matches nothing.
    expect(plain('what did we decide about Snowflake').length).toBeGreaterThan(0);
    expect(gated('what did we decide about Snowflake')).toEqual([]);
    expect(gated('what did we decide about Kafka compression')[0]).toBe('D-kafka-compression');
  });

  it('answers a question made only of kind words, such as a note titled "Theory"', () => {
    const titled = [...brain, note('H-theory', 'Theory', 'Our working theory: cold caches explain the Monday latency spike.', { kind: 'hypothesis' })];
    expect(gated('Theory', titled)[0]).toBe('H-theory');
    expect(gated('theory', titled)).toEqual(plain('theory', titled));
    // A kind word next to a topic the brain lacks still answers nothing.
    expect(gated('theory about Snowflake warehouses', titled)).toEqual([]);
  });

  it('answers a Spanish question through the concept bridge', () => {
    expect(gated('almacenamiento columnar para dashboards')[0]).toBe('D-clickhouse-rollups');
  });

  it('uses the share of content words in a brain under 20 notes', () => {
    const small = brain.slice(0, 6);
    // One of three content words is a third: it passes, though its IDF-weighted share (about 0.23) would not.
    expect(gated('Kafka Cilium eBPF', small)[0]).toBe('D-kafka-compression');
    // One of four: under a third.
    expect(gated('Kafka Cilium eBPF Apex', small)).toEqual([]);
  });

  it('skips the floor for a note named by id or alias', () => {
    const aliased = [...brain, note('D-legacy', 'Legacy flag', 'x', { aliases: ['Cilium eBPF Apex'] })];
    expect(gated('D-retry-storm')[0]).toBe('L-retry-storm');
    expect(gated('Cilium eBPF Apex', aliased)[0]).toBe('D-legacy');
  });

  it('gates each query variant separately and fuses the ones that pass', () => {
    const hits = ids(rankQueries(['Kubernetes Cilium eBPF network policy', 'retry storm jitter'], brain, now, 5, { includePassages: false, minAnswerCoverage: ANSWER_COVERAGE_FLOOR }));
    expect(hits[0]).toBe('L-retry-storm');
    expect(hits).toEqual(gated('retry storm jitter'));
    expect(rankQueries(['Kubernetes Cilium eBPF', 'Salesforce Apex quota'], brain, now, 5, { minAnswerCoverage: ANSWER_COVERAGE_FLOOR })).toEqual([]);
  });

  it('is off at 0 and when unset', () => {
    const query = 'Kubernetes Cilium eBPF network policy';
    expect(ids(rankNotes(query, brain, now, 5, { includePassages: false, minAnswerCoverage: 0 }))).toEqual(plain(query));
  });
});
