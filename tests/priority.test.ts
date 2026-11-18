import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
function capture(name: string): any {
  const result = run('capture', '--json', name);
  expect(result.code, result.error).toBe(0);
  return JSON.parse(result.out);
}
const contents = (path: string) => readFileSync(path, 'utf8');
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-priority-'));
  mkdirSync(join(root, 'config/shortbow'), { recursive: true });
  writeFileSync(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: join(root, 'work'), default_project: 'example' }));
  env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') };
  json('quest', 'Example', '--prefix', 'EX');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('set, change, clear and read priority while preserving unrelated metadata and body', () => {
  const task = capture('Keep this thought');
  const original = contents(task.path).replace('kind: task', 'kind: task # identity\ncustom: [one, two]');
  writeFileSync(task.path, original);
  const first = json('task', task.id, '--priority', '12');
  expect(first.priority).toBe(12);
  expect(json('nock', task.id).priority).toBe(12);
  expect(contents(task.path)).toContain('priority: 12');
  const second = json('task', task.id, '--priority', '2', '--if-match', first.hash);
  expect(second.priority).toBe(2);
  const stale = run('task', task.id, '--clear-priority', '--if-match', first.hash);
  expect(stale.code).not.toBe(0);
  expect(contents(task.path)).toContain('priority: 2');
  const cleared = json('task', task.id, '--clear-priority', '--if-match', second.hash);
  expect(cleared.priority ?? null).toBeNull();
  expect(contents(task.path)).toBe(original);
});

test('default order is unchanged; numeric sort and exact filtering are explicit', () => {
  const a = capture('A'), b = capture('B'), c = capture('C'), d = capture('D');
  const original = json('list').map((t: any) => t.id);
  for (const [task, priority] of [[a, 10], [b, 2], [d, 2]] as const) {
    writeFileSync(task.path, contents(task.path).replace('kind: task', `priority: ${priority}\nkind: task`));
  }
  expect(json('list').map((t: any) => t.id)).toEqual(original);
  const ties = original.filter((id: string) => [b.id, d.id].includes(id));
  expect(json('list', '--sort', 'priority').map((t: any) => t.id)).toEqual([...ties, a.id, c.id]);
  expect(json('quiver', 'list', '--priority', '2').map((t: any) => t.id)).toEqual(ties);
  expect(json('list', '--priority', '1')).toEqual([]);
  expect(run('list', '--sort', 'unknown').code).toBe(2);
  expect(run('nock', a.id, '--priority', '1').code).toBe(2);
});

test('invalid CLI priorities and contradictory options never write', () => {
  const task = capture('No invalid writes');
  for (const value of ['0', '-1', '1.5', 'NaN', 'Infinity', '1e2', '9007199254740992', '']) {
    const result = run('task', task.id, '--priority', value);
    expect(result.code, value).toBe(2);
    expect(result.error).toContain('positive');
    expect(contents(task.path)).toBe(task.content);
    expect(run('list', '--priority', value).code).toBe(2);
  }
  for (const options of [[], ['--priority', '1', '--clear-priority'], ['--priority'], ['--priority', '1', '--priority', '2']]) {
    expect(run('task', task.id, ...options).code).toBe(2);
    expect(contents(task.path)).toBe(task.content);
  }
});

test('priority survives completion, archive and reopening, with scoped list flags', () => {
  const task = capture('Lifecycle');
  json('task', task.id, '--priority', '1');
  json('done', task.id);
  expect(json('list', '--priority', '1')).toEqual([]);
  expect(json('list', '--all', '--all-projects', '--sort', 'priority', '--priority', '1').map((t: any) => t.id)).toEqual([task.id]);
  expect(json('nock', task.id).priority).toBe(1);
  expect(json('task', task.id, '--priority', '3').priority).toBe(3);
  json('reopen', task.id);
  expect(json('list', '--project', 'example', '--priority', '3').map((t: any) => t.id)).toEqual([task.id]);
});

test('invalid Obsidian metadata is diagnosed rather than coerced or overwritten', () => {
  const task = capture('Bad metadata');
  for (const value of ['0', '-2', '1.5', '"2"', 'null', 'true', '[1]']) {
    const bytes = task.content.replace('kind: task', `priority: ${value}\nkind: task`);
    writeFileSync(task.path, bytes);
    expect(run('nock', task.id).code).not.toBe(0);
    const list = run('list', '--json');
    expect(list.error).toContain(task.path);
    expect(JSON.parse(list.out)).toEqual([]);
    expect(run('task', task.id, '--priority', '1').code).not.toBe(0);
    expect(contents(task.path)).toBe(bytes);
  }
});
