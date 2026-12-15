import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ProjectView } from '../src/project-view.ts';
import type { Task } from '../src/shortbow.ts';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string, projectDir: string;
function run(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, 'run', cli, ...args], {
    cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), TZ: 'UTC' }, stdout: 'pipe', stderr: 'pipe',
  });
  return { code: p.exitCode, out: p.stdout.toString(), error: p.stderr.toString() };
}
function json<T = unknown>(...args: string[]): T {
  const n = ['project', 'quiver', 'question'].includes(args[0]!) ? 2 : 1;
  const result = run(...args.slice(0, n), '--json', ...args.slice(n));
  expect(result.code, result.error).toBe(0);
  return JSON.parse(result.out);
}
const view = (...args: string[]) => json<ProjectView>('project', 'view', ...args);
const ids = (result: ProjectView) => result.tasks.map(task => task.id);
function capture(name: string, priority?: number, due?: string) {
  const task = json<Task>('capture', '--filename', name, `Capture ${name}`);
  // Import existing dates, including overdue dates the CLI won't let users set today.
  const fields = [priority === undefined ? '' : `priority: ${priority}\n`, due ? `due: ${due}\n` : ''].join('');
  if (fields) writeFileSync(task.path, task.content.replace('kind:', `${fields}kind:`));
  return { ...task, id: task.id! };
}
function snapshot(dir: string): [string, string | null][] {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry): [string, string | null][] => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? [[path, null], ...snapshot(path)] : [[path, readFileSync(path).toString('base64')]];
  });
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-project-view-'));
  mkdirSync(join(root, 'config/shortbow'), { recursive: true });
  writeFileSync(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: join(root, 'work'), default_project: 'example' }));
  json('quest', 'Example', '--prefix', 'EX');
  projectDir = join(root, 'work/projects/example');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('project view shares task reasons and references across formats, with audience-specific ordering', () => {
  const raw = capture('raw-capture', 1, '2000-01-01');
  const prepared = capture('prepared', 2, '2090-01-01');
  const resumed = capture('resumed');
  const archived = capture('archived');
  const source = join(root, 'brief.md');
  writeFileSync(source, 'An agreed brief.\n');
  json('draw', prepared.id, '--file', source, '--if-match', json<Task>('nock', prepared.id).hash);
  const checkpoint = json<{ path: string }>('checkpoint', resumed.id, '--file', source);
  json('done', archived.id, '--if-match', archived.hash);
  const first = json<{ hash: string; path: string }>('hone', prepared.id, '--title', 'Questions', 'Which format should we use?');
  const second = json<{ hash: string }>('hone', prepared.id, '--group', '001', '--if-match', first.hash, 'Which title should we display?');
  const humanReply = json<{ entry_id: string; hash: string }>('question', 'reply', prepared.id, '001', 'q2', '--speaker', 'user', '--if-match', second.hash, 'Use the task title.');
  json('question', 'reply', prepared.id, '001', 'q2', '--speaker', 'agent', '--if-match', humanReply.hash, 'I will check this.');
  const note = join(projectDir, 'tasks/inbox.md');
  writeFileSync(note, '# New thought\n');
  writeFileSync(join(projectDir, 'tasks/reference.md'), '---\nkind: reference\n---\n# Reference\n');
  const before = snapshot(join(root, 'work'));

  const human = view(), agent = view('--audience', 'agent');
  expect(human.warnings).toEqual([]);
  expect(agent.warnings).toEqual([]);
  expect(human.project).toBe('example');
  expect(human.audience).toBe('human');
  expect(ids(human)).toEqual([prepared.id, raw.id, resumed.id]);
  expect(ids(agent)).toEqual([raw.id, prepared.id, resumed.id]);
  expect(ids(view('--project-dir', projectDir, '--sort', 'due'))).toEqual([raw.id, prepared.id, resumed.id]);
  expect(human.unregistered).toEqual([{ kind: 'register_note', path: note }]);
  expect(agent.unregistered).toEqual(human.unregistered);
  const actions = human.tasks[0]!.actions;
  expect(actions).toEqual([
    { kind: 'answer_question', audience: 'human', ref: '001/q1', path: first.path, text: 'Which format should we use?' },
    { kind: 'review_reply', audience: 'human', ref: `001/q2/${humanReply.entry_id}`, path: first.path, text: 'Which title should we display?' },
    { kind: 'continue', audience: 'agent', path: prepared.path },
  ]);
  expect(agent.tasks[1]!.actions).toEqual([actions[2]!, actions[0]!, actions[1]!]);
  expect(agent.tasks[0]!.actions).toEqual([{ kind: 'plan', audience: 'agent', path: raw.path }]);
  expect(agent.tasks[2]!.actions).toEqual([{ kind: 'continue', audience: 'agent', path: checkpoint.path }]);
  for (const payload of [human, agent]) {
    const terminal = run('project', 'view', '--audience', payload.audience);
    expect(terminal.code).toBe(0);
    expect([...terminal.out.matchAll(/^(T-\S+)  /gm)].map(match => match[1])).toEqual(ids(payload));
    for (const text of ['Needs an answer 001/q1', `Reply needs review 001/q2/${humanReply.entry_id}`, 'Can help plan', 'Can continue', 'priority 1, due 2000-01-01 (overdue)', note]) expect(terminal.out).toContain(text);
  }
  expect(snapshot(join(root, 'work'))).toEqual(before);
});

test('default ordering breaks ties by overdue, priority, due, then list order; explicit sorts and filters match list', () => {
  const undated = capture('a-undated'), later = capture('b-later', 1, '2090-02-01');
  const tie1 = capture('c-earlier', 1, '2090-01-01'), tie2 = capture('d-earlier', 1, '2090-01-01');
  const overdue = capture('e-overdue', 3, '2000-01-01'), unsetPriority = capture('f-dated', undefined, '2090-01-01');
  expect(ids(view())).toEqual([overdue.id, tie1.id, tie2.id, later.id, unsetPriority.id, undated.id]);
  for (const flags of [['--sort', 'priority'], ['--sort', 'due'], ['--overdue'], ['--due-after', '2090-01-01', '--due-before', '2090-01-01', '--priority', '1']]) {
    expect(ids(view('--audience', 'agent', ...flags))).toEqual(json<Task[]>('quiver', 'list', ...flags).flatMap(task => task.id ? [task.id] : []));
  }
  expect(run('project', 'view', '--audience', 'other').code).toBe(2);
  expect(run('project', 'view', '--all-projects').code).toBe(2);
  expect(run('project', 'view', 'extra').code).toBe(2);
});

test('a reopened question needs a fresh answer; an unreadable brief does not imply agent readiness', () => {
  const raw = capture('raw');
  const invalid = capture('invalid', 1);
  const question = json<{ hash: string }>('hone', invalid.id, '--title', 'Scope', 'Which scope?');
  const reply = json<{ entry_id: string; hash: string }>('question', 'reply', invalid.id, '001', 'q1', '--if-match', question.hash, '--speaker', 'user', 'A');
  const resolution = json<{ hash: string }>('question', 'resolve', invalid.id, '001', 'q1', '--if-match', reply.hash, '--from', reply.entry_id, 'A');
  json('question', 'reopen', invalid.id, '001', 'q1', '--if-match', resolution.hash, 'Scope changed');
  writeFileSync(invalid.path, invalid.content.replace('kind:', 'shortbow_brief: broken\nkind:'));
  const human = view(), agent = view('--audience', 'agent');
  expect(ids(human)).toEqual([invalid.id, raw.id]);
  expect(ids(agent)).toEqual([raw.id, invalid.id]);
  expect(human.tasks[0]!.actions.map(action => action.kind)).toEqual(['answer_question']);
  expect(agent.warnings.join('\n')).toContain('Invalid managed brief ownership');
});
