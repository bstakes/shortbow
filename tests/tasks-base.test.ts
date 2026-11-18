import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { Shortbow } from '../src/shortbow.ts';
import { tasksBase } from '../src/tasks-base.ts';

let root: string, app: Shortbow, project: string, base: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-base-'));
  app = new Shortbow(root);
  project = join(root, 'projects/demo');
  base = join(project, 'tasks.base');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('quest embeds the Base, preserves custom bytes, and recreates only missing files', () => {
  app.quest('Demo', undefined, false, 'DM');
  expect(readFileSync(base, 'utf8')).toBe(tasksBase);
  const brief = readFileSync(join(project, 'PROJECT.md'));
  const task = app.capture('A thought', { project: 'demo' });
  const custom = Buffer.from('# My views\r\nviews: []\r\n');
  writeFileSync(base, custom);
  app.quest('Demo');
  expect(readFileSync(base)).toEqual(custom);
  expect(app.healer({ project: 'demo' })[0]).toMatchObject({ created: [], issues: [] });
  expect(readFileSync(base)).toEqual(custom);
  rmSync(base);
  expect(app.healer({ project: 'demo' })[0]).toMatchObject({ created: [base], issues: [] });
  expect(readFileSync(base, 'utf8')).toBe(tasksBase);
  rmSync(base);
  app.quest('Demo');
  expect(readFileSync(base, 'utf8')).toBe(tasksBase);
  expect(readFileSync(join(project, 'PROJECT.md'))).toEqual(brief);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});

test('quest and healer preflight Base collisions before creating storage', () => {
  for (const collision of ['directory', 'symlink', 'dangling']) {
    mkdirSync(project, { recursive: true });
    const outside = join(root, 'outside');
    writeFileSync(outside, 'private');
    if (collision === 'directory') mkdirSync(base);
    else symlinkSync(collision === 'symlink' ? outside : join(root, 'absent'), base);
    expect(() => app.quest('Demo', undefined, false, 'DM')).toThrow();
    expect(existsSync(join(project, 'tasks'))).toBe(false);
    expect(existsSync(join(project, 'archive'))).toBe(false);
    expect(existsSync(join(project, 'PROJECT.md'))).toBe(false);
    expect(existsSync(join(root, '.shortbow'))).toBe(false);
    writeFileSync(join(project, 'PROJECT.md'), '---\nprefix: DM\n---\n# Keep me\n');
    const report = app.healer({ project: 'demo' })[0]!;
    expect(report.created).toEqual([]);
    expect(report.issues.length).toBeGreaterThan(0);
    expect(existsSync(join(project, 'tasks'))).toBe(false);
    expect(existsSync(join(project, 'archive'))).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe('private');
    rmSync(project, { recursive: true, force: true });
  }
});

type Filter = string | { and?: Filter[]; or?: Filter[] };
// The template uses only this small, JS-compatible subset of Base expressions.
// Evaluate its actual YAML filters against fixture paths and metadata, not a second selector.
function matches(filter: Filter | undefined, folder: string, note: Record<string, unknown>, ext = 'md'): boolean {
  if (filter === undefined) return true;
  if (typeof filter === 'string') {
    const file = { folder, ext, hasProperty: (key: string) => Object.hasOwn(note, key) };
    return Boolean(Function('file', 'note', `return (${filter.replaceAll(' == ', ' === ')});`).call({ file: { folder: 'work/projects/demo' } }, file, note));
  }
  if (filter.and) return filter.and.every(child => matches(child, folder, note, ext));
  if (filter.or) return filter.or.some(child => matches(child, folder, note, ext));
  throw new Error('Unsupported Base filter');
}

test('Base views select direct definitions, pending mobile notes and boolean completion only', () => {
  const template = parse(tasksBase) as { filters: Filter; views: { name: string; type: string; filters?: Filter; order: string[] }[] };
  expect(template.views.map(view => view.name)).toEqual(['Open', 'Done', 'All tasks']);
  const visible = (folder: string, note: Record<string, unknown>, ext = 'md') => template.views
    .filter(view => matches(template.filters, folder, note, ext) && matches(view.filters, folder, note, ext)).map(view => view.name);
  const tasks = 'work/projects/demo/tasks', archive = 'work/projects/demo/archive';
  for (const note of [{}, { kind: 'task', id: 'T-DM00001', done: false }, { status: 'doing' }, { status: 'incorporated' }, { done: false, status: 'done' }]) {
    expect(visible(tasks, note)).toEqual(['Open', 'All tasks']);
  }
  for (const folder of [tasks, archive]) {
    expect(visible(folder, { kind: 'task', done: true })).toEqual(['Done', 'All tasks']);
    expect(visible(folder, { done: true })).toEqual(['Done', 'All tasks']);
    for (const note of [{ kind: 'project' }, { kind: 'reference', done: true }, { done: 'true' }, { done: 'false' }, { done: null }, { done: 0 }]) {
      expect(visible(folder, note)).toEqual([]);
    }
  }
  expect(visible(archive, { done: false })).toEqual(['All tasks']);
  for (const folder of ['work/projects/demo', `${tasks}/T-DM00001`, `${archive}/T-DM00001`, 'work/projects/other/tasks', `${tasks}-other`]) {
    expect(visible(folder, { kind: 'task', done: false })).toEqual([]);
  }
  expect(visible(tasks, {}, 'base')).toEqual([]);
  for (const view of template.views) {
    expect(view.type).toBe('table');
    expect(view.order).toEqual(['file.name', 'note.id', 'note.done']);
  }
});

test('capturing, completing and reopening a task agrees with the Base layout', () => {
  app.quest('Demo', undefined, false, 'DM');
  const task = app.capture('Finish it', { project: 'demo' });
  const done = app.complete(task.id!, true, task.hash);
  expect(done.path).toBe(join(project, 'archive', `${task.id!.toLowerCase()}.md`));
  expect(done.done).toBe(true);
  const reopened = app.complete(task.id!, false, done.hash);
  expect(reopened.path).toBe(task.path);
  expect(reopened.done).toBe(false);
  expect(readFileSync(base, 'utf8')).toBe(tasksBase);
});
