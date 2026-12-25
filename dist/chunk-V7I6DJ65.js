import {
  TIER_DIRS
} from "./chunk-4WUGZPWF.js";
import {
  parseFrontmatter
} from "./chunk-U76EFX5G.js";

// src/brain/bases.ts
import { stringify } from "yaml";
var SPECS = [
  { id: "knowledge", tier: "canonical", columns: ["kind", "status", "band", "updated", "tags"], sort: { property: "updated", direction: "DESC" }, views: [{ id: "all" }, { id: "proposed", status: "proposed" }] },
  { id: "decisions", tier: "transitive", kind: "decision", columns: ["status", "band", "updated", "tags"], sort: { property: "updated", direction: "DESC" }, views: [{ id: "active", status: "active" }, { id: "all" }] },
  { id: "lessons", tier: "transitive", kind: "lesson", columns: ["status", "band", "formula.wins", "formula.losses", "updated", "tags"], sort: { property: "updated", direction: "DESC" }, views: [{ id: "all" }, { id: "proven", status: "proven" }] },
  { id: "hypotheses", tier: "transitive", kind: "hypothesis", columns: ["status", "band", "updated", "tags"], sort: { property: "updated", direction: "DESC" }, views: [{ id: "open", status: "open" }, { id: "all" }] },
  { id: "commitments", tier: "transitive", kind: "commitment", columns: ["status", "owner", "due", "tags"], sort: { property: "due", direction: "ASC" }, views: [{ id: "pending", status: "pending" }, { id: "overdue", status: "overdue" }, { id: "all" }] },
  { id: "sessions", tier: "episodic", kind: "session", columns: ["status", "source", "created"], sort: { property: "created", direction: "DESC" }, views: [{ id: "recent" }] }
];
var FILES = {
  es: { knowledge: "Conocimiento", decisions: "Decisiones", lessons: "Lecciones", hypotheses: "Hip\xF3tesis", commitments: "Compromisos", sessions: "Sesiones" },
  en: { knowledge: "Knowledge", decisions: "Decisions", lessons: "Lessons", hypotheses: "Hypotheses", commitments: "Commitments", sessions: "Sessions" }
};
var VIEWS = {
  es: {
    knowledge: { all: "Todo", proposed: "Por aprobar" },
    decisions: { active: "Activas", all: "Todas" },
    lessons: { all: "Todas", proven: "Probadas" },
    hypotheses: { open: "Abiertas", all: "Todas" },
    commitments: { pending: "Pendientes", overdue: "Atrasados", all: "Todos" },
    sessions: { recent: "Recientes" }
  },
  en: {
    knowledge: { all: "All", proposed: "To approve" },
    decisions: { active: "Active", all: "All" },
    lessons: { all: "All", proven: "Proven" },
    hypotheses: { open: "Open", all: "All" },
    commitments: { pending: "Pending", overdue: "Overdue", all: "All" },
    sessions: { recent: "Recent" }
  }
};
var COLUMNS = {
  es: { note: "T\xEDtulo", project: "Proyecto", kind: "Tipo", status: "Estado", band: "Certeza", updated: "Actualizado", created: "Creado", tags: "Etiquetas", owner: "Responsable", due: "Vence", source: "Origen", wins: "Aciertos", losses: "Fallos" },
  en: { note: "Title", project: "Project", kind: "Kind", status: "Status", band: "Confidence", updated: "Updated", created: "Created", tags: "Tags", owner: "Owner", due: "Due", source: "Source", wins: "Wins", losses: "Losses" }
};
var FORMULA_KEYS = { es: { note: "titulo", project: "proyecto" }, en: { note: "title", project: "project" } };
var LEGACY_BASE_FILES = ["Lessons.base", "Commitments.base", "Hypotheses.base", "Sessions.base"];
var baseFileName = (lang, id) => `${FILES[lang][id]}.base`;
var baseFileNames = (lang) => SPECS.map((spec) => baseFileName(lang, spec.id));
function staleBaseFiles(lang) {
  const current = new Set(baseFileNames(lang));
  return [.../* @__PURE__ */ new Set([...LEGACY_BASE_FILES, ...baseFileNames(lang === "es" ? "en" : "es")])].filter((name) => !current.has(name));
}
var q = (value) => JSON.stringify(value);
var VALUE_LABELS = {
  es: {
    status: { proposed: "por aprobar", accepted: "aceptada", superseded: "reemplazada", active: "activa", reverted: "revertida", open: "abierta", confirmed: "confirmada", refuted: "refutada", "no-evidence": "sin evidencia", pending: "pendiente", delivered: "entregado", overdue: "atrasado", candidate: "candidata", proven: "probada", retired: "retirada", closed: "cerrada" },
    band: { verified: "verificado", inferred: "inferido", hypothesis: "hip\xF3tesis" },
    kind: { decision: "decisi\xF3n", lesson: "lecci\xF3n", hypothesis: "hip\xF3tesis", commitment: "compromiso", session: "sesi\xF3n", standard: "est\xE1ndar", person: "persona", preference: "preferencia", identity: "identidad", domain: "dominio", glossary: "glosario", process: "proceso", fact: "hecho", client: "cliente" }
  },
  en: {
    status: { proposed: "to approve", "no-evidence": "no evidence" },
    band: {},
    kind: {}
  }
};
var DATE_FORMAT = { es: "DD/MM/YYYY HH:mm", en: "MMM D, YYYY HH:mm" };
var VALUE_COLUMNS = ["status", "band", "kind"];
var DATE_COLUMNS = ["updated", "created", "due"];
function labelFormula(property, labels) {
  return Object.entries(labels).reduceRight((rest, [raw, label]) => `if(note.${property} == ${q(raw)}, ${q(label)}, ${rest})`, `note.${property}`);
}
var dateFormula = (property, lang) => `if(note.${property}, date(note.${property}).format(${q(DATE_FORMAT[lang])}), "")`;
function projectFormula(brainRel, tierDir) {
  return `if(file.path.startsWith(${q(`${brainRel}/`)}), "global", file.path.split(${q(`/${tierDir}/`)})[0].split("/").reverse()[1])`;
}
function scopeFilters(scope, spec) {
  const tierDir = TIER_DIRS[spec.tier];
  const where = scope.mode === "orchestrator" ? `file.path.contains(${q(`/${tierDir}/`)})` : `file.inFolder(${q(scope.brainRel ? `${scope.brainRel}/${tierDir}` : tierDir)})`;
  return [where, spec.kind ? `kind == ${q(spec.kind)}` : `tier == ${q(spec.tier)}`];
}
function buildBase(spec, lang, scope) {
  const keys = FORMULA_KEYS[lang];
  const labels = COLUMNS[lang];
  const formulas = { [keys.note]: "file.asLink(if(note.title, note.title, file.basename))" };
  if (scope.mode === "orchestrator") formulas[keys.project] = projectFormula(scope.brainRel, TIER_DIRS[spec.tier]);
  if (spec.id === "lessons") {
    formulas.wins = "usage.wins";
    formulas.losses = "usage.losses";
  }
  const columnKey = (column) => column.startsWith("formula.") ? column : `note.${column}`;
  const display = /* @__PURE__ */ new Map();
  for (const column of spec.columns) {
    const key = column.replace(/^(note|formula)\./, "");
    const name = (labels[key] ?? key).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (VALUE_COLUMNS.includes(key)) {
      formulas[name] = labelFormula(key, VALUE_LABELS[lang][key]);
      display.set(column, name);
    } else if (DATE_COLUMNS.includes(key)) {
      formulas[name] = dateFormula(key, lang);
      display.set(column, name);
    }
  }
  const order = [`formula.${keys.note}`, ...scope.mode === "orchestrator" ? [`formula.${keys.project}`] : [], ...spec.columns.map((column) => display.has(column) ? `formula.${display.get(column)}` : columnKey(column))];
  const properties = {};
  for (const column of spec.columns) if (display.has(column)) properties[`formula.${display.get(column)}`] = { displayName: labels[column.replace(/^(note|formula)\./, "")] };
  for (const key of order) {
    if (properties[key]) continue;
    const bare = key.replace(/^(note|formula)\./, "");
    const label = bare === keys.note ? labels.note : bare === keys.project ? labels.project : labels[bare];
    if (label) properties[key] = { displayName: label };
  }
  const views = spec.views.map((view) => ({
    type: "table",
    name: VIEWS[lang][spec.id][view.id],
    ...view.status ? { filters: { and: [`status == ${q(view.status)}`] } } : {},
    order,
    sort: [{ property: columnKey(spec.sort.property), direction: spec.sort.direction }]
  }));
  return stringify({ filters: { and: scopeFilters(scope, spec) }, formulas, properties, views }, { lineWidth: 0, aliasDuplicateObjects: false });
}
function buildBases(lang, scope) {
  return SPECS.map((spec) => ({ name: baseFileName(lang, spec.id), content: buildBase(spec, lang, scope) }));
}
var DASHBOARD_MARKER = "generated_by";
var DASHBOARD_OWNER = "edu";
var DASHBOARD_PATHS = { es: "00-INICIO/Panel.md", en: "00-START/Dashboard.md" };
function isEduOwned(text) {
  try {
    const data = parseFrontmatter(text)?.meta;
    return Boolean(data && typeof data === "object" && data[DASHBOARD_MARKER] === DASHBOARD_OWNER);
  } catch {
    return false;
  }
}
var DASH_TEXT = {
  es: {
    title: "Panel",
    intro: "Generado por Edu en cada mantenimiento. Para editarlo a mano, borra `generated_by: edu` del encabezado y Edu no lo volver\xE1 a tocar.",
    sections: [["Por aprobar", "knowledge", "proposed"], ["Compromisos pendientes", "commitments", "pending"], ["Compromisos atrasados", "commitments", "overdue"], ["Lecciones", "lessons", "all"], ["Hip\xF3tesis abiertas", "hypotheses", "open"], ["Decisiones activas", "decisions", "active"]],
    workspaces: "Espacios de trabajo",
    none: "A\xFAn no hay espacios registrados. Crea uno con `edu init` o `edu create`.",
    missing: "no encontrado"
  },
  en: {
    title: "Dashboard",
    intro: "Generated by Edu on every maintenance run. To edit it by hand, remove `generated_by: edu` from the header and Edu will leave it alone.",
    sections: [["To approve", "knowledge", "proposed"], ["Pending commitments", "commitments", "pending"], ["Overdue commitments", "commitments", "overdue"], ["Lessons", "lessons", "all"], ["Open hypotheses", "hypotheses", "open"], ["Active decisions", "decisions", "active"]],
    workspaces: "Workspaces",
    none: "No workspaces registered yet. Create one with `edu init` or `edu create`.",
    missing: "missing"
  }
};
function buildDashboard(lang, indexRel, workspaces) {
  const text = DASH_TEXT[lang];
  const lines = ["---", `${DASHBOARD_MARKER}: ${DASHBOARD_OWNER}`, "---", "", `# ${text.title}`, "", `> ${text.intro}`, ""];
  for (const [heading, id, view] of text.sections) {
    lines.push(`## ${heading}`, "", `![[${indexRel}/${baseFileName(lang, id)}#${VIEWS[lang][id][view]}]]`, "");
  }
  lines.push(`## ${text.workspaces}`, "");
  if (!workspaces.length) lines.push(text.none);
  for (const ws of [...workspaces].sort((a, b) => a.name.localeCompare(b.name))) {
    if (ws.missing) lines.push(`- ${ws.name} \u2014 \`${ws.path}\` (${text.missing})`);
    else if (ws.link) lines.push(`- [[${ws.link}|${ws.name}]]`);
    else lines.push(`- ${ws.name} \u2014 \`${ws.path}\``);
  }
  return `${lines.join("\n")}
`;
}

export {
  LEGACY_BASE_FILES,
  baseFileNames,
  staleBaseFiles,
  buildBases,
  DASHBOARD_PATHS,
  isEduOwned,
  buildDashboard
};
//# sourceMappingURL=chunk-V7I6DJ65.js.map