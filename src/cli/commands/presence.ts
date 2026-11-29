/** `edu presence [touch]`: which agents are live in this profile, and how an agent registers itself. */
import type { Command } from 'commander';
import { identifyAgent } from '../../core/agent.js';
import { listPresence, touchPresence, type PresenceEntry } from '../../presence/presence.js';
import type { CliContext } from '../context.js';
import { action, printJson } from '../kit.js';
import { sessionEnv } from '../workspace.js';

const TEXT = {
  en: { none: 'No agent has registered in this profile. An agent registers with: edu presence touch', live: 'live', idle: 'idle', ago: '{age} ago', registered: 'Registered {agent} in {profile} ({host}, pid {pid})' },
  es: { none: 'Ningún agente se ha registrado en este perfil. Un agente se registra con: edu presence touch', live: 'activo', idle: 'inactivo', ago: 'hace {age}', registered: 'Registrado {agent} en {profile} ({host}, pid {pid})' },
} as const;
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? `{${key}}`));

function age(entry: PresenceEntry, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(entry.seenAt)) / 1000));
  return seconds < 120 ? `${seconds}s` : seconds < 7200 ? `${Math.round(seconds / 60)}m` : `${Math.round(seconds / 3600)}h`;
}

export function registerPresence(program: Command, ctx: CliContext): void {
  const presence = program
    .command('presence')
    .description('which agents are live in this profile')
    .option('--json', 'machine-readable output')
    .action(
      action<{ json?: boolean }>(ctx, async ({ g, opts }) => {
        const entries = await listPresence(sessionEnv(ctx));
        if (g.json || opts.json) return printJson(ctx, entries);
        const m = TEXT[g.lang];
        if (!entries.length) return ctx.out(m.none);
        const now = Date.now();
        for (const entry of entries) {
          ctx.out(`${entry.agent.padEnd(9)} ${(entry.live ? m.live : m.idle).padEnd(9)} ${entry.profile.padEnd(9)} ${entry.host}  pid ${entry.pid}  ${fill(m.ago, { age: age(entry, now) })}`);
        }
      }),
    );

  presence
    .command('touch')
    .description('register this agent (EDU_AGENT, else the host it runs under, else cli) in the profile, or refresh its heartbeat; for hooks and copy-paste doors')
    .option('--json', 'machine-readable output')
    .action(
      action<{ json?: boolean }>(ctx, async ({ g, opts }) => {
        const record = await touchPresence(sessionEnv(ctx), identifyAgent({ env: ctx.env }));
        if (g.json || opts.json) return printJson(ctx, record);
        ctx.out(fill(TEXT[g.lang].registered, { agent: record.agent, profile: record.profile, host: record.host, pid: record.pid }));
      }),
    );
}
