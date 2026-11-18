import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { captured } from '../../src/notes.ts';
import { journalPath, type RouteBoundary } from '../../src/route.ts';
import { Failure, hash } from '../../src/storage.ts';

let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-unit-')); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('foo', undefined, false, 'FO'); app.quest('other', undefined, false, 'OT'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function importedTask(text: string) {
  const path = join(app.prepare('inbox'), 'legacy.md');
  writeFileSync(path, captured(text, 'T-legacy'));
  return app.find('T-legacy');
}
const bytes = (path: string) => readFileSync(path);
function fixture(imported = true) {
  const task = imported ? importedTask('Request\nwith exact wording') : app.capture('Request\nwith exact wording', { project: 'inbox' });
  app.checkpoint(task.id!, Buffer.from('Continue here\n'), undefined);
  app.artifactWrite(task.id!, 'binary.dat', Buffer.from([0, 255, 7, 128]), false, undefined);
  return task;
}
for (const imported of [false, true]) for (const boundary of ['journal-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) {
  test(`${imported ? 'imported ID' : 'prefix-bearing'} route resumes after an interruption at ${boundary} using a new instance`, () => {
    const task = fixture(imported), original = bytes(task.path);
    expect(task.id).toBe(imported ? 'T-legacy' : 'T-IN00001');
    const interrupt = (at: RouteBoundary) => { if (at === boundary) throw new Error('simulated interruption'); };
    expect(() => app.route(task.id!, { project: 'foo' }, task.hash, interrupt)).toThrow('simulated interruption');
    expect(existsSync(journalPath(app.root, task.id!))).toBe(true);
    const next = new Shortbow(app.root).route(task.id!, { project: 'foo' }, task.hash);
    expect(next.id).toBe(task.id);
    expect(next.hash).toBe(task.hash);
    expect(next.project).toBe('foo');
    expect(bytes(next.path)).toEqual(original);
    expect(bytes(join(dirname(next.path), basename(next.path, '.md'), 'binary.dat'))).toEqual(Buffer.from([0, 255, 7, 128]));
    expect(bytes(next.checkpoint_path!)).toEqual(Buffer.from('Continue here\n'));
    expect(existsSync(task.path)).toBe(false);
    expect(existsSync(join(dirname(task.path), basename(task.path, '.md')))).toBe(false);
    expect(existsSync(journalPath(app.root, task.id!))).toBe(false);
    expect(app.route(task.id!, { project: 'foo' }, task.hash).path).toBe(next.path);
  });
}
test('a destination collision after the journal is saved never overwrites either definition', () => {
  const task = fixture(), destination = join(app.root, 'projects/foo/tasks', basename(task.path));
  const collision = () => { writeFileSync(destination, 'unrelated\n'); };
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === 'journal-saved') collision(); })).toThrow('destination exists');
  expect(bytes(destination).toString()).toBe('unrelated\n');
  expect(bytes(task.path).toString()).toContain('Request');
  expect(existsSync(join(dirname(task.path), basename(task.path, '.md'), 'binary.dat'))).toBe(true);
  rmSync(destination);
  expect(app.route(task.id!, { project: 'foo' }, task.hash).project).toBe('foo');
});
test('support collision preflight leaves source and destination untouched, without a journal', () => {
  const task = fixture(), target = join(app.root, 'projects/foo/tasks', basename(task.path, '.md'));
  mkdirSync(target, { recursive: true }); writeFileSync(join(target, 'other.md'), 'unrelated');
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash)).toThrow('collision');
  expect(existsSync(journalPath(app.root, task.id!))).toBe(false);
  expect(existsSync(task.path)).toBe(true);
  expect(readdirSync(target)).toEqual(['other.md']);
});
test('failure after moving support retains the sole copies, refuses new routes and stale retries', () => {
  const task = fixture();
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === 'support-moved') throw new Error('I/O failure'); })).toThrow('I/O failure');
  expect(existsSync(task.path)).toBe(true);
  expect(existsSync(join(app.root, 'projects/foo/tasks', basename(task.path, '.md'), 'binary.dat'))).toBe(true);
  expect(() => app.route(task.id!, { project: 'other' }, task.hash)).toThrow('original destination');
  expect(() => app.route(task.id!, { project: 'foo' }, hash('stale'))).toThrow('Stale');
  expect(app.route(task.id!, { project: 'foo' }, task.hash).id).toBe(task.id);
});
test('a support symlink planted during an interruption is rejected', () => {
  const task = fixture();
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === 'journal-saved') throw new Error('stop'); })).toThrow('stop');
  const outside = join(root, 'outside'); mkdirSync(outside);
  symlinkSync(outside, join(app.root, 'projects/foo/tasks', basename(task.path, '.md')));
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash)).toThrow('Symlink');
  expect(readdirSync(outside)).toEqual([]);
  expect(existsSync(task.path)).toBe(true);
});
test('interrupted content changes are not guessed away even with a fresh definition hash', () => {
  const task = fixture();
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === 'journal-saved') throw new Error('stop'); })).toThrow('stop');
  writeFileSync(task.path, bytes(task.path).toString() + '\nExternal edit\n');
  try { app.route(task.id!, { project: 'foo' }, hash(bytes(task.path))); throw new Error('should fail'); }
  catch (e) { expect(e).toBeInstanceOf(Failure); expect((e as Failure).code).toBe(3); }
  expect(existsSync(journalPath(app.root, task.id!))).toBe(true);
  expect(bytes(task.path).toString()).toContain('External edit');
});
