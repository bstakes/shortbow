import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string;
let env: Record<string, string | undefined>;
function run(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, 'run', cli, ...args], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' });
  return { code: p.exitCode, out: p.stdout.toString(), error: p.stderr.toString() };
}
function json(...args: string[]): any {
  const result = run(...args, '--json');
  expect(result.code, result.error).toBe(0);
  return JSON.parse(result.out);
}
function capture(name: string, due?: string): any {
  const result = run('capture', '--json', ...(due === undefined ? [] : ['--due', due]), name);
  expect(result.code, result.error).toBe(0);
  return JSON.parse(result.out);
}
const contents = (path: string) => readFileSync(path, 'utf8');
const ids = (rows: any[]) => rows.map(row => row.id);
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-due-'));
  mkdirSync(join(root, 'config/shortbow'), { recursive: true });
  writeFileSync(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: join(root, 'work'), default_project: 'example' }));
  env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), TZ: 'America/Los_Angeles' };
  json('quest', 'Example', '--prefix', 'EX');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('capture, set, change, clear and nock due dates preserve unrelated bytes and hash guards', () => {
  const task = capture('Original thought', '2090-01-31');
  expect(task.due).toBe('2090-01-31');
  expect(task.content).toContain('due: 2090-01-31');
  expect(json('nock', task.id).due).toBe(task.due);
  const original = task.content.replace('kind: task', 'kind: task # identity\npriority: 2\ncustom: [one, two]');
  writeFileSync(task.path, original);
  const loaded = json('nock', task.id);
  const changed = json('task', task.id, '--due', '2090-03-01', '--if-match', loaded.hash);
  expect(changed.due).toBe('2090-03-01');
  expect(contents(task.path)).toBe(original.replace('2090-01-31', '2090-03-01'));
  expect(run('task', task.id, '--clear-due', '--if-match', loaded.hash).code).not.toBe(0);
  expect(contents(task.path)).toBe(changed.content);
  const cleared = json('task', task.id, '--clear-due', '--if-match', changed.hash);
  expect(cleared.due).toBeUndefined();
  expect(contents(task.path)).toBe(original.replace('due: 2090-01-31\n', ''));
  expect(json('task', task.id, '--clear-due').content).toBe(cleared.content);
  expect(json('task', task.id, '--due', '1w').due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('relative capture normalizes day, week, month and natural day inputs', () => {
  for (const input of ['5d', '1w', '2mo', 'in 3 months', 'tomorrow', 'next Friday', 'today']) {
    const task = capture(input, input);
    expect(task.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(task.content).toContain(`due: ${task.due}`);
  }
});

test('default list ordering is unchanged, explicit due sort is stable and undated last', () => {
  const a = capture('A', '2090-05-01'), b = capture('B', '2090-01-01'), c = capture('C'), d = capture('D', '2090-01-01');
  const original = ids(json('list'));
  const ties = original.filter((id: string) => [b.id, d.id].includes(id));
  expect(ids(json('list', '--sort', 'due'))).toEqual([...ties, a.id, c.id]);
  expect(ids(json('list'))).toEqual(original);
  expect(run('list').out).toContain('due 2090-05-01');
  json('task', b.id, '--priority', '1');
  expect(ids(json('list', '--sort', 'due', '--priority', '1'))).toEqual([b.id]);
});

test('inclusive range filters compose and exclude undated tasks', () => {
  const a = capture('A', '2090-01-01'), b = capture('B', '2090-01-31'), c = capture('C', '2090-02-01');
  capture('Undated');
  expect(ids(json('list', '--due-after', '2090-01-01', '--due-before', '2090-01-31', '--sort', 'due'))).toEqual([a.id, b.id]);
  expect(ids(json('list', '--due-after', '2090-01-31', '--due-before', '2090-01-31'))).toEqual([b.id]);
  expect(ids(json('list', '--due-after', '2090-02-01'))).toEqual([c.id]);
  expect(run('list', '--due-after', '2090-02-01', '--due-before', '2090-01-01').code).toBe(2);
});

test('overdue excludes today; past absolute and relative filter dates are valid', () => {
  const overdue = capture('Overdue'), today = capture('Today', 'today'), tomorrow = capture('Tomorrow', 'tomorrow');
  writeFileSync(overdue.path, overdue.content.replace('kind: task', 'due: 2000-01-01\nkind: task'));
  expect(json('nock', overdue.id).due).toBe('2000-01-01');
  expect(ids(json('list', '--overdue'))).toEqual([overdue.id]);
  expect(ids(json('list', '--overdue', '--due-after', '2000-01-01', '--due-before', 'today'))).toEqual([overdue.id]);
  expect(ids(json('list', '--due-before', 'yesterday'))).toEqual([overdue.id]);
  expect(ids(json('list', '--due-after', '-1w', '--due-before', 'tomorrow', '--sort', 'due'))).toEqual([today.id, tomorrow.id]);
});

test('due metadata survives archive, reopen, routing and project scopes', () => {
  const task = capture('Lifecycle', '2090-01-01');
  json('done', task.id);
  expect(json('list', '--sort', 'due')).toEqual([]);
  expect(ids(json('list', '--all', '--all-projects', '--due-before', '2090-01-01'))).toEqual([task.id]);
  const archived = json('nock', task.id);
  expect(archived.due).toBe('2090-01-01');
  expect(json('task', task.id, '--due', '2090-01-02').due).toBe('2090-01-02');
  json('reopen', task.id);
  json('quest', 'Other', '--prefix', 'OT');
  const current = json('nock', task.id);
  json('route', task.id, '--project', 'other', '--if-match', current.hash);
  expect(json('list', '--project', 'example', '--sort', 'due')).toEqual([]);
  expect(ids(json('list', '--project', 'other', '--due-after', '2090-01-02'))).toEqual([task.id]);
  expect(ids(json('list', '--all-projects', '--sort', 'due'))).toEqual([task.id]);
});

test('bad input and contradictory or misplaced flags never change records or consume capture IDs', () => {
  const task = capture('No invalid writes');
  const tasks = join(root, 'work/projects/example/tasks');
  for (const value of ['2000-01-01', 'yesterday', '-5d', '2090-02-30', 'tomorrow at 5pm', '', 'garbage']) {
    expect(run('task', task.id, '--due', value).code, value).toBe(2);
    expect(contents(task.path)).toBe(task.content);
    const captureResult = run('capture', '--due', value, 'Bad');
    expect(captureResult.code, `${value}: ${captureResult.error}`).toBe(2);
    expect(readdirSync(tasks).filter(name => name.endsWith('.md'))).toHaveLength(1);
  }
  for (const args of [[], ['--due', 'tomorrow', '--clear-due'], ['--due', 'tomorrow', '--priority', '1'], ['--due'], ['--clear-due', '--clear-priority'], ['--due', 'today', '--due', 'tomorrow']]) {
    expect(run('task', task.id, ...args).code).toBe(2);
    expect(contents(task.path)).toBe(task.content);
  }
  for (const args of [['list', '--due', 'today'], ['nock', task.id, '--overdue'], ['list', '--due-before', '2090-02-30'], ['capture', '--clear-due', 'Bad']]) expect(run(...args).code).toBe(2);
  expect(capture('Next').id).toBe('T-EX00002');
});

test('invalid declared due metadata is diagnosed, never coerced or silently overwritten', () => {
  const task = capture('Bad metadata');
  for (const value of ['2090-02-30', 'tomorrow', 'null', 'true', '123', '[2090-01-01]']) {
    const bytes = task.content.replace('kind: task', `due: ${value}\nkind: task`);
    writeFileSync(task.path, bytes);
    expect(run('nock', task.id).code).not.toBe(0);
    const listed = run('list', '--json');
    expect(listed.error).toContain(task.path);
    expect(JSON.parse(listed.out)).toEqual([]);
    expect(run('task', task.id, '--clear-due').code).not.toBe(0);
    expect(contents(task.path)).toBe(bytes);
  }
});
