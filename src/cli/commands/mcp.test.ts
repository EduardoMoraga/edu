import { describe, expect, it } from 'vitest';
import { createProgram } from '../program.js';

describe('edu mcp command wiring', () => {
  it('registers mcp once with grouped help sections, --remote preset, and examples', () => {
    const program = createProgram({}, { exitOverride: true });
    const mcpCommands = program.commands.filter((command) => command.name() === 'mcp');
    expect(mcpCommands).toHaveLength(1);
    const help = mcpCommands[0]!.helpInformation();
    expect(help).toContain('Workspace & profile:');
    expect(help).toContain('HTTP server:');
    expect(help).toContain('Access policy:');
    expect(help).toContain('--remote <host>');
    expect(help).toMatch(/with --http --readwrite \(or over stdio\)/);
    expect(help).toMatch(/read-only by\s+default/);
    expect(help).toMatch(/EDU_MCP_TOKEN_FILE/);
    expect(help).toMatch(/off\s+loopback/);
    // Examples are attached via addHelpText('after', ...) and rendered when outputting help.
    const out: string[] = [];
    const printable = createProgram({ out: (line) => out.push(line), err: () => undefined }, { exitOverride: true });
    printable.commands.find((command) => command.name() === 'mcp')!.outputHelp();
    const fullHelp = out.join('\n');
    expect(fullHelp).toContain('Examples:');
    expect(fullHelp).toContain('edu mcp --remote <tailscale-ip>');
  });
});
