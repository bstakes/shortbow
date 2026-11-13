import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const installer = resolve(import.meta.dir, "../scripts/install.ts");

test("installer rejects invalid arguments", () => {
  for (const args of [["--prefix"], ["--unknown", "value"]]) {
    const result = Bun.spawnSync([process.execPath, installer, ...args]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("Usage:");
  }
});

test("installed executable replaces an older install and runs outside the checkout without Bun on PATH", () => {
  const root = mkdtempSync(join(tmpdir(), "shortbow-install-"));
  try {
    const prefix = join(root, "custom prefix");
    const bin = join(prefix, "bin");
    const config = join(root, "config");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "shortbow"), "old executable");
    const result = Bun.spawnSync([process.execPath, installer, "--prefix", prefix], {
      cwd: root, env: { ...process.env, XDG_CONFIG_HOME: config },
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toContain(`Installed ${join(bin, "shortbow")}`);
    expect(readdirSync(bin)).toEqual(["shortbow"]);
    expect(existsSync(config)).toBe(false);
    mkdirSync(join(config, "shortbow"), { recursive: true });
    writeFileSync(join(config, "shortbow/config.json"), JSON.stringify({ work_root: join(root, "work") }));
    const run = Bun.spawnSync(["shortbow", "config", "show", "--json"], {
      cwd: root, env: { ...process.env, PATH: bin, XDG_CONFIG_HOME: config },
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual({
      path: join(config, "shortbow/config.json"), work_root: join(root, "work"), default_project: null,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
