import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { aliases, allowed, commandGroups, discussions } from '../src/commands.ts';

const cli = resolve(import.meta.dir, '../src/cli.ts');
// Keep the public entry points explicit so newly registered commands need an
// intentional help-coverage decision, rather than silently inheriting this test.
const dataCommands = [
  'init', 'config show', 'config set', 'project link', 'project register', 'project export', 'project bases', 'project view', 'quest', 'healer',
  'quiver add', 'quiver list', 'nock', 'task', 'adopt', 'draw', 'done',
  'reopen', 'archive', 'checkpoint', 'fletch', 'artifact list',
  'artifact replace', 'route', 'hone', 'question list', 'question show',
  'question reply', 'question resolve', 'question reopen', 'decision seal',
  'decision correct', 'decision sources', 'decision digest', 'decision show',
];
const aliasCommands = ['capture', 'list', 'show', 'update', 'artifact add'];
const groups = ['config', 'project', 'artifact', 'quiver', 'question', 'decision'];

test('help audit covers every registered data command, alias, and group', () => {
  expect([...dataCommands].sort()).toEqual([...Object.keys(allowed), ...Object.keys(discussions)].sort());
  expect([...aliasCommands].sort()).toEqual(Object.keys(aliases).sort());
  expect([...groups].sort()).toEqual([...commandGroups].sort());
});

for (const command of ['', ...groups, ...dataCommands, ...aliasCommands, 'completion']) {
  test(`${command || 'global'} --help works without operands, configuration, or writes`, () => {
    const root = mkdtempSync(join(tmpdir(), 'shortbow-help-'));
    const config = join(root, 'config');
    try {
      const result = Bun.spawnSync([process.execPath, 'run', cli, ...command.split(' ').filter(Boolean), '--help'], {
        cwd: root,
        env: { ...process.env, HOME: root, XDG_CONFIG_HOME: config, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(result.stderr.toString()).toBe('');
      const output = result.stdout.toString();
      expect(output).toContain(command ? `Usage: shortbow ${aliases[command] ?? command}` : 'Usage: shortbow <command> [options]');
      if (command) {
        expect(output).not.toContain('Usage: shortbow <command> [options]');
        if (command !== 'archive') expect(output).not.toContain('Archive tasks already marked done');
        if (command !== 'quest') expect(output).not.toContain('  --link ');
      }
      expect(output).toContain('--help');
      if (command && command !== 'completion' && !groups.includes(command)) {
        const canonical = aliases[command] ?? command;
        expect(output).toContain(canonical);
      }
      expect(existsSync(config)).toBe(false);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
