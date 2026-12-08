import {
  t
} from "./chunk-RRYWWZZB.js";

// src/cli/run/session.ts
async function executeRun(ctx, setup) {
  const available = setup.available ?? ctx.availableClis ?? await ctx.detectClis();
  if (!available.length) throw new Error(t(setup.lang, "run.noCli"));
  const { runSession } = await import("./session-P5EN7VMX.js");
  return runSession({ available, env: ctx.env, home: ctx.home }, { ...setup, engines: setup.engines ?? ctx.engineFactory });
}

export {
  executeRun
};
//# sourceMappingURL=chunk-72B7FNZ6.js.map