import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { briefMarkers, captured, completionText, parseNote, updateText } from '../../src/notes.ts';
import { Shortbow } from '../../src/shortbow.ts';
import { hash } from '../../src/storage.ts';

let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-qa-repair-')); app = new Shortbow(join(root, 'work')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function cli(...args: string[]) {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root }));
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args], {
    cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
test('SB-D1 discovery isolates path-specific diagnostics from JSON and valid lookup', () => {
  const task = app.capture('Keep', { general: true });
  const foreign = join(app.folder(null), 'foreign.md'), broken = join(app.folder(null), 'broken.md');
  writeFileSync(foreign, '---\nid: 202401011200\n---\nForeign\n');
  writeFileSync(broken, '---\nnever closes\n');
  writeFileSync(join(app.folder(null), 'excluded.md'), '---\nkind: project\n"custom": true\nid: wrong\n---\n');
  const result = cli('list', '--general', '--json');
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString()).map((t: { id: string }) => t.id)).toEqual([task.id]);
  expect(result.stderr.toString()).toContain(foreign); expect(result.stderr.toString()).toContain(broken);
  expect(result.stderr.toString()).not.toContain('excluded.md');
  expect(app.find(task.id!).path).toBe(task.path);
});
test('SB-D1 explicit non-tasks bypass task identity layout validation', () => {
  const folder = app.prepare(null), path = join(folder, 'excluded.md');
  writeFileSync(path, '---\nkind: project\n"custom": true\nid: wrong\n---\n');
  expect(app.readTask(path, null)).toBeNull();
});
test('SB-D1 targeted malformed, non-UTF-8 and duplicate identities remain fail closed', () => {
  const task = app.capture('Keep', { general: true });
  for (const bytes of [Buffer.from(task.content.replace('done: false', 'done: "false"')), Buffer.concat([Buffer.from(task.content), Buffer.from([255])])]) {
    writeFileSync(task.path, bytes);
    const result = cli('done', task.id!, '--json');
    expect(result.exitCode).not.toBe(0); expect(result.stdout.length).toBe(0);
    expect(result.stderr.toString()).toContain(task.path);
    expect(readFileSync(task.path)).toEqual(bytes);
    if (bytes.includes(255)) expect(result.stderr.toString()).toContain('UTF-8');
  }
  writeFileSync(task.path, task.content);
  const duplicate = join(app.prepare('other'), 'duplicate.md'); writeFileSync(duplicate, task.content);
  expect(() => app.find(task.id!)).toThrow('Duplicate');
  writeFileSync(duplicate, task.content.replace('done: false', 'done: "false"'));
  expect(() => app.complete(task.id!, true, undefined)).toThrow();
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
});
test('SB-D2 scalar/comment punctuation is preserved by done, reopen and update', () => {
  const extra = 'summary: see *this* one, [&friend and dash-*word\n# ask &dave\nquoted: "Use *wildcard and &friend"\nblock: | # keep &comment\n  *literal &words\n';
  const source = captured('Keep', 'T-punctuation').replace('done: false\n', `done: false\n${extra}`).replaceAll('\n', '\r\n');
  const done = completionText(parseNote(source), true);
  expect(done).toBe(source.replace('done: false', 'done: true'));
  expect(completionText(parseNote(done), false)).toBe(source);
  expect(updateText(parseNote(source), 'Brief')).toContain(extra.replaceAll('\n', '\r\n'));
});
for (const field of ['done: &completion false', 'done: false\ncustom: &metadata {x: 1}', 'done: false\ncustom: [ &value one, *value ]', 'done: false\n<<: {id: T-other}', 'done: false\n"id": T-other']) test(`SB-D2 unsafe syntax stays rejected: ${field}`, () => {
  const source = captured('Keep', 'T-safe').replace('done: false', field);
  expect(() => completionText(parseNote(source), true)).toThrow();
  expect(() => updateText(parseNote(source), 'Brief')).toThrow();
});
test('SB-D5 artifact human rows name artifacts; JSON remains name/path/hash', () => {
  const task = app.capture('Keep', { general: true });
  const saved = app.artifactWrite(task.id!, 'research.md', Buffer.from('Research'), false, undefined);
  const human = cli('artifact', 'list', task.id!);
  expect(human.exitCode).toBe(0); expect(human.stdout.toString()).toBe(`research.md ${saved.path}\n`);
  expect(human.stdout.toString()).not.toContain('pending');
  const json = cli('artifact', 'list', task.id!, '--json');
  expect(JSON.parse(json.stdout.toString())).toEqual([{ name: 'research.md', path: saved.path, hash: hash(Buffer.from('Research')) }]);
});
test('SB-D6 bare owned token is data and does not poison subsequent updates', () => {
  const first = updateText(parseNote(captured('Keep', 'T-brief')), 'First');
  const token = parseNote(first).metadata.shortbow_brief as string;
  const second = updateText(parseNote(first), `Literal ${token} is data\n${token}\n<!-- ${token} -->\n<! prose ${token}`);
  const third = updateText(parseNote(second), 'Third');
  expect(third).toContain('Third'); expect(third).not.toContain('is data'); expect(third).toContain('Keep');
});
test('SB-D6 full injection and missing, duplicated, damaged or inline boundaries fail', () => {
  const first = updateText(parseNote(captured('Keep', 'T-brief')), 'First');
  const { start, end } = briefMarkers(parseNote(first).metadata.shortbow_brief as string);
  expect(() => updateText(parseNote(first), start)).toThrow();
  for (const damaged of [first.replace(start, ''), first.replace(end, ''), first + `\n${start}\n`, first + `\n${end}\n`, first.replace(':start -->', ':star -->'), first.replace(start, `prefix ${start}`), first.replace(end, `${end} suffix`), first + `\n${start.replace(':start -->', ':star -->')}\n`, first.replace(end, `${end} ${start.replace(':start -->', ':star -->')}`)]) {
    expect(() => updateText(parseNote(damaged), 'Next')).toThrow();
  }
});
