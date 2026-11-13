import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSet, Shortbow } from '../../src/shortbow.ts';
import { Failure } from '../../src/storage.ts';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-capture-first-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function stale(action: () => unknown) {
  try { action(); throw new Error('Expected stale failure'); }
  catch (e) { expect(e).toBeInstanceOf(Failure); expect((e as Failure).code).toBe(3); }
}
test('config replacement and expected hash share the pre-hook snapshot', () => {
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(root, 'config');
  const dir = join(root, 'config/shortbow'); mkdirSync(dir, { recursive: true });
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ work_root: join(root, 'old'), custom: 'old' }));
  const external = JSON.stringify({ work_root: join(root, 'external'), custom: 'new' });
  try {
    stale(() => configSet(join(root, 'new'), () => writeFileSync(path, external)));
    expect(readFileSync(path, 'utf8')).toBe(external);
    expect(readdirSync(dir)).toEqual(['config.json']);
  } finally { if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous; }
});
test('marker replacement and expected hash share the pre-hook snapshot', () => {
  const cwd = process.cwd();
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git/objects'), { recursive: true });
  mkdirSync(join(repo, '.git/refs/heads'), { recursive: true });
  writeFileSync(join(repo, '.git/HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(repo, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  const path = join(repo, '.shortbow.json');
  writeFileSync(path, JSON.stringify({ version: 1, project: 'old', custom: 'old' }));
  const external = JSON.stringify({ version: 1, project: 'external', custom: 'new' });
  try {
    process.chdir(repo);
    const app = new Shortbow(join(root, 'work'));
    app.quest('new', undefined, false, 'NW');
    stale(() => app.link('new', true, () => writeFileSync(path, external)));
    expect(readFileSync(path, 'utf8')).toBe(external);
    expect(readdirSync(repo).sort()).toEqual(['.git', '.shortbow.json']);
  } finally { process.chdir(cwd); }
});
for (const source of ['literal', 'stdin', 'file']) test(`missing project value recovers ${source} input once`, () => {
  const app = new Shortbow(join(root, 'work'), 'inbox');
  app.quest('inbox', undefined, false, 'IN');
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  const file = join(root, 'thought.md'); writeFileSync(file, 'Keep exact thought\n');
  const args = source === 'literal' ? ['--', 'Keep exact thought'] : source === 'stdin' ? ['--stdin'] : ['--file', file];
  const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), 'capture', '--json', '--project', ...args], { cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdin: Buffer.from('Keep exact thought\n'), stdout: 'pipe', stderr: 'pipe' });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  const task = JSON.parse(result.stdout.toString());
  expect(task.project).toBe('inbox'); expect(task.warning).toBeTruthy();
  expect(readFileSync(task.path, 'utf8')).toContain('Keep exact thought');
  expect(app.list({ project: 'inbox' })).toHaveLength(1);
});
for (const option of ['--file', '--if-match', '--name', '--work-root']) test(`missing non-routing value ${option} remains a usage error`, () => {
  const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), 'capture', '--json', option, '--', 'Keep'], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
  expect(result.exitCode).toBe(2); expect(result.stdout.length).toBe(0);
});
