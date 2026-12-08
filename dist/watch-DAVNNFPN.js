import {
  createCommandHandler
} from "./chunk-EIO6TRXK.js";
import {
  createPlainFormatter
} from "./chunk-ECRVBJKY.js";
import {
  t
} from "./chunk-RRYWWZZB.js";
import "./chunk-QNEUTXM7.js";
import "./chunk-55CRREQO.js";
import "./chunk-2XG4GDFC.js";
import {
  getGlyphs
} from "./chunk-IK4YS5DS.js";
import "./chunk-3GP7AXNZ.js";
import "./chunk-IEJTCIPT.js";
import "./chunk-VSUT5F4U.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-UY5TTWSH.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-LGFIFHLH.js";
import "./chunk-EWBBPQVA.js";
import "./chunk-TN77SU3F.js";
import "./chunk-6VFEBPIR.js";

// src/cli/run/watch.ts
async function watchInTui(setup) {
  const [{ renderTui }, { watchCrew }] = await Promise.all([import("./tui-5YJ6AUCY.js"), import("./crew-5U6BYNNZ.js")]);
  const abort = new AbortController();
  const app = renderTui({
    events: watchCrew(setup.source, { jobId: setup.jobId, pollMs: setup.pollMs, signal: abort.signal }),
    name: setup.name,
    lang: setup.uiLang,
    crew: true,
    onCommand: createCommandHandler({ lang: setup.lang, brain: setup.brain, crew: { list: () => setup.source.list(), dispatch: setup.dispatch } })
  });
  try {
    await app.waitUntilExit();
  } finally {
    abort.abort();
  }
}
async function watchPlain(ctx, setup) {
  const jobs = (await setup.source.list()).sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  if (!setup.jobId) {
    if (!jobs.length) return ctx.out(t(setup.lang, "watch.none"));
    for (const job of jobs) ctx.out(`${job.status.padEnd(9)} ${job.id.slice(0, 8)}  ${job.cli.padEnd(8)} ${job.task.replace(/\s+/g, " ")}`);
    return;
  }
  const { watchCrew } = await import("./crew-5U6BYNNZ.js");
  const format = createPlainFormatter(getGlyphs(ctx.env));
  const events = [];
  for await (const event of watchCrew(setup.source, { jobId: setup.jobId, follow: false })) events.push(event);
  for (const event of events) {
    if (event.type === "error") {
      ctx.err(t(setup.lang, "error.prefix", { message: event.message }));
      ctx.setExitCode(1);
      continue;
    }
    const line = format(event);
    if (line) ctx.out(line);
  }
}
export {
  watchInTui,
  watchPlain
};
//# sourceMappingURL=watch-DAVNNFPN.js.map