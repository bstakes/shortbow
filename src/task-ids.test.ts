import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captured } from './notes.ts';
import { Shortbow } from './shortbow.ts';
import { hash } from './storage.ts';
import { claimProjectPrefix, reserveTaskId } from './task-ids.ts';

const roots: string[] = [];
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'shortbow-ids-')));
  roots.push(root);
  return { root, app: new Shortbow(root, 'shortbow') };
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function register(app: Shortbow) {
  app.quest('Shortbow', undefined, false, 'SB');
  app.quest('Other', undefined, false, 'OT');
}

test('each project has an independent sequence shared by capture and adoption', () => {
  const { root, app } = fixture(); register(app);
  expect(app.capture('First', { project: 'shortbow' }).id).toBe('T-SB00001');
  const other = app.capture('Other', { project: 'other' });
  expect(other.id).toBe('T-OT00001');
  const path = join(app.folder('shortbow'), 'mobile.md');
  writeFileSync(path, 'Mobile body\n');
  const adopted = app.adopt(path, hash(readFileSync(path)));
  expect(adopted.id).toBe('T-SB00002');
  expect(app.adopt(path, adopted.hash).id).toBe('T-SB00002');
  rmSync(path);
  expect(new Shortbow(root).capture('After deletion and restart', { project: 'shortbow' }).id).toBe('T-SB00003');
  expect(app.find(other.id!).project).toBe('other');
});

test('routing preserves identity and does not reset the originating sequence', () => {
  const { app } = fixture(); register(app);
  const task = app.capture('Move me', { project: 'shortbow' });
  expect(app.route(task.id!, { project: 'other' }, task.hash).id).toBe('T-SB00001');
  expect(app.capture('Next original', { project: 'shortbow' }).id).toBe('T-SB00002');
  expect(app.capture('Next destination', { project: 'other' }).id).toBe('T-OT00001');
});

test('matching-prefix metadata seeds allocation even after a task was imported elsewhere', () => {
  const { app } = fixture(); register(app);
  writeFileSync(join(app.folder('other'), 'mobile.md'), captured('Imported', 'T-SB00042'));
  writeFileSync(join(app.folder('other'), 'numeric.md'), captured('Old sequence', 'T-99999'));
  expect(app.capture('Next', { project: 'shortbow' }).id).toBe('T-SB00043');
  expect(app.capture('Other prefix', { project: 'other' }).id).toBe('T-OT00001');
});

test('orphan support folders and occupied definition filenames cannot donate their ID', () => {
  const { app } = fixture(); register(app);
  mkdirSync(join(app.folder('other'), 'T-SB00042'));
  writeFileSync(join(app.folder('other'), 'T-SB00043.md'), 'Unadopted note');
  expect(app.capture('Next', { project: 'shortbow' }).id).toBe('T-SB00044');
});


test('kebab-case ID filenames still reserve their namespace without adoption', () => {
  const { app } = fixture(); register(app);
  const path = join(app.folder('other', true), 't-sb00043.md');
  writeFileSync(path, 'Unadopted archive');
  expect(app.capture('Next', { project: 'shortbow' }).id).toBe('T-SB00044');
  expect(readFileSync(path, 'utf8')).toBe('Unadopted archive');
});

test('a malformed note claiming the next ID blocks publication rather than duplicating it', () => {
  const { app } = fixture(); register(app);
  const path = join(app.folder('other'), 'mobile.md');
  const raw = '---\nkind: task\nid: T-SB00001\ndone: invalid\n---\nKeep me';
  writeFileSync(path, raw);
  expect(() => app.capture('Next', { project: 'shortbow' })).toThrow('boolean');
  expect(readFileSync(path, 'utf8')).toBe(raw);
  expect(app.listProject('shortbow')).toEqual([]);
});

test('legacy GUID and numeric tasks keep their identity and completion behavior', () => {
  const { app } = fixture(); register(app);
  for (const id of ['T-dde8c6f6-8893-4506-9011-2da5e312f541', 'T-00001']) {
    const path = join(app.prepare('shortbow'), `${id}.md`);
    writeFileSync(path, captured('Legacy', id));
    const legacy = app.find(id);
    expect(app.adopt(path, legacy.hash).id).toBe(id);
    expect(app.complete(id, true, legacy.hash).id).toBe(id);
  }
  expect(app.capture('New', { project: 'shortbow' }).id).toBe('T-SB00001');
});

test('new tasks cannot bypass project registration', () => {
  const { root, app } = fixture();
  expect(() => app.capture('Unknown', { project: 'missing' })).toThrow('quest');
  expect(existsSync(join(root, 'projects', 'missing'))).toBe(false);
  expect(existsSync(join(root, '.shortbow'))).toBe(false);
});

test('prefixes are mandatory, immutable, unique and permanently owned', () => {
  const { root, app } = fixture();
  expect(() => app.quest('Shortbow')).toThrow('prefix');
  for (const prefix of ['', 'sb', 'S1', '../SB']) expect(() => app.quest('Shortbow', undefined, false, prefix)).toThrow();
  const first = app.quest('Shortbow', undefined, false, 'SB');
  expect(app.quest('Shortbow').hash).toBe(first.hash);
  expect(() => app.quest('Shortbow', undefined, false, 'NEW')).toThrow('immutable');
  expect(() => app.quest('Another', undefined, false, 'SB')).toThrow('belongs');
  rmSync(join(root, 'projects', 'shortbow'), { recursive: true });
  expect(() => app.quest('Another', undefined, false, 'SB')).toThrow('belongs');
});

test('prefix assignment preserves existing brief text and legacy tasks', () => {
  const { root, app } = fixture();
  const folder = join(root, 'projects', 'shortbow'); mkdirSync(join(folder, 'tasks'), { recursive: true });
  const brief = '# Original brief\r\n\r\nKeep these bytes';
  writeFileSync(join(folder, 'PROJECT.md'), brief);
  const task = join(folder, 'tasks', 'old.md'); writeFileSync(task, captured('Old', 'T-legacy'));
  expect(() => app.capture('Needs prefix', { project: 'shortbow' })).toThrow('prefix');
  app.quest('Shortbow', undefined, false, 'SB');
  expect(readFileSync(join(folder, 'PROJECT.md'), 'utf8').endsWith(brief)).toBe(true);
  expect(app.find('T-legacy').path).toBe(task);
  expect(app.capture('Ready', { project: 'shortbow' }).id).toBe('T-SB00001');
});

test('reservations survive failed saves and are isolated by prefix and work root', () => {
  const { root } = fixture();
  expect(reserveTaskId(root, 'SB', [])).toBe('T-SB00001');
  expect(reserveTaskId(root, 'SB', [])).toBe('T-SB00002');
  expect(reserveTaskId(root, 'OT', [])).toBe('T-OT00001');
  expect(reserveTaskId(fixture().root, 'SB', [])).toBe('T-SB00001');
});

test('five-digit boundary exhausts only its own prefix without wrapping', () => {
  const { root } = fixture();
  expect(reserveTaskId(root, 'SB', ['T-SB99998'])).toBe('T-SB99999');
  expect(() => reserveTaskId(root, 'SB', [])).toThrow('T-SB99999');
  expect(reserveTaskId(root, 'OT', [])).toBe('T-OT00001');
});

test('allocation and prefix claims refuse symlinked internal storage', () => {
  const { root } = fixture(); const outside = fixture().root;
  mkdirSync(join(root, '.shortbow')); symlinkSync(outside, join(root, '.shortbow', 'task-ids'));
  expect(() => reserveTaskId(root, 'SB', [])).toThrow('Symlink');
  symlinkSync(outside, join(root, '.shortbow', 'prefixes'));
  expect(() => claimProjectPrefix(root, 'SB', 'shortbow')).toThrow('Symlink');
});

function cliConfig(root: string) {
  const config = join(root, 'config'); mkdirSync(join(config, 'shortbow'), { recursive: true });
  writeFileSync(join(config, 'shortbow', 'config.json'), JSON.stringify({ work_root: root, default_project: 'shortbow' }));
  return { ...process.env, XDG_CONFIG_HOME: config };
}
async function output(child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>) {
  const stdout = await new Response(child.stdout).text();
  const stderr = await new Response(child.stderr).text();
  return { code: await child.exited, stdout, stderr };
}

test('concurrent CLI captures allocate independently and uniquely within each prefix', async () => {
  const { root, app } = fixture(); register(app); const env = cliConfig(root);
  const processes = Array.from({ length: 8 }, (_, i) => Bun.spawn([
    process.execPath, 'run', join(import.meta.dir, 'cli.ts'), 'quiver', 'add',
    '--project', i % 2 ? 'other' : 'shortbow', '--json', `Task ${i}`,
  ], { env, stdout: 'pipe', stderr: 'pipe' }));
  const ids = await Promise.all(processes.map(async child => {
    const result = await output(child); expect(result.code, result.stderr).toBe(0);
    return JSON.parse(result.stdout).id as string;
  }));
  expect(ids.sort()).toEqual(['OT', 'SB'].flatMap(prefix => Array.from({ length: 4 }, (_, i) => `T-${prefix}${String(i + 1).padStart(5, '0')}`)));
});

test('concurrent projects cannot claim the same prefix', async () => {
  const { root } = fixture(); const env = cliConfig(root);
  const results = await Promise.all(['first', 'second'].map(project => output(Bun.spawn([
    process.execPath, 'run', join(import.meta.dir, 'cli.ts'), 'quest', project, '--prefix', 'SB', '--json',
  ], { env, stdout: 'pipe', stderr: 'pipe' }))));
  expect(results.filter(result => result.code === 0)).toHaveLength(1);
  expect(results.filter(result => result.code === 3)).toHaveLength(1);
});
