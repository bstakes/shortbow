import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-identity-')); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('foo', undefined, false, 'FO'); });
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
  const task = app.capture('Original', { project: 'inbox' });
  const folder = app.prepare('foo'), path = join(folder, 'duplicate.md');
  writeFileSync(path, task.content);
  expect(() => app.adopt(path, task.hash)).toThrow('Duplicate');
  expect(readFileSync(path, 'utf8')).toBe(task.content);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});
test('non-UTF-8 notes cannot be silently normalized by mutations', () => {
  const task = app.capture('Original', { project: 'inbox' });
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
test('repeated contradictory project options capture once in configured default with a warning', () => {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), 'capture', '--json', '--project', 'foo', '--project', 'bar', 'Keep me'], { cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe' });
  expect(result.exitCode).toBe(0);
  const task = JSON.parse(result.stdout.toString());
  expect(task.project).toBe('inbox'); expect(task.warning).toBeTruthy();
  expect(app.list({ project: 'inbox' })).toHaveLength(1);
});
test('pending unassigned adoption fails without consuming a project ID or changing bytes', () => {
  const path = join(app.prepare(null), 'mobile.md');
  const raw = '---\nkind: task\ndone: false\ncustom: keep\n---\nKeep mobile body\n';
  writeFileSync(path, raw);
  expect(app.list({ unassigned: true })[0]!.id).toBeNull();
  expect(() => app.adopt(path, hash(raw))).toThrow('project prefix');
  expect(readFileSync(path, 'utf8')).toBe(raw);
  expect(app.capture('First project task', { project: 'inbox' }).id).toBe('T-IN00001');
});
for (const scope of [{ general: true }, { unassigned: true }]) test(`legacy scope ${JSON.stringify(scope)} permits ID mutations but rejects new destinations`, () => {
  const path = join(app.prepare(null), 'identified.md');
  const raw = '---\nkind: task\nid: T-mobile\ndone: false\n---\nKeep legacy body\n';
  writeFileSync(path, raw);
  expect(app.find('T-mobile', scope).path).toBe(path);
  expect(app.list(scope).map(task => task.id)).toEqual(['T-mobile']);
  expect(() => app.capture('Forbidden', scope)).toThrow('legacy unassigned');
  expect(() => app.route('T-mobile', scope, hash(raw))).toThrow('legacy storage');
  expect(readFileSync(path, 'utf8')).toBe(raw);
  expect(app.complete('T-mobile', true, hash(raw)).done).toBe(true);
});
