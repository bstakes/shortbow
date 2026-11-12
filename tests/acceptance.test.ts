import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const cli = resolve(import.meta.dir, "../src/cli.ts");
let root: string;
let work: string;
let config: string;
let env: Record<string, string | undefined>;
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const put = (path: string, text: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const text = (path: string) => readFileSync(path, "utf8");

interface Task {
  id: string;
  path: string;
  project: string | null;
  hash: string;
  warning: string | null;
  done: boolean;
  content: string;
  checkpoint_path: string | null;
  project_path: string | null;
  artifacts: string[];
}
interface Artifact { name: string; path: string; hash: string }
interface Call { code: number; stdout: string; stderr: string }
function run(args: string[], cwd = root, stdin?: string): Call {
  const p = Bun.spawnSync([process.execPath, "run", cli, ...args], {
    cwd, env, stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "pipe", stderr: "pipe",
  });
  return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}
function json<T = Task>(args: string[], cwd = root, stdin?: string): T {
  const result = run([...args, "--json"], cwd, stdin);
  expect(result.stderr + result.stdout).not.toContain("Cannot find module");
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as T;
}
function capture(thought = "Add a preview", destination: string[] = []): Task {
  // Options precede text. Everything after the first positional capture argument is data.
  const result = run(["capture", "--json", ...destination, thought]);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Task;
}
function failure(args: string[], code?: number): Call {
  const result = run([...args, "--json"]);
  expect(result.code).not.toBe(0);
  if (code !== undefined) expect(result.code, result.stderr).toBe(code);
  expect(result.stdout).toBe("");
  expect(result.stderr.length).toBeGreaterThan(0);
  return result;
}
// Minimal on-disk fixtures exercise the real read-only Git root-discovery protocol.
// No mutating Git command, repository history, or user's checkout is involved.
function repo(name = "repo", project: string | null = "foobar"): string {
  const dir = join(root, name);
  put(join(dir, ".git/HEAD"), "ref: refs/heads/main\n");
  put(join(dir, ".git/config"), "[core]\nrepositoryformatversion = 0\nbare = false\n");
  mkdirSync(join(dir, ".git/objects"), { recursive: true });
  mkdirSync(join(dir, ".git/refs/heads"), { recursive: true });
  if (project !== null) put(join(dir, ".shortbow.json"), JSON.stringify({ version: 1, project }));
  return dir;
}
function show(task: Task): Task { return json(["show", task.id]); }
function support(task: Task, name: string): string { return join(dirname(task.path), task.id, name); }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "shortbow-acceptance-"));
  work = join(root, "vault/work");
  config = join(root, "config/shortbow/config.json");
  put(config, JSON.stringify({ work_root: work }));
  env = { ...process.env, HOME: join(root, "home"), XDG_CONFIG_HOME: join(root, "config"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  // Parent Git environment must not override the isolated fixture's cwd.
  for (const key of Object.keys(env)) if (key.startsWith("GIT_") && !["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"].includes(key)) delete env[key];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("stage1 configuration, capture and discovery", () => {
  test("repo-default capture from a nested directory uses only the root marker", () => {
    const dir = repo();
    const nested = join(dir, "src/nested");
    mkdirSync(nested, { recursive: true });
    put(join(dir, "src/.shortbow.json"), '{"version":1,"project":"wrong"}');
    const result = run(["capture", "--json", "Add preview"], nested);
    expect(result.code, result.stderr).toBe(0);
    const task = JSON.parse(result.stdout) as Task;
    expect(task.project).toBe("foobar");
    expect(dirname(task.path)).toBe(join(work, "projects/foobar/tasks"));
    expect(text(task.path)).toContain("Add preview");
    expect(task.hash).toBe(hash(readFileSync(task.path)));
    expect(existsSync(join(dirname(task.path), task.id))).toBe(false);
  });
  test("linked-worktree Git root discovery reads that worktree's marker", () => {
    const main = repo("main", "main");
    const linked = join(root, "linked");
    const gitdir = join(main, ".git/worktrees/linked");
    put(join(linked, ".git"), `gitdir: ${gitdir}\n`);
    put(join(gitdir, "HEAD"), "ref: refs/heads/linked\n");
    put(join(gitdir, "commondir"), "../..\n");
    put(join(gitdir, "gitdir"), join(linked, ".git") + "\n");
    put(join(linked, ".shortbow.json"), '{"version":1,"project":"linked"}');
    mkdirSync(join(linked, "deep"));
    const result = run(["capture", "--json", "Worktree thought"], join(linked, "deep"));
    expect(result.code, result.stderr).toBe(0);
    expect((JSON.parse(result.stdout) as Task).project).toBe("linked");
  });
  test("explicit overrides bypass a malformed marker and never become sticky", () => {
    const dir = repo();
    put(join(dir, ".shortbow.json"), "{bad json");
    expect(json(["capture", "--project", "bar", "--stdin"], dir, "For bar").project).toBe("bar");
    expect(json(["capture", "--general", "--stdin"], dir, "General thought").project).toBeNull();
    expect(text(join(dir, ".shortbow.json"))).toBe("{bad json");
    put(join(dir, ".shortbow.json"), '{"version":1,"project":"foobar"}');
    expect(json(["capture", "--stdin"], dir, "Next default").project).toBe("foobar");
  });
  test("outside a repo capture uses General with no classification prompt", () => {
    const task = capture("Investigate foobar, without rerouting");
    expect(task.project).toBeNull();
    expect(dirname(task.path)).toBe(join(work, "unassigned"));
    expect(task.warning).toBeNull();
    expect(task.id).toMatch(/^T-[a-zA-Z0-9_-]+$/);
  });
  test("invalid and contradictory routes save once in General with warnings", () => {
    for (const destination of [["--project", "../escape"], ["--general", "--project", "bar"]]) {
      const task = capture("Keep this thought", destination);
      expect(task.project).toBeNull();
      expect(task.warning).toBeTruthy();
      expect(text(task.path)).toContain("Keep this thought");
    }
    expect(json<Task[]>(["list", "--general"])).toHaveLength(2);
    expect(existsSync(join(root, "escape"))).toBe(false);
  });
  test("malformed marker and unknown marker version save with routing warnings", () => {
    const dir = repo();
    for (const marker of ["broken", '{"version":2,"project":"foobar"}']) {
      put(join(dir, ".shortbow.json"), marker);
      const task = json(["capture", "--stdin"], dir, "Preserve me");
      expect(task.project).toBeNull();
      expect(task.warning).toBeTruthy();
    }
  });
  test("literal -- input and flags following thought text stay data", () => {
    const result = run(["capture", "--json", "--", "--general", "literal", "--project", "bar"]);
    expect(result.code, result.stderr).toBe(0);
    const task = JSON.parse(result.stdout) as Task;
    expect(text(task.path)).toContain("--general literal --project bar");
    const later = capture("literal --project bar");
    expect(text(later.path)).toContain("literal --project bar");
  });
  test("stdin and file input preserve multiline capture text", () => {
    const body = "First line\n\n- second line\n$(touch nope)\n";
    const a = json(["capture", "--stdin"], root, body);
    const input = join(root, "thought.md");
    put(input, body);
    const b = json(["capture", "--file", input]);
    expect(text(a.path)).toContain(body);
    expect(text(b.path)).toContain(body);
    expect(a.id).not.toBe(b.id);
    expect(a.path).not.toBe(b.path);
    expect(existsSync(join(root, "nope"))).toBe(false);
  });
  test("empty input and contradictory input sources fail without success output", () => {
    failure(["capture"], 2);
    failure(["capture", "--stdin", "--file", join(root, "absent")], 2);
  });
  test("failed save never reports success", () => {
    put(work, "not a directory");
    failure(["capture", "--stdin"], 2); // no stdin is an empty thought
    const result = run(["capture", "--json", "Do not lose this"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBeTruthy();
  });
  test("application config is authoritative and preserves unrelated keys", () => {
    put(config, '{"work_root":"/old","custom":{"keep":true}}');
    json(["config", "set", "--work-root", work]);
    expect(JSON.parse(text(config))).toEqual({ work_root: work, custom: { keep: true } });
    const result = json<{ path: string; work_root: string }>(["config", "show"]);
    expect(result.path).toBe(config);
    expect(result.work_root).toBe(work);
    failure(["config", "set", "--work-root", "relative"], 2);
  });
  test("no fallback to the old Pi configuration", () => {
    rmSync(config);
    put(join(env.HOME!, ".pi/agent/shortbow.json"), JSON.stringify({ work_root: work }));
    failure(["list"], 1);
    expect(existsSync(work)).toBe(false);
  });
  test("mobile discovery is read-only and excludes nested support and explicit non-tasks", () => {
    const mobile = join(work, "projects/foo/tasks/voice.md");
    put(mobile, "My original voice note\n");
    put(join(dirname(mobile), "T-support/research.md"), "Not a task\n");
    put(join(dirname(mobile), "project.md"), "---\nkind: project\n---\nNot a task\n");
    const before = text(mobile);
    const tasks = json<Array<Task | { id: null; path: string; done: boolean; hash: string }>>(["list", "--project", "foo"]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ id: null, path: mobile, done: false, hash: hash(before) });
    expect(text(mobile)).toBe(before);
  });
  test("listing never creates missing destination folders", () => {
    expect(json<Task[]>(["list", "--project", "new"])).toEqual([]);
    expect(existsSync(work)).toBe(false);
  });
  test("project link preserves unrelated metadata and requires explicit rebinding", () => {
    const dir = repo("unlinked", null);
    put(join(dir, ".shortbow.json"), '{"version":1,"project":"foo","custom":42}');
    expect(json<{ project: string }>(["project", "link", "foo"], dir).project).toBe("foo");
    const conflict = run(["project", "link", "bar", "--json"], dir);
    expect(conflict.code).toBe(3);
    expect(JSON.parse(text(join(dir, ".shortbow.json")))).toEqual({ version: 1, project: "foo", custom: 42 });
    json(["project", "link", "bar", "--replace"], dir);
    expect(JSON.parse(text(join(dir, ".shortbow.json")))).toEqual({ version: 1, project: "bar", custom: 42 });
  });
});

describe("stage2 identity, definition and completion", () => {
  test("show finds exact IDs across destinations and returns project context", () => {
    const task = capture("A scoped task", ["--project", "foo"]);
    const result = show(task);
    expect(result.id).toBe(task.id);
    expect(result.done).toBe(false);
    expect(result.path).toBe(task.path);
    expect(result.content).toBe(text(task.path));
    expect(result.project_path).toBe(join(work, "projects/foo/PROJECT.md"));
    expect(result.checkpoint_path).toBeNull();
    expect(result.artifacts).toEqual([]);
    failure(["show", task.id, "--project", "other"]);
    failure(["show", "A scoped task"]);
  });
  test("duplicate stable IDs are rejected and explicit scope disambiguates", () => {
    const task = capture("One", ["--project", "foo"]);
    put(join(work, "projects/bar/tasks/copy.md"), text(task.path));
    failure(["show", task.id], 3);
    expect(json(["show", task.id, "--project", "foo"]).path).toBe(task.path);
  });
  test("adoption preserves a mobile note's exact body, filename, and unknown metadata", () => {
    const mobile = join(work, "projects/foo/tasks/mobile.md");
    const body = "Voice note\n\n# My own section\nKeep all this.\n";
    const original = "---\n# keep my comment\ncustom: [one, two]\n---\n" + body;
    put(mobile, original);
    const result = json(["adopt", mobile, "--if-match", hash(original)]);
    expect(result.path).toBe(mobile);
    expect(result.id).toBeTruthy();
    expect(text(mobile)).toContain(body);
    expect(text(mobile)).toContain("# keep my comment\ncustom: [one, two]\n");
    expect(show(result).done).toBe(false);
    expect(json(["adopt", mobile, "--if-match", show(result).hash]).id).toBe(result.id);
  });
  test("adoption rejects stale reads and support files but preserves opaque status", () => {
    const mobile = join(work, "unassigned/mobile.md");
    put(mobile, "A mobile thought\n");
    failure(["adopt", mobile, "--if-match", hash("old")], 3);
    const nested = join(work, "unassigned/T-foo/research.md");
    put(nested, "Research\n");
    failure(["adopt", nested, "--if-match", hash(text(nested))]);
    put(mobile, "---\nkind: task\nstatus: review\n---\nLegacy\n");
    const adopted = json(["adopt", mobile, "--if-match", hash(text(mobile))]);
    expect(adopted.done).toBe(false);
    expect(text(mobile)).toContain("done: false\n");
    expect(text(mobile)).toContain("kind: task\nstatus: review\n---\nLegacy\n");
  });
  test("done and reopen are binary, preserve other content, and support stale guards", () => {
    const task = capture("Original request");
    const augmented = text(task.path).replace("done: false", "done: false # retain this comment\ncustom: {keep: true}");
    put(task.path, augmented);
    const initial = show(task);
    json(["done", task.id, "--if-match", initial.hash]);
    expect(show(task).done).toBe(true);
    expect(text(task.path)).toContain("# retain this comment\ncustom: {keep: true}");
    expect(text(task.path)).toContain("Original request");
    const completed = text(task.path);
    json(["done", task.id]);
    expect(text(task.path)).toBe(completed);
    failure(["reopen", task.id, "--if-match", initial.hash], 3);
    expect(show(task).done).toBe(true);
    json(["reopen", task.id]);
    expect(show(task).done).toBe(false);
  });
  test("update preserves capture, ID, completion, metadata and unrelated user content", () => {
    const task = capture("My original wording");
    json(["done", task.id]);
    put(task.path, text(task.path).replace("done: true", "done: true\ncustom: [a, b]"));
    const input = join(root, "brief.md");
    put(input, "Deliver a CSV preview.\n\n- Show invalid rows.\n");
    json(["update", task.id, "--file", input, "--if-match", show(task).hash]);
    expect(text(task.path)).toContain("My original wording");
    expect(text(task.path)).toContain("Deliver a CSV preview.");
    expect(text(task.path)).toContain("custom: [a, b]");
    expect(show(task).done).toBe(true);
    expect(show(task).id).toBe(task.id);
    put(task.path, text(task.path) + "\n## User notes\nDo not delete me.\n");
    put(input, "Revised preview requirement.\n");
    json(["update", task.id, "--file", input, "--if-match", show(task).hash]);
    expect(text(task.path)).not.toContain("Deliver a CSV preview.");
    expect(text(task.path)).toContain("Revised preview requirement.");
    expect(text(task.path)).toContain("Do not delete me.");
    expect(text(task.path)).toContain("My original wording");
  });
  test("stale updates cannot overwrite external edits", () => {
    const task = capture();
    const input = join(root, "brief.md");
    put(input, "New definition\n");
    put(task.path, text(task.path) + "External edit\n");
    const before = text(task.path);
    failure(["update", task.id, "--file", input, "--if-match", task.hash], 3);
    expect(text(task.path)).toBe(before);
    failure(["update", task.id, "--file", input], 2);
  });
  test("malformed frontmatter is not silently normalized by completion", () => {
    const task = capture();
    put(task.path, text(task.path).replace("done: false", 'done: "false"'));
    const before = text(task.path);
    failure(["done", task.id]);
    expect(text(task.path)).toBe(before);
  });
});

describe("stage3 checkpoint, artifacts and routing", () => {
  test("checkpoint is lazy, replaceable, guarded, and independent of the definition", () => {
    const task = capture();
    const original = text(task.path);
    const first = json(["checkpoint", task.id, "--stdin"], root, "Work exists. Next check edge cases.\n");
    expect(first.path).toBe(support(task, "resume.md"));
    expect(text(first.path)).toBe("Work exists. Next check edge cases.\n");
    expect(text(task.path)).toBe(original);
    const info = show(task);
    expect(info.checkpoint_path).toBe(first.path);
    const stale = run(["checkpoint", task.id, "--stdin", "--if-match", hash("old"), "--json"], root, "Wrong\n");
    expect(stale.code).toBe(3);
    const missing = run(["checkpoint", task.id, "--stdin", "--json"], root, "No guard\n");
    expect(missing.code).toBe(2);
    const next = json(["checkpoint", task.id, "--stdin", "--if-match", first.hash], root, "Current handoff\n");
    expect(next.path).toBe(first.path);
    expect(text(next.path)).toBe("Current handoff\n");
    expect(text(task.path)).toBe(original);
    expect(show(task).done).toBe(false);
  });
  test("artifact add/list/replace preserve exact bytes and never mutate the definition", () => {
    const task = capture();
    const original = text(task.path);
    const source = join(root, "sample.bin");
    const bytes = Buffer.from([0, 255, 1, 13, 10, 128]);
    put(source, bytes);
    const first = json(["artifact", "add", task.id, "--file", source]);
    expect(first.path).toBe(support(task, "sample.bin"));
    expect(readFileSync(first.path)).toEqual(bytes);
    expect(readFileSync(source)).toEqual(bytes);
    expect(text(task.path)).toBe(original);
    failure(["artifact", "add", task.id, "--file", source], 3);
    const listing = json<Artifact[]>(["artifact", "list", task.id]);
    expect(listing).toEqual([{ name: "sample.bin", path: first.path, hash: hash(bytes) }]);
    expect(show(task).artifacts).toContain(first.path);
    put(source, Buffer.from([9, 8, 7]));
    failure(["artifact", "replace", task.id, "sample.bin", "--file", source, "--if-match", hash("old")], 3);
    const replaced = json(["artifact", "replace", task.id, "sample.bin", "--file", source, "--if-match", first.hash]);
    expect(readFileSync(replaced.path)).toEqual(Buffer.from([9, 8, 7]));
    expect(text(task.path)).toBe(original);
  });
  test("agent-authored artifacts accept stdin and protect the reserved checkpoint name", () => {
    const task = capture();
    const artifact = json(["artifact", "add", task.id, "--stdin", "--name", "research.md"], root, "Research findings\n");
    expect(text(artifact.path)).toBe("Research findings\n");
    expect(json<Task[]>(["list", "--general"])).toHaveLength(1);
    for (const name of ["../escape.md", "/absolute.md", "nested/file.md", "resume.md", ".", "..", "nested\\file.md"]) {
      const result = run(["artifact", "add", task.id, "--stdin", "--name", name, "--json"], root, "Unsafe\n");
      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe("");
    }
    expect(existsSync(support(task, "resume.md"))).toBe(false);
  });
  test("symlinked support paths cannot escape task storage", () => {
    const task = capture();
    const outside = join(root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(dirname(task.path), task.id));
    const result = run(["checkpoint", task.id, "--stdin", "--json"], root, "Do not escape\n");
    expect(result.code).not.toBe(0);
    expect(readdirSync(outside)).toEqual([]);
    expect(lstatSync(join(dirname(task.path), task.id)).isSymbolicLink()).toBe(true);
  });
  test("symlinked destination folders cannot redirect captures outside the work root", () => {
    const outside = join(root, "outside");
    mkdirSync(outside);
    mkdirSync(work, { recursive: true });
    symlinkSync(outside, join(work, "unassigned"));
    const result = run(["capture", "--json", "Do not escape"]);
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(readdirSync(outside)).toEqual([]);
  });
  test("route preserves identity, definition filename and support bytes", () => {
    const task = capture("Move this without rewriting");
    const checkpoint = json(["checkpoint", task.id, "--stdin"], root, "Continue here\n");
    json(["artifact", "add", task.id, "--stdin", "--name", "research.md"], root, "Keep this\n");
    const before = text(task.path);
    const routed = json(["route", task.id, "--project", "foo", "--if-match", task.hash]);
    expect(routed.id).toBe(task.id);
    expect(basename(routed.path)).toBe(basename(task.path));
    expect(dirname(routed.path)).toBe(join(work, "projects/foo/tasks"));
    expect(text(routed.path)).toBe(before);
    expect(existsSync(task.path)).toBe(false);
    expect(existsSync(checkpoint.path)).toBe(false);
    expect(text(support(routed, "resume.md"))).toBe("Continue here\n");
    expect(text(support(routed, "research.md"))).toBe("Keep this\n");
    expect(json(["route", task.id, "--project", "foo", "--if-match", routed.hash]).path).toBe(routed.path);
  });
  test("route refuses collisions without moving or overwriting either record", () => {
    const task = capture("Source");
    const destination = join(work, "projects/foo/tasks", basename(task.path));
    put(destination, "An unrelated note\n");
    failure(["route", task.id, "--project", "foo", "--if-match", task.hash], 3);
    expect(text(destination)).toBe("An unrelated note\n");
    expect(text(task.path)).toContain("Source");
  });
});


describe("capture-first contract", () => {
  test("capture stores the thought without an empty planning form", () => {
    const task = capture("Just keep this thought");
    const content = text(task.path);
    expect(content).toContain("Just keep this thought");
    expect(content).not.toContain("## Current brief");
    expect(content).not.toContain("shortbow:brief");
  });
  test("an adopted mobile note can receive its first definition update without hand-editing", () => {
    const path = join(work, "unassigned/mobile.md");
    put(path, "My exact original mobile capture\n\n## Personal note\nKeep this too.\n");
    const task = json(["adopt", path, "--if-match", hash(text(path))]);
    const brief = join(root, "new-brief.md");
    put(brief, "Clarified outcome with an observable check.\n");
    const updated = json(["update", task.id, "--file", brief, "--if-match", task.hash]);
    expect(updated.content).toContain("My exact original mobile capture\n\n## Personal note\nKeep this too.\n");
    expect(updated.content).toContain("Clarified outcome with an observable check.");
    put(brief, "A revised outcome.\n");
    const second = json(["update", task.id, "--file", brief, "--if-match", updated.hash]);
    expect(second.content).toContain("Keep this too.");
    expect(second.content).toContain("A revised outcome.");
    expect(second.content).not.toContain("Clarified outcome with an observable check.");
  });
  test("a missing routing value still preserves literal capture text in General", () => {
    const result = run(["capture", "--json", "--project", "--", "Keep my whole thought"]);
    expect(result.code, result.stderr).toBe(0);
    const task = JSON.parse(result.stdout) as Task;
    expect(task.project).toBeNull();
    expect(task.warning).toBeTruthy();
    expect(text(task.path)).toContain("Keep my whole thought");
  });
});
