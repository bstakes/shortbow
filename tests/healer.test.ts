import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Shortbow } from '../src/shortbow.ts';

let root: string, work: string, app: Shortbow;
const put = (path: string, text: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const brief = (project: string) => join(work, 'projects', project, 'PROJECT.md');
const folder = (project: string, area: string) => join(work, 'projects', project, area);
const project = (id: string, prefix: string) => put(brief(id), `---\nprefix: ${prefix}\n---\n# My own project brief\n`);
function run(args: string[]) {
  return Bun.spawnSync([process.execPath, 'run', resolve(import.meta.dir, '../src/cli.ts'), 'healer', ...args], {
    cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-healer-'));
  work = join(root, 'work');
  app = new Shortbow(work);
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('healer repairs old project folders, preserves exact content, and is idempotent', () => {
  project('old', 'OLD');
  const content = Buffer.from('---\r\nprefix: OLD # keep\r\ncustom: user metadata\r\n---\r\nMy brief, not a template');
  put(brief('old'), content);
  const task = Buffer.from('---\ndone: true\n---\nLeave this completed task where it is');
  put(folder('old', 'tasks/mobile.md'), task);
  const artifact = Buffer.from([0, 255, 128]);
  put(folder('old', 'tasks/T-OLD00001/evidence.bin'), artifact);
  const result = app.healer({ project: 'old' });
  expect(result).toEqual([{ project: 'old', path: join(work, 'projects/old'), created: [folder('old', 'archive'), folder('old', 'tasks.base')], renamed: [], issues: [] }]);
  expect(readFileSync(brief('old'))).toEqual(content);
  expect(readFileSync(folder('old', 'tasks/mobile.md'))).toEqual(task);
  expect(readFileSync(folder('old', 'tasks/T-OLD00001/evidence.bin'))).toEqual(artifact);
  expect(readdirSync(folder('old', 'archive'))).toEqual([]);
  expect(app.healer({ project: 'old' })[0]).toMatchObject({ created: [], issues: [] });
});

test('broad healer repairs require all-projects and explicit selection bypasses automatic scope', () => {
  project('one', 'ON'); project('two', 'TW');
  put(join(root, '.shortbow.json'), '{"version":1,"project":"nonexistent"}');
  const selected = app.healer({ project: 'two' });
  expect(selected[0]!.created).toEqual([folder('two', 'tasks'), folder('two', 'archive'), folder('two', 'tasks.base')]);
  expect(existsSync(folder('one', 'tasks'))).toBe(false);
  expect(() => app.healer()).toThrow();
  expect(app.healer({}, true).map(report => report.project)).toEqual(['one', 'two']);
  expect(existsSync(folder('one', 'archive'))).toBe(true);
});

test('healer reports missing and ambiguous briefs without inventing metadata, but repairs healthy projects', () => {
  project('good', 'OK');
  mkdirSync(join(work, 'projects/missing'));
  put(brief('prefixless'), '# Needs an explicit prefix\n');
  put(brief('invalid'), '---\nkind: task\nprefix: BAD\n---\n');
  put(brief('mismatch'), '---\nproject: different\nprefix: MM\n---\n');
  put(brief('malformed'), '---\nprefix: [\n---\n');
  put(brief('bom'), '\ufeff---\nprefix: BOM\n---\nLeave untouched');
  const reports = app.healer({}, true);
  expect(reports.find(report => report.project === 'good')!.issues).toEqual([]);
  for (const id of ['missing', 'prefixless', 'invalid', 'mismatch', 'malformed', 'bom']) {
    const report = reports.find(report => report.project === id)!;
    expect(report.issues.length).toBeGreaterThan(0);
    expect(report.created).toEqual([]);
    expect(existsSync(folder(id, 'archive'))).toBe(false);
  }
  expect(existsSync(brief('missing'))).toBe(false);
  expect(existsSync(folder('good', 'archive'))).toBe(true);
});

test('healer reports duplicate prefixes even when selecting only one owner', () => {
  project('one', 'SAME'); project('two', 'SAME');
  const reports = app.healer({ project: 'one' });
  expect(reports).toHaveLength(1);
  expect(reports[0]!.issues.join(' ')).toContain('Duplicate prefix SAME');
  expect(existsSync(folder('one', 'archive'))).toBe(false);
});

test('unsafe task storage does not hide a readable duplicate project prefix', () => {
  project('one', 'SAME'); project('two', 'SAME');
  const outside = join(root, 'outside'); mkdirSync(outside);
  symlinkSync(outside, folder('two', 'tasks'));
  expect(app.healer({ project: 'one' })[0]!.issues.join(' ')).toContain('Duplicate prefix SAME');
  expect(existsSync(folder('one', 'archive'))).toBe(false);
});

test('healer help needs no configuration and empty storage remains absent', () => {
  expect(run([]).exitCode).not.toBe(0);
  expect(run(['--all-projects']).stdout.toString()).toContain('No projects to heal.');
  expect(existsSync(work)).toBe(false);
  rmSync(join(root, 'config'), { recursive: true });
  const help = run(['--help']);
  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain('healer');
  expect(existsSync(join(root, 'config'))).toBe(false);
});

test('healer never follows a linked project brief', () => {
  const outside = join(root, 'outside.md');
  put(outside, '---\nprefix: OUT\n---\nPrivate');
  mkdirSync(join(work, 'projects/linked'), { recursive: true });
  symlinkSync(outside, brief('linked'));
  expect(app.healer({}, true)[0]!.issues.join(' ')).toContain('Symlink');
  expect(existsSync(folder('linked', 'tasks'))).toBe(false);
  expect(readFileSync(outside, 'utf8')).toBe('---\nprefix: OUT\n---\nPrivate');
});

test('healer respects permanent ownership and does not rebuild identity reservations', () => {
  project('one', 'ON');
  put(join(work, '.shortbow/prefixes/ON'), 'deleted-project');
  put(join(work, '.shortbow/task-ids/T-ON00099'), '');
  expect(app.healer({ project: 'one' })[0]!.issues.join(' ')).toContain('claimed by another project');
  expect(readFileSync(join(work, '.shortbow/prefixes/ON'), 'utf8')).toBe('deleted-project');
  expect(existsSync(join(work, '.shortbow/task-ids/T-ON00099'))).toBe(true);
  expect(existsSync(folder('one', 'archive'))).toBe(false);
});

test('healer refuses files and symlinks at directory destinations before creating either folder', () => {
  for (const id of ['file', 'link']) project(id, id.toUpperCase());
  put(folder('file', 'archive'), 'Not a directory');
  const outside = join(root, 'outside'); mkdirSync(outside);
  symlinkSync(outside, folder('link', 'archive'));
  for (const report of app.healer({}, true)) {
    expect(report.issues.length).toBeGreaterThan(0);
    expect(report.created).toEqual([]);
    expect(existsSync(folder(report.project, 'tasks'))).toBe(false);
  }
  expect(readFileSync(folder('file', 'archive'), 'utf8')).toBe('Not a directory');
  expect(readdirSync(outside)).toEqual([]);
});

test('healer reports noncanonical names and unsafe entries instead of silently skipping them', () => {
  project('Uppercase', 'UP');
  put(join(work, 'projects/afile'), 'Not a project');
  const outside = join(root, 'outside'); mkdirSync(outside);
  symlinkSync(outside, join(work, 'projects/linked'));
  const reports = app.healer({}, true);
  expect(reports.map(report => report.project)).toEqual(['Uppercase', 'afile', 'linked']);
  expect(reports.every(report => report.issues.length > 0 && !report.created.length)).toBe(true);
  expect(readdirSync(outside)).toEqual([]);
});

test('healer does not invent projects or storage when none exist', () => {
  expect(() => app.healer()).toThrow();
  expect(app.healer({}, true)).toEqual([]);
  expect(existsSync(work)).toBe(false);
  expect(() => app.healer({ project: 'missing' })).toThrow('Unknown project');
  expect(existsSync(work)).toBe(false);
});

test('healer CLI supports JSON, all-project and explicit scope, and nonzero status with reports', () => {
  project('one', 'ON');
  let result = run(['--all-projects', '--json']);
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  expect(JSON.parse(result.stdout.toString())[0].created).toHaveLength(3);
  expect(run(['--project', 'one']).stdout.toString()).toContain('one: up to date');
  put(brief('prefixless'), '# User content');
  result = run(['--all-projects', '--json']);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout.toString()).find((report: { project: string }) => report.project === 'prefixless').issues.length).toBeGreaterThan(0);
  const human = run(['--all-projects']);
  expect(human.exitCode).toBe(1);
  expect(human.stdout.toString()).toContain('prefixless: needs attention');
  expect(human.stderr.toString()).toContain('requires a prefix');
});

test('healer rejects invalid options and scopes without writes', () => {
  project('one', 'ON');
  for (const args of [['--all-projects', '--project', 'one'], ['--project', '../escape'], ['--unassigned'], ['--prefix', 'ON'], ['one']]) {
    const result = run(args);
    expect(result.exitCode, args.join(' ')).toBe(2);
    expect(result.stdout.toString()).toBe('');
  }
  expect(existsSync(folder('one', 'tasks'))).toBe(false);
});


test('healer conforms active, archived and pending filenames while preserving identity and support', () => {
  app.quest('One', 'one', false, 'ON');
  app.quest('Two', 'two', false, 'TW');
  const content = '---\r\nkind: task\r\nid: T-ON00001\r\ndone: false\r\n---\r\n# Keep my text\r\n';
  put(folder('one', 'tasks/Readable Task.md'), content);
  put(folder('one', 'tasks/T-ON00001/resume.md'), 'Checkpoint');
  put(folder('one', 'tasks/T-ON00001/Some Evidence.md'), 'Artifact');
  put(folder('one', 'archive/Old Task.md'), '---\ndone: true\n---\nArchived mobile note');
  put(folder('one', 'tasks/T-ON00002.md'), '---\nkind: task\nid: T-ON00002\ndone: false\n---\nID filename');
  put(folder('two', 'tasks/Other Task.md'), 'Other project');
  put(folder('one', 'tasks/Reference Note.md'), '---\nkind: reference\n---\nReference');
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.issues).toEqual([]);
  expect(report.renamed).toHaveLength(4);
  expect(readFileSync(folder('one', 'tasks/readable-task.md'), 'utf8')).toBe(content);
  expect(readdirSync(folder('one', 'tasks'))).toContain('t-on00002.md');
  expect(app.load('T-ON00001').checkpoint_content).toBe('Checkpoint');
  expect(app.load('T-ON00001').artifacts).toEqual([folder('one', 'tasks/readable-task/Some Evidence.md')]);
  expect(existsSync(folder('one', 'archive/old-task.md'))).toBe(true);
  expect(existsSync(folder('one', 'tasks/Reference Note.md'))).toBe(true);
  expect(existsSync(folder('two', 'tasks/Other Task.md'))).toBe(true);
  expect(app.healer({ project: 'one' })[0]).toMatchObject({ renamed: [], issues: [] });
  expect(app.healer({}, true).find(report => report.project === 'two')!.renamed).toHaveLength(1);
});

test('healer reports all converging names without choosing a collision winner', () => {
  app.quest('One', 'one', false, 'ON');
  for (const name of ['Same Task.md', 'same_task.md']) put(folder('one', `tasks/${name}`), name);
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.renamed).toEqual([]);
  expect(report.issues).toHaveLength(2);
  for (const name of ['Same Task.md', 'same_task.md']) expect(readFileSync(folder('one', `tasks/${name}`), 'utf8')).toBe(name);
});

test('healer refuses occupied destinations, unsafe entries and empty normalized names', () => {
  app.quest('One', 'one', false, 'ON');
  put(folder('one', 'tasks/Existing Task.md'), 'Keep source');
  put(folder('one', 'tasks/existing-task.md'), 'Keep destination');
  put(folder('one', 'tasks/Directory Task.md'), 'Keep source too');
  mkdirSync(folder('one', 'tasks/directory-task.md'));
  put(folder('one', 'tasks/!!!.md'), 'No usable name');
  put(folder('one', 'tasks/Broken Task.md'), '---\ndone: invalid\n---\nKeep malformed');
  symlinkSync(folder('one', 'tasks/Existing Task.md'), folder('one', 'tasks/Linked Task.md'));
  const result = run(['--project', 'one', '--json']);
  expect(result.exitCode).toBe(1);
  const report = JSON.parse(result.stdout.toString())[0];
  expect(report.renamed).toEqual([]);
  expect(report.issues).toHaveLength(6);
  for (const name of ['Existing Task.md', 'existing-task.md', 'Directory Task.md', '!!!.md', 'Broken Task.md', 'Linked Task.md']) {
    expect(report.issues.join('\n')).toContain(folder('one', `tasks/${name}`));
  }
  expect(readFileSync(folder('one', 'tasks/Existing Task.md'), 'utf8')).toBe('Keep source');
  expect(readFileSync(folder('one', 'tasks/existing-task.md'), 'utf8')).toBe('Keep destination');
});

test('healer does not rename definitions owned by pending move journals', () => {
  app.quest('One', 'one', false, 'ON');
  app.quest('Two', 'two', false, 'TW');
  const path = folder('one', 'tasks/Keep Name.md');
  put(path, '---\nkind: task\nid: T-ON00001\ndone: false\n---\nKeep');
  const task = app.load('T-ON00001');
  expect(() => app.route(task.id!, { project: 'two' }, task.hash, boundary => {
    if (boundary === 'journal-saved') throw new Error('Interrupted');
  })).toThrow('Interrupted');
  const report = app.healer({ project: 'one' })[0]!;
  expect(report.renamed).toEqual([]);
  expect(report.issues.join(' ')).toContain('Pending route journal');
  expect(existsSync(path)).toBe(true);
  expect(app.route(task.id!, { project: 'two' }, task.hash).id).toBe(task.id);
});

test('human healer output reports renamed paths', () => {
  app.quest('One', 'one', false, 'ON');
  put(folder('one', 'tasks/Human Title.md'), 'Capture');
  const result = run(['--project', 'one']);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain(`renamed ${folder('one', 'tasks/Human Title.md')} -> ${folder('one', 'tasks/human-title.md')}`);
});
