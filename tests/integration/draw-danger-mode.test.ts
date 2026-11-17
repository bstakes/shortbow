import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import * as notes from '../../src/notes.ts';
import { journalPath, type RouteBoundary } from '../../src/route.ts';
import { Shortbow } from '../../src/shortbow.ts';

let root: string, app: Shortbow, brief: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-danger-mode-'));
  app = new Shortbow(join(root, 'work'), 'inbox');
  app.quest('Inbox', 'inbox', false, 'IN');
  const config = join(root, 'config/shortbow');
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  brief = join(root, 'brief.md');
  writeFileSync(brief, 'First brief\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function cli(args: string[]) {
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args, '--json'], {
    cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
function snapshot(path = app.root): unknown {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(e =>
    [e.name, e.isDirectory() ? snapshot(join(path, e.name)) : readFileSync(join(path, e.name)).toString('hex')]);
}
function rejected(args: string[], code: number, message: string) {
  const before = snapshot(), result = cli(args);
  expect(result.exitCode).toBe(code);
  expect(result.stdout.length).toBe(0);
  expect(result.stderr.toString()).toContain(message);
  expect(snapshot()).toEqual(before);
}

for (const command of ['draw', 'update']) {
  test(`${command} requires a caller hash by default without any writes`, () => {
    const task = app.capture('Keep original', { project: 'inbox' });
    rejected([command, task.id!, '--file', brief], 2, '--if-match is required');
    expect(() => app.update(task.id!, 'Brief', undefined)).toThrow('--if-match is required');
    expect(readFileSync(task.path, 'utf8')).toBe(task.content);
  });
  test(`${command} danger mode saves and replaces only the brief, and checks supplied hashes`, () => {
    const task = app.capture('Keep original', { project: 'inbox' });
    const original = task.content.replace('done: false', 'done: false\ncustom: preserved');
    writeFileSync(task.path, original);
    const first = cli([command, task.id!, '--file', brief, '--danger-mode']);
    expect(first.exitCode).toBe(0);
    const drawn = JSON.parse(first.stdout.toString());
    expect(drawn.content).toContain('First brief');
    writeFileSync(brief, 'Second brief\n');
    const second = cli([command, task.id!, '--file', brief, '--danger-mode']);
    expect(second.exitCode).toBe(0);
    const updated = JSON.parse(second.stdout.toString());
    expect(updated.content).toContain('Second brief');
    expect(updated.content).not.toContain('First brief');
    expect(updated.content).toContain('Keep original');
    expect(updated.content).toContain('custom: preserved');
    expect(updated.id).toBe(task.id);
    expect(updated.done).toBe(false);
    rejected([command, task.id!, '--file', brief, '--danger-mode', '--if-match', drawn.hash], 3, 'Stale');
    rejected([command, task.id!, '--file', brief, '--danger-mode', '--if-match', ''], 2, '--if-match is required');
    expect(cli([command, task.id!, '--file', brief, '--danger-mode', '--if-match', updated.hash]).exitCode).toBe(0);
  });
}

test('danger-mode is rejected on unrelated commands before any writes', () => {
  const task = app.capture('Keep original', { project: 'inbox' });
  for (const args of [
    ['init'], ['config', 'show'], ['config', 'set'], ['project', 'link', 'inbox'], ['quest', 'Other'],
    ['healer'], ['quiver', 'add'], ['capture'], ['quiver', 'list'], ['list'], ['nock', task.id!], ['show', task.id!],
    ['adopt', task.path], ['done', task.id!], ['reopen', task.id!], ['archive'], ['checkpoint', task.id!],
    ['fletch', task.id!], ['artifact', 'add', task.id!], ['artifact', 'list', task.id!],
    ['artifact', 'replace', task.id!, 'file.md'], ['route', task.id!],
  ]) rejected([...args, '--danger-mode'], 2, 'Option --danger-mode is not valid');
});

test('danger-mode does not relax file input requirements or repeated flag validation', () => {
  const task = app.capture('Keep original', { project: 'inbox' });
  rejected(['draw', task.id!, '--danger-mode'], 2, 'Draw requires --file');
  rejected(['draw', task.id!, '--file', brief, '--danger-mode', '--danger-mode'], 2, 'Repeated option');
});

for (const boundary of ['journal-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) {
  test(`danger-mode preserves pending route guard at ${boundary}`, () => {
    app.quest('Target', 'target', false, 'TG');
    const task = app.capture('Keep original', { project: 'inbox' });
    app.checkpoint(task.id!, Buffer.from('Resume'), undefined);
    expect(() => app.route(task.id!, { project: 'target' }, task.hash, at => {
      if (at === boundary) throw Error('interrupted');
    })).toThrow('interrupted');
    const journal = journalPath(app.root, task.id!);
    for (const command of ['draw', 'update']) rejected([command, task.id!, '--file', brief, '--danger-mode'], 3, journal);
  });
}

test('danger-mode preserves ownership, metadata, UTF-8, and symlink protections', () => {
  const task = app.capture('Keep original', { project: 'inbox' });
  const drawn = app.update(task.id!, 'First brief', undefined, {}, true);
  const damaged = drawn.content.replace(':end -->', ':damaged -->');
  expect(damaged).not.toBe(drawn.content);
  for (const bytes of [
    Buffer.from(damaged),
    Buffer.from(task.content.replace('done: false', 'done: false\ndone: true')),
    Buffer.concat([Buffer.from(task.content), Buffer.from([255])]),
  ]) {
    writeFileSync(task.path, bytes);
    expect(cli(['draw', task.id!, '--file', brief, '--danger-mode']).exitCode).not.toBe(0);
    expect(readFileSync(task.path)).toEqual(bytes);
  }
  rmSync(task.path);
  const outside = join(root, basename(task.path));
  writeFileSync(outside, task.content);
  symlinkSync(outside, task.path);
  expect(cli(['draw', task.id!, '--file', brief, '--danger-mode']).exitCode).not.toBe(0);
  expect(readFileSync(outside, 'utf8')).toBe(task.content);
});

test('danger-mode retains the internal snapshot guard and cleans temporary files on a racing edit', () => {
  const task = app.capture('Keep original', { project: 'inbox' }), transform = notes.updateText;
  const external = task.content + '\nConcurrent external edit\n';
  const beforeNames = readdirSync(app.folder('inbox')).sort();
  const spy = spyOn(notes, 'updateText').mockImplementation((note, text) => {
    const next = transform(note, text);
    writeFileSync(task.path, external);
    return next;
  });
  try {
    expect(() => app.update(task.id!, 'New brief', undefined, {}, true)).toThrow('Stale content');
    expect(readFileSync(task.path, 'utf8')).toBe(external);
    expect(readdirSync(app.folder('inbox')).sort()).toEqual(beforeNames);
  } finally { spy.mockRestore(); }
});
