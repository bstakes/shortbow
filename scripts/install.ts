import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--prefix" || !args[1] || args[1].startsWith("--"))) {
  console.error("Usage: bun run install:cli [--prefix PATH]");
  process.exit(2);
}

const bin = join(resolve(args[1] ?? join(homedir(), ".local")), "bin");
let staging: string | undefined;
try {
  mkdirSync(bin, { recursive: true });
  staging = mkdtempSync(join(bin, ".shortbow-install-"));
  const executable = join(staging, "shortbow");
  const build = Bun.spawnSync([
    process.execPath, "build", resolve(import.meta.dir, "../src/cli.ts"),
    "--compile", "--outfile", executable,
  ], { stdout: "inherit", stderr: "inherit" });
  if (build.exitCode !== 0) throw new Error(`Build failed with exit code ${build.exitCode}`);
  const destination = join(bin, "shortbow");
  renameSync(executable, destination);
  console.log(`Installed ${destination}`);
  if (!(process.env.PATH ?? "").split(delimiter).includes(bin)) {
    console.log(`Add this directory to PATH: ${bin}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (staging) rmSync(staging, { recursive: true, force: true });
}
