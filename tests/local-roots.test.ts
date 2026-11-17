import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

let root: string, work: string, outer: string;
let env: Record<string, string | undefined>;
const cli = resolve(import.meta.dir, '../src/cli.ts');
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const binding = (project: string) => JSON.stringify({ version: 1, project, custom: 'keep' });
function git(path: string) {
  put(join(path, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(join(path, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(path, '.git/objects'), { recursive: true });
  mkdirSync(join(path, '.git/refs/heads'), { recursive: true });
}
function mark(path: string, kind: string) {
  mkdirSync(path, { recursive: true });
  if (kind === 'git') git(path);
  else if (kind === 'jj') mkdirSync(join(path, '.jj'));
  else if (kind === 'binding') put(join(path, '.shortbow.json'), binding('two'));
  else {
    const main = join(root, 'main'); git(main);
    const metadata = join(main, '.git/worktrees/local');
    put(join(path, '.git'), `gitdir: ${metadata}\n`);
    put(join(metadata, 'HEAD'), 'ref: refs/heads/local\n');
    put(join(metadata, 'commondir'), '../..\n');
    put(join(metadata, 'gitdir'), join(path, '.git') + '\n');
  }
}
function run(args: string[], cwd = outer, extra: Record<string, string | undefined> = {}) {
  const options = args[0] === 'capture' ? args : [...args, '--json'];
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...options], { cwd, env: { ...env, ...extra }, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
}
function ok(args: string[], cwd = outer, extra: Record<string, string | undefined> = {}) {
  const result = run(args, cwd, extra);
  expect(result.code, result.error).toBe(0);
  return JSON.parse(result.out);
}
function capture(cwd: string, extra: Record<string, string | undefined> = {}) {
  // Capture options precede text.
  return ok(['capture', '--json', 'Local thought'], cwd, extra);
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shortbow-local-roots-')));
  work = join(root, 'work'); outer = join(root, 'outer');
  mkdirSync(outer);
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'one' }));
  env = { ...process.env, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && !['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'].includes(key)) delete env[key];
  for (const [project, prefix] of [['one', 'ON'], ['two', 'TW']]) {
    put(join(work, 'projects', project!, 'PROJECT.md'), `---\nkind: project\nproject: ${project}\nprefix: ${prefix}\n---\n`);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const kind of ['jj', 'binding']) test(`${kind} roots discover and link without Git installed`, () => {
  mark(outer, kind);
  const nested = join(outer, 'src/deep'); mkdirSync(nested, { recursive: true });
  const noGit = { PATH: join(root, 'no-executables') };
  expect(capture(nested, noGit).project).toBe(kind === 'jj' ? 'one' : 'two');
  const linked = ok(['project', 'link', 'two'], nested, noGit);
  expect(linked.path).toBe(join(outer, '.shortbow.json'));
  expect(capture(nested, noGit).project).toBe('two');
  expect(ok(['project', 'link', 'two'], nested, noGit).path).toBe(linked.path);
  expect(run(['project', 'link', 'one'], nested, noGit).code).toBe(3);
  ok(['project', 'link', 'one', '--replace'], nested, noGit);
  expect(capture(nested, noGit).project).toBe('one');
  if (kind === 'binding') expect(JSON.parse(readFileSync(linked.path, 'utf8')).custom).toBe('keep');
  expect(existsSync(join(nested, '.shortbow.json'))).toBe(false);
});

for (const enclosing of ['git', 'jj', 'binding']) for (const inner of ['git', 'worktree', 'jj', 'binding']) {
  test(`${inner} boundary does not inherit ${enclosing} binding`, () => {
    mark(outer, enclosing);
    put(join(outer, '.shortbow.json'), 'broken enclosing binding');
    const local = join(outer, 'nested root '); mark(local, inner);
    const nested = join(local, 'deep'); mkdirSync(nested);
    expect(capture(nested).project).toBe(inner === 'binding' ? 'two' : 'one');
    ok(['project', 'link', 'two'], nested);
    expect(capture(nested).project).toBe('two');
    expect(readFileSync(join(outer, '.shortbow.json'), 'utf8')).toBe('broken enclosing binding');
    expect(existsSync(join(nested, '.shortbow.json'))).toBe(false);
  });
}

for (const kind of ['jj', 'binding']) test(`quest --link uses a ${kind} root without Git`, () => {
  mark(outer, kind);
  const nested = join(outer, 'deep'); mkdirSync(nested);
  // An existing binding needs an explicit replacement, even for a new quest.
  if (kind === 'binding') {
    expect(run(['quest', 'Fresh', '--prefix', 'FR', '--link'], nested).code).toBe(3);
    expect(existsSync(join(work, 'projects/fresh'))).toBe(false);
    ok(['project', 'link', 'one', '--replace'], nested);
    const result = ok(['quest', 'One', '--project', 'one', '--link'], nested, { PATH: '' });
    expect(result.link_path).toBe(join(outer, '.shortbow.json'));
  } else {
    const result = ok(['quest', 'Fresh', '--prefix', 'FR', '--link'], nested, { PATH: '' });
    expect(result.link_path).toBe(join(outer, '.shortbow.json'));
    expect(capture(nested, { PATH: '' }).project).toBe('fresh');
  }
});

test('unmarked directories use the default but cannot acquire implicit bindings', () => {
  expect(capture(outer, { PATH: '' }).project).toBe('one');
  for (const args of [['project', 'link', 'two'], ['quest', 'Fresh', '--prefix', 'FR', '--link']]) {
    expect(run(args, outer, { PATH: '' }).code).not.toBe(0);
  }
  expect(existsSync(join(outer, '.shortbow.json'))).toBe(false);
  expect(existsSync(join(work, 'projects/fresh'))).toBe(false);
});

for (const name of ['.jj', '.git', '.shortbow.json']) for (const type of ['wrong-type', 'live-link', 'dangling-link', 'malformed']) {
  if (name === '.jj' && type === 'malformed') continue;
  test(`${name} ${type} fails at the nearest boundary; explicit selectors bypass it`, () => {
    put(join(outer, '.shortbow.json'), binding('two'));
    const local = join(outer, 'local'); mkdirSync(local);
    const path = join(local, name);
    if (type === 'wrong-type') {
      if (name === '.shortbow.json') mkdirSync(path); else put(path, 'not metadata');
    } else if (type === 'malformed') {
      put(path, name === '.git' ? 'gitdir: /missing-shortbow-test-metadata\n' : '{broken');
    } else {
      const target = join(root, 'target');
      if (type === 'live-link') {
        if (name === '.shortbow.json') put(target, binding('two')); else mkdirSync(target);
      }
      symlinkSync(target, path);
    }
    for (const args of [['capture', '--json', 'Do not save'], ['list'], ['archive'], ['healer'], ['project', 'link', 'one', '--replace'], ['quest', 'Fresh', '--prefix', 'FR', '--link']]) {
      const result = run(args, local);
      expect(result.code, `${args}: ${result.error}`).not.toBe(0);
      expect(result.out).toBe('');
    }
    expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
    expect(existsSync(join(work, 'projects/two/tasks'))).toBe(false);
    expect(existsSync(join(work, 'projects/fresh'))).toBe(false);
    expect(ok(['list', '--project', 'one'], local)).toEqual([]);
    expect(ok(['list', '--all-projects'], local)).toEqual([]);
    expect(ok(['capture', '--json', '--project', 'one', 'Explicit'], local).project).toBe('one');
    expect(readFileSync(join(outer, '.shortbow.json'), 'utf8')).toBe(binding('two'));
  });
}

test('Git environment cannot select an enclosing checkout over a nearer checkout', () => {
  git(outer); put(join(outer, '.shortbow.json'), binding('two'));
  const local = join(outer, 'local'); git(local);
  expect(capture(local, { GIT_DIR: join(outer, '.git'), GIT_WORK_TREE: outer }).project).toBe('one');
});

for (const invalid of ['{"version":2,"project":"two"}', '{"version":1,"project":"missing"}', '{"version":1,"project":"../two"}']) test(`marker-only root rejects invalid binding ${invalid}`, () => {
  put(join(outer, '.shortbow.json'), invalid);
  const nested = join(outer, 'deep'); mkdirSync(nested);
  const result = run(['capture', '--json', 'Do not save'], nested, { PATH: '' });
  expect(result.code).not.toBe(0);
  expect(result.out).toBe('');
  expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
  expect(existsSync(join(work, 'projects/two/tasks'))).toBe(false);
  expect(ok(['list', '--project', 'one'], nested, { PATH: '' })).toEqual([]);
});

test('marker-only binding rejects invalid UTF-8 instead of rewriting replacement characters', () => {
  const bytes = Buffer.concat([Buffer.from('{"version":1,"project":"two","custom":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  writeFileSync(join(outer, '.shortbow.json'), bytes);
  expect(run(['list'], outer, { PATH: '' }).code).not.toBe(0);
  expect(run(['project', 'link', 'two'], outer, { PATH: '' }).code).not.toBe(0);
  expect(readFileSync(join(outer, '.shortbow.json'))).toEqual(bytes);
  expect(existsSync(join(work, 'projects/two/tasks'))).toBe(false);
});

test('a valid binding does not hide an unsafe co-located root marker', () => {
  put(join(outer, '.shortbow.json'), binding('two'));
  symlinkSync(join(root, 'missing-jj'), join(outer, '.jj'));
  expect(run(['list']).code).not.toBe(0);
  expect(run(['project', 'link', 'two']).code).not.toBe(0);
  expect(ok(['list', '--project', 'two'])).toEqual([]);
});
