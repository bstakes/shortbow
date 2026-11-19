import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completionScript } from "../src/completion-shells";

type Shell = "bash" | "zsh";
const shells: [Shell, string | null][] = [
  ["bash", existsSync("/run/current-system/sw/bin/bash") ? "/run/current-system/sw/bin/bash" : Bun.which("bash")],
  ["zsh", existsSync("/opt/homebrew/bin/zsh") ? "/opt/homebrew/bin/zsh" : Bun.which("zsh")],
];
const python = Bun.which("python3");
const titles = [
  'Alpha title with spaces $(touch "$MARKER") `touch "$MARKER"`',
  'Beta ; & | < > * ? [x] $HOME "double" \'single\' \\tail',
];
const ids = ["qalpha", "qbeta"];
const nul = (file: string) => readFileSync(file, "utf8").split("\0").slice(0, -1);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "shortbow-shell-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const executable = join(bin, "shortbow");
  // This executable intentionally knows nothing about the real CLI/parser.
  writeFileSync(executable, `#!/bin/sh
if [ "$1" = completion ]; then
  printf '%s\\0' "$@" > "$FORWARDED"
  printf 'candidate diagnostic must be hidden\\n' >&2
  # The real candidate provider filters the current prefix. Model the unique
  # prefix used in the PTY scenario without depending on the production parser.
  if [ "\${FILTER_PREFIX-}" = 1 ] && [ "\${7-}" = qa ]; then
    IFS= read -r row < "$ROWS"
    printf '%s\\n' "$row"
  else
    cat "$ROWS"
  fi
else
  printf '%s\\0' "$@" > "$INSERTED"
  printf '__SHORTBOW_EXECUTED__\\n'
fi
`);
  chmodSync(executable, 0o755);
  const rows = join(root, "rows.tsv");
  writeFileSync(rows, ids.map((id, i) => `${id}\t${titles[i]}\n`).join(""));
  return {
    root, executable, rows,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      HOME: root, ZDOTDIR: root,
      ROWS: rows, FORWARDED: join(root, "forwarded"), INSERTED: join(root, "inserted"),
      CAPTURE: join(root, "capture"), LABELS: join(root, "labels"),
      MARKER: join(root, "must-not-exist"),
      INTEGRATION: join(root, "integration.sh"),
    },
  };
}

for (const [kind, shell] of shells) {
  const shellTest = shell ? test : test.skip;
  shellTest(`${kind}: source, registration, exact word forwarding and literal TSV descriptions`, () => {
    const f = fixture();
    try {
      // Exercise executable paths that cannot be invoked with unquoted expansion.
      const oddExecutable = join(f.root, "fake shortbow ' $ ;");
      writeFileSync(oddExecutable, readFileSync(f.executable));
      chmodSync(oddExecutable, 0o755);
      writeFileSync(f.env.INTEGRATION, completionScript(kind));
      for (const words of [
        [oddExecutable, "show", "two words", '$(touch "$MARKER");*?\\', ""],
        [oddExecutable, "show", "qa", "later word"],
      ]) {
        const cursor = words.length === 5 ? 4 : 2;
        const setup = kind === "bash" ? `
source "$INTEGRATION"
complete -p shortbow
COMP_WORDS=("$@")
COMP_CWORD=${cursor}
COMPREPLY=(stale)
_shortbow_complete
printf '%s\\0' "\${COMPREPLY[@]}" > "$CAPTURE"
` : `
compdef() { printf '%s\\n' "$*"; }
compadd() {
  printf '%s\\0' "$@" > "$CAPTURE"
  printf '%s\\0' "\${descriptions[@]}" > "$LABELS"
}
source "$INTEGRATION"
words=("$@")
CURRENT=${cursor + 1}
_shortbow_complete
`;
        const result = Bun.spawnSync([shell!, ...(kind === "bash" ? ["--noprofile", "--norc"] : ["-f"]), "-c", setup, "test", ...words], { env: f.env });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toContain(kind === "bash" ? "complete -F _shortbow_complete shortbow" : "_shortbow_complete shortbow");
        expect(nul(f.env.FORWARDED)).toEqual(["completion", "candidates", String(cursor), "--", ...words]);
        const labels = ids.map((id, i) => `${id}  ${titles[i]}`);
        if (kind === "bash") {
          expect(nul(f.env.CAPTURE)).toEqual(ids);
          expect(result.stderr.toString()).toBe(`\n${labels.join("\n")}\n`);
        } else {
          expect(nul(f.env.CAPTURE)).toEqual(["-Q", "-d", "descriptions", "--", ...ids]);
          expect(nul(f.env.LABELS)).toEqual(labels);
          expect(result.stderr.toString()).toBe("");
        }
        expect(existsSync(f.env.MARKER)).toBe(false);
      }
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  shellTest(`${kind}: empty results do not retain or offer stale matches`, () => {
    const f = fixture();
    try {
      writeFileSync(f.rows, "\n");
      writeFileSync(f.env.INTEGRATION, completionScript(kind));
      const body = kind === "bash" ? `
source "$INTEGRATION"
COMP_WORDS=("$1" show "")
COMP_CWORD=2
COMPREPLY=(stale)
_shortbow_complete
(( \${#COMPREPLY[@]} == 0 ))
` : `
compdef() { :; }
compadd() { printf 'unexpected compadd\\n'; }
source "$INTEGRATION"
words=("$1" show "")
CURRENT=3
_shortbow_complete
# No-match is an expected nonzero completion status in zsh.
exit 0
`;
      const result = Bun.spawnSync([shell!, ...(kind === "bash" ? ["--noprofile", "--norc"] : ["-f"]), "-c", body, "test", f.executable], { env: f.env });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe("");
      expect(result.stderr.toString()).toBe("");
      expect(nul(f.env.FORWARDED)).toEqual(["completion", "candidates", "2", "--", f.executable, "show", ""]);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  const ptyTest = shell && python && process.platform !== "win32" ? test : test.skip;
  ptyTest(`${kind}: interactive TAB displays literal titles and inserts only an ID`, () => {
    const f = fixture();
    try {
      writeFileSync(f.env.INTEGRATION, completionScript(kind));
      const result = Bun.spawnSync([python!, join(import.meta.dir, "integration/completion-pty.py"), shell!, kind], {
        env: { ...f.env, FILTER_PREFIX: "1" }, timeout: 25_000,
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      const proof = JSON.parse(result.stdout.toString());
      for (const title of titles) expect(proof.display).toContain(title);
      expect(nul(f.env.INSERTED)).toEqual(["show", "qalpha"]);
      expect(nul(f.env.FORWARDED)).toEqual(["completion", "candidates", "2", "--", "shortbow", "show", "qa"]);
      expect(existsSync(f.env.MARKER)).toBe(false);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }, 30_000);
}
