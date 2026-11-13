import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string;
let config: string;
let env: Record<string, string | undefined>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-init-'));
  const home = join(root, 'home');
  mkdirSync(home);
  env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(root, 'config') };
  config = join(env.XDG_CONFIG_HOME!, 'shortbow/config.json');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function run(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

test('missing config names its path and init, without writing anything', () => {
  for (const args of [['quest', 'shortbow'], ['config', 'show'], ['quiver', 'list']]) {
    const result = run(...args, '--json');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(config);
    expect(result.stderr).toContain('shortbow init');
    expect(result.stderr).not.toContain('ENOENT');
  }
  expect(existsSync(config)).toBe(false);
});

test('bare init creates usable configuration and leaves storage creation to commands', () => {
  const result = run('init', '--json');
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ path: config, work_root: join(env.HOME!, 'shortbow'), default_project: null });
  expect(existsSync(join(env.HOME!, 'shortbow'))).toBe(false);
  expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ work_root: join(env.HOME!, 'shortbow') });
  expect(run('capture', 'No implicit project').code).not.toBe(0);
  expect(existsSync(join(env.HOME!, 'shortbow'))).toBe(false);
  expect(run('quest', 'shortbow', '--prefix', 'SB').code).toBe(0);
  expect(existsSync(join(env.HOME!, 'shortbow/projects/shortbow/PROJECT.md'))).toBe(true);
});

test('init supports a custom root and config show', () => {
  const work = join(root, 'my work');
  const result = run('init', '--work-root', work);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe(config);
  expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ work_root: work });
  expect(JSON.parse(run('config', 'show', '--json').stdout)).toEqual({ path: config, work_root: work, default_project: null });
});

test('init respects the default config location when XDG_CONFIG_HOME is unset', () => {
  delete env.XDG_CONFIG_HOME;
  const result = run('init', '--json');
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).path).toBe(join(env.HOME!, '.config/shortbow/config.json'));
});

test('init refuses to overwrite existing config, including invalid JSON', () => {
  mkdirSync(dirname(config), { recursive: true });
  for (const bytes of ['{"work_root":"/existing","custom":true}\n', 'invalid json']) {
    writeFileSync(config, bytes);
    const result = run('init', '--work-root', join(root, 'different'), '--json');
    expect(result.code).toBe(3);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('already exists');
    expect(result.stderr).toContain('shortbow config set');
    expect(readFileSync(config, 'utf8')).toBe(bytes);
  }
});

test('init does not follow a dangling config symlink', () => {
  mkdirSync(dirname(config), { recursive: true });
  const target = join(root, 'missing');
  symlinkSync(target, config);
  expect(run('init').code).not.toBe(0);
  expect(existsSync(target)).toBe(false);
});

test('init validates arguments before creating configuration', () => {
  for (const args of [['--work-root', 'relative'], ['extra'], ['--general'], ['--work-root']]) {
    const result = run('init', ...args, '--json');
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(config)).toBe(false);
  }
});

test('init help works without config and invalid configs retain their actual error', () => {
  const help = run('init', '--help');
  expect(help.code).toBe(0);
  expect(help.stdout).toContain('init [--work-root');
  expect(existsSync(config)).toBe(false);
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, 'invalid json');
  const result = run('quest', 'shortbow');
  expect(result.code).toBe(1);
  expect(result.stderr).not.toContain('No Shortbow configuration');
});
