import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { packageTemplatesDir } from '../platform/package.js';
import { createClaudeIntegration } from './claude.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'edu-claude-voice-'));
  dirs.push(base);
  const root = join(base, 'project');
  const home = join(base, 'home');
  await mkdir(join(root, '.edu'), { recursive: true });
  await mkdir(home);
  return { root, home, templatesDir: packageTemplatesDir() };
}

async function outputStyle(root: string, home: string, templatesDir: string): Promise<string> {
  const plan = await createClaudeIntegration({ home, templatesDir }).plan('project', root);
  const style = plan.find(action => action.description === 'Install Edu output style');
  return style?.content ?? '';
}

describe('Claude EDU.md voice', () => {
  it('copies the Voice paragraph from a regular EDU.md', async () => {
    const { root, home, templatesDir } = await fixture();
    await writeFile(join(root, '.edu/EDU.md'), '**Voice.** Crisp and specific.\n\nMore contract.\n');
    expect(await outputStyle(root, home, templatesDir)).toContain('**Voice.** Crisp and specific.');
  });

  it('does not follow a symlinked EDU.md into the output style', async () => {
    const { root, home, templatesDir } = await fixture();
    const target = join(root, 'secret-voice.md');
    await writeFile(target, '**Voice.** SECRET-VOICE-TARGET\n');
    await symlink(target, join(root, '.edu/EDU.md'));
    const style = await outputStyle(root, home, templatesDir);
    expect(style).not.toContain('SECRET-VOICE-TARGET');
    expect(style).toContain('Direct, warm, evidence-first.');
  });
});
