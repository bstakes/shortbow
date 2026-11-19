import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string, work: string, env: Record<string, string | undefined>;
const put = (path: string, content: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); };
function run(args: string[], cwd = root) {
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}
function candidates(args: string[], cwd = root, cursor = args.length) {
  const result = run(['completion', 'candidates', String(cursor), '--', 'shortbow', ...args], cwd);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  return result.stdout;
}
function task(project: string, id: string | null, name: string, done = false, archived = false, title = name) {
  const path = join(work, 'projects', project, archived ? 'archive' : 'tasks', `${name}.md`);
  put(path, `---\nkind: task\n${id ? `id: ${id}\n` : ''}done: ${done}\n---\n\n## Original capture\n\n${title}\n`);
  return path;
}
function snapshot(path: string): unknown {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(entry => [entry.name, entry.isDirectory() ? snapshot(join(path, entry.name)) : readFileSync(join(path, entry.name)).toString('base64')]);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-completion-'));
  work = join(root, 'work');
  env = { ...process.env, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'), BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' };
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'alpha' }));
  for (const [project, prefix] of [['alpha', 'AL'], ['beta', 'BE']]) {
    put(join(work, 'projects', project!, 'PROJECT.md'), `---\nkind: project\nproject: ${project}\nprefix: ${prefix}\n---\n`);
  }
  task('alpha', 'T-AL00001', 'first-alpha');
  task('alpha', 'T-AL00002', 'done-alpha', true);
  task('alpha', 'T-AL00003', 'archived-alpha', false, true);
  task('alpha', null, 'pending-mobile');
  task('beta', 'T-BE00001', 'first-beta');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('completion CLI', () => {
  test('uses default project and open identified tasks, filters prefixes, and never writes', () => {
    const before = snapshot(root);
    expect(candidates(['nock', ''])).toBe('T-AL00001\tfirst-alpha\n');
    expect(candidates(['show', 'T-AL00001'])).toBe('T-AL00001\tfirst-alpha\n');
    expect(candidates(['nock', 'T-BE'])).toBe('');
    expect(candidates(['reopen', ''])).toBe('T-AL00001\tfirst-alpha\n');
    expect(snapshot(root)).toEqual(before);
  });

  test('uses local binding, including native jj roots, and explicit project overrides', () => {
    const local = join(root, 'local');
    mkdirSync(join(local, '.jj'), { recursive: true });
    put(join(local, '.shortbow.json'), JSON.stringify({ version: 1, project: 'beta' }));
    const nested = join(local, 'src/deep');
    mkdirSync(nested, { recursive: true });
    expect(candidates(['nock', ''], nested)).toBe('T-BE00001\tfirst-beta\n');
    expect(candidates(['nock', '--project', 'alpha', ''], nested)).toBe('T-AL00001\tfirst-alpha\n');
    expect(candidates(['nock', 'T-', '--project', 'beta'], root, 2)).toBe('T-BE00001\tfirst-beta\n');
    // Route's destination does not select the source task's project.
    expect(candidates(['route', '--project', 'beta', ''], root)).toBe('T-AL00001\tfirst-alpha\n');
  });

  test('does not offer IDs for unrelated arguments or unsupported visibility flags', () => {
    for (const command of [['capture'], ['quiver', 'add'], ['quiver', 'list'], ['list'], ['adopt'], ['project', 'link'], ['quest']]) {
      expect(candidates([...command, ''])).not.toMatch(/^T-/m);
    }
    for (const options of [['--all'], ['--all-projects'], ['--all', '--all-projects'], ['--unassigned'], ['--general']]) {
      expect(candidates(['nock', ...options, ''])).toBe('');
      expect(run(['nock', ...options, 'T-AL00001', '--json']).code).not.toBe(0);
    }
    for (const options of [[], ['--all'], ['--all-projects'], ['--all', '--all-projects']]) {
      expect(candidates(['quiver', 'list', ...options, ''])).not.toMatch(/^T-/m);
      expect(run(['quiver', 'list', ...options, '--json']).code).toBe(0);
    }
    expect(candidates(['artifact', 'replace', 'T-AL00001', ''])).toBe('');
    expect(candidates(['question', 'reply', 'T-AL00001', '001', 'q1', ''])).not.toMatch(/^T-/m);
    expect(candidates(['draw', '--file', ''])).toBe('');
  });

  test('handles empty, unresolved, invalid and unavailable configuration quietly', () => {
    expect(candidates(['nock', '--project', 'missing', ''])).toBe('');
    expect(candidates(['nock', '--project', '../alpha', ''])).toBe('');
    rmSync(join(work, 'projects/alpha/tasks'), { recursive: true });
    expect(candidates(['nock', ''])).toBe('');
    put(join(root, '.shortbow.json'), 'invalid');
    expect(candidates(['nock', ''])).toBe('');
    expect(candidates(['nock', '--project', 'beta', ''])).toBe('T-BE00001\tfirst-beta\n');
    rmSync(join(root, 'config'), { recursive: true });
    const before = snapshot(root);
    expect(candidates(['nock', ''])).toBe('');
    for (const shell of ['bash', 'zsh']) {
      const result = run(['completion', shell]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('_shortbow_complete');
      expect(result.stderr).toBe('');
    }
    expect(snapshot(root)).toEqual(before);
  });

  test('emits safe TSV data and omits duplicate IDs', () => {
    task('alpha', 'T-AL00004', 't-al00004', false, false, 'A title with spaces, $(touch nope), `echo nope`, %s and \x1b[31m\ttext');
    expect(candidates(['nock', 'T-AL00004'])).toBe('T-AL00004\tA title with spaces, $(touch nope), `echo nope`, %s and [31m text\n');
    task('alpha', 'T-AL00001', 'duplicate-alpha');
    expect(candidates(['nock', 'T-AL00001'])).toBe('');
  });

  test('validates the completion protocol separately from normal CLI options', () => {
    for (const args of [[], ['fish'], ['bash', '--all'], ['candidates', '-1', '--'], ['candidates', '2'], ['candidates', 'two', '--']]) {
      const result = run(['completion', ...args]);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('Usage: shortbow completion');
    }
    expect(run(['completion', '--help']).stdout).toContain('completion bash|zsh');
  });
});
