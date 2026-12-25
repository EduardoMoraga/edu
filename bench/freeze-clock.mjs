/**
 * Deterministic clock preload for `bench/run.ts` subprocesses.
 * Pins wall-clock `Date` to `EDU_BENCH_NOW` (default 2026-12-25T00:00:00.000Z) while
 * advancing monotonically with elapsed process time so timeouts and locks work normally.
 */
const epochIso = process.env.EDU_BENCH_NOW || '2026-12-25T00:00:00.000Z';
const baseMs = Date.parse(epochIso);
if (!Number.isFinite(baseMs)) {
  throw new Error(`Invalid EDU_BENCH_NOW: ${epochIso}`);
}

const startPerf = performance.now();
const RealDate = Date;
const pinnedNow = () => baseMs + Math.floor(performance.now() - startPerf);

const PinnedDate = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length === 0 ? [pinnedNow()] : args, newTarget);
  },
  apply() {
    return new RealDate(pinnedNow()).toString();
  },
  get(target, prop, receiver) {
    if (prop === 'now') return pinnedNow;
    return Reflect.get(target, prop, receiver);
  },
});

Object.defineProperty(globalThis, 'Date', {
  value: PinnedDate,
  writable: true,
  configurable: true,
});
