import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = 'server/edu.mjs';

// Use the same stdio entry as `edu mcp`. Desktop's launch directory is not a workspace.
// The configured vault profile is a guard, independent of EDU_MCP_PROFILE (tool surface).
const runtime = `
import { isAbsolute } from 'node:path';
import { Command } from 'commander';
import { brainPath, withBrainDir } from './src/brain/location.ts';
import { processContext } from './src/cli/context.ts';
import { registerCrew } from './src/cli/commands/crew.ts';
import { registerMcpProject } from './src/cli/commands/mcp.ts';
import { physicalPath } from './src/mcp/http.ts';
import { loadSessionProfile, parseProfileId, sameProfileHome } from './src/profile/profile.ts';

const program = new Command('edu');
const home = process.env.EDU_HOME?.trim();
if (home && !isAbsolute(home)) throw new Error('Edu home must be absolute');
const profile = await loadSessionProfile({ env: process.env });
const requested = process.env.EDU_BUNDLE_PROFILE?.trim();
if (requested && parseProfileId(requested) !== profile.id) throw new Error('Edu profile does not match the selected home');
process.env.EDU_HOME = profile.home;
const location = await withBrainDir({ scope: 'global', root: profile.home });
if (!sameProfileHome(await physicalPath(brainPath(location)), await physicalPath(profile.brain))) {
  throw new Error('Configured brain does not match the selected profile');
}
if (process.argv[2] === 'mcp') {
  if (process.env.EDU_LOCK_WORKSPACE === '1') throw new Error('Desktop requires the global workspace');
  process.env.EDU_PROJECT = 'global';
  program.command('mcp');
  registerMcpProject(program, processContext());
} else if (process.argv[2] === 'crew' && process.argv[3] === 'worker') {
  // Detached workers re-enter process.argv[1]. Keep the CLI's policy and job digest checks.
  registerCrew(program, processContext());
} else throw new Error('Expected mcp or crew worker');
await program.parseAsync(process.argv);
`;

// ZIP32, fixed 1980-01-01 timestamp, UTF-8 names and raw DEFLATE. No shell or native zip utility.
function zip(files: Map<string, Uint8Array>): Buffer {
  const records: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, data] of files) {
    const name = Buffer.from(path);
    const body = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    records.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, index, end]);
}

export async function buildMcpb(output = join(root, 'dist')): Promise<string> {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const manifest = {
    manifest_version: '0.3', name: 'edu', display_name: 'Edu', version: pkg.version,
    description: pkg.description, author: { name: pkg.author }, license: pkg.license,
    compatibility: { runtimes: { node: pkg.engines.node } },
    server: {
      type: 'node', entry_point: entry,
      mcp_config: {
        command: 'node', args: ['${__dirname}/' + entry, 'mcp'],
        env: { EDU_HOME: '${user_config.edu_home}', EDU_BUNDLE_PROFILE: '${user_config.profile}' },
      },
    },
    user_config: {
      edu_home: { type: 'directory', title: 'Edu home', description: 'Folder containing EDU.md and the brain.', required: false, default: '${HOME}/.edu' },
      profile: { type: 'string', title: 'Vault profile', description: 'Require personal or cheil. Leave empty to use the selected home’s profile.', required: false, default: '' },
    },
  };
  // tsup's normal CLI build leaves npm imports external. Inline them for offline use.
  const result = await build({
    stdin: { contents: runtime, resolveDir: root }, bundle: true, write: false,
    platform: 'node', target: 'node22', format: 'esm',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  const files = new Map<string, Uint8Array>([
    ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))],
    [entry, result.outputFiles[0]!.contents],
  ]);
  for (const path of ['package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'templates/EDU.md']) {
    files.set(path, await readFile(join(root, path)));
  }
  for (const dir of ['agents', 'playbooks', 'skills']) {
    const base = join(root, 'templates', dir);
    for (const path of (await readdir(base, { recursive: true })).sort()) {
      if (path.endsWith('.md')) files.set(`templates/${dir}/${path.replaceAll('\\', '/')}`, await readFile(join(base, path)));
    }
  }
  await mkdir(output, { recursive: true });
  const archive = join(output, 'edu.mcpb');
  await writeFile(archive, zip(files));
  return archive;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (values.out !== undefined && !values.out.trim()) throw new Error('--out requires a directory');
  console.log(await buildMcpb(values.out === undefined ? undefined : resolve(values.out)));
}
