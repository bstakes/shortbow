import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { captured } from '../../src/notes.ts';
import { hash } from '../../src/storage.ts';

let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-qa-repair-')); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('other', undefined, false, 'OT'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function importedTask(text: string) {
  const path = join(app.prepare('inbox'), 'legacy.md');
  writeFileSync(path, captured(text, 'T-legacy'));
  return app.find('T-legacy');
}
function cli(...args: string[]) {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args], {
    cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') }, stdout: 'pipe', stderr: 'pipe',
  });
}
test('SB-D1 discovery isolates path-specific diagnostics from JSON and valid lookup', () => {
  const task = importedTask('Keep');
  const foreign = join(app.folder('inbox'), 'foreign.md'), broken = join(app.folder('inbox'), 'broken.md');
  writeFileSync(foreign, '---\nid: 202401011200\n---\nForeign\n');
  writeFileSync(broken, '---\nnever closes\n');
  writeFileSync(join(app.folder('inbox'), 'excluded.md'), '---\nkind: project\n"custom": true\nid: wrong\n---\n');
  const result = cli('list', '--project', 'inbox', '--json');
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString()).map((t: { id: string }) => t.id)).toEqual([task.id]);
  expect(result.stderr.toString()).toContain(foreign); expect(result.stderr.toString()).toContain(broken);
  expect(result.stderr.toString()).not.toContain('excluded.md');
  expect(app.find(task.id!).path).toBe(task.path);
});
test('SB-D1 explicit non-tasks bypass task identity layout validation', () => {
  const folder = app.prepare('inbox'), path = join(folder, 'excluded.md');
  writeFileSync(path, '---\nkind: project\n"custom": true\nid: wrong\n---\n');
  expect(app.readTask(path, 'inbox')).toBeNull();
});
test('SB-D1 targeted malformed, non-UTF-8 and duplicate identities remain fail closed', () => {
  const task = importedTask('Keep');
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
test('SB-D5 artifact human rows name artifacts; JSON remains name/path/hash', () => {
  const task = importedTask('Keep');
  const saved = app.artifactWrite(task.id!, 'research.md', Buffer.from('Research'), false, undefined);
  const human = cli('artifact', 'list', task.id!);
  expect(human.exitCode).toBe(0); expect(human.stdout.toString()).toBe(`research.md ${saved.path}\n`);
  expect(human.stdout.toString()).not.toContain('pending');
  const json = cli('artifact', 'list', task.id!, '--json');
  expect(JSON.parse(json.stdout.toString())).toEqual([{ name: 'research.md', path: saved.path, hash: hash(Buffer.from('Research')) }]);
});
