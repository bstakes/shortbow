import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
function snapshot(path = app.root): unknown {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(entry =>
    [entry.name, entry.isDirectory() ? snapshot(join(path, entry.name)) : readFileSync(join(path, entry.name)).toString('hex')]);
}
function cli(args: string[], cwd = root) {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args], {
    cwd, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
for (const projects of [['foo', 'foo'], ['foo', 'bar']]) test(`repeated project options ${projects.join('/')} fail without writes`, () => {
  const before = snapshot();
  const result = cli(['capture', '--json', '--project', projects[0]!, '--project', projects[1]!, 'Keep me']);
  expect(result.exitCode).toBe(2); expect(result.stdout.length).toBe(0);
  expect(snapshot()).toEqual(before);
});
test('global lookup and all-project listing ignore legacy files, including duplicate identities', () => {
  const task = app.capture('Project owned', { project: 'foo' });
  const legacy = join(app.root, 'unassigned'); mkdirSync(legacy);
  const raw = '---\nkind: task\nid: T-legacy\ndone: false\n---\nKeep legacy body\n';
  writeFileSync(join(legacy, 'identified.md'), raw);
  writeFileSync(join(legacy, 'duplicate.md'), task.content);
  writeFileSync(join(legacy, 'broken.md'), '---\nid: [\n');
  const before = snapshot();
  expect(app.find(task.id!).path).toBe(task.path);
  expect(() => app.find('T-legacy')).toThrow();
  expect(app.list({}, true, true).map(item => item.id)).toEqual([task.id]);
  expect(snapshot()).toEqual(before);
});
test('known-ID operations use global project-owned lookup unless explicitly constrained', () => {
  const task = app.capture('Other project', { project: 'foo' });
  expect(app.find(task.id!).project).toBe('foo');
  expect(() => app.find(task.id!, { project: 'inbox' })).toThrow();
  expect(app.find(task.id!, { project: 'foo' }).path).toBe(task.path);
  const moved = app.route(task.id!, { project: 'inbox' }, task.hash);
  expect(moved.project).toBe('inbox'); expect(moved.content).toBe(task.content);
  expect(app.find(task.id!, { project: 'inbox' }).path).toBe(moved.path);
});
function repository() {
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git/objects'), { recursive: true });
  mkdirSync(join(repo, '.git/refs/heads'), { recursive: true });
  writeFileSync(join(repo, '.git/HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(repo, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  return repo;
}
for (const marker of ['{broken', '{"version":1,"project":"missing"}', '{"version":1,"project":"Bad/ID"}']) test(`broken binding never falls back: ${marker}`, () => {
  const repo = repository(); writeFileSync(join(repo, '.shortbow.json'), marker);
  const before = snapshot();
  for (const args of [['capture', '--json', 'No fallback'], ['list', '--json'], ['archive', '--json']]) {
    const result = cli(args, repo);
    expect(result.exitCode).not.toBe(0); expect(result.stdout.length).toBe(0);
    expect(snapshot()).toEqual(before);
  }
  const explicit = cli(['capture', '--project', 'foo', '--json', 'Explicit bypass'], repo);
  expect(explicit.exitCode, explicit.stderr.toString()).toBe(0);
  expect(JSON.parse(explicit.stdout.toString()).project).toBe('foo');
  expect(JSON.parse(explicit.stdout.toString())).not.toHaveProperty('warning');
});
test('selection precedence is explicit project, local binding, then configured default', () => {
  const repo = repository();
  const marker = join(repo, '.shortbow.json');
  writeFileSync(marker, '{"version":1,"project":"foo"}');
  for (const [cwd, options, project] of [[root, [], 'inbox'], [repo, [], 'foo'], [repo, ['--project', 'inbox'], 'inbox']] as const) {
    const result = cli(['capture', '--json', ...options, 'Selected'], cwd);
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    const task = JSON.parse(result.stdout.toString());
    expect(task.project).toBe(project); expect(task).not.toHaveProperty('warning');
    const listed = cli(['list', '--json', ...options], cwd);
    expect(listed.exitCode, listed.stderr.toString()).toBe(0);
    expect(JSON.parse(listed.stdout.toString()).every((item: { project: string }) => item.project === project)).toBe(true);
  }
  expect(readFileSync(marker, 'utf8')).toBe('{"version":1,"project":"foo"}');
});
for (const project of ['missing', 'Bad/ID']) test(`explicit project ${project} is validated consistently without writes`, () => {
  const before = snapshot();
  for (const args of [['capture', '--project', project, '--json', 'No fallback'], ['list', '--project', project, '--json'], ['archive', '--project', project, '--json']]) {
    const result = cli(args); expect(result.exitCode).not.toBe(0); expect(result.stdout.length).toBe(0);
    expect(snapshot()).toEqual(before);
  }
});

for (const flag of ['--unassigned', '--general']) test(`removed selector ${flag} is rejected without writes`, () => {
  const task = app.capture('Keep project task', { project: 'foo' });
  const before = snapshot();
  for (const args of [['capture', flag, '--json', 'No write'], ['list', flag, '--json'], ['show', task.id!, flag, '--json'], ['route', task.id!, flag, '--if-match', task.hash, '--json']]) {
    const result = cli(args); expect(result.exitCode).toBe(2); expect(result.stdout.length).toBe(0);
    expect(snapshot()).toEqual(before);
  }
});
