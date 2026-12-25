# Edu

**El cerebro portátil para sus agentes de programación.**

[English](../README.md) · [Arquitectura](ARCHITECTURE.md) · [Migración 7→8](MIGRATION-7-to-8.md) · [Guías](guides/) · [Changelog](../CHANGELOG.md)

La IA bien diseñada potencia a las personas en lugar de reemplazarlas, y la última milla de los datos es una decisión, no un dashboard. Edu es **a la vez** un servidor MCP universal y plugins livianos por host: MCP da a cada agente (local, móvil o en la nube) la misma puerta hacia su cerebro en Markdown, mientras los plugins agregan skills nativas, hooks de sesión y empaquetado de un clic para no editar archivos a mano en cada máquina. Markdown plano y Git siguen siendo la fuente de verdad — sin bases de datos ni encierro de proveedor.

## Arquitectura en tres capas

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  CAPA 3 — PLUGINS LIVIANOS Y PAQUETES (UX nativa, cero config manual)   │
│  Claude Desktop (.mcpb) · Claude Code · Codex · Gemini/agy · Pi · OC    │
├─────────────────────────────────────────────────────────────────────────┤
│  CAPA 2 — SERVIDOR MCP UNIFICADO (`edu mcp`, un servidor, 2 transportes)│
│  Local stdio (`edu mcp`)  ·  Remoto Streamable HTTP (`edu mcp --http`)  │
│  Auth Bearer + descubrimiento RFC 9728 · --readonly · --write-folders   │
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

### 2. Claude Desktop (paquete `.mcpb` de un clic)

Descargue `edu.mcpb` desde [GitHub Releases](https://github.com/EduardoMoraga/edu/releases/latest) (o compílelo con `npm run build:mcpb`) y ábralo en Claude Desktop. Configure opcionalmente `edu_home` y `profile` una sola vez — funciona 100 % sin conexión vía stdio.

### 3. Codex CLI y Gemini CLI / Antigravity

```bash
# Codex CLI
codex plugin marketplace add EduardoMoraga/edu
codex plugin add edu@edu
edu setup

# Antigravity / Gemini CLI
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```

Si usa un `EDU_HOME` o perfil distinto al predeterminado en Codex, fije `--home` y `--profile` explícitamente en `edu mcp` dentro de `~/.codex/config.toml` para que el filtrado de entorno no pierda `EDU_HOME` (vea la [Guía de migración](MIGRATION-7-to-8.md#3-switch-codex-to-explicit---home-and---profile)). Quienes usan Gemini CLI pueden partir desde la plantilla de manifiesto en [templates/gemini-extension.json](../templates/gemini-extension.json). También compatibles de serie: [Pi](guides/pi.md), [OpenCode](guides/opencode.md), [Hermes](guides/hermes.md) y hosts sin MCP mediante [puertas CLI](guides/without-mcp.md).

### 4. Acceso remoto por Tailscale (Streamable HTTP)

Exponga su bóveda personal a agentes en sus dispositivos del tailnet (MacBook, Omarchy, Mac mini, FFM, iPhone por Tailscale) — solo lectura por defecto, limitado a loopback salvo que lo abra explícitamente con un token fuerte (≥ 32 caracteres). Los conectores web/móviles alojados en la nube (como Claude.ai web) requieren una URL pública HTTPS + OAuth 2.1.

```bash
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host <tailscale-ip> --allow-remote
```

Abra cualquier agente conectado y pregunte: **"¿qué recuerdas?"** (o *"what do you remember?"*) — Edu responde desde su cerebro con contexto listo para decidir (`edu_brief`).

## Tres verbos principales

| Comando | Qué hace |
|---|---|
| `edu join` | Conecta una máquina o sandbox en la nube al repositorio de su cerebro (`--profile personal` o `--profile cheil`) sin borrar notas locales. |
| `edu mcp` | Sirve el cerebro vía `stdio` local (por defecto) o Streamable HTTP remoto (`--http`), con `--home`, `--profile`, `--readonly` y `--write-folders`. |
| `edu sync` | Hace commit, rebase y push de su bóveda Markdown con Git. Los índices regenerados nunca bloquean el sync; los conflictos reales conservan ambos lados. |

### Divulgación progresiva

Empiece con los tres verbos anteriores y active lo demás solo cuando lo necesite:

- **Equipo multi-agente y orquestación:** delegue tareas o revisiones cruzadas de solo lectura (`edu crew`, `edu run`, `edu route`) con aprobación humana de especificación antes de construir. Vea [Arquitectura §5](ARCHITECTURE.md#5-how-the-pieces-work-together).
- **Evidencia y bandas de certeza (H0–H3):** cada nota transitiva (`D-` decisión, `H-` hipótesis, `C-` compromiso, `L-` lección) declara su banda (`verified`, `inferred`, `hypothesis`), verificaciones deterministas (`edu checks`) y métricas de recuperación (`edu metrics`, `edu bench`). Vea [Medición](guides/measurement-2.1.md) y [Aprendizaje](guides/learning-2.0.md).
- **Edu Deck en vivo:** siga agentes activos, estado del cerebro, tokens y compuertas de aprobación dentro de [Claude Code](guides/claude-code-deck.md), [Pi](guides/pi.md) u [OpenCode](guides/opencode.md), o en terminal con `edu deck` y `edu watch`.
- **Obsidian como ventana:** ejecute `edu vault` para enlazar los cerebros registrados en `~/EduVault` sin copiar notas, o `edu create <archivos> --name <agente>` para convertir documentos en un espacio listo para Obsidian.
- **Guías por host (en inglés):** [Claude Code](guides/claude-code.md) · [Codex](guides/codex.md) · [Pi](guides/pi.md) · [OpenCode](guides/opencode.md) · [Antigravity](guides/antigravity.md) · [Sin MCP](guides/without-mcp.md) · [Identidad de agentes](guides/agent-identity.md).

## Seguridad y propiedad de sus datos

- **Aislamiento estricto de perfiles:** `personal` y `cheil` separan carpeta home, cerebro, programador de sync y remoto Git — nunca comparten proceso, token, endpoint ni ruta. `--http` rechaza el perfil `cheil` salvo que pase `--allow-cheil-http` explícitamente.
- **Acceso remoto fail-closed:** `edu mcp --http` escucha solo en `127.0.0.1` y corre en `--readonly` por defecto. Exponerlo fuera de loopback exige `--allow-remote` más un token Bearer verificado en tiempo constante; las escrituras opcionales (`--readwrite`) pueden restringirse a carpetas relativas al cerebro con `--write-folders` (p. ej., `2-episodic,3-transitive`).
- **Aprobación humana en memoria canónica:** `edu_propose_canonical` crea propuestas; la verdad estable cambia solo cuando usted la aprueba (`edu brain approve`). La autonomía tiene un techo global explícito (`~/.edu/config.json`).
- **Quality hooks desactivados por defecto:** los plugins estándar se mantienen ligeros, sin formateadores ni guardias sorpresa. Actívelos por repositorio de confianza solo si los desea ([Quality Hooks](guides/quality-hooks.md)).
- **Dueño de su memoria para siempre:** Markdown plano + YAML + Git. Sin base de datos externa, sin telemetría, desinstalación reversible (`edu uninstall`), y su cerebro (`~/.edu`, `.edu/`) nunca se elimina.

## Actualización, desinstalación y contribución

```bash
edu update                     # verifica SHA256SUMS e instala la última versión de GitHub
edu uninstall --scope global   # revierte lo que escribió edu setup; nunca borra su cerebro
```

- **¿Actualiza desde v7.1?** Cero cambios en el formato de la bóveda — lea la [Guía de migración 7.1 → 8.0](MIGRATION-7-to-8.md) (respalde `EDU_HOME` y `~/Edu` primero).
- **¿Compila desde código fuente?** Vea [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Licencia:** [MIT](../LICENSE) © Eduardo Moraga
