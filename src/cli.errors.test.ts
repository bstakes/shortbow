import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-argument-errors-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function cli(args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'run', join(import.meta.dir, 'cli.ts'), ...args], {
    cwd: root, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') },
    stdout: 'pipe', stderr: 'pipe',
  });
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

for (const [args, diagnostic, command] of [
  [['draw'], 'Invalid arguments for draw', 'draw'],
  [['update'], 'Invalid arguments for draw', 'draw'],
  [['quiver', 'list', 'extra'], 'Invalid arguments for quiver list', 'quiver list'],
  [['question', 'reply', 'T-IN00001'], 'Invalid arguments for question reply', 'question reply'],
  [['draw', '--bogus'], 'Unknown option: --bogus', 'draw'],
  [['draw', '--file'], 'Missing value for --file', 'draw'],
  [['draw', '--json', '--json'], 'Repeated option: --json', 'draw'],
  [['nock', 'T-IN00001', '--all'], 'Option --all is not valid for nock', 'nock'],
  [['draw', 'T-IN00001'], '--if-match is required', 'draw'],
  [['quiver', 'add'], 'Supply exactly one text input source', 'quiver add'],
  [['quiver', 'wat'], 'Unknown command', 'quiver'],
] as [string[], string, string][]) {
  test(`argument error: ${args.join(' ')}`, () => {
    // The repeated-json case is deliberately machine mode.
    const result = cli(args);
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
    expect(result.err).toStartWith(diagnostic + '\n');
    if (!args.includes('--json')) {
      expect(result.err).toContain(`Usage: shortbow ${command} `);
      expect(result.err).not.toContain('Commands:');
      expect(result.err).not.toContain('Create configuration');
    } else expect(result.err).toBe(diagnostic + '\n');
  });
}

test('JSON argument errors retain exact diagnostic-only output', () => {
  for (const args of [['draw', '--json'], ['draw', '--bogus', '--json'], ['quiver', '--json']]) {
    const result = cli(args);
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
    expect(result.err).not.toContain('Usage:');
  }
});

test('configuration, filesystem and application validation failures do not gain usage', () => {
  for (const [args, code, message] of [
    [['nock', 'T-IN00001'], 1, 'No Shortbow configuration found'],
    [['draw', 'T-IN00001', '--file', join(root, 'missing'), '--if-match', 'hash'], 1, 'No Shortbow configuration found'],
    [['quiver', 'add', '--file', join(root, 'missing')], 1, 'ENOENT'],
    [['init', '--work-root', 'relative'], 2, '--work-root must be absolute'],
  ] as [string[], number, string][]) {
    const result = cli(args);
    expect(result.code).toBe(code);
    expect(result.out).toBe('');
    expect(result.err).toContain(message);
    expect(result.err).not.toContain('Usage:');
  }
});
