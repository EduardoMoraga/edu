# Edu

**El cerebro portátil para sus agentes de programación.**

[English](../README.md) · [Arquitectura](ARCHITECTURE.md) · [Migración 7→8](MIGRATION-7-to-8.md) · [Guías](guides/) · [Changelog](../CHANGELOG.md)

La IA bien diseñada potencia a las personas en lugar de reemplazarlas, y la última milla de los datos es una decisión, no un dashboard. Edu es **a la vez** un servidor MCP universal y plugins livianos por host: MCP da a cada agente (local, móvil o en la nube) la misma puerta hacia su cerebro en Markdown, mientras los plugins agregan skills nativas, hooks de sesión y empaquetado local para no editar archivos a mano en cada máquina. Markdown plano y Git siguen siendo la fuente de verdad — sin bases de datos ni encierro de proveedor.

## Arquitectura en tres capas

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  CAPA 3 — PLUGINS LIVIANOS Y PAQUETES (UX nativa, cero config manual)   │
│  Claude Desktop (.mcpb) · Claude Code · Codex · agy · Gemini · Pi · OC  │
├─────────────────────────────────────────────────────────────────────────┤
│  CAPA 2 — SERVIDOR MCP UNIFICADO (`edu mcp`, un servidor, 2 transportes)│
│  Local stdio (`edu mcp`)  ·  Remoto Streamable HTTP (`edu mcp --http`)  │
│  Auth Bearer / OAuth 2.1 · --readonly por defecto · --write-folders     │
│  Perfiles: memory (12 herramientas) | full (21 herramientas, con crew)  │
├─────────────────────────────────────────────────────────────────────────┤
│  CAPA 1 — CEREBRO PORTÁTIL (bóveda Markdown local-first + Git)          │
│  Frontmatter YAML + [[wikilinks]] · Obsidian nativo · sync keep-both    │
│  Aislamiento estricto de perfiles: personal vs trabajo — nunca mezclados│
└─────────────────────────────────────────────────────────────────────────┘
```

Detalle técnico: [Arquitectura](ARCHITECTURE.md).

## Inicio rápido en 60 segundos

Instale primero la CLI `edu` (Node.js ≥ 22; el instalador verifica `SHA256SUMS` y nunca usa `sudo`):

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.sh | bash

# Windows (PowerShell)
irm https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.ps1 | iex
```

Luego conecte su host:

### 1. Claude Code

```text
/plugin marketplace add EduardoMoraga/edu
/plugin install edu@edu
```

La instalación manual del plugin queda incompleta por sí sola: ejecute `edu setup` después para inicializar `~/.edu` y verifique con `edu doctor`. Incluye skills, hooks de sesión, MCP y el panel [Edu Deck](guides/claude-code-deck.md).

### 2. Claude Desktop (paquete local `.mcpb`)

Compile el paquete autocontenido desde el repositorio con `npm run build:mcpb` (genera `dist/edu.mcpb`) y abra `dist/edu.mcpb` en Claude Desktop. Configure opcionalmente `edu_home` y `profile` una sola vez — funciona 100 % sin conexión vía `stdio`.

### 3. Codex CLI, Antigravity (`agy`) y Gemini CLI

```bash
# Codex CLI
codex plugin marketplace add EduardoMoraga/edu
codex plugin add edu@edu
edu setup

# Antigravity (agy)
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```

- **Codex con home o perfil personalizado:** fije `--home` y `--profile` en `edu mcp` dentro de `${CODEX_HOME:-$HOME/.codex}/config.toml` conservando `env_vars` (incluido `EDU_CREW_JOB`) y `env = { EDU_AGENT = "codex" }` (vea la [Guía de migración](MIGRATION-7-to-8.md#3-switch-codex-to-explicit---home-and---profile)).
- **Gemini CLI:** copie y adapte la plantilla inicial de extensión en [templates/gemini-extension.json](../templates/gemini-extension.json) (`contextFileName: "EDU.md"`, `edu mcp` por `stdio` y `skills/`).
- También compatibles de serie: [Pi](guides/pi.md), [OpenCode](guides/opencode.md), [Hermes](guides/hermes.md) y hosts sin MCP mediante [puertas CLI](guides/without-mcp.md).

### 4. Acceso remoto por Streamable HTTP (Tailscale o HTTPS + OAuth 2.1)

Exponga su bóveda personal a agentes en sus dispositivos del tailnet (MacBook, Omarchy, Mac mini, FFM, iPhone por Tailscale) — `--readonly` por defecto (8 herramientas de solo lectura en `full`, 6 en `memory`, excluyendo `edu_crew_status`/`edu_crew_result`; `edu_project_use` siempre está bloqueado en HTTP). Exponer fuera de loopback requiere `--allow-remote` más un token Bearer estático (`EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`, ≥ 32 caracteres) o OAuth 2.1 integrado (`--oauth --oauth-issuer <origen-https>`).

```bash
# IP directa de Tailscale con token Bearer estático (solo lectura por defecto)
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host "$(tailscale ip -4)" --allow-remote

# OAuth 2.1 integrado detrás de un proxy TLS (p. ej. tailscale serve) para conectores web/móviles
edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net
```

Abra cualquier agente conectado y pregunte: **"¿qué recuerdas?"** (o *"what do you remember?"*) — Edu responde desde su cerebro con contexto listo para decidir (`edu_brief`; sobre `--http`, Edu también carga automáticamente `EDU.md` en el campo `instructions` de la respuesta `initialize` de MCP, mientras que `stdio` requiere pasar `--instructions <ruta>` explícitamente).

## Tres verbos principales

| Comando | Qué hace |
|---|---|
| `edu join <repo-url>` | Conecta un **`EDU_HOME` vacío o verificado del mismo perfil** a su repositorio correspondiente (nunca reutilice el home de otro perfil, o `join` puede importar sus notas locales al repositorio equivocado): `EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` o `EDU_HOME="/ruta/a/cheil-home" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO`. |
| `edu mcp` | Sirve el cerebro vía `stdio` local (por defecto) o Streamable HTTP remoto (`--http`), con `--home`, `--profile`, `--readonly`, `--readwrite`, `--write-folders` (`EDU_MCP_WRITE_FOLDERS`) y `--oauth`. |
| `edu sync` | Hace commit, rebase y push de su bóveda Markdown con Git. Los índices regenerados nunca bloquean el sync; los conflictos reales conservan ambos lados. |

### Divulgación progresiva

Empiece con los tres verbos anteriores y active lo demás solo cuando lo necesite:

- **Equipo multi-agente y orquestación:** delegue tareas o revisiones cruzadas de solo lectura (`edu crew`, `edu run`, `edu route`) con aprobación humana de especificación antes de construir. Vea [Arquitectura §5](ARCHITECTURE.md#5-how-the-pieces-work-together).
- **Evidencia y bandas de certeza (H0–H3):** cada nota transitiva (`D-` decisión, `H-` hipótesis, `C-` compromiso, `L-` lección) declara su banda (`verified`, `inferred`, `hypothesis`), mientras que las verificaciones del workspace (`edu checks`), métricas de episodios (`edu metrics`) y benchmarks en cerebros temporales (`edu bench`) miden los resultados de forma determinista. Vea [Medición](guides/measurement-2.1.md) y [Aprendizaje](guides/learning-2.0.md).
- **Edu Deck en vivo:** siga agentes activos, estado del cerebro, tokens y compuertas de aprobación dentro de [Claude Code](guides/claude-code-deck.md), [Pi](guides/pi.md) u [OpenCode](guides/opencode.md), o en terminal con `edu deck` y `edu watch`.
- **Obsidian como ventana:** ejecute `edu vault` para enlazar los cerebros registrados en `~/EduVault` sin copiar notas, o `edu create <archivos> --name <agente>` para convertir documentos en un espacio listo para Obsidian.
- **Guías por host (en inglés):** [Claude Code](guides/claude-code.md) · [Codex](guides/codex.md) · [Pi](guides/pi.md) · [OpenCode](guides/opencode.md) · [Antigravity](guides/antigravity.md) · [Sin MCP](guides/without-mcp.md) · [Identidad de agentes](guides/agent-identity.md).

## Seguridad y propiedad de sus datos

- **Aislamiento estricto de perfiles:** `personal` y `cheil` separan carpeta home, cerebro, programador de sync y remoto Git, y `--http` rechaza el perfil `cheil` salvo que pase `--allow-cheil-http` explícitamente. Como requisito de despliegue, ejecute siempre procesos, tokens y endpoints remotos separados por perfil.
- **Acceso remoto fail-closed:** `edu mcp --http` escucha en `127.0.0.1` y aplica un guardia de loopback con `403`: `Host` debe ser loopback (o el hostname del `--oauth-issuer` configurado detrás de un proxy TLS), y `--cors-origin <origen>` admite solo un `Origin` exacto de navegador (nunca `*`; `Host` sigue debiendo ser loopback o el hostname del issuer). Corre en `--readonly` por defecto. Exponerlo fuera de loopback exige `--allow-remote` más un token Bearer verificado en tiempo constante (`EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`) o `--oauth --oauth-issuer`. Las escrituras opcionales (`--readwrite`) pueden restringir los archivos de notas a carpetas relativas al cerebro con `--write-folders` / `EDU_MCP_WRITE_FOLDERS` (p. ej., `2-episodic,3-transitive`); el registro interno del cerebro sigue escribiéndose y las herramientas no confinables (crew/orquestación) se rechazan.
- **Aprobación humana en memoria canónica:** `edu_propose_canonical` crea propuestas; la verdad estable cambia solo cuando usted la aprueba (`edu brain approve`). La autonomía tiene un techo global explícito (`~/.edu/config.json`).
- **Quality hooks desactivados por defecto:** los plugins estándar se mantienen ligeros, sin formateadores ni guardias sorpresa. Actívelos por repositorio de confianza solo si los desea ([Quality Hooks](guides/quality-hooks.md)).
- **Dueño de su memoria para siempre:** Markdown plano + YAML + Git. Sin base de datos externa, sin telemetría, desinstalación reversible (`edu uninstall`), y por defecto la desinstalación conserva su cerebro (`~/.edu`, `.edu/`) salvo que confirme explícitamente `--purge-brain`.

## Actualización, desinstalación y contribución

```bash
edu update                     # verifica SHA256SUMS e instala la última versión de GitHub
edu uninstall --scope global   # revierte lo que escribió edu setup; nunca borra su cerebro
```

- **¿Actualiza desde v7.1?** Cero cambios en el formato de la bóveda — lea la [Guía de migración 7.1 → 8.0](MIGRATION-7-to-8.md) (resuelva su bóveda con `edu sync --status --json` y respalde primero).
- **¿Compila desde código fuente?** Vea [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Licencia:** [MIT](../LICENSE) © Eduardo Moraga
