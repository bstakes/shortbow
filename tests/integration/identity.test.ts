import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-identity-')); app = new Shortbow(join(root, 'work')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
test('adoption adds missing completion to an existing stable identity without reassigning it', () => {
  const folder = app.prepare('foo'), path = join(folder, 'mobile.md');
  const original = '---\nkind: task\nid: T-mobile\ncustom: [x, y]\n---\nKeep exact body\n';
  writeFileSync(path, original);
  const adopted = app.adopt(path, hash(original));
  expect(adopted.id).toBe('T-mobile');
  expect(adopted.done).toBe(false);
  expect(readFileSync(path, 'utf8')).toBe(original.replace('---\nkind:', '---\ndone: false\nkind:'));
});
test('adoption refuses an already duplicated ID without changing either note', () => {
  const task = app.capture('Original', { general: true });
  const folder = app.prepare('foo'), path = join(folder, 'duplicate.md');
  writeFileSync(path, task.content);
  expect(() => app.adopt(path, task.hash)).toThrow('Duplicate');
  expect(readFileSync(path, 'utf8')).toBe(task.content);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});
test('non-UTF-8 notes cannot be silently normalized by mutations', () => {
  const task = app.capture('Original', { general: true });
  const invalid = Buffer.concat([Buffer.from(task.content), Buffer.from([0xff])]);
  writeFileSync(task.path, invalid);
  expect(() => app.complete(task.id!, true, hash(invalid))).toThrow('UTF-8');
  expect(readFileSync(task.path)).toEqual(invalid);
});
test('CLI rejects irrelevant flags and missing required inputs without touching configuration', () => {
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'absent-config') };
  for (const args of [['done', 'T-x', '--file', 'oops'], ['update', 'T-x'], ['artifact', 'add', 'T-x', '--stdin'], ['adopt', 'missing.md']]) {
    const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args, '--json'], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' });
    expect(result.exitCode).toBe(2); expect(result.stdout.length).toBe(0);
  }
});
test('repeated contradictory project options capture once in General with a warning', () => {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root }));
  const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), 'capture', '--json', '--project', 'foo', '--project', 'bar', 'Keep me'], { cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe' });
  expect(result.exitCode).toBe(0);
  const task = JSON.parse(result.stdout.toString());
  expect(task.project).toBeNull(); expect(task.warning).toBeTruthy();
  expect(app.list({ general: true })).toHaveLength(1);
});
