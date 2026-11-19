import { expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { completionScript } from '../src/completion-shells.ts';

const cases = [
  { words: [], names: ['nock', 'quiver', 'show'], unique: 'quive', inserted: ['quiver'] },
  { words: ['quiver'], names: ['add', 'list'], unique: 'li', inserted: ['quiver', 'list'] },
  { words: ['artifact'], names: ['add', 'list', 'replace'], unique: 'rep', inserted: ['artifact', 'replace'] },
  { words: ['question'], names: ['list', 'reopen', 'reply', 'resolve', 'show'], unique: 'res', inserted: ['question', 'resolve'] },
  { words: ['decision'], names: ['correct', 'digest', 'seal', 'show', 'sources'], unique: 'sea', inserted: ['decision', 'seal'] },
  { words: ['config'], names: ['set', 'show'], unique: 'sh', inserted: ['config', 'show'] },
  { words: ['completion'], names: ['bash', 'zsh'], unique: 'zs', inserted: ['completion', 'zsh'] },
  { words: ['quiver', 'list'], prefix: '--', names: ['--all', '--all-projects', '--json', '--project'], unique: '--js', inserted: ['quiver', 'list', '--json'] },
  { words: ['nock'], prefix: '-', names: ['--help', '--json', '--project'], unique: '--pr', inserted: ['nock', '--project'] },
  { words: ['nock', 'T-AL00001'], prefix: '--', names: ['--help', '--json', '--project'], unique: '--js', inserted: ['nock', 'T-AL00001', '--json'] },
  { words: ['quiver', 'list'], names: ['--all', '--all-projects', '--json', '--project'], unique: '--js', inserted: ['quiver', 'list', '--json'] },
  { words: ['nock', 'T-AL00001'], names: ['--help', '--json', '--project'], unique: '--js', inserted: ['nock', 'T-AL00001', '--json'] },
];

for (const shell of ['bash', 'zsh'] as const) {
  const executable = Bun.which(shell), python = Bun.which('python3');
  const shellTest = executable && python && process.platform !== 'win32' ? test : test.skip;
  for (const scenario of cases) {
    shellTest(`${shell}: TAB lists ${scenario.words.join(' ') || 'root commands'} ${scenario.prefix ?? ''} without generic labels and inserts only a token`, () => {
      const root = mkdtempSync(join(tmpdir(), 'shortbow-command-completion-'));
      try {
        mkdirSync(join(root, 'bin'));
        const wrapper = join(root, 'bin/shortbow');
        // Delegate candidate requests to the real CLI; record the command the
        // interactive shell would execute without running a mutating command.
        writeFileSync(wrapper, `#!/bin/sh
if [ "$1" = completion ] && [ "$2" = candidates ]; then
  exec "$BUN_EXECUTABLE" run "$SHORTBOW_CLI" "$@"
fi
printf '%s\\0' "$@" > "$INSERTED"
printf '__SHORTBOW_EXECUTED__\\n'
`);
        chmodSync(wrapper, 0o755);
        writeFileSync(join(root, 'integration.sh'), completionScript(shell));
        writeFileSync(join(root, 'rows.tsv'), scenario.names.map(name => `${name}\t${name}\n`).join(''));
        const result = Bun.spawnSync([python!, resolve(import.meta.dir, 'integration/completion-pty.py'), executable!, shell], {
          cwd: root,
          env: {
            ...process.env, HOME: root, ZDOTDIR: root, XDG_CONFIG_HOME: join(root, 'config'),
            BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', BUN_EXECUTABLE: process.execPath,
            SHORTBOW_CLI: resolve(import.meta.dir, '../src/cli.ts'), PATH: `${join(root, 'bin')}:${process.env.PATH}`,
            INTEGRATION: join(root, 'integration.sh'), ROWS: join(root, 'rows.tsv'), INSERTED: join(root, 'inserted'),
            PTY_COMMAND: ['shortbow', ...scenario.words].join(' '), PTY_PREFIX: scenario.prefix ?? '', PTY_UNIQUE_PREFIX: scenario.unique,
          },
          timeout: 25_000,
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const display = JSON.parse(result.stdout.toString()).display;
        for (const name of scenario.names) expect(display).toContain(name);
        expect(display).not.toMatch(/\bCommand\b|\bsubcommand\b|Alias for/);
        expect(readFileSync(join(root, 'inserted'), 'utf8').split('\0').slice(0, -1)).toEqual(scenario.inserted);
        expect(existsSync(join(root, 'config'))).toBe(false);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }, 30_000);
  }
}
