import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

let root: string, work: string, repo: string, config: string;
let env: Record<string, string | undefined>;
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const cli = resolve(import.meta.dir, '../src/cli.ts');
const commands = ['capture', 'list', 'archive', 'healer'] as const;
type Command = typeof commands[number];
function run(command: Command, options: string[] = [], cwd = repo) {
  const args = [command, '--json', ...options, ...(command === 'capture' ? ['A scoped thought'] : [])];
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}
function selected(command: Command, options: string[] = [], cwd = repo): string[] {
  const result = run(command, options, cwd);
  expect(result.code, result.stderr).toBe(0);
  const data = JSON.parse(result.stdout);
  return (Array.isArray(data) ? data : [data]).map(row => row.project).sort();
}
function seed(command: Command) {
  if (command === 'list' || command === 'archive') for (const project of ['one', 'two']) {
    put(join(work, 'projects', project, 'tasks/mobile.md'), command === 'archive' ? '---\ndone: true\n---\nMobile\n' : 'Mobile\n');
  }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-scope-'));
  work = join(root, 'work'); repo = join(root, 'repo');
  config = join(root, 'config/shortbow/config.json');
  put(config, JSON.stringify({ work_root: work, default_project: 'one' }));
  env = { ...process.env, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && !['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'].includes(key)) delete env[key];
  put(join(repo, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(join(repo, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(repo, '.git/objects'), { recursive: true });
  mkdirSync(join(repo, '.git/refs/heads'), { recursive: true });
  for (const [project, prefix] of [['one', 'ON'], ['two', 'TW']]) {
    put(join(work, 'projects', project!, 'PROJECT.md'), `---\nkind: project\nproject: ${project}\nprefix: ${prefix}\n---\n`);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

for (const command of commands) {
  test(`${command} uses the configured default without a binding`, () => {
    seed(command);
    expect(selected(command)).toEqual(['one']);
  });
  test(`${command} prefers a local binding over the default`, () => {
    seed(command);
    put(join(repo, '.shortbow.json'), '{"version":1,"project":"two"}');
    expect(selected(command)).toEqual(['two']);
  });
  test(`${command} explicit selection bypasses a broken binding`, () => {
    seed(command);
    put(join(repo, '.shortbow.json'), 'broken');
    expect(selected(command, ['--project', 'two'])).toEqual(['two']);
    expect(readFileSync(join(repo, '.shortbow.json'), 'utf8')).toBe('broken');
  });
  test(`${command} fails on invalid or stale bindings without changing projects`, () => {
    for (const binding of ['broken', '{"version":2,"project":"two"}', '{"version":1,"project":"missing"}', '{"version":1,"project":"../escape"}']) {
      put(join(repo, '.shortbow.json'), binding);
      const result = run(command);
      expect(result.code, binding).not.toBe(0);
      expect(result.stdout).toBe('');
      expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
      expect(existsSync(join(work, 'projects/two/tasks'))).toBe(false);
      expect(existsSync(join(work, 'projects/missing'))).toBe(false);
    }
  });
  test(`${command} rejects nonexistent projects regardless of selection source`, () => {
    for (const options of [['--project', 'missing'], []]) {
      put(config, JSON.stringify({ work_root: work, default_project: 'missing' }));
      const result = run(command, options);
      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe('');
    }
    expect(existsSync(join(work, 'projects/missing'))).toBe(false);
  });
  test(`${command} fails without any project selection`, () => {
    put(config, JSON.stringify({ work_root: work }));
    expect(run(command).code).not.toBe(0);
    expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
  });
  test(`${command} rejects removed selectors`, () => {
    for (const flag of ['--general', '--unassigned']) {
      const result = run(command, [flag]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain(`Unknown option: ${flag}`);
    }
  });
}

for (const command of ['list', 'archive', 'healer'] as const) {
  test(`${command} all-projects overrides broken automatic scope`, () => {
    seed(command);
    put(join(repo, '.shortbow.json'), 'broken');
    expect(selected(command, ['--all-projects'])).toEqual(['one', 'two']);
  });
  test(`${command} rejects conflicting project selectors before writing`, () => {
    const result = run(command, ['--all-projects', '--project', 'one']);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
  });
}

test('healer uses a binding from nested directories and leaves other projects untouched', () => {
  const nested = join(repo, 'src/nested'); mkdirSync(nested, { recursive: true });
  put(join(repo, '.shortbow.json'), '{"version":1,"project":"two"}');
  expect(selected('healer', [], nested)).toEqual(['two']);
  expect(existsSync(join(work, 'projects/two/tasks'))).toBe(true);
  expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
});

test('capture rejects repeated project selectors rather than falling back', () => {
  const result = run('capture', ['--project', 'one', '--project', 'two']);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('Repeated option: --project');
  expect(result.stdout).toBe('');
  expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
  expect(existsSync(join(work, 'projects/two/tasks'))).toBe(false);
});


for (const command of commands) test(`${command} does not treat a dangling binding as absent`, () => {
  symlinkSync(join(root, 'missing-marker.json'), join(repo, '.shortbow.json'));
  const result = run(command);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(existsSync(join(work, 'projects/one/tasks'))).toBe(false);
});


test('prefixless reads work for explicit, bound, and default project selection', () => {
  put(join(work, 'projects/one/PROJECT.md'), '# Existing prefixless project\n');
  seed('list');
  expect(selected('list', ['--project', 'one'])).toEqual(['one']);
  expect(selected('list')).toEqual(['one']);
  put(join(repo, '.shortbow.json'), '{"version":1,"project":"one"}');
  expect(selected('list')).toEqual(['one']);
  const result = run('capture');
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain('requires a prefix');
  expect(result.stdout).toBe('');
});
