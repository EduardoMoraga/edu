// src/crew/worker-env.ts
var CREW_BRAIN_ENV = "EDU_CREW_BRAIN";
function isCrewWorker(env = process.env) {
  return Boolean(env.EDU_CREW_JOB?.trim() || env.ALBERT_CREW_JOB?.trim());
}

export {
  CREW_BRAIN_ENV,
  isCrewWorker
};
//# sourceMappingURL=chunk-WW76C24A.js.map