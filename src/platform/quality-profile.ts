export const QUALITY_HOSTS = ['claude', 'codex', 'agy'] as const;
export type QualityHost = typeof QUALITY_HOSTS[number];

export function qualityProfile(host: QualityHost) {
  const guard = { type: 'command', command: `edu hook guard-delete --host ${host}`, timeout: 10 };
  const stop = { type: 'command', command: `edu hook format-typecheck --host ${host}`, timeout: 20 };
  if (host === 'agy') return { 'edu-quality': {
    PreToolUse: [{ matcher: '^run_command$', hooks: [guard] }],
    Stop: [stop],
  } };
  return { hooks: {
    PreToolUse: [{ matcher: host === 'codex' ? '^Bash$' : '^(Bash|PowerShell)$', hooks: [guard] }],
    Stop: [{ hooks: [stop] }],
  } };
}
