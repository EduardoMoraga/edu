import {
  t
} from "./chunk-YLMSGSHR.js";

// src/cli/run/session.ts
async function executeRun(ctx, setup) {
  const available = setup.available ?? ctx.availableClis ?? await ctx.detectClis();
  if (!available.length) throw new Error(t(setup.lang, "run.noCli"));
  const { runSession } = await import("./session-F7TRDCZD.js");
  return runSession({ available, env: ctx.env, home: ctx.home }, { ...setup, engines: setup.engines ?? ctx.engineFactory });
}

export {
  executeRun
};
//# sourceMappingURL=chunk-WK3GZY5U.js.map