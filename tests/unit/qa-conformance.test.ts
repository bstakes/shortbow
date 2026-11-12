import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { adoptText, completionText, parseNote, updateText } from '../../src/notes.ts';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';

let root: string, app: Shortbow;
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-conformance-'));
  app = new Shortbow(join(root, 'work'));
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: app.root }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function cli(args: string[], cwd = root) {
  return Bun.spawnSync([process.execPath, join(import.meta.dir, '../../src/cli.ts'), ...args, '--json'], {
    cwd, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
for (const collision of ['directory', 'symlink', 'dangling symlink']) for (const operation of ['capture', 'link', 'route']) {
  test(`SB-E1 ${operation} rejects ${collision} brief before writes`, () => {
    const brief = join(app.root, 'projects/foo/PROJECT.md');
    const outside = join(root, 'outside.md');
    if (collision === 'directory') put(join(brief, 'keep'), 'Keep\n');
    else {
      mkdirSync(dirname(brief), { recursive: true });
      if (collision === 'symlink') put(outside, 'Keep\n');
      symlinkSync(outside, brief);
    }
    let args: string[], cwd = root;
    const source = operation === 'route' ? app.capture('Keep source', { general: true }) : null;
    if (source) {
      put(join(dirname(source.path), source.id!, 'resume.md'), 'Keep support\n');
      args = ['route', source.id!, '--project', 'foo', '--if-match', source.hash];
    } else if (operation === 'link') {
      cwd = join(root, 'repo');
      put(join(cwd, '.git/HEAD'), 'ref: refs/heads/main\n');
      put(join(cwd, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
      mkdirSync(join(cwd, '.git/objects'), { recursive: true });
      mkdirSync(join(cwd, '.git/refs/heads'), { recursive: true });
      args = ['project', 'link', 'foo'];
    } else args = ['capture', '--project', 'foo', 'Keep capture'];
    const result = cli(args, cwd);
    if (collision === 'directory') expect(result.exitCode).toBe(3);
    else expect(result.exitCode).not.toBe(0);
    expect(result.stdout.toString()).toBe('');
    expect(result.stderr.toString()).toContain('PROJECT.md');
    expect(existsSync(join(dirname(brief), 'tasks'))).toBe(false);
    expect(existsSync(join(cwd, '.shortbow.json'))).toBe(false);
    expect(existsSync(join(app.root, '.shortbow/routes'))).toBe(false);
    if (collision === 'directory') expect(readFileSync(join(brief, 'keep'), 'utf8')).toBe('Keep\n');
    if (collision === 'symlink') expect(readFileSync(outside, 'utf8')).toBe('Keep\n');
    if (source) {
      expect(readFileSync(source.path, 'utf8')).toBe(source.content);
      expect(readFileSync(join(dirname(source.path), source.id!, 'resume.md'), 'utf8')).toBe('Keep support\n');
    }
  });
}
for (const existing of [false, true]) test(`SB-E1 missing/regular brief remains supported: ${existing}`, () => {
  const brief = join(app.root, 'projects/foo/PROJECT.md');
  if (existing) put(brief, '# Keep context\n');
  const task = app.capture('Keep', { project: 'foo' });
  expect(readFileSync(brief, 'utf8')).toBe(existing ? '# Keep context\n' : '# foo\n');
  rmSync(brief);
  expect(app.find(task.id!).project_path).toBe(brief);
  expect(existsSync(brief)).toBe(false);
});
for (const spelling of ['true', 'false', 'TRUE', 'FALSE', 'True', 'False']) for (const eol of ['\n', '\r\n']) {
  for (const identified of [true, false]) test(`SB-E2 ${spelling}, EOL ${eol.length}, identified ${identified}`, () => {
    const path = join(app.prepare(null), 'mobile.md');
    const raw = ['---', '# Keep comment', ...(identified ? ['kind: task', 'id: T-mobile'] : []), `done: ${spelling} # completion`, "'custom:key': { keep: [a, b] } # unknown", '---', 'Keep body', ''].join(eol);
    writeFileSync(path, raw);
    expect(app.list({ general: true })[0]!.done).toBe(spelling.toLowerCase() === 'true');
    const adopted = app.adopt(path, hash(raw));
    const after = readFileSync(path, 'utf8');
    if (identified) expect(after).toBe(raw);
    else expect(after.endsWith(raw.slice(4 + (eol.length - 1)))).toBe(true);
    app.adopt(path, adopted.hash);
    expect(readFileSync(path, 'utf8')).toBe(after);
    const updated = app.update(adopted.id!, 'Current brief', adopted.hash);
    const before = readFileSync(path, 'utf8');
    expect(before).toContain(after.slice(after.indexOf('# Keep comment')));
    const done = app.complete(adopted.id!, true, updated.hash);
    const doneText = before.replace(`done: ${spelling} #`, 'done: true #');
    expect(readFileSync(path, 'utf8')).toBe(doneText);
    const reopened = app.complete(adopted.id!, false, done.hash);
    const reopenedText = doneText.replace('done: true #', 'done: false #');
    expect(readFileSync(path, 'utf8')).toBe(reopenedText);
    app.complete(adopted.id!, false, reopened.hash);
    expect(readFileSync(path, 'utf8')).toBe(reopenedText);
    expect(() => app.complete(adopted.id!, true, adopted.hash)).toThrow('Stale');
  });
}
for (const field of ['done: "True"', 'done: yes', 'done: 1', 'done: null', 'done: [true]', 'done: &b true', 'done: true\ndone: false', '"done": true', 'done: >\n  true', 'done: true\nx: &x yes\ny: *x', 'done: true\n<<: { x: yes }']) {
  test(`SB-E2 unsafe completion remains rejected: ${field}`, () => {
    const note = parseNote(`---\nkind: task\nid: T-mobile\n${field}\n---\nKeep\n`);
    for (const action of [() => adoptText(note), () => updateText(note, 'Brief'), () => completionText(note, true)]) expect(action).toThrow();
  });
}
for (const id of ['mytask', '42', 'T-', 'null', '[T-mobile]']) test(`SB-E3 malformed stored ID ${id} is operational`, () => {
  const path = join(app.prepare(null), 'mobile.md');
  const raw = `---\nkind: task\nid: ${id}\ndone: false\n---\nKeep\n`; writeFileSync(path, raw);
  const result = cli(['adopt', path, '--if-match', hash(raw)]);
  expect(result.exitCode).toBe(1); expect(result.stdout.toString()).toBe('');
  expect(readFileSync(path, 'utf8')).toBe(raw);
});
test('SB-E3 invalid arguments stay usage errors and identity lookup stays exact', () => {
  const task = app.capture('Keep', { general: true });
  expect(cli(['done', 'mytask']).exitCode).toBe(2);
  expect(cli(['show', task.id!.slice(0, -1)]).exitCode).toBe(1);
});
test('SB-E3 pending routes still block adoption and mutation', () => {
  const task = app.capture('Keep', { general: true });
  put(join(dirname(task.path), task.id!, 'resume.md'), 'Keep support\n');
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, boundary => { if (boundary === 'support-moved') throw Error('interruption'); })).toThrow('interruption');
  for (const args of [['adopt', task.path, '--if-match', task.hash], ['done', task.id!]]) {
    const result = cli(args); expect(result.exitCode).toBe(3); expect(result.stdout.toString()).toBe('');
    expect(readFileSync(task.path, 'utf8')).toBe(task.content);
  }
});
