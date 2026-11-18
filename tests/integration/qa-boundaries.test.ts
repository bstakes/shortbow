import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-boundaries-')); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
for (const state of ['missing', 'directory', 'file', 'symlink', 'inaccessible']) test(`SB-C1 optional support ${state}`, () => {
  app.quest('new', undefined, false, 'NW');
  const task = app.capture('Keep', { project: 'inbox' }), support = join(dirname(task.path), basename(task.path, '.md'));
  const outside = join(root, 'outside'); mkdirSync(outside); writeFileSync(join(outside, 'secret.md'), 'Untouched');
  if (state === 'file') writeFileSync(support, 'Collision');
  if (state === 'symlink') symlinkSync(outside, support);
  if (state === 'directory' || state === 'inaccessible') {
    mkdirSync(support);
    writeFileSync(join(support, '.shortbow-task-id'), `${task.id}\n`);
  }
  if (state === 'inaccessible') chmodSync(support, 0);
  const diagnostic = spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(app.list({ project: 'inbox' }).map(t => t.id)).toEqual([task.id]);
    expect(app.find(task.id!).artifacts).toEqual([]);
    const updated = app.update(task.id!, 'Brief', task.hash); expect(updated.content).toContain('Keep');
    if (['file', 'symlink', 'inaccessible'].includes(state)) {
      expect(diagnostic).toHaveBeenCalled();
      // Completion now moves support and must reject unsafe containers before changing done.
      expect(() => app.complete(task.id!, true, updated.hash)).toThrow();
      expect(readFileSync(task.path, 'utf8')).toBe(updated.content);
      expect(() => app.checkpoint(task.id!, Buffer.from('No'), undefined)).toThrow();
      expect(() => app.artifactWrite(task.id!, 'no.md', Buffer.from('No'), false, undefined)).toThrow();
      expect(() => app.route(task.id!, { project: 'new' }, updated.hash)).toThrow();
      expect(existsSync(join(app.root, 'projects/new/tasks', basename(task.path, '.md')))).toBe(false);
    } else {
      const done = app.complete(task.id!, true, updated.hash); expect(done.done).toBe(true);
      expect(app.route(task.id!, { project: 'new' }, done.hash).done).toBe(true);
    }
    expect(readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('Untouched');
    expect(existsSync(join(outside, 'resume.md'))).toBe(false);
  } finally { diagnostic.mockRestore(); if (state === 'inaccessible') chmodSync(support, 0o700); }
});
for (const state of ['file', 'symlink']) test(`SB-C1 destination ${state} is rejected without changing the existing project brief`, () => {
  const project = app.quest('new', undefined, false, 'NW');
  const brief = readFileSync(project.path, 'utf8');
  const task = app.capture('Keep', { project: 'inbox' }), folder = app.folder('new'); mkdirSync(folder, { recursive: true });
  const support = join(folder, basename(task.path, '.md'));
  if (state === 'file') writeFileSync(support, 'Collision'); else symlinkSync(root, support);
  expect(() => app.route(task.id!, { project: 'new' }, task.hash)).toThrow();
  expect(readFileSync(project.path, 'utf8')).toBe(brief);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});
for (const done of [true, false, undefined]) test(`SB-C2 pending completion ${done}`, () => {
  const path = join(app.prepare('inbox'), 'mobile.md');
  const raw = `---\nkind: task\n${done === undefined ? '' : `done: ${done}\n`}custom: keep\n---\nExact body\n`;
  writeFileSync(path, raw);
  expect(app.list({ project: 'inbox' }, false, true)[0]!.done).toBe(done ?? false);
  expect(app.list({ project: 'inbox' })).toHaveLength(done ? 0 : 1);
  expect(readFileSync(path, 'utf8')).toBe(raw);
  const adopted = app.adopt(path, hash(raw)); expect(adopted.done).toBe(done ?? false);
  expect(adopted.content).toContain('custom: keep\n---\nExact body\n');
});
test('SB-C2 invalid declared completion is diagnosed', () => {
  const path = join(app.prepare('inbox'), 'bad.md'); writeFileSync(path, '---\nkind: task\ndone: "true"\n---\nKeep\n');
  const diagnostic = spyOn(console, 'error').mockImplementation(() => {});
  try { expect(app.list({ project: 'inbox' })).toEqual([]); expect(diagnostic).toHaveBeenCalled(); } finally { diagnostic.mockRestore(); }
});
