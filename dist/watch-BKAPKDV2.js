import {
  createCommandHandler
} from "./chunk-UJD622JS.js";
import {
  createPlainFormatter
} from "./chunk-ECRVBJKY.js";
import {
  t
} from "./chunk-RRYWWZZB.js";
import "./chunk-QNEUTXM7.js";
import "./chunk-VTYMBURD.js";
import "./chunk-QDU6H27E.js";
import {
  getGlyphs
} from "./chunk-IK4YS5DS.js";
import "./chunk-T7GCSWBT.js";
import "./chunk-OSNTDT2P.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-PHVJBVSJ.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-LELIS4C2.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-LQNATWYC.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-UVWPP4NL.js";
import "./chunk-5T7ADKA7.js";
import "./chunk-76XL2XIG.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-3XAKK7PO.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/cli/run/watch.ts
async function watchInTui(setup) {
  const [{ renderTui }, { watchCrew }] = await Promise.all([import("./tui-QZIDUVRK.js"), import("./crew-5U6BYNNZ.js")]);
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
//# sourceMappingURL=watch-BKAPKDV2.js.map