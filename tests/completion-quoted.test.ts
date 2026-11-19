import { expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { completionScript } from '../src/completion-shells.ts';

for (const shell of ['bash', 'zsh'] as const) {
  const executable = Bun.which(shell), python = Bun.which('python3');
  const shellTest = executable && python && process.platform !== 'win32' ? test : test.skip;
  shellTest(`${shell}: real provider completes a quoted project selector`, () => {
    const root = mkdtempSync(join(tmpdir(), 'shortbow-quoted-completion-'));
    const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
    try {
      put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: join(root, 'work'), default_project: 'missing' }));
      put(join(root, 'work/projects/alpha/PROJECT.md'), '---\nkind: project\nproject: alpha\nprefix: AL\n---\n');
      for (const [id, title] of [['T-AL00001', 'First title with spaces'], ['T-AL00002', 'Second title with spaces']]) {
        put(join(root, `work/projects/alpha/tasks/${id!.toLowerCase()}.md`), `---\nkind: task\nid: ${id}\ndone: false\n---\n${title}\n`);
      }
      const wrapper = join(root, 'bin/shortbow');
      put(wrapper, `#!/bin/sh
if [ "$1" = completion ]; then
  printf '%s\\0' "$@" > "$FORWARDED"
  exec "$BUN_EXECUTABLE" run "$SHORTBOW_CLI" "$@"
fi
printf '%s\\0' "$@" > "$INSERTED"
printf '__SHORTBOW_EXECUTED__\\n'
`);
      chmodSync(wrapper, 0o755);
      put(join(root, 'integration.sh'), completionScript(shell));
      put(join(root, 'rows.tsv'), 'T-AL00001\tFirst title with spaces\nT-AL00002\tSecond title with spaces\n');
      const result = Bun.spawnSync([python!, resolve(import.meta.dir, 'integration/completion-pty.py'), executable!, shell], {
        cwd: root,
        env: {
          ...process.env, HOME: root, ZDOTDIR: root, XDG_CONFIG_HOME: join(root, 'config'),
          BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', BUN_EXECUTABLE: process.execPath,
          SHORTBOW_CLI: resolve(import.meta.dir, '../src/cli.ts'), PATH: `${join(root, 'bin')}:${process.env.PATH}`,
          INTEGRATION: join(root, 'integration.sh'), ROWS: join(root, 'rows.tsv'),
          FORWARDED: join(root, 'forwarded'), INSERTED: join(root, 'inserted'),
          PTY_COMMAND: 'shortbow nock --project "alpha"', PTY_PREFIX: 'T-AL0000', PTY_UNIQUE_PREFIX: 'T-AL00001',
        },
        timeout: 25_000,
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(JSON.parse(result.stdout.toString()).display).toContain('First title with spaces');
      expect(readFileSync(join(root, 'inserted'), 'utf8').split('\0').slice(0, -1)).toEqual(['nock', '--project', 'alpha', 'T-AL00001']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
}
