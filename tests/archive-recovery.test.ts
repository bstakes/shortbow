import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow, type Task } from '../src/shortbow.ts';
import { hash } from '../src/storage.ts';
import { journalPath, startRoute, type RouteBoundary } from '../src/route.ts';

let root: string, app: Shortbow;
const text = (path: string) => readFileSync(path, 'utf8');
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-archive-recovery-'));
  app = new Shortbow(root, 'one');
  app.quest('One', 'one', false, 'ON');
  app.quest('Two', 'two', false, 'TW');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const done of [true, false]) for (const boundary of ['journal-saved', 'completion-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) {
  test(`${done ? 'archive' : 'reopen'} resumes after ${boundary} with the original hash`, () => {
    let task: Task = app.capture('Keep exact wording', { project: 'one' });
    app.checkpoint(task.id!, Buffer.from('Checkpoint bytes\n'), undefined);
    app.artifactWrite(task.id!, 'proof.bin', Buffer.from([255, 0, 128]), false, undefined);
    if (!done) task = app.complete(task.id!, true, task.hash);
    expect(() => app.complete(task.id!, done, task.hash, {}, at => { if (at === boundary) throw new Error('interrupted'); })).toThrow('interrupted');
    expect(existsSync(journalPath(root, task.id!))).toBe(true);
    const recovered = new Shortbow(root).complete(task.id!, done, task.hash);
    expect(recovered.path).toBe(join(root, `projects/one/${done ? 'archive' : 'tasks'}`, basename(task.path)));
    expect(recovered.done).toBe(done);
    expect(recovered.content).toBe(task.content.replace(`done: ${!done}`, `done: ${done}`));
    expect(text(recovered.checkpoint_path!)).toBe('Checkpoint bytes\n');
    expect(readFileSync(join(dirname(recovered.path), basename(recovered.path, '.md'), 'proof.bin'))).toEqual(Buffer.from([255, 0, 128]));
    expect(existsSync(task.path)).toBe(false);
    expect(existsSync(journalPath(root, task.id!))).toBe(false);
  });
}

for (const boundary of ['journal-saved', 'completion-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) {
  test(`archive sweep recovers interrupted done at ${boundary} even when definition already moved`, () => {
    const task = app.capture('Keep', { project: 'one' });
    app.checkpoint(task.id!, Buffer.from('Resume'), undefined);
    expect(() => app.complete(task.id!, true, task.hash, {}, at => { if (at === boundary) throw new Error('interrupted'); })).toThrow('interrupted');
    const moved = new Shortbow(root).archive({ project: 'one' });
    expect(moved.map(task => task.id)).toEqual([task.id]);
    expect(moved[0]!.done).toBe(true);
    expect(existsSync(journalPath(root, task.id!))).toBe(false);
    expect(app.archive({ project: 'one' })).toEqual([]);
  });
}

test('an interrupted archive owns the task until recovery and rejects changed content', () => {
  const task = app.capture('Keep', { project: 'one' });
  expect(() => app.complete(task.id!, true, task.hash, {}, () => { throw new Error('interrupted'); })).toThrow('interrupted');
  expect(() => app.update(task.id!, 'No', task.hash)).toThrow('Pending');
  expect(() => app.checkpoint(task.id!, Buffer.from('No'), undefined)).toThrow('Pending');
  expect(() => app.artifactWrite(task.id!, 'no.md', Buffer.from('No'), false, undefined)).toThrow('Pending');
  expect(() => app.complete(task.id!, false, task.hash)).toThrow();
  expect(() => app.route(task.id!, { project: 'two' }, task.hash)).toThrow();
  const edited = task.content + '\nExternal edit\n';
  writeFileSync(task.path, edited);
  expect(() => app.complete(task.id!, true, hash(edited))).toThrow();
  expect(text(task.path)).toBe(edited);
  expect(existsSync(journalPath(root, task.id!))).toBe(true);
});

test('a late collision is detected before completion is changed and retry preserves both copies', () => {
  const task = app.capture('Keep', { project: 'one' });
  const destination = join(root, 'projects/one/archive', basename(task.path));
  expect(() => app.complete(task.id!, true, task.hash, {}, at => {
    if (at === 'journal-saved') writeFileSync(destination, 'Unrelated archive');
  })).toThrow();
  expect(text(task.path)).toBe(task.content);
  expect(text(destination)).toBe('Unrelated archive');
  rmSync(destination);
  expect(app.complete(task.id!, true, task.hash).done).toBe(true);
});

test('archived tasks route into the destination archive and can reopen there', () => {
  const original = app.capture('Keep', { project: 'one', filename: 'Readable.md' });
  const task = app.complete(original.id!, true, original.hash);
  app.checkpoint(task.id!, Buffer.from('Written while archived'), undefined);
  const moved = app.route(task.id!, { project: 'two' }, task.hash);
  expect(moved.path).toBe(join(root, 'projects/two/archive/readable.md'));
  expect(moved.hash).toBe(task.hash);
  expect(text(moved.checkpoint_path!)).toBe('Written while archived');
  expect(app.list({ project: 'two' })).toEqual([]);
  expect(app.complete(task.id!, false, moved.hash).path).toBe(join(root, 'projects/two/tasks/readable.md'));
});

test('archived imported identities and orphan support paths prevent ID reuse', () => {
  const archive = join(root, 'projects/one/archive');
  writeFileSync(join(archive, 'old.md'), '---\nkind: task\nid: T-ON00007\ndone: true\n---\nImported archive');
  mkdirSync(join(archive, 'T-ON00009'));
  expect(app.capture('Next', { project: 'one' }).id).toBe('T-ON00010');
});

test('archive supports readable opaque metadata without rewriting it', () => {
  const path = join(root, 'projects/one/tasks/mobile.md');
  const raw = '---\nid: T-mobile\ndone: true\ncustom: &value keep\nother: *value\n---\nKeep body';
  writeFileSync(path, raw);
  const archived = app.archive({ project: 'one' });
  expect(archived).toHaveLength(1);
  expect(archived[0]!.content).toBe(raw);
});

test('starting a completion move requires the current source hash, not the desired content hash', () => {
  const task = app.capture('Keep', { project: 'one' });
  const next = task.content.replace('done: false', 'done: true');
  const to = join(root, 'projects/one/archive', basename(task.path));
  expect(() => startRoute(root, task.id!, task.path, to, 'one', hash(next), undefined, { operation: 'archive', content: next })).toThrow('Stale');
  expect(text(task.path)).toBe(task.content);
  expect(existsSync(journalPath(root, task.id!))).toBe(false);
});

for (const boundary of ['journal-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) {
  test(`archived route retry rejects a duplicate ID introduced after ${boundary}`, () => {
    const captured = app.capture('Keep', { project: 'one' });
    const task = app.complete(captured.id!, true, captured.hash);
    app.checkpoint(task.id!, Buffer.from('Resume'), undefined);
    expect(() => app.route(task.id!, { project: 'two' }, task.hash, at => { if (at === boundary) throw new Error('interrupted'); })).toThrow('interrupted');
    app.quest('Three', 'three', false, 'TH');
    const duplicate = join(root, 'projects/three/tasks/duplicate.md');
    writeFileSync(duplicate, task.content);
    const destination = join(root, 'projects/two/archive', basename(task.path));
    const before = [existsSync(task.path), existsSync(destination)];
    expect(() => app.route(task.id!, { project: 'two' }, task.hash)).toThrow('Duplicate');
    expect([existsSync(task.path), existsSync(destination)]).toEqual(before);
    expect(text(duplicate)).toBe(task.content);
    expect(existsSync(journalPath(root, task.id!))).toBe(true);
    rmSync(duplicate);
    expect(app.route(task.id!, { project: 'two' }, task.hash).path).toBe(destination);
  });
}
