import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow } from '../src/shortbow.ts';
import { journalPath } from '../src/route.ts';

let root: string, app: Shortbow;
const put = (path: string, bytes: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); };
const support = (path: string) => join(dirname(path), basename(path, '.md'));
const area = (name: 'tasks' | 'archive', project = 'one') => join(app.root, 'projects', project, name);
const note = (id: string, done = false) => `---\r\nkind: task\r\nid: ${id}\r\ndone: ${done}\r\ncustom: keep\r\n---\r\nExact body\r\n`;
const proof = Buffer.from([0, 255, 128, 10]);
function snapshot(path: string): unknown {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) return { link: readlinkSync(path) };
  if (stat.isDirectory()) return Object.fromEntries(readdirSync(path).sort().map(name => [name, snapshot(join(path, name))]));
  return readFileSync(path).toString('base64');
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-support-folders-'));
  app = new Shortbow(join(root, 'work'));
  app.quest('One', 'one', false, 'ON');
  app.quest('Two', 'two', false, 'TW');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const filename of [undefined, 'Readable Task.md']) test(`new support uses the definition stem for ${filename ?? 'default filenames'}`, () => {
  const task = app.capture('Keep this task', { project: 'one', filename });
  expect(app.checkpoint(task.id!, Buffer.from('Resume\n'), undefined).path).toBe(join(support(task.path), 'resume.md'));
  expect(app.artifactWrite(task.id!, 'proof.bin', proof, false, undefined).path).toBe(join(support(task.path), 'proof.bin'));
  expect(readdirSync(dirname(task.path))).not.toContain(task.id!);
  expect(app.load(task.id!).artifacts).toEqual([join(support(task.path), 'proof.bin')]);
  const routed = app.route(task.id!, { project: 'two' }, task.hash);
  const archived = app.complete(task.id!, true, routed.hash);
  expect(archived.path).toBe(join(area('archive', 'two'), basename(task.path)));
  expect(app.load(task.id!).checkpoint_content).toBe('Resume\n');
  expect(readFileSync(join(support(archived.path), 'proof.bin'))).toEqual(proof);
  expect(existsSync(support(task.path))).toBe(false);
  const reopened = app.complete(task.id!, false, archived.hash);
  expect(reopened.path).toBe(join(area('tasks', 'two'), basename(task.path)));
  expect(readFileSync(join(support(reopened.path), 'proof.bin'))).toEqual(proof);
  expect(existsSync(support(archived.path))).toBe(false);
});

for (const location of ['tasks', 'archive'] as const) test(`healer migrates legacy ID support in ${location} without rewriting bytes`, () => {
  const path = join(area(location), 'Readable Task.md'), id = 'T-ON00042', bytes = note(id, location === 'archive');
  put(path, bytes);
  // Deliberately legacy. This fixture must not use the new support helper.
  const legacy = join(area(location), id);
  put(join(legacy, 'resume.md'), 'Legacy handoff\r\n');
  put(join(legacy, 'Evidence Name.bin'), proof);
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.issues).toEqual([]);
  const healed = join(area(location), 'readable-task.md');
  expect(readFileSync(healed, 'utf8')).toBe(bytes);
  expect(existsSync(legacy)).toBe(false);
  expect(app.load(id).checkpoint_path).toBe(join(support(healed), 'resume.md'));
  expect(app.load(id).checkpoint_content).toBe('Legacy handoff\r\n');
  expect(readFileSync(join(support(healed), 'Evidence Name.bin'))).toEqual(proof);
  const before = snapshot(app.root);
  expect(app.healer({ project: 'one' })[0]).toMatchObject({ renamed: [], issues: [] });
  expect(snapshot(app.root)).toEqual(before);
});

for (const location of ['tasks', 'archive'] as const) test(`healer follows a later definition rename in ${location}`, () => {
  const task = app.capture('Rename me later', { project: 'one', filename: 'original-name' });
  app.checkpoint(task.id!, Buffer.from('Keep handoff'), undefined);
  app.artifactWrite(task.id!, 'proof.bin', proof, false, undefined);
  const placed = location === 'archive' ? app.complete(task.id!, true, task.hash) : task;
  const bytes = readFileSync(placed.path), renamed = join(area(location), 'New Name.md');
  renameSync(placed.path, renamed);
  expect(app.healer({ project: 'one' })[0]!.issues).toEqual([]);
  const healed = join(area(location), 'new-name.md');
  expect(readFileSync(healed)).toEqual(bytes);
  expect(existsSync(support(placed.path))).toBe(false);
  expect(app.load(task.id!).checkpoint_path).toBe(join(support(healed), 'resume.md'));
  expect(app.load(task.id!).checkpoint_content).toBe('Keep handoff');
  expect(readFileSync(join(support(healed), 'proof.bin'))).toEqual(proof);
  expect(app.healer({ project: 'one' })[0]).toMatchObject({ renamed: [], issues: [] });
});

for (const location of ['tasks', 'archive'] as const) for (const blocker of ['directory', 'file', 'symlink']) test(`legacy migration refuses a ${blocker} at the ${location} support destination`, () => {
  const id = 'T-ON00042', path = join(area(location), 'Readable Task.md');
  put(path, note(id, location === 'archive'));
  put(join(area(location), id, 'resume.md'), 'Only source copy');
  const target = join(area(location), 'readable-task');
  if (blocker === 'directory') put(join(target, 'unrelated.bin'), proof);
  else if (blocker === 'file') put(target, 'Not a support directory');
  else { put(join(root, 'outside/private.bin'), proof); symlinkSync(join(root, 'outside'), target); }
  const before = snapshot(root);
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.issues.length).toBeGreaterThan(0);
  expect(snapshot(root)).toEqual(before);
});

for (const location of ['tasks', 'archive'] as const) for (const entry of ['definition', 'support']) test(`capture rejects a name reserved by ${location} ${entry}`, () => {
  const reserved = join(area(location), entry === 'definition' ? 'same-name.md' : 'same-name');
  if (entry === 'definition') put(reserved, note('T-ON00042', location === 'archive'));
  else put(join(reserved, 'private.bin'), proof);
  const before = snapshot(app.root);
  expect(() => app.capture('Must not save', { project: 'one', filename: 'Same Name' })).toThrow();
  expect(snapshot(app.root)).toEqual(before);
  // Names are project-local, not a global reservation.
  expect(basename(app.capture('Allowed', { project: 'two', filename: 'Same Name' }).path)).toBe('same-name.md');
});

for (const location of ['tasks', 'archive'] as const) test(`route refuses a destination name reserved in ${location}`, () => {
  const task = app.capture('Keep source', { project: 'one', filename: 'shared-name' });
  app.checkpoint(task.id!, Buffer.from('Keep source support'), undefined);
  put(join(area(location, 'two'), 'shared-name.md'), note('T-TW00042', location === 'archive'));
  const before = snapshot(app.root);
  expect(() => app.route(task.id!, { project: 'two' }, task.hash)).toThrow();
  expect(snapshot(app.root)).toEqual(before);
  expect(existsSync(journalPath(app.root, task.id!))).toBe(false);
});

test('healer does not choose a winner for names converging across tasks and archive', () => {
  put(join(area('tasks'), 'Same Name.md'), note('T-ON00041'));
  put(join(area('archive'), 'same_name.md'), note('T-ON00042', true));
  put(join(area('tasks'), 'T-ON00041/resume.md'), 'Active handoff');
  put(join(area('archive'), 'T-ON00042/proof.bin'), proof);
  const before = snapshot(app.root);
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.issues.length).toBeGreaterThan(0);
  expect(report.renamed).toEqual([]);
  expect(snapshot(app.root)).toEqual(before);
});

for (const location of ['tasks', 'archive'] as const) test(`later rename refuses an occupied support destination in ${location}`, () => {
  const task = app.capture('Keep original', { project: 'one', filename: 'original' });
  app.checkpoint(task.id!, Buffer.from('Only handoff copy'), undefined);
  const placed = location === 'archive' ? app.complete(task.id!, true, task.hash) : task;
  renameSync(placed.path, join(area(location), 'renamed.md'));
  put(join(area(location), 'renamed/unrelated.bin'), proof);
  const before = snapshot(app.root);
  expect(app.healer({ project: 'one' })[0]!.issues.length).toBeGreaterThan(0);
  expect(snapshot(app.root)).toEqual(before);
});

test('ownership marker is private and cannot be replaced through artifact commands', () => {
  const task = app.capture('Keep owner', { project: 'one', filename: 'owned' });
  app.artifactWrite(task.id!, 'proof.bin', proof, false, undefined);
  const before = snapshot(app.root);
  expect(app.load(task.id!).artifacts).toEqual([join(support(task.path), 'proof.bin')]);
  expect(() => app.artifactWrite(task.id!, '.shortbow-task-id', Buffer.from('T-other\n'), false, undefined)).toThrow();
  expect(() => app.artifactWrite(task.id!, '.shortbow-task-id', Buffer.from('T-other\n'), true, task.hash)).toThrow();
  expect(snapshot(app.root)).toEqual(before);
});

for (const location of ['tasks', 'archive'] as const) test(`healer normalizes default ID support spelling in ${location}`, () => {
  const id = 'T-ON00042', path = join(area(location), `${id}.md`);
  put(path, note(id, location === 'archive'));
  put(join(area(location), id, 'resume.md'), 'Legacy default');
  expect(app.healer({ project: 'one' })[0]!.issues).toEqual([]);
  expect(readdirSync(area(location))).toContain('t-on00042');
  expect(readdirSync(area(location))).not.toContain(id);
  expect(app.load(id).checkpoint_content).toBe('Legacy default');
  expect(app.healer({ project: 'one' })[0]).toMatchObject({ renamed: [], issues: [] });
});

test('an unmarked stem directory is a collision, not support to adopt or merge', () => {
  const task = app.capture('Keep separate', { project: 'one', filename: 'occupied' });
  put(join(support(task.path), 'unrelated.bin'), proof);
  const before = snapshot(app.root);
  expect(() => app.checkpoint(task.id!, Buffer.from('No merge'), undefined)).toThrow();
  expect(() => app.artifactWrite(task.id!, 'new.bin', proof, false, undefined)).toThrow();
  expect(() => app.complete(task.id!, true, task.hash)).toThrow();
  expect(app.healer({ project: 'one' })[0]!.issues.length).toBeGreaterThan(0);
  expect(snapshot(app.root)).toEqual(before);
});

test('duplicate IDs do not let healer steal the other definition support', () => {
  const id = 'T-ON00042';
  put(join(area('tasks'), 'first.md'), note(id));
  put(join(area('archive'), 'second.md'), note(id, true));
  put(join(area('tasks'), id, 'resume.md'), 'Shared identity, unknown owner');
  const before = snapshot(app.root);
  expect(app.healer({ project: 'one' })[0]!.issues).toHaveLength(2);
  expect(snapshot(app.root)).toEqual(before);
});

for (const operation of ['route', 'archive', 'reopen'] as const) test(`${operation} establishes ownership for legacy support before migration`, () => {
  const id = 'T-ON00042', location = operation === 'reopen' ? 'archive' : 'tasks';
  const path = join(area(location), 'legacy.md');
  put(path, note(id, operation === 'reopen'));
  put(join(area(location), id, 'resume.md'), 'Legacy context');
  const task = app.find(id);
  const moved = operation === 'route' ? app.route(id, { project: 'two' }, task.hash)
    : app.complete(id, operation === 'archive', task.hash);
  expect(app.load(id).checkpoint_content).toBe('Legacy context');
  renameSync(moved.path, join(dirname(moved.path), 'renamed.md'));
  expect(app.healer({ project: moved.project })[0]!.issues).toEqual([]);
  expect(app.load(id).checkpoint_content).toBe('Legacy context');
  expect(app.load(id).checkpoint_path).toBe(join(dirname(moved.path), 'renamed/resume.md'));
});

for (const boundary of ['journal-saved', 'support-moved', 'definition-moved'] as const) test(`route retry rechecks the whole destination namespace after ${boundary}`, () => {
  const task = app.capture('Route me', { project: 'one', filename: 'shared' });
  app.checkpoint(task.id!, Buffer.from('Keep handoff'), undefined);
  expect(() => app.route(task.id!, { project: 'two' }, task.hash, reached => {
    if (reached === boundary) throw new Error('Interrupted');
  })).toThrow('Interrupted');
  put(join(area('archive', 'two'), 'shared.md'), note('T-TW00042', true));
  const before = snapshot(app.root);
  expect(() => app.route(task.id!, { project: 'two' }, task.hash)).toThrow('collision');
  expect(snapshot(app.root)).toEqual(before);
  expect(existsSync(journalPath(app.root, task.id!))).toBe(true);
});
