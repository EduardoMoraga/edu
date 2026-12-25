<div align="center">

<img src="media/hero-banner.png" alt="Edu v8 — El Cerebro Portátil para tus Agentes de IA" width="100%" />

# Edu v8

**El segundo cerebro open source y portátil para tus agentes de IA.**

Markdown plano compatible con Obsidian + Git. Cero bases de datos. Cero Docker. Cero encierro de proveedor.

[English](../README.md) · **Español**

[![CI](https://github.com/EduardoMoraga/edu/actions/workflows/ci.yml/badge.svg)](https://github.com/EduardoMoraga/edu/actions/workflows/ci.yml)
[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-amber.svg)](../LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22-339933.svg)](../package.json)
[![Tests](https://img.shields.io/badge/Tests-2%2C926%20en%20verde-22c55e.svg)](#benchmarks-verificados)
[![Recall p50](https://img.shields.io/badge/Recall%20p50-2.62%20ms-38bdf8.svg)](#benchmarks-verificados)
[![Arranque](https://img.shields.io/badge/Arranque-668%20ms-f59e0b.svg)](#benchmarks-verificados)

[Inicio Rápido](#-inicio-rápido-en-60-segundos) · [MCP Portátil](#-mcp-portátil-local-tailscale-y-oauth-21) · [Arquitectura](#-arquitectura-y-flujos) · [Benchmarks](#-benchmarks-verificados) · [Comparativa](#-cómo-se-compara-edu) · [Migrar 7→8](MIGRATION-7-to-8.md) · [FAQ](#-preguntas-frecuentes)

</div>

---

<div align="center">

<img src="media/edu-v8-demo.gif" alt="Demo en vivo de Edu v8 — Cerebro multi-agente, recall en 2.62 ms, rechazo fuera de alcance y MCP portátil" width="88%" />

*CLI y MCP reales de Edu v8 sobre un cerebro sintético de 50 notas: `edu brief` (4.88× menos tokens), recall rankeado con bandas `[verified]`, rechazo honesto fuera de alcance y Streamable HTTP seguro por defecto.*

</div>

### 🎬 Mira el recorrido de 67 segundos

https://github.com/user-attachments/assets/97574ab4-77d2-4c92-b5d3-448f66ed8f19

<sub>English version: [README.md](../README.md#-watch-the-67-second-tour)</sub>


---

## ¿Por qué Edu?

Cada herramienta de IA se olvida de ti en cuanto cambias de app o de computador.

La mayoría de los sistemas de memoria encierran tu conocimiento en una base de datos vectorial, Docker o una nube de pago.

**Edu apuesta por lo contrario:**

- **Markdown plano + Git.** Tu cerebro es una carpeta nativa de Obsidian con frontmatter YAML y `[[wikilinks]]`. Puedes leerla, editarla y respaldarla para siempre.
- **Un cerebro, cada agente.** Conecta Claude Code, Claude Desktop, Codex CLI, Gemini CLI, Antigravity (`agy`), Grok, OpenCode, Pi, Cursor y conectores móviles/web a la misma memoria.
- **Rápido sin infraestructura.** Arranca desde cero en **668 ms**. Responde búsquedas en **2.62 ms p50**. Usa **0 bases de datos**, **0 contenedores Docker** y **0 API keys**.
- **Sabe decir "no sé".** Rechaza el **90.0%** de preguntas nuevas fuera de tema en lugar de llenar a tu agente de ruido.
- **Seguro por defecto.** El acceso HTTP remoto es **solo lectura** y **fail-closed**. Tu cerebro personal y el laboral nunca se mezclan.

---

## 🏗 Arquitectura y Flujos

### 1. Arquitectura en Tres Capas

Edu es **a la vez** un servidor MCP universal y plugins livianos por host. MCP le da a cada agente la misma puerta hacia tu cerebro. Los plugins suman skills nativas, hooks de sesión y empaquetado de un clic para no editar configs a mano en cada máquina.

```mermaid
flowchart TB
    subgraph L3["Capa 3 — Plugins Livianos y Paquetes (UX Nativa)"]
        CC["Claude Code"]
        CD["Claude Desktop (.mcpb)"]
        CX["Codex CLI"]
        GM["Gemini CLI / agy"]
        OT["Grok · OpenCode · Pi · Cursor"]
    end

    subgraph L2["Capa 2 — Servidor MCP Unificado (edu mcp)"]
        STDIO["Local stdio<br/>edu mcp"]
        HTTP["Remoto Streamable HTTP<br/>edu mcp --http"]
        GUARD["Seguridad Fail-Closed<br/>--readonly por defecto · Bearer / OAuth 2.1<br/>memory (12 tools) | full (21 tools)"]
    end

    subgraph L1["Capa 1 — Cerebro Portátil (Markdown Local-First + Git)"]
        VAULT["Bóveda Markdown Obsidian<br/>Frontmatter YAML + [[wikilinks]]<br/>Bandas: verified · inferred · hypothesis"]
        GIT["Sync Git sin Pérdidas<br/>edu sync (keep-both)"]
        ISO["Aislamiento Estricto de Perfiles<br/>Personal vs Trabajo — Nunca Mezclados"]
    end

    L3 --> STDIO
    L3 --> HTTP
    STDIO --> GUARD
    HTTP --> GUARD
    GUARD --> VAULT
    VAULT <--> GIT
    VAULT --- ISO
```

Detalle técnico: [Arquitectura](ARCHITECTURE.md).

### 2. Cómo Fluye la Memoria Entre Agentes y Dispositivos

Toma una decisión en tu MacBook con Claude Code. Síguela en Linux con Codex u OpenCode. Consúltala desde Claude en tu celular por Tailscale. Todos los dispositivos leen la misma fuente de verdad en Markdown.

```mermaid
flowchart LR
    MAC["MacBook<br/>Claude Code · Desktop · Cursor"] -->|stdio| BRAIN[("Cerebro Markdown<br/>Obsidian + Git")]
    LIN["Linux / Omarchy<br/>Codex · Grok · OpenCode"] -->|edu sync| BRAIN
    WIN["Windows / PC Laboral<br/>Perfil de Trabajo Aislado"] -.->|Repo y Home Separados| WORK[("Cerebro Laboral<br/>Aislamiento Estricto")]
    MOB["Celular / Web<br/>Claude Móvil y Nube"] -->|"HTTPS + OAuth 2.1<br/>o Tailscale + Bearer"| MCP["edu mcp --http<br/>(--readonly por defecto)"]
    MCP --> BRAIN
```

### 3. Sincronización Git sin Pérdidas (`edu sync`)

Los índices regenerados nunca bloquean una sincronización. Si editas la misma nota en dos máquinas, Edu conserva ambas versiones para que nunca pierdas información.

```mermaid
sequenceDiagram
    participant Agent as Agente / Obsidian
    participant Local as Bóveda Local (.edu/brain)
    participant Sync as edu sync
    participant Remote as Repositorio Git Privado

    Agent->>Local: Escribe nota Markdown + frontmatter YAML
    Sync->>Local: Reconstruye índices derivados (0-index/)
    Sync->>Local: Hace commit de cambios locales
    Sync->>Remote: Fetch y rebase
    alt Conflicto en índice derivado
        Sync->>Local: Regenera automáticamente
    else Conflicto real en una nota
        Sync->>Local: Conserva ambas versiones (keep-both)
    end
    Sync->>Remote: Push de la bóveda sincronizada
```

### 4. Seguridad Fail-Closed y Aislamiento de Perfiles

```mermaid
flowchart LR
    REQ["Solicitud HTTP Entrante"] --> BIND{"¿Loopback o<br/>--allow-remote?"}
    BIND -->|No| DENY1["403 Forbidden"]
    BIND -->|Sí| AUTH{"¿Token Bearer válido<br/>u OAuth 2.1?"}
    AUTH -->|No| DENY2["401 Unauthorized"]
    AUTH -->|Sí| PROF{"¿Perfil laboral/cheil<br/>sin --allow-cheil-http?"}
    PROF -->|Sí| DENY3["Rechazado al Iniciar"]
    PROF -->|No| MODE{"¿--readonly (defecto)<br/>o --readwrite?"}
    MODE -->|--readonly| RO["Solo Lectura: Recall y Brief<br/>(6 tools memory / 8 full)"]
    MODE -->|--readwrite| WF["Confinado a --write-folders<br/>Cambios canónicos requieren<br/>aprobación humana (edu brain approve)"]
```

---

## ⚡ Inicio Rápido en 60 Segundos

### Paso 1 — Instala la CLI `edu`

Requiere **Node.js ≥ 22**. El instalador verifica `SHA256SUMS` y nunca usa `sudo`.

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.sh | bash

# Windows (PowerShell)
irm https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.ps1 | iex
```

### Paso 2 — Conecta tu Host

#### Claude Code
```text
/plugin marketplace add EduardoMoraga/edu
/plugin install edu@edu
```
Luego corre `edu setup` para inicializar `~/.edu` y verifica con `edu doctor`. Incluye skills, hooks de sesión, MCP y el [Edu Deck](guides/claude-code-deck.md) en vivo.

#### Claude Desktop (paquete local `.mcpb`)
Compila el paquete autocontenido con `npm run build:mcpb` (genera `dist/edu.mcpb`) y ábrelo en Claude Desktop. Configura `edu_home` y `profile` una sola vez — funciona 100% offline por `stdio`.

#### Codex CLI y Antigravity (`agy`)
```bash
# Codex CLI
codex plugin marketplace add EduardoMoraga/edu
codex plugin add edu@edu
edu setup

# Antigravity (agy)
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```
- **Instalación manual de plugins:** igualmente debes ejecutar `edu setup` una vez para inicializar tu cerebro y la configuración del host.
- **Codex con home/perfil propio:** fija `--home` y `--profile` en `edu mcp` dentro de `${CODEX_HOME:-$HOME/.codex}/config.toml` manteniendo `env_vars` (incluido `EDU_CREW_JOB`) y `env = { EDU_AGENT = "codex" }`. Ver [Guía de Migración](MIGRATION-7-to-8.md#3-switch-codex-to-explicit---home-and---profile).

#### Gemini CLI, Grok, Cursor, Pi, OpenCode y Otros
- **Gemini CLI:** adapta el manifiesto inicial en [templates/gemini-extension.json](../templates/gemini-extension.json) (`contextFileName: "EDU.md"`, `edu mcp` por `stdio` y `skills/`).
- **Otros hosts:** [Pi](guides/pi.md) · [OpenCode](guides/opencode.md) · [Hermes](guides/hermes.md) · [Sin MCP (puertas CLI)](guides/without-mcp.md). Cualquier host compatible con MCP (Grok, Cursor, Windsurf, etc.) se conecta directo a `edu mcp`.

### Paso 3 — Pruébalo

Abre cualquier agente conectado y pregúntale:

> **"¿Qué recuerdas?"**

Edu responde con un resumen compacto y listo para decidir (`edu_brief`) directo desde tu bóveda Markdown.

---

## 🌐 MCP Portátil: Local, Tailscale y OAuth 2.1

Un solo comando (`edu mcp`) sirve tu cerebro localmente o en todos tus dispositivos.

| Modo | Comando | Ideal Para |
|---|---|---|
| **Local stdio** | `edu mcp` | Agentes locales de escritorio y terminal (sin red) |
| **Tailscale + Bearer** | `edu mcp --http --host "$(tailscale ip -4)" --allow-remote` | Red privada entre MacBook, Linux, Windows y celular |
| **HTTPS + OAuth 2.1** | `edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net` | Claude en el celular, web y conectores en la nube |

```bash
# 1. Endpoint privado en Tailscale con token Bearer estático (solo lectura por defecto)
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host "$(tailscale ip -4)" --allow-remote

# 2. OAuth 2.1 integrado detrás de un proxy TLS (ej. tailscale serve) para móvil y web
edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net
```

**Garantías clave en HTTP:**
- **`--readonly` por defecto:** expone 8 herramientas de solo lectura en `full` (6 en `memory`, excluyendo `edu_crew_status`/`edu_crew_result`). `edu_project_use` queda siempre bloqueado en HTTP.
- **Instrucciones automáticas:** en `--http`, Edu carga `EDU.md` del workspace automáticamente en el campo `instructions` de `initialize` (en `stdio`, pasa `--instructions <ruta>`).
- **Guardia estricta de loopback y CORS:** escucha en `127.0.0.1` por defecto y rechaza encabezados `Host` inválidos con `403`. `--cors-origin <origen>` admite un único origen exacto (nunca `*`).
- **Escrituras confinadas si se activan:** usar `--readwrite` junto a `--write-folders` / `EDU_MCP_WRITE_FOLDERS` (ej. `2-episodic,3-transitive`) restringe las notas escritas a esas carpetas y bloquea herramientas de crew/orquestación.

---

## 📊 Benchmarks Verificados

Cada número proviene de **5 corridas independientes** de `bench/run.ts` en un Apple M3 Pro (18 GB RAM, Node `v22.22.3`) sobre un cerebro sintético fijo de 50 notas (**Northwind Telemetry**, 10,461 tokens aprox., 30 consultas etiquetadas). Metodología completa y latencias crudas en `docs/BENCHMARK.md`.

| Métrica | Edu v8 (MCP stdio `--readonly`) | Grep Ingenuo | Por Qué Importa |
|---|---:|---:|---|
| **Arranque en frío al primer recall** | **668 ms** *(661.7–861.0 ms)* | — | Sin DB, sin Docker, sin API keys |
| **Mean Reciprocal Rank (MRR)** | **1.000** | 0.844 | La mejor respuesta sale #1 en todas las consultas |
| **Recall@5** | **93.8%** | 90.6% | Encuentra notas conceptuales y decisiones clave |
| **Filtraciones de decisiones obsoletas** | **0** | 6 | El agente nunca actúa sobre decisiones reemplazadas |
| **Rechazo fuera de alcance (held-out)** | **90.0%** *(3 FP)* | 0.0% *(47 FP)* | Dice "no encontré notas" en vez de inventar ruido |
| **Latencia de recall (mediana p50)** | **2.62 ms** *(1.80–3.09 ms)* | 5.31 ms | Memoria instantánea en cada turno del agente |
| **Overhead Streamable HTTP (p50)** | **+0.76 ms** *(3.57 vs 2.75 ms)* | — | El MCP remoto se siente igual que local |
| **Compresión de contexto (`edu brief`)** | **4.88×** *(79.5% menos tokens)* | 1.00× | 10,461 → 2,142 tokens aprox. por briefing |
| **Suite de tests automatizados** | **2,926 tests en verde** | — | CI verificada en macOS, Linux y Windows |

---

## 🧭 Cómo se Compara Edu

Comparativa arquitectónica honesta basada en documentación oficial (sin latencias inventadas de competidores):

| Capacidad | **Edu v8** | Mem0 | Letta (MemGPT) | Basic Memory | Graphiti | claude-mem |
|---|---|---|---|---|---|---|
| **Fuente de verdad** | Markdown plano + Git | Vector / Graph DB | Postgres / SQLite | Markdown + SQLite | Graph DB (Neo4j / FalkorDB) | SQLite / Chroma |
| **Requiere DB / Docker / API keys** | **No (0)** | Normalmente sí | Sí | SQLite local | Sí | DB local |
| **Nativo para Obsidian (`[[wikilinks]]`)** | **Sí** | No | No | Sí | No | No |
| **MCP multi-agente + plugins nativos** | **Sí (7+ hosts + `.mcpb`)** | SDK / MCP | Runtime propio | MCP | MCP / SDK | Enfocado en Claude |
| **HTTP portátil + OAuth 2.1 integrado** | **Sí (fail-closed)** | Cloud / Self-host | API servidor | Cloud / Local | API servidor | Local |
| **Aislamiento Personal vs Trabajo** | **Sí (forzado)** | Manual | Manual | Manual | Manual | Manual |
| **Aprobación humana en memoria canónica** | **Sí (`edu brain approve`)** | No | No | Edición manual | No | No |
| **Licencia** | **MIT** | Apache-2.0 | Apache-2.0 | AGPL-3.0 | Apache-2.0 | AGPL-3.0 |

---

## 🔑 Tres Verbos Esenciales

Empieza con tres comandos. Activa flujos avanzados solo cuando los necesites.

| Comando | Qué Hace |
|---|---|
| `edu join <repo-url>` | Vincula un **`EDU_HOME` vacío o verificado del mismo perfil** a su repo de cerebro (nunca reutilices el home de otro perfil o `join` puede importar notas al repo equivocado): `EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` o `EDU_HOME="/ruta/trabajo" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO`. |
| `edu mcp` | Sirve el cerebro por `stdio` local (defecto) o Streamable HTTP remoto (`--http`), con `--home`, `--profile`, `--readonly`, `--readwrite`, `--write-folders` (`EDU_MCP_WRITE_FOLDERS`) y `--oauth`. |
| `edu sync` | Hace commit, rebase y push de tu bóveda Markdown con Git. Los índices regenerados nunca bloquean; los conflictos reales conservan ambas versiones. |

### Descubrimiento Progresivo

- **Crew Multi-Agente y Orquestación:** delega tareas o revisiones cruzadas de solo lectura entre Claude, Codex, Gemini y OpenCode.
- **Evidencia y Bandas de Certeza (H0–H3):** cada nota transitiva (`D-` decisión, `H-` hipótesis, `C-` compromiso, `L-` lección) lleva banda (`verified`, `inferred`, `hypothesis`). Mide con `edu checks`, `edu metrics` y `edu bench`. Ver [Medición](guides/measurement-2.1.md) y [Aprendizaje](guides/learning-2.0.md).
- **Edu Deck en Vivo:** observa agentes activos, estado del cerebro, tokens y aprobaciones en [Claude Code](guides/claude-code-deck.md), [Pi](guides/pi.md) u [OpenCode](guides/opencode.md), o en terminal con `edu deck` y `edu watch`.
- **Obsidian como Ventana:** ejecuta `edu vault` para enlazar cerebros en `~/EduVault` sin duplicar notas, o `edu create <archivos> --name <agente>` para convertir documentos en un workspace listo para Obsidian.
- **Guías por Host:** [Claude Code](guides/claude-code.md) · [Codex](guides/codex.md) · [Pi](guides/pi.md) · [OpenCode](guides/opencode.md) · [Antigravity](guides/antigravity.md) · [Sin MCP](guides/without-mcp.md) · [Identidad de Agente](guides/agent-identity.md).

---

## 🔒 Seguridad y Propiedad

- **Aislamiento estricto de perfiles:** los perfiles `personal` y `cheil` separan homes, cerebros, tareas programadas y remotos Git. `--http` rechaza perfiles `cheil` salvo `--allow-cheil-http` explícito. Usa siempre procesos, tokens y endpoints separados por perfil.
- **Aprobación humana en memoria canónica:** `edu_propose_canonical` crea propuestas. La verdad estable solo cambia cuando la apruebas (`edu brain approve`). La autonomía tiene techo global en `~/.edu/config.json`.
- **Quality hooks desactivados por defecto:** los plugins se mantienen livianos, sin formateadores ni bloqueos sorpresa. Actívalos solo por repo de confianza ([Quality Hooks](guides/quality-hooks.md)).
- **Dueño de tu memoria para siempre:** Markdown plano + frontmatter YAML + Git. Sin base de datos externa, sin telemetría y desinstalación reversible (`edu uninstall`) que conserva tu cerebro intacto salvo `--purge-brain`.

---

## 💡 Filosofía

> *"La IA bien diseñada eleva a las personas en lugar de reemplazarlas.*
> *La última milla de los datos es una decisión, no un dashboard."*

Edu fue creado por **Eduardo Moraga** — un economista que programa — con una convicción simple: cambiar de modelo de frontera no debería obligarte a empezar de cero ni entregar tu memoria a una nube cerrada. Lo poderoso debe seguir siendo simple, legible y tuyo.

---

## ❓ Preguntas Frecuentes

<details>
<summary><strong>¿Funciona Edu con mi bóveda actual de Obsidian?</strong></summary>

Sí. Edu guarda notas en Markdown estándar con frontmatter YAML y `[[wikilinks]]`. Corre `edu vault` para enlazar tus cerebros en `~/EduVault` sin duplicar archivos.
</details>

<details>
<summary><strong>¿Por qué sin base de datos vectorial ni API de embeddings?</strong></summary>

Las bases vectoriales suman Docker, desincronización, API keys y resultados viejos. El motor BM25 determinista de Edu + frontmatter estructurado + piso de cobertura logra **1.000 MRR**, **93.8% Recall@5**, **90.0% de rechazo fuera de alcance** y **2.62 ms p50** con cero dependencias externas.
</details>

<details>
<summary><strong>¿Puedo usar Edu desde Claude en el celular o en el navegador?</strong></summary>

Sí. Ejecuta `edu mcp --http --oauth --oauth-issuer https://<tu-dominio-https>` detrás de un proxy TLS (como `tailscale serve`), o conéctalo a tu IP de Tailscale con `EDU_MCP_TOKEN`. Inicia en `--readonly` por defecto.
</details>

<details>
<summary><strong>¿Cómo mantengo separados mi cerebro personal y el laboral?</strong></summary>

Usa directorios `EDU_HOME`, repositorios Git y perfiles distintos (`personal` vs trabajo). Edu fuerza el aislamiento y rechaza servir perfiles laborales por HTTP sin `--allow-cheil-http`.
</details>

<details>
<summary><strong>¿Edu envía telemetría o borra mis notas al desinstalar?</strong></summary>

Nunca. Cero telemetría. `edu uninstall --scope global` revierte todo lo que escribió `edu setup` y deja intacto tu cerebro Markdown salvo que confirmes `--purge-brain`.
</details>

---

## 🚀 Actualizar, Desinstalar y Contribuir

```bash
edu update                     # verifica SHA256SUMS e instala la última release de GitHub
edu uninstall --scope global   # revierte todo lo escrito por edu setup; nunca borra tu cerebro
```

- **¿Actualizando desde v7.1?** Cero cambios en el formato de la bóveda — lee la [Guía de Migración 7.1 → 8.0](MIGRATION-7-to-8.md) (verifica `edu sync --status --json` y respalda primero).
- **¿Compilar desde código o contribuir?** Ver [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Licencia:** [MIT](../LICENSE) © Eduardo Moraga
