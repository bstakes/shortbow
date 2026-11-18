import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { Shortbow, type Task } from '../src/shortbow.ts';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string, work: string, env: Record<string, string | undefined>;
const put = (path: string, text: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const text = (path: string) => readFileSync(path, 'utf8');
function run(args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}
function json<T = Task & { id: string }>(args: string[]): T {
  const result = run([...args, '--json']);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}
function capture(filename = 'readable-task.md') {
  return json(['quiver', 'add', '--json', '--filename', filename, 'Keep the original capture']);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-archive-'));
  work = join(root, 'work');
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'one' }));
  env = { ...process.env, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config') };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const app = new Shortbow(work);
  app.quest('One', 'one', false, 'ON');
  app.quest('Two', 'two', false, 'TW');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('quest creates and restores the per-project archive without changing the brief', () => {
  const archive = join(work, 'projects/one/archive');
  expect(existsSync(archive)).toBe(true);
  const brief = text(join(work, 'projects/one/PROJECT.md'));
  rmSync(archive, { recursive: true });
  const result = json<ReturnType<Shortbow['quest']>>(['quest', 'One', '--project', 'one']);
  expect(result.archive_path).toBe(archive);
  expect(existsSync(archive)).toBe(true);
  expect(text(result.path)).toBe(brief);
});

test('done archives definition and exact support bytes, nock still reads them, reopen restores them', () => {
  const task = capture();
  const checkpoint = join(root, 'checkpoint.md');
  put(checkpoint, 'Resume here\n');
  json(['checkpoint', task.id, '--file', checkpoint]);
  const binary = Buffer.from([0, 255, 128, 42]);
  const artifact = join(root, 'evidence.bin');
  put(artifact, binary);
  json(['fletch', task.id, '--file', artifact]);
  const completed = json(['done', task.id, '--if-match', task.hash]);
  const archive = join(work, 'projects/one/archive');
  expect(completed.path).toBe(join(archive, 'readable-task.md'));
  expect(completed.done).toBe(true);
  expect(existsSync(task.path)).toBe(false);
  expect(existsSync(join(dirname(task.path), basename(task.path, '.md')))).toBe(false);
  expect(readFileSync(join(archive, basename(task.path, '.md'), 'evidence.bin'))).toEqual(binary);
  const loaded = json<ReturnType<Shortbow['load']>>(['nock', task.id]);
  expect(loaded.checkpoint_content).toBe('Resume here\n');
  expect(loaded.artifacts).toEqual([join(archive, basename(task.path, '.md'), 'evidence.bin')]);
  expect(json<Task[]>(['quiver', 'list'])).toEqual([]);
  expect(json<Task[]>(['quiver', 'list', '--all'])).toEqual([completed]);
  expect(json(['done', task.id, '--if-match', completed.hash]).path).toBe(completed.path);
  const reopened = json(['reopen', task.id, '--if-match', completed.hash]);
  expect(reopened.path).toBe(task.path);
  expect(reopened.done).toBe(false);
  expect(reopened.content).toBe(task.content);
  expect(text(join(dirname(task.path), basename(task.path, '.md'), 'resume.md'))).toBe('Resume here\n');
  expect(readFileSync(join(dirname(task.path), basename(task.path, '.md'), 'evidence.bin'))).toEqual(binary);
  expect(existsSync(completed.path)).toBe(false);
});


test('list visibility is independent of project scope and reads archives only with --all', () => {
  const paths = (args: string[]) => json<Task[]>(['quiver', 'list', ...args]).map(task => task.path).sort();
  const fixtures = [
    ['projects/one/tasks/open.md', 'Open'],
    ['projects/one/tasks/done.md', '---\ndone: true\n---\nDone'],
    ['projects/one/archive/archived.md', '---\ndone: true\n---\nArchived'],
    ['projects/one/archive/open.md', 'Open but archived'],
    ['projects/two/tasks/open.md', 'Other project'],
    ['projects/two/archive/done.md', '---\ndone: true\n---\nOther archive'],
    ['unassigned/open.md', 'Legacy open'],
    ['unassigned/done.md', '---\ndone: true\n---\nLegacy done'],
  ] as const;
  for (const [path, content] of fixtures) put(join(work, path), content);
  const absolute = (...indexes: number[]) => indexes.map(i => join(work, fixtures[i]![0])).sort();
  expect(paths([])).toEqual(absolute(0));
  expect(paths(['--all'])).toEqual(absolute(0, 1, 2, 3));
  expect(paths(['--project', 'two', '--all'])).toEqual(absolute(4, 5));
  expect(paths(['--all-projects'])).toEqual(absolute(0, 4));
  expect(paths(['--all-projects', '--all'])).toEqual(absolute(0, 1, 2, 3, 4, 5));
  expect(json<Task[]>(['list', '--all'])).toEqual(json<Task[]>(['quiver', 'list', '--all']));
  const human = run(['quiver', 'list', '--all']);
  expect(human.code).toBe(0);
  expect(human.stdout).toContain(join(work, fixtures[2][0]));
  for (const [path, content] of fixtures) expect(text(join(work, path))).toBe(content);
});

test('list --all respects repository scope without creating a missing archive', () => {
  put(join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(join(root, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(root, '.git/objects'), { recursive: true });
  mkdirSync(join(root, '.git/refs/heads'), { recursive: true });
  put(join(root, '.shortbow.json'), JSON.stringify({ version: 1, project: 'two' }));
  const note = join(work, 'projects/two/tasks/done.md');
  put(note, '---\ndone: true\n---\nLinked project');
  put(join(work, 'projects/one/tasks/other.md'), 'Default project');
  rmSync(join(work, 'projects/two/archive'), { recursive: true });
  expect(json<Task[]>(['quiver', 'list'])).toEqual([]);
  expect(json<Task[]>(['quiver', 'list', '--all']).map(task => task.path)).toEqual([note]);
  expect(existsSync(join(work, 'projects/two/archive'))).toBe(false);
});

test('--all is a list-only visibility flag and preserves scope validation', () => {
  for (const args of [
    ['quiver', 'list', '--all', '--all'],
    ['quiver', 'list', '--all', '--all-projects', '--project', 'one'],
    ['quiver', 'list', '--all', '--all-projects', '--unassigned'],
    ['archive', '--all'],
    ['nock', 'T-ON00001', '--all'],
    ['quiver', 'add', '--all', 'Not a list'],
  ]) {
    const result = run([...args, '--json']);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
  }
  expect(json(['quiver', 'add', '--json', 'Literal', '--all']).content).toContain('Literal --all');
});

test('archive sweeps phone-completed and ID-less notes without adopting or rewriting them', () => {
  const task = capture();
  const completed = task.content.replace('done: false', 'done: true');
  put(task.path, completed);
  const mobile = join(work, 'projects/one/tasks/mobile.md');
  const mobileText = '---\r\ndone: true # checked on mobile\r\ncustom: keep\r\n---\r\nVoice note';
  put(mobile, mobileText);
  const active = join(work, 'projects/one/tasks/active.md');
  put(active, '---\ndone: false\n---\n- [x] A subtask is not task completion\n');
  const foreign = join(work, 'projects/one/tasks/reference.md');
  put(foreign, '---\nkind: reference\ndone: true\n---\nNot a task\n');
  const moved = json<Task[]>(['archive']);
  expect(moved.map(task => task.path).sort()).toEqual([
    join(work, 'projects/one/archive/readable-task.md'), join(work, 'projects/one/archive/mobile.md'),
  ].sort());
  expect(text(join(work, 'projects/one/archive/readable-task.md'))).toBe(completed);
  expect(text(join(work, 'projects/one/archive/mobile.md'))).toBe(mobileText);
  expect(existsSync(task.path)).toBe(false);
  expect(existsSync(mobile)).toBe(false);
  expect(existsSync(active)).toBe(true);
  expect(existsSync(foreign)).toBe(true);
  expect(json<Task[]>(['archive'])).toEqual([]);
  put(join(work, 'projects/one/tasks/later.md'), '---\ndone: true\n---\nCompleted later');
  expect(json<Task[]>(['archive'])).toHaveLength(1);
});

test('archive scopes by project and supports ongoing all-project sweeps', () => {
  for (const project of ['one', 'two']) put(join(work, `projects/${project}/tasks/mobile.md`), '---\ndone: true\n---\nComplete');
  expect(json<Task[]>(['archive', '--project', 'two'])).toHaveLength(1);
  expect(existsSync(join(work, 'projects/one/tasks/mobile.md'))).toBe(true);
  expect(json<Task[]>(['archive', '--all-projects'])).toHaveLength(1);
  expect(json<Task[]>(['archive', '--all-projects'])).toEqual([]);
});

test('archive and done refuse destination collisions without changing the active definition', () => {
  const task = capture();
  const destination = join(work, 'projects/one/archive/readable-task.md');
  put(destination, 'Unrelated archived note');
  const result = run(['done', task.id, '--json']);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(text(task.path)).toBe(task.content);
  expect(text(destination)).toBe('Unrelated archived note');
  const completed = task.content.replace('done: false', 'done: true');
  put(task.path, completed);
  const sweep = run(['archive', '--json']);
  expect(sweep.code).not.toBe(0);
  expect(sweep.stdout).toBe('');
  expect(text(task.path)).toBe(completed);
  expect(text(destination)).toBe('Unrelated archived note');
});

test('reopen refuses active-path collisions and stale hashes without changing the archived note', () => {
  const task = capture();
  const completed = json(['done', task.id]);
  const stale = run(['reopen', task.id, '--if-match', task.hash, '--json']);
  expect(stale.code).toBe(3);
  expect(text(completed.path)).toBe(completed.content);
  put(task.path, 'Unrelated new capture');
  const collision = run(['reopen', task.id, '--json']);
  expect(collision.code).toBe(3);
  expect(collision.stdout).toBe('');
  expect(text(task.path)).toBe('Unrelated new capture');
  expect(text(completed.path)).toBe(completed.content);
});

test('archive paths cannot be symlinks and duplicate archived identities block mutation', () => {
  const task = capture();
  const archive = join(work, 'projects/one/archive');
  rmSync(archive, { recursive: true, force: true });
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, archive);
  const unsafe = run(['done', task.id, '--json']);
  expect(unsafe.code).not.toBe(0);
  expect(text(task.path)).toBe(task.content);
  rmSync(archive);
  put(join(archive, 'duplicate.md'), task.content);
  const duplicate = run(['done', task.id, '--json']);
  expect(duplicate.code).toBe(3);
  expect(text(task.path)).toBe(task.content);
});


test('archive creates missing archive storage for existing projects only when needed', () => {
  const task = capture();
  const archive = join(work, 'projects/one/archive');
  rmSync(archive, { recursive: true });
  expect(json<Task[]>(['archive'])).toEqual([]);
  expect(existsSync(archive)).toBe(false);
  const completed = json(['done', task.id]);
  expect(completed.path).toBe(join(archive, 'readable-task.md'));
});

test('archive rejects invalid scopes and arguments without moving completed notes', () => {
  const path = join(work, 'projects/one/tasks/mobile.md');
  put(path, '---\ndone: true\n---\nKeep');
  for (const args of [
    ['--project', 'one', '--all-projects'], ['--unassigned'], ['--general'], ['T-ON00001'],
    ['--project', '../escape'], ['--project'], ['--if-match', 'hash'], ['--stdin'],
  ]) {
    const result = run(['archive', ...args, '--json']);
    expect(result.code, args.join(' ')).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(path)).toBe(true);
  }
});

test('archive help needs no configuration and human empty sweeps are explicit', () => {
  expect(run(['archive']).stdout).toBe('No completed tasks to archive.\n');
  rmSync(join(root, 'config'), { recursive: true });
  const help = run(['archive', '--help']);
  expect(help.code).toBe(0);
  expect(help.stdout).toContain('Archive tasks already marked done');
});

test('all-project archive excludes legacy unassigned records', () => {
  const legacy = join(work, 'unassigned/legacy.md');
  const raw = '---\nid: T-legacy\ndone: true\n---\nKeep';
  put(legacy, raw);
  expect(json<Task[]>(['archive', '--all-projects'])).toEqual([]);
  expect(text(legacy)).toBe(raw);
  const missing = run(['done', 'T-legacy']);
  expect(missing.code).not.toBe(0);
  expect(missing.stdout).toBe('');
  expect(text(legacy)).toBe(raw);
});

test('unsafe archives in unrelated projects do not block global task operations', () => {
  const task = capture();
  const otherArchive = join(work, 'projects/two/archive');
  rmSync(otherArchive, { recursive: true });
  symlinkSync(join(root, 'outside'), otherArchive);
  expect(json(['nock', task.id]).path).toBe(task.path);
  expect(json(['done', task.id]).done).toBe(true);
});

test('archive uses the repository project unless explicitly overridden', () => {
  put(join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(join(root, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(root, '.git/objects'), { recursive: true });
  mkdirSync(join(root, '.git/refs/heads'), { recursive: true });
  put(join(root, '.shortbow.json'), '{"version":1,"project":"two"}');
  for (const project of ['one', 'two']) put(join(work, `projects/${project}/tasks/mobile.md`), '---\ndone: true\n---\nComplete');
  expect(json<Task[]>(['archive']).map(task => task.project)).toEqual(['two']);
  expect(existsSync(join(work, 'projects/one/tasks/mobile.md'))).toBe(true);
  expect(json<Task[]>(['archive', '--project', 'one']).map(task => task.project)).toEqual(['one']);
});
