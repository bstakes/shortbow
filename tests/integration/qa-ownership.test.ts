import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { captured } from '../../src/notes.ts';
import { briefMarkers, completionText, parseNote } from '../../src/notes.ts';
import { hash } from '../../src/storage.ts';
let root: string, app: Shortbow;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'shortbow-ownership-'))); app = new Shortbow(join(root, 'work'), 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('source', undefined, false, 'SO'); app.quest('target', undefined, false, 'TG'); app.quest('right', undefined, false, 'RI'); app.quest('third', undefined, false, 'TH'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function importedTask(text: string) {
  const path = join(app.prepare('inbox'), 'legacy.md');
  writeFileSync(path, captured(text, 'T-legacy'));
  return app.find('T-legacy');
}
function put(path: string, bytes: string | Uint8Array) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); }
function cli(args: string[], cwd = root, extra: Record<string, string> = {}) {
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: app.root, default_project: 'inbox' }));
  const env: Record<string, string | undefined> = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && !['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'].includes(key)) delete env[key];
  const commandLength = args[0] === 'project' ? 2 : 1;
  return Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, '../../src/cli.ts'), ...args.slice(0, commandLength), '--json', ...args.slice(commandLength)], { cwd, env: { ...env, ...extra }, stdout: 'pipe', stderr: 'pipe' });
}
function ok(args: string[], cwd = root) { const r = cli(args, cwd); expect(r.exitCode, r.stderr.toString()).toBe(0); return JSON.parse(r.stdout.toString()); }
function tree(path: string): unknown[] {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const p = join(path, entry.name), name = relative(root, p);
    return entry.isSymbolicLink() ? [[name, 'link', readlinkSync(p)]] : entry.isDirectory() ? [[name, 'directory'], ...tree(p)] : [[name, hash(readFileSync(p))]];
  });
}
for (const imported of [false, true]) for (const collision of ['file', 'directory', 'live-link', 'dangling-link']) test(`SB-F1 fresh ${imported ? 'imported ID' : 'project'} source route rejects ${collision} without writes`, () => {
  const task = imported ? importedTask('Keep source') : app.capture('Keep source', { project: 'source' });
  app.checkpoint(task.id!, Buffer.from('Keep resume'), undefined);
  app.artifactWrite(task.id!, 'data.bin', Buffer.from([0, 255, 10]), false, undefined);
  const folder = app.folder('target'), to = join(folder, basename(task.path)), outside = join(root, 'outside.md');
  mkdirSync(folder, { recursive: true });
  if (collision === 'file') put(to, 'Unrelated note');
  else if (collision === 'directory') put(join(to, 'keep'), 'Unrelated bytes');
  else { if (collision === 'live-link') put(outside, 'Keep target'); symlinkSync(outside, to); }
  const before = tree(root);
  try { app.route(task.id!, { project: 'target' }, task.hash); throw Error('Route accepted collision'); }
  catch (error) { expect((error as { code?: number }).code).toBe(3); }
  expect(tree(root)).toEqual(before);
  expect(existsSync(join(app.root, '.shortbow/routes'))).toBe(false);
});
test('SB-F1 successful route and repeated route preserve definition and support', () => {
  const task = importedTask('Keep source');
  app.checkpoint(task.id!, Buffer.from('Resume'), undefined);
  const moved = app.route(task.id!, { project: 'target' }, task.hash);
  expect(moved.content).toBe(task.content); expect(readFileSync(moved.checkpoint_path!, 'utf8')).toBe('Resume');
  const before = tree(root); expect(app.route(task.id!, { project: 'target' }, moved.hash).path).toBe(moved.path); expect(tree(root)).toEqual(before);
});
for (const eol of ['\n', '\r\n']) for (const identified of [false, true]) for (const done of [undefined, false, true]) test(`SB-F2 opaque status adoption EOL=${eol.length} identified=${identified} done=${done}`, () => {
  const raw = ['---', ...(identified ? ['kind: task', 'id: T-mobile'] : []), 'status: done # user data', ...(done === undefined ? [] : [`done: ${done}`]), "'custom:key': [one, two]", '---', 'Keep body', ''].join(eol);
  const path = join(app.prepare('inbox'), 'mobile.md'); put(path, raw);
  if (!identified || done !== undefined) expect(app.list({ project: 'inbox' }, false, true)[0]!.done).toBe(done === true);
  expect(() => app.adopt(path, hash('old'))).toThrow('Stale'); expect(readFileSync(path, 'utf8')).toBe(raw);
  const adopted = app.adopt(path, hash(raw)), after = readFileSync(path, 'utf8');
  expect(adopted.done).toBe(done === true); expect(after).toContain(raw.slice(3 + eol.length));
  if (identified) expect(adopted.id).toBe('T-mobile');
  expect(app.adopt(path, adopted.hash).content).toBe(after);
  const completed = completionText(parseNote(after), true); expect(completed).toContain('status: done # user data' + eol);
});
for (const status of ['"done"', '[done, captured]', '{custom: value}', '|\n  done\n  blocked', 'null']) test(`SB-F2 status has no field-specific schema: ${status}`, () => {
  const path = join(app.prepare('inbox'), 'mobile.md'), raw = `---\n"status": ${status}\n---\nKeep body\n`; put(path, raw);
  const adopted = app.adopt(path, hash(raw)); expect(adopted.done).toBe(false); expect(adopted.content).toContain(raw.slice(4)); expect(app.adopt(path, adopted.hash).content).toBe(adopted.content);
});
for (const metadata of ['done: "false"', 'done: null', 'done: false\ndone: true', 'custom: &anchor value', 'status: one\nstatus: two']) test(`SB-F2 invalid declared done/unsafe metadata stays rejected: ${metadata}`, () => {
  const path = join(app.prepare('inbox'), 'mobile.md'), raw = `---\nstatus: arbitrary\n${metadata}\n---\nKeep\n`; put(path, raw);
  expect(() => app.adopt(path, hash(raw))).toThrow(); expect(readFileSync(path, 'utf8')).toBe(raw);
});
for (const variant of ['loose', 'inline', 'damaged', 'exact', 'bare', 'other-token']) test(`SB-F3 pre-save brief ownership safety: ${variant}`, () => {
  const task = importedTask('Original <!-- shortbow marker-like capture -->');
  const first = app.update(task.id!, 'Valid brief', task.hash), token = parseNote(first.content).metadata.shortbow_brief as string;
  put(task.path, first.content + '\n## Unknown\nKeep  bytes\n');
  const current = app.find(task.id!), text = variant === 'loose' ? `<!-- shortbow owned ${token} -->` : variant === 'inline' ? `Prose <!--shortbow owned ${token} --> text` : variant === 'damaged' ? `<!-- shortbow:brie:${token}` : variant === 'exact' ? briefMarkers(token).start : variant === 'bare' ? `Bare ${token}\n<!-- ${token} -->` : '<!-- shortbow owned T-00000000-0000-0000-0000-000000000000 -->';
  if (['bare', 'other-token'].includes(variant)) expect(app.update(task.id!, text, current.hash).content).toContain(text);
  else { expect(() => app.update(task.id!, text, current.hash)).toThrow(); expect(readFileSync(task.path, 'utf8')).toBe(current.content); }
  const next = app.update(task.id!, 'Next ordinary brief', app.find(task.id!).hash);
  expect(next.content).toContain('Original <!-- shortbow marker-like capture -->'); expect(next.content.endsWith('\n## Unknown\nKeep  bytes\n')).toBe(true);
});
function repo(path: string) {
  put(join(path, '.git/HEAD'), 'ref: refs/heads/main\n'); put(join(path, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(path, '.git/objects'), { recursive: true }); mkdirSync(join(path, '.git/refs/heads'), { recursive: true });
}
for (const linked of [false, true]) for (const sibling of ['conflicting', 'absent', 'ordinary']) test(`SB-F9 nested ${linked ? 'worktree' : 'checkout'} ${sibling} root isolation`, () => {
  const actual = join(root, sibling === 'ordinary' ? 'repo-control' : 'repo '), trimmed = join(root, 'repo');
  if (linked) {
    const main = join(root, 'main'); repo(main); const gitdir = join(main, '.git/worktrees/linked');
    put(join(actual, '.git'), `gitdir: ${gitdir}\n`); put(join(gitdir, 'HEAD'), 'ref: refs/heads/linked\n'); put(join(gitdir, 'commondir'), '../..\n'); put(join(gitdir, 'gitdir'), join(actual, '.git') + '\n');
  } else repo(actual);
  const siblingBytes = '{"version":1,"project":"wrong","custom":"sibling"}\n';
  if (sibling === 'conflicting') put(join(trimmed, '.shortbow.json'), siblingBytes);
  put(join(actual, '.shortbow.json'), '{"version":1,"project":"right","custom":"actual"}\n');
  const nested = join(actual, 'deep/nested'); mkdirSync(nested, { recursive: true });
  const task = ok(['capture', 'Keep actual project'], nested); expect(task.project).toBe('right');
  expect(ok(['list'], nested).map((t: { id: string }) => t.id)).toEqual([task.id]);
  const link = ok(['project', 'link', 'third', '--replace'], nested); expect(link.path).toBe(join(actual, '.shortbow.json'));
  expect(JSON.parse(readFileSync(link.path, 'utf8'))).toEqual({ version: 1, project: 'third', custom: 'actual' });
  if (sibling === 'conflicting') expect(readFileSync(join(trimmed, '.shortbow.json'), 'utf8')).toBe(siblingBytes);
  else if (sibling === 'absent') expect(existsSync(trimmed)).toBe(false);
});
for (const output of ['relative\n', '/missing-terminator', '\n', '/somewhere\u0000\n', '/bad\xff\n']) test(`SB-F9 invalid Git output fails closed: ${JSON.stringify(output)}`, () => {
  repo(root); // Reach Git validation at a real local boundary.
  const fake = join(root, 'bin/git'); put(fake, '#!/bin/sh\nprintf "$FAKE_ROOT"\n');
  // Executable mode is fixture-only; no Git writes are used.
  chmodSync(fake, 0o755);
  const before = tree(app.root);
  const r = cli(['project', 'link', 'target'], root, { PATH: dirname(fake) + ':' + process.env.PATH, FAKE_ROOT: output.includes('\u0000') ? '/somewhere\\000\n' : output.includes('\xff') ? '/bad\\377\n' : output });
  expect(r.exitCode).toBe(1); expect(r.stdout.length).toBe(0); expect(tree(app.root)).toEqual(before);
});
