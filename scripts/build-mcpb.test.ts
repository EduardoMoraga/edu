import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { isolatedEnv } from '../src/test-support/isolation.js';
import { buildMcpb } from './build-mcpb.js';

// Read through the central directory, as an installer would. No platform unzip or symlinks.
function unpack(zip: Buffer) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  let cursor = zip.readUInt32LE(end + 16);
  expect(cursor + zip.readUInt32LE(end + 12)).toBe(end);
  const files = new Map<string, Buffer>();
  while (cursor < end) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    expect(zip.readUInt16LE(cursor + 10)).toBe(8);
    const local = zip.readUInt32LE(cursor + 42);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const size = zip.readUInt16LE(cursor + 28);
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + size);
    expect(name).not.toMatch(/\\|:|^\/|(^|\/)\.\.(\/|$)/);
    expect(zip.toString('utf8', local + 30, local + 30 + size)).toBe(name);
    const start = local + 30 + size + zip.readUInt16LE(local + 28);
    const data = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(cursor + 20)));
    expect(data.length).toBe(zip.readUInt32LE(cursor + 24));
    expect(crc32(data)).toBe(zip.readUInt32LE(cursor + 16));
    files.set(name, data);
    cursor += 46 + size + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
  }
  expect(files.size).toBe(zip.readUInt16LE(end + 10));
  return files;
}

it('ships a self-contained Node MCPB that starts on stdio and rejects a mismatched profile', async () => {
  const root = await mkdtemp(join(tmpdir(), 'edu desktop '));
  try {
    const files = unpack(await readFile(await buildMcpb(root)));
    for (const [name, data] of files) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), data);
    }
    expect([...files.keys()]).toEqual(expect.arrayContaining(['LICENSE', 'README.md', 'templates/EDU.md']));
    const manifest = JSON.parse(files.get('manifest.json')!.toString());
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    const entry = manifest.server.entry_point;
    expect(files.has(entry)).toBe(true);
    const field = { required: false, title: expect.any(String), description: expect.any(String) };
    expect(manifest).toMatchObject({
      manifest_version: '0.3', name: 'edu', version: pkg.version, description: pkg.description, author: { name: pkg.author },
      server: { type: 'node', mcp_config: {
        command: 'node', args: ['${__dirname}/' + entry, 'mcp'],
        env: { EDU_HOME: '${user_config.edu_home}', EDU_BUNDLE_PROFILE: '${user_config.profile}' },
      } },
      user_config: { edu_home: { ...field, type: 'directory' }, profile: { ...field, type: 'string' } },
    });

    const home = join(root, 'selected home');
    const env = { ...isolatedEnv(root), SystemRoot: process.env.SystemRoot, EDU_HOME: home, EDU_CEILING_DIRECTORIES: root };
    const run = (profile: string, selected = home) => spawnSync(process.execPath, manifest.server.mcp_config.args.map((arg: string) => arg.replace('${__dirname}', root)), {
      cwd: root, encoding: 'utf8', timeout: 8000,
      env: { ...env, EDU_HOME: selected, EDU_BUNDLE_PROFILE: profile },
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n',
    });
    // A first launch through a symlink or junction must accept the same, still-missing physical brain.
    const physical = join(await realpath(root), 'physical home');
    const alias = join(root, 'linked home');
    await mkdir(physical);
    await symlink(physical, alias, process.platform === 'win32' ? 'junction' : 'dir');
    await writeFile(join(physical, 'profile.json'), JSON.stringify({
      id: 'personal', home: alias, brain: join(physical, 'brain'), remote: 'EduardoMoraga/edu-vault',
    }));
    const first = run('personal', alias);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout).result.serverInfo.name).toBe('edu');
    const result = run('personal');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).result.serverInfo).toMatchObject({ name: 'edu', version: pkg.version });
    const worker = spawnSync(process.execPath, [join(root, entry), 'crew', 'worker', 'fixture'], {
      cwd: root, encoding: 'utf8', timeout: 8000, env,
    });
    expect(worker.stderr).toContain('Crew worker refused');
    const mismatch = run('cheil');
    expect(mismatch.status).toBe(1);
    expect(mismatch.stderr).toContain('profile does not match');
    await mkdir(home, { recursive: true });
    await writeFile(join(home, 'config.json'), JSON.stringify({ brainDir: 'other' }));
    expect(run('personal').stderr).toContain('Configured brain does not match');
  } finally { await rm(root, { recursive: true, force: true }); }
}, 40_000);
