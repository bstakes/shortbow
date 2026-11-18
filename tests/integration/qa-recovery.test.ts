import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { journalPath, type RouteBoundary } from '../../src/route.ts';
import { captured } from '../../src/notes.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-repair-02-')); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('foo', undefined, false, 'FO'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function importedTask(text: string) {
  const path = join(app.prepare('inbox'), 'legacy.md');
  writeFileSync(path, captured(text, 'T-legacy'));
  return app.find('T-legacy');
}
function cli(args: string[], input = 'Replacement\n') {
  const config = join(root, 'config/shortbow'); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, 'config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args, '--json'], { cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') }, stdin: Buffer.from(input), stdout: 'pipe', stderr: 'pipe' });
}
for (const boundary of ['journal-saved', 'definition-moved'] as RouteBoundary[]) for (const side of ['source', 'destination']) test(`SB-R1 negative support preconditions at ${boundary}/${side}`, () => {
  const task = importedTask('Keep exact bytes');
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === boundary) throw Error('stop'); })).toThrow('stop');
  const destination = join(app.folder('foo'), basename(task.path));
  const support = join(dirname(side === 'source' ? task.path : destination), basename(task.path, '.md'));
  mkdirSync(support); writeFileSync(join(support, 'research.md'), 'Unrelated bytes');
  const journal = journalPath(app.root, task.id!), before = readFileSync(journal);
  const result = cli(['route', task.id!, '--project', 'foo', '--if-match', task.hash]);
  expect(result.exitCode).toBe(3); expect(result.stdout.length).toBe(0);
  expect(existsSync(task.path)).toBe(boundary === 'journal-saved');
  expect(existsSync(destination)).toBe(boundary === 'definition-moved');
  expect(readFileSync(boundary === 'journal-saved' ? task.path : destination, 'utf8')).toBe(task.content);
  expect(readFileSync(join(support, 'research.md'), 'utf8')).toBe('Unrelated bytes'); expect(readFileSync(journal)).toEqual(before);
  rmSync(support, { recursive: true }); expect(app.route(task.id!, { project: 'foo' }, task.hash).id).toBe(task.id);
});
for (const boundary of ['journal-saved', 'support-moved', 'definition-moved'] as RouteBoundary[]) test(`SB-R2 all mutation commands guarded at ${boundary}`, () => {
  const task = importedTask('Keep');
  app.checkpoint(task.id!, Buffer.from('Resume'), undefined); app.artifactWrite(task.id!, 'research.md', Buffer.from('Research'), false, undefined);
  expect(() => app.route(task.id!, { project: 'foo' }, task.hash, at => { if (at === boundary) throw Error('stop'); })).toThrow('stop');
  const destination = join(app.folder('foo'), basename(task.path)), current = boundary === 'definition-moved' ? destination : task.path;
  const brief = join(root, 'brief.md'); writeFileSync(brief, 'Brief');
  const commands = [['done', task.id!], ['reopen', task.id!], ['update', task.id!, '--file', brief, '--if-match', task.hash], ['checkpoint', task.id!, '--stdin'], ['artifact', 'add', task.id!, '--stdin', '--name', 'new.md'], ['artifact', 'replace', task.id!, 'research.md', '--stdin', '--if-match', hash('Research')], ['adopt', current, '--if-match', task.hash]];
  commands.push(['task', task.id!, '--priority', '1'], ['task', task.id!, '--clear-priority']);
  const journal = journalPath(app.root, task.id!), before = readFileSync(journal);
  for (const args of commands) {
    const result = cli(args); expect(result.exitCode).toBe(3); expect(result.stdout.length).toBe(0);
    for (const path of [journal, task.path, destination]) expect(result.stderr.toString()).toContain(path);
    expect(readFileSync(current, 'utf8')).toBe(task.content); expect(readFileSync(journal)).toEqual(before);
  }
  expect(cli(['show', task.id!]).exitCode).toBe(0); expect(cli(['artifact', 'list', task.id!]).exitCode).toBe(0);
  const routed = app.route(task.id!, { project: 'foo' }, task.hash);
  expect(readFileSync(routed.checkpoint_path!, 'utf8')).toBe('Resume'); expect(readFileSync(routed.artifacts[0]!, 'utf8')).toBe('Research');
});
test('SB-R3 malformed prefixes/body references do not identify a candidate; exact damaged records do', () => {
  const folder = app.prepare('inbox'), path = join(folder, 'valid.md'); writeFileSync(path, captured('Keep', 'T-foo'));
  writeFileSync(join(folder, 'prefix.md'), captured('Other', 'T-foobar').replace('done: false', 'done: "false"'));
  writeFileSync(join(folder, 'reference.md'), captured('See T-foo', 'T-other').replace('done: false', 'done: "false"'));
  expect(cli(['show', 'T-foo']).exitCode).toBe(0); expect(cli(['done', 'T-foo']).exitCode).toBe(0);
  const bad = join(folder, 'damaged.md');
  for (const bytes of [Buffer.from(captured('Bad', 'T-foo').replace('done: false', 'done: "false"')), Buffer.concat([Buffer.from(captured('Bad', 'T-foo')), Buffer.from([255])]), Buffer.from('---\nid: T-foo\ndone: [\n---\n'), Buffer.from(captured('Duplicate', 'T-foo'))]) {
    writeFileSync(bad, bytes); const result = cli(['done', 'T-foo']); expect(result.exitCode).not.toBe(0); expect(result.stdout.length).toBe(0); expect(result.stderr.toString()).toContain(bad); expect(readFileSync(bad)).toEqual(bytes);
  }
});
test('SB-R4 unknown quoted metadata is preserved across the mobile lifecycle', () => {
  const extra = '# Keep comment\n"custom": true\n\'another key\': "literal &alias"\n"escaped\\u006bey": value\n"custom\\x20key": value\n';
  const path = join(app.prepare('inbox'), 'mobile.md'), body = 'Original mobile bytes\n'; writeFileSync(path, `---\n${extra}---\n${body}`);
  const listed = cli(['list', '--project', 'inbox']); expect(listed.exitCode).toBe(0); expect(JSON.parse(listed.stdout.toString()).some((t: {path: string}) => t.path === path)).toBe(true);
  const adopted = app.adopt(path, hash(readFileSync(path))); expect(cli(['show', adopted.id!]).exitCode).toBe(0);
  app.complete(adopted.id!, true, undefined); app.complete(adopted.id!, false, undefined); app.update(adopted.id!, 'Brief', hash(readFileSync(path)));
  expect(readFileSync(path, 'utf8')).toContain(extra); expect(readFileSync(path, 'utf8')).toContain(body);
});
test('SB-R5 isolate unsafe discovery entries but reject explicit scopes and writes', () => {
  const task = app.capture('Keep', { project: 'foo' }); const folder = app.prepare('inbox');
  const noteLink = join(folder, 'linked.md'), projectLink = join(app.root, 'projects/alias'); symlinkSync(task.path, noteLink); symlinkSync(join(app.root, 'projects/foo'), projectLink);
  app.artifactWrite(task.id!, 'safe.md', Buffer.from('Safe'), false, undefined);
  const supportLink = join(dirname(task.path), basename(task.path, '.md'), 'linked.md'); symlinkSync(task.path, supportLink);
  const listed = cli(['list', '--project', 'inbox']); expect(listed.exitCode).toBe(0); expect(JSON.parse(listed.stdout.toString())).toEqual([]); expect(listed.stderr.toString()).toContain(noteLink);
  const shown = cli(['show', task.id!]); expect(shown.exitCode).toBe(0); expect(shown.stderr.toString()).toContain(projectLink); expect(shown.stderr.toString()).toContain(supportLink);
  expect(JSON.parse(shown.stdout.toString()).artifacts).toEqual([join(dirname(task.path), basename(task.path, '.md'), 'safe.md')]);
  expect(cli(['done', task.id!]).exitCode).not.toBe(0);
  expect(readFileSync(task.path, 'utf8')).toBe(task.content);
  expect(cli(['list', '--project', 'alias']).exitCode).not.toBe(0);
  expect(cli(['artifact', 'replace', task.id!, 'linked.md', '--stdin', '--if-match', task.hash]).exitCode).not.toBe(0);
  expect(cli(['capture', '--project', 'alias', 'No write']).exitCode).not.toBe(0);
});
