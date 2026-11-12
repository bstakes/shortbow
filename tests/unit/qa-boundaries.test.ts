import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { adoptText, captured, completionText, identity, parseNote, updateText } from '../../src/notes.ts';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-boundaries-')); app = new Shortbow(join(root, 'work')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
for (const state of ['missing', 'directory', 'file', 'symlink', 'inaccessible']) test(`SB-C1 optional support ${state}`, () => {
  const task = app.capture('Keep', { general: true }), support = join(dirname(task.path), task.id!);
  const outside = join(root, 'outside'); mkdirSync(outside); writeFileSync(join(outside, 'secret.md'), 'Untouched');
  if (state === 'file') writeFileSync(support, 'Collision');
  if (state === 'symlink') symlinkSync(outside, support);
  if (state === 'directory' || state === 'inaccessible') mkdirSync(support);
  if (state === 'inaccessible') chmodSync(support, 0);
  const diagnostic = spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(app.list({ general: true }).map(t => t.id)).toEqual([task.id]);
    expect(app.find(task.id!).artifacts).toEqual([]);
    const done = app.complete(task.id!, true, task.hash); expect(done.done).toBe(true);
    const updated = app.update(task.id!, 'Brief', done.hash); expect(updated.content).toContain('Keep');
    if (['file', 'symlink', 'inaccessible'].includes(state)) {
      expect(diagnostic).toHaveBeenCalled();
      expect(() => app.checkpoint(task.id!, Buffer.from('No'), undefined)).toThrow();
      expect(() => app.artifactWrite(task.id!, 'no.md', Buffer.from('No'), false, undefined)).toThrow();
      expect(() => app.route(task.id!, { project: 'new' }, updated.hash)).toThrow();
      expect(existsSync(join(app.root, 'projects/new'))).toBe(false);
    } else expect(app.route(task.id!, { project: 'new' }, updated.hash).done).toBe(true);
    expect(readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('Untouched');
    expect(existsSync(join(outside, 'resume.md'))).toBe(false);
  } finally { diagnostic.mockRestore(); if (state === 'inaccessible') chmodSync(support, 0o700); }
});
for (const state of ['file', 'symlink']) test(`SB-C1 destination ${state} is rejected before project brief creation`, () => {
  const task = app.capture('Keep', { general: true }), folder = app.folder('new'); mkdirSync(folder, { recursive: true });
  const support = join(folder, task.id!);
  if (state === 'file') writeFileSync(support, 'Collision'); else symlinkSync(root, support);
  expect(() => app.route(task.id!, { project: 'new' }, task.hash)).toThrow();
  expect(existsSync(join(dirname(folder), 'PROJECT.md'))).toBe(false);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});
for (const done of [true, false, undefined]) test(`SB-C2 pending completion ${done}`, () => {
  const path = join(app.prepare(null), 'mobile.md');
  const raw = `---\nkind: task\n${done === undefined ? '' : `done: ${done}\n`}custom: keep\n---\nExact body\n`;
  writeFileSync(path, raw);
  expect(app.list({ general: true })[0]!.done).toBe(done ?? false);
  expect(readFileSync(path, 'utf8')).toBe(raw);
  const adopted = app.adopt(path, hash(raw)); expect(adopted.done).toBe(done ?? false);
  expect(adopted.content).toContain('custom: keep\n---\nExact body\n');
});
test('SB-C2 invalid declared completion is diagnosed', () => {
  const path = join(app.prepare(null), 'bad.md'); writeFileSync(path, '---\nkind: task\ndone: "true"\n---\nKeep\n');
  const diagnostic = spyOn(console, 'error').mockImplementation(() => {});
  try { expect(app.list({ general: true })).toEqual([]); expect(diagnostic).toHaveBeenCalled(); } finally { diagnostic.mockRestore(); }
});
const valid = ['custom: [one, two]', '"custom": true', '? custom\n: keep', '? "another key"\n: "literal &word"', 'summary: see *this* one\n# ask &dave', 'description: |\n  literal *words &names\n  ? not a key here'];
for (const extra of valid) for (const n of ['\n', '\r\n']) test(`SB-C3 source ranges ${JSON.stringify(extra)} newline ${n.length}`, () => {
  const raw = captured('Body  bytes', 'T-range').replace('done: false', `done: false # keep\n${extra}`).replaceAll('\n', n);
  expect(completionText(parseNote(raw), true)).toBe(raw.replace('done: false', 'done: true'));
  expect(completionText(parseNote(completionText(parseNote(raw), true)), false)).toBe(raw);
  const mobile = `---${n}${extra.replaceAll('\n', n)}${n}---${n}Body  bytes${n}`;
  const adopted = adoptText(parseNote(mobile)); expect(adopted).toContain(mobile.slice(4 + (n.length - 1)));
  expect(identity(parseNote(adopted))!.done).toBe(false);
  expect(updateText(parseNote(raw), 'Brief')).toContain(extra.replaceAll('\n', n));
});
for (const extra of ['"id": T-other', '? id\n: T-other', '<<: {id: T-other}', 'custom: &metadata {x: 1}']) test(`SB-C3 unsafe ${extra}`, () => {
  const raw = captured('Keep', 'T-safe').replace('done: false', `done: false\n${extra}`);
  expect(() => completionText(parseNote(raw), true)).toThrow();
});
test('SB-C3 opaque unknown aliases and complex keys remain readable, not mutable', () => {
  const raw = captured('Keep', 'T-opaque').replace('done: false', 'done: false\ncustom: &a [one]\nother: *a\n? [complex, key]\n: value');
  expect(identity(parseNote(raw))!.id).toBe('T-opaque');
  expect(() => completionText(parseNote(raw), true)).toThrow();
});
test('SB-C3 flow frontmatter cannot be adopted by inserting block fields', () => {
  expect(() => adoptText(parseNote('---\n{custom: keep}\n---\nBody\n'))).toThrow();
});
