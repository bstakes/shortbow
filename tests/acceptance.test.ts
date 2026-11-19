import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { Shortbow } from "../src/shortbow.ts";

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
  project: string;
  hash: string;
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
function support(task: Task, name: string): string { return join(dirname(task.path), basename(task.path, '.md'), name); }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "shortbow-acceptance-"));
  work = join(root, "vault/work");
  config = join(root, "config/shortbow/config.json");
  put(config, JSON.stringify({ work_root: work, default_project: "inbox" }));
  env = { ...process.env, HOME: join(root, "home"), XDG_CONFIG_HOME: join(root, "config"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  for (const [project, prefix] of Object.entries({ inbox: "IN", foo: "FO", foobar: "FB", bar: "BR", main: "MN", linked: "LK", existing: "EX", target: "TG" })) {
    put(join(work, `projects/${project}/PROJECT.md`), `---
kind: project
project: ${project}
prefix: ${prefix}
---
# ${project}
`);
  }
  // Parent Git environment must not override the isolated fixture's cwd.
  for (const key of Object.keys(env)) if (key.startsWith("GIT_") && !["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"].includes(key)) delete env[key];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("local project root discovery", () => {
  test("a marker-only local root resolves from nested directories without Git", () => {
    const task = capture("Marker-only task", ["--project", "foo"]);
    const local = join(root, "local-project");
    put(join(local, ".shortbow.json"), JSON.stringify({ version: 1, project: "foo" }));
    const nested = join(local, "src/deep");
    mkdirSync(nested, { recursive: true });
    env.PATH = join(root, "no-executables");
    expect(json<Task[]>(["quiver", "list"], nested).map(item => item.id)).toEqual([task.id]);
  });
  test("an unbound Jujutsu root blocks a parent binding and can be linked without Git", () => {
    const local = join(root, "outer");
    put(join(local, ".shortbow.json"), JSON.stringify({ version: 1, project: "foo" }));
    const inner = join(local, "inner");
    mkdirSync(join(inner, ".jj"), { recursive: true });
    const nested = join(inner, "src/deep");
    mkdirSync(nested, { recursive: true });
    const inbox = capture("Default task");
    const bar = capture("Linked local task", ["--project", "bar"]);
    env.PATH = join(root, "no-executables");
    expect(json<Task[]>(["list"], nested).map(item => item.id)).toEqual([inbox.id]);
    json(["project", "link", "bar"], nested);
    expect(JSON.parse(text(join(inner, ".shortbow.json"))).project).toBe("bar");
    expect(JSON.parse(text(join(local, ".shortbow.json"))).project).toBe("foo");
    expect(json<Task[]>(["list"], nested).map(item => item.id)).toEqual([bar.id]);
  });
});

describe("usage help", () => {
  test("global, group, command and alias help work without configuration or writes", () => {
    rmSync(work, { recursive: true });
    rmSync(config);
    for (const args of [
      ["--help"], ["config", "--help"], ["project", "--help"],
      ["quiver", "--help"], ["artifact", "--help"],
      ["config", "set", "--help"], ["draw", "--help"],
      ["quiver", "add", "--help"], ["capture", "--help"],
      ["artifact", "replace", "--help"],
    ]) {
      const result = run(args);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toBe("");
      const command = args.slice(0, -1).join(" ");
      const canonical = command === "capture" ? "quiver add" : command;
      expect(result.stdout).toStartWith(`Usage: shortbow ${canonical || "<command> [options]"}`);
      if (command) expect(result.stdout).not.toContain("Commands:");
      else {
        expect(result.stdout).toContain("quiver add");
        expect(result.stdout).toContain("--if-match <hash>");
      }
      expect(result.stdout).toContain("--help");
    }
    expect(existsSync(config)).toBe(false);
    expect(existsSync(work)).toBe(false);
  });

  test("help flags after capture text or -- remain literal input", () => {
    for (const input of [["A thought", "--help"], ["--", "--help"]]) {
      const result = run(["quiver", "add", "--json", ...input]);
      expect(result.code, result.stderr).toBe(0);
      const task = JSON.parse(result.stdout) as Task;
      expect(text(task.path)).toContain(input[0] === "--" ? "--help" : "A thought --help");
    }
  });
});

describe("stage1 configuration, capture and discovery", () => {
  test.each(["quiver add", "capture"])("%s prints task IDs and saved paths for every input source", command => {
    const source = join(root, "thought.txt");
    put(source, "File thought");
    const inputs = [
      { args: ["Text thought"], filename: "t-in00001.md" },
      { args: ["--filename", "Readable task", "--stdin"], stdin: "Stdin thought", filename: "readable-task.md" },
      { args: ["--filename", "From file.md", "--file", source], filename: "from-file.md" },
    ];
    for (const [index, input] of inputs.entries()) {
      const id = `T-IN${String(index + 1).padStart(5, "0")}`;
      const path = join(work, "projects/inbox/tasks", input.filename);
      const result = run([...command.split(" "), ...input.args], root, input.stdin);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout).toBe(`${id} ${path}\n`);
      expect(result.stderr).toBe("");
      expect(json(["nock", id]).path).toBe(path);
    }
  });

  test("invalid explicit capture selection fails without saving in the default", () => {
    const result = run(["quiver", "add", "--project", "../invalid", "--filename", "Fallback.md", "Keep this thought"]);
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Invalid project");
    expect(existsSync(join(work, "projects/inbox/tasks"))).toBe(false);
  });

  test("failed human captures do not print a task ID or saved path", () => {
    for (const command of [["quiver", "add"], ["capture"]]) {
      const result = run([...command, " "]);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("Capture text is required");
    }
  });
  test("named captures retain stable IDs through reads, support writes and routing", () => {
    const result = run(["quiver", "add", "--json", "--filename", "Preview import.md", "Add a preview"]);
    expect(result.code, result.stderr).toBe(0);
    const task = JSON.parse(result.stdout) as Task;
    expect(basename(task.path)).toBe("preview-import.md");
    expect(task.id).toBe("T-IN00001");
    expect(text(task.path)).toContain("Add a preview");
    expect(show(task).path).toBe(task.path);
    expect(json<Task[]>(["quiver", "list"])[0]!.id).toBe(task.id);
    json(["checkpoint", task.id, "--stdin"], root, "Resume here");
    expect(show(task).checkpoint_path).toBe(support(task, "resume.md"));
    const routed = json(["route", task.id, "--project", "target", "--if-match", task.hash]);
    expect(basename(routed.path)).toBe("preview-import.md");
    expect(json(["done", task.id]).done).toBe(true);
    expect(basename(capture().path)).toBe("t-in00002.md");
  });

  test("filename supports stdin, file input and the capture alias", () => {
    const stdin = json(["capture", "--filename", "調査 notes", "--stdin"], root, "Research");
    expect(basename(stdin.path)).toBe("調査-notes.md");
    const source = join(root, "thought.txt");
    put(source, "File capture");
    const file = json(["quiver", "add", "--filename", "From file.md", "--file", source]);
    expect(basename(file.path)).toBe("from-file.md");
    expect(text(file.path)).toContain("File capture");
    const literal = capture("Literal --filename untouched.md");
    expect(basename(literal.path)).toBe(`${literal.id.toLowerCase()}.md`);
    expect(text(literal.path)).toContain("Literal --filename untouched.md");
  });

  test("unsafe filenames and invalid filename options fail without creating tasks", () => {
    for (const name of ["", " ", ".", "..", "../escape.md", "/escape.md", "nested/note.md", "nested\\note.md", ".hidden.md", "note.txt", "note\nname.md", "note\u0000.md"]) {
      if (name.includes("\u0000")) {
        expect(() => new Shortbow(work).capture("Thought", { project: "inbox", filename: name })).toThrow("Task filename");
        continue;
      }
      const result = run(["quiver", "add", "--json", "--filename", name, "Thought"]);
      expect(result.code, name).toBe(2);
      expect(result.stdout).toBe("");
    }
    failure(["quiver", "add", "--filename"], 2);
    failure(["quiver", "add", "--filename", "one.md", "--filename", "two.md", "--stdin"], 2);
    failure(["nock", "T-IN00001", "--filename", "one.md"], 2);
    expect(existsSync(join(work, "projects/inbox/tasks"))).toBe(false);
    expect(existsSync(join(work, ".shortbow/task-ids"))).toBe(false);
  });

  test("named captures never overwrite existing files, directories or symlinks", () => {
    const dir = join(work, "projects/inbox/tasks");
    const existing = join(dir, "existing.md");
    put(existing, "Mobile note\n");
    mkdirSync(join(dir, "directory.md"));
    symlinkSync(existing, join(dir, "link.md"));
    for (const filename of ["Existing.md", "Directory.md", "Link.md"]) {
      const result = run(["capture", "--json", "--filename", filename, "New thought"]);
      expect(result.code, result.stderr).toBe(3);
      expect(result.stdout).toBe("");
    }
    expect(text(existing)).toBe("Mobile note\n");
    expect(lstatSync(join(dir, "link.md")).isSymbolicLink()).toBe(true);
  });
  test("nested capture uses the nearest local marker instead of the enclosing Git binding", () => {
    const dir = repo();
    const nested = join(dir, "src/nested");
    mkdirSync(nested, { recursive: true });
    put(join(dir, "src/.shortbow.json"), '{"version":1,"project":"bar"}');
    const result = run(["capture", "--json", "Add preview"], nested);
    expect(result.code, result.stderr).toBe(0);
    const task = JSON.parse(result.stdout) as Task;
    expect(task.project).toBe("bar");
    expect(dirname(task.path)).toBe(join(work, "projects/bar/tasks"));
    expect(JSON.parse(text(join(dir, ".shortbow.json"))).project).toBe("foobar");
    expect(text(task.path)).toContain("Add preview");
    expect(task.hash).toBe(hash(readFileSync(task.path)));
    expect(existsSync(join(dirname(task.path), basename(task.path, '.md')))).toBe(false);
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
    expect(json(["capture", "--project", "inbox", "--stdin"], dir, "Default thought").project).toBe("inbox");
    expect(text(join(dir, ".shortbow.json"))).toBe("{bad json");
    put(join(dir, ".shortbow.json"), '{"version":1,"project":"foobar"}');
    expect(json(["capture", "--stdin"], dir, "Next default").project).toBe("foobar");
  });
  test("outside a repo capture uses the configured default with no classification prompt", () => {
    const task = capture("Investigate foobar, without rerouting");
    expect(task.project).toBe("inbox");
    expect(dirname(task.path)).toBe(join(work, "projects/inbox/tasks"));
    expect(task.id).toMatch(/^T-IN\d{5}$/);
  });
  test("invalid explicit selection never falls back or creates storage", () => {
    for (const project of ["../escape", "missing"]) {
      const result = run(["capture", "--json", "--project", project, "Keep explicit ownership"]);
      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe("");
    }
    expect(json<Task[]>(["list", "--project", "inbox"])).toEqual([]);
    expect(existsSync(join(work, "projects/missing"))).toBe(false);
    expect(existsSync(join(root, "escape"))).toBe(false);
  });
  test("malformed and stale bindings fail without default-project writes", () => {
    const dir = repo();
    for (const marker of ["broken", '{"version":2,"project":"foobar"}', '{"version":1,"project":"missing"}']) {
      put(join(dir, ".shortbow.json"), marker);
      const result = run(["capture", "--json", "--stdin"], dir, "Preserve ownership");
      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(text(join(dir, ".shortbow.json"))).toBe(marker);
      expect(existsSync(join(work, "projects/inbox/tasks"))).toBe(false);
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
    rmSync(work, { recursive: true });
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
    rmSync(work, { recursive: true });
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
    rmSync(work, { recursive: true });
    failure(["list", "--project", "new"]);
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
    const mobile = join(work, "projects/foo/tasks/mobile.md");
    put(mobile, "A mobile thought\n");
    failure(["adopt", mobile, "--if-match", hash("old")], 3);
    const nested = join(work, "projects/foo/tasks/T-foo/research.md");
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
    const archived = json(["done", task.id, "--if-match", initial.hash]);
    expect(show(task).done).toBe(true);
    expect(existsSync(task.path)).toBe(false);
    expect(text(archived.path)).toContain("# retain this comment\ncustom: {keep: true}");
    expect(text(archived.path)).toContain("Original request");
    const completed = text(archived.path);
    json(["done", task.id]);
    expect(text(archived.path)).toBe(completed);
    failure(["reopen", task.id, "--if-match", initial.hash], 3);
    expect(show(task).done).toBe(true);
    json(["reopen", task.id]);
    expect(show(task).done).toBe(false);
  });
  test("update preserves capture, ID, completion, metadata and unrelated user content", () => {
    const captured = capture("My original wording");
    const task = json(["done", captured.id]);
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
  test("draw danger-mode is explicit and never ignores a supplied stale hash", () => {
    const task = capture("Keep the original capture");
    const input = join(root, "brief.md");
    put(input, "First brief without a caller hash\n");
    const first = json(["draw", task.id, "--file", input, "--danger-mode"]);
    expect(first.id).toBe(task.id);
    expect(first.done).toBe(false);
    expect(first.content).toContain("Keep the original capture");
    put(input, "Replacement brief without a caller hash\n");
    const second = json(["update", task.id, "--file", input, "--danger-mode"]);
    expect(second.content).toContain("Replacement brief without a caller hash");
    expect(second.content).not.toContain("First brief without a caller hash");
    expect(second.content).toContain("Keep the original capture");
    failure(["draw", task.id, "--file", input, "--danger-mode", "--if-match", first.hash], 3);
    expect(text(task.path)).toBe(second.content);
    failure(["nock", task.id, "--danger-mode"], 2);
    expect(text(task.path)).toBe(second.content);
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
    expect(json<Task[]>(["list", "--project", "inbox"])).toHaveLength(1);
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
    symlinkSync(outside, join(dirname(task.path), basename(task.path, '.md')));
    const result = run(["checkpoint", task.id, "--stdin", "--json"], root, "Do not escape\n");
    expect(result.code).not.toBe(0);
    expect(readdirSync(outside)).toEqual([]);
    expect(lstatSync(join(dirname(task.path), basename(task.path, '.md'))).isSymbolicLink()).toBe(true);
  });
  test("symlinked destination folders cannot redirect captures outside the work root", () => {
    const outside = join(root, "outside");
    mkdirSync(outside);
    mkdirSync(work, { recursive: true });
    symlinkSync(outside, join(work, "projects/inbox/tasks"));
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
    expect(routed.id).toMatch(/^T-IN\d{5}$/);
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
    const path = join(work, "projects/inbox/tasks/mobile.md");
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
  test("a missing project option value fails without saving a task", () => {
    const result = run(["capture", "--json", "--project", "--", "Keep my whole thought"]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Missing value for --project");
    expect(existsSync(join(work, "projects/inbox/tasks"))).toBe(false);
  });
});


describe("quiver and task-work commands", () => {
  test("quiver list uses the nearest local marker, explicit project, or configured default", () => {
    const dir = repo("quiver-repo", "foo"), nested = join(dir, "src/nested");
    mkdirSync(nested, { recursive: true });
    put(join(dir, "src/.shortbow.json"), '{"version":1,"project":"bar"}');
    const foo = capture("Foo task", ["--project", "foo"]);
    const bar = capture("Bar task", ["--project", "bar"]);
    const general = capture("Default task");
    expect(json<Task[]>(["quiver", "list"], nested).map(t => t.id)).toEqual([bar.id]);
    expect(json<Task[]>(["quiver", "list"], dir).map(t => t.id)).toEqual([foo.id]);
    expect(json<Task[]>(["quiver", "list", "--project", "foo"], nested).map(t => t.id)).toEqual([foo.id]);
    expect(json<Task[]>(["quiver", "list"], root).map(t => t.id)).toEqual([general.id]);
    expect(json<Task[]>(["list"], nested)).toEqual(json<Task[]>(["quiver", "list"], nested));
  });
  test("all-projects includes only project records without consulting the marker", () => {
    const dir = repo("broken-marker"); put(join(dir, ".shortbow.json"), "broken");
    const ignored = join(work, "unassigned/old.md"); put(ignored, "---\nid: T-OLD\n---\nIgnored\n");
    const foo = capture("Foo", ["--project", "foo"]), bar = capture("Bar", ["--project", "bar"]);
    const mobile = join(work, "projects/new/tasks/mobile.md"); put(mobile, "Pending mobile task\n");
    put(join(work, "projects/foo/tasks/T-support/research.md"), "Not a task\n");
    const args = ["quiver", "list", "--all-projects"];
    const tasks = json<Task[]>(args, dir);
    expect(tasks.map(t => t.path)).toEqual([bar.path, foo.path, mobile]);
    expect(tasks[2]!.id).toBeNull();
    expect(text(ignored)).toContain("Ignored");
    expect(json<Task[]>(["list", "--all-projects"], dir)).toEqual(tasks);
    expect(json<Task[]>(["quiver", "list", "--project", "foo"], dir).map(t => t.id)).toEqual([foo.id]);
    expect(run(["quiver", "list", "--json"], dir).code).toBe(1);
    expect(text(join(dir, ".shortbow.json"))).toBe("broken");
    expect(text(mobile)).toBe("Pending mobile task\n");
  });
  test("all-projects is read-only and rejects narrower scopes and unrelated commands", () => {
    rmSync(work, { recursive: true });
    expect(json<Task[]>(["quiver", "list", "--all-projects"])).toEqual([]);
    expect(existsSync(work)).toBe(false);
    for (const args of [
      ["quiver", "list", "--all-projects", "--project", "foo"],
      ["list", "--all-projects", "--general"], ["quiver", "list", "extra"],
      ["quiver", "add", "--all-projects", "text"], ["nock", "T-missing", "--all-projects"],
    ]) failure(args, 2);
    expect(existsSync(work)).toBe(false);
  });
  test("quiver add preserves capture input, routing, and literal flag semantics", () => {
    const dir = repo("add-repo", "foo");
    const task = json(["quiver", "add", "--stdin"], dir, "A multiline\n\nthought\n");
    expect(task.project).toBe("foo"); expect(task.content).toContain("A multiline\n\nthought\n");
    const file = join(root, "capture.md"); put(file, "From a file\n");
    const fromFile = json(["quiver", "add", "--project", "bar", "--file", file]);
    expect(fromFile.project).toBe("bar"); expect(fromFile.content).toContain("From a file\n");
    const literal = run(["quiver", "add", "--json", "--", "--project", "bar"]);
    expect(literal.code, literal.stderr).toBe(0);
    expect((JSON.parse(literal.stdout) as Task).content).toContain("--project bar");
    const trailing = run(["quiver", "add", "--json", "Keep this", "--all-projects"]);
    expect(trailing.code, trailing.stderr).toBe(0);
    expect((JSON.parse(trailing.stdout) as Task).content).toContain("Keep this --all-projects");
    const invalid = run(["quiver", "add", "--json", "--project", "--stdin"], root, "Do not reroute this");
    expect(invalid.code).toBe(2); expect(invalid.stdout).toBe("");
    expect(json<Task[]>(["quiver", "list", "--all-projects"])).toHaveLength(4);
    failure(["quiver", "add"], 2);
    failure(["quiver", "add", "--stdin", "--file", file], 2);
  });
  test("nock loads definition, project context, latest checkpoint and artifact paths", () => {
    const task = capture("Original request", ["--project", "foo"]);
    const brief = join(work, "projects/foo/PROJECT.md"); put(brief, text(brief) + "Project constraints\n");
    const first = json(["checkpoint", task.id, "--stdin"], root, "Old handoff\n");
    json(["checkpoint", task.id, "--stdin", "--if-match", first.hash], root, "Latest handoff\n");
    const artifact = json(["fletch", task.id, "--stdin", "--name", "evidence.md"], root, "Do not inline this artifact\n");
    const result = json<Task & { project_content: string; checkpoint_content: string }>(["nock", task.id]);
    expect(result.content).toBe(text(task.path)); expect(result.hash).toBe(task.hash);
    expect(result.project_path).toBe(brief); expect(result.project_content).toBe(text(brief));
    expect(result.checkpoint_path).toBe(first.path); expect(result.checkpoint_content).toBe("Latest handoff\n");
    expect(result.artifacts).toEqual([artifact.path]);
    expect(JSON.stringify(result)).not.toContain("Do not inline this artifact");
    expect(json(["show", task.id])).toEqual(result);
    const human = run(["nock", task.id]);
    expect(human.code, human.stderr).toBe(0);
    for (const expected of ["Original request", "Project constraints", "Latest handoff", artifact.path]) expect(human.stdout).toContain(expected);
    expect(human.stdout).not.toContain("Old handoff");
    failure(["nock", task.id, "--project", "bar"]);
    expect(text(task.path)).toBe(task.content);
  });
  test("nock tolerates missing or unsafe optional context without exposing linked content", () => {
    const missing = capture("No context", ["--project", "bar"]);
    rmSync(join(work, "projects/bar/PROJECT.md"));
    const loaded = json<Task & { project_content: null; checkpoint_content: null }>(["nock", missing.id]);
    expect(loaded.project_content).toBeNull(); expect(loaded.checkpoint_content).toBeNull();
    expect(existsSync(join(dirname(missing.path), missing.id))).toBe(false);
    const task = capture("With unsafe context", ["--project", "foo"]);
    const project = join(work, "projects/foo/PROJECT.md"), secret = join(root, "secret.md");
    put(secret, "Private external content"); rmSync(project); symlinkSync(secret, project);
    const result = run(["nock", task.id, "--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain("Unavailable context");
    expect(JSON.parse(result.stdout).project_content).toBeNull();
    expect(result.stdout).not.toContain("Private external content");
    expect(text(secret)).toBe("Private external content");
    rmSync(project); put(project, Buffer.from([0xff]));
    const invalid = run(["nock", task.id, "--json"]);
    expect(invalid.code, invalid.stderr).toBe(0);
    expect(invalid.stderr).toContain("Unavailable context");
    expect(JSON.parse(invalid.stdout).project_content).toBeNull();
    rmSync(project); mkdirSync(project);
    const directory = run(["nock", task.id, "--json"]);
    expect(directory.code, directory.stderr).toBe(0);
    expect(directory.stderr).toContain("not a regular file");
    rmSync(project, { recursive: true });
    expect(json<Task & { project_content: null }>(["nock", task.id]).project_content).toBeNull();
    expect(existsSync(project)).toBe(false);
  });
  test("draw prepares a guarded brief and update remains an alias", () => {
    const task = capture("Keep the original capture");
    const file = join(root, "plan.md");
    const brief = "## Intended outcome\nPreview imports.\n\n## Done when\nInvalid rows are visible.\n\n## Approach\nParse before saving.\n";
    put(file, brief);
    const drawn = json(["draw", task.id, "--file", file, "--if-match", task.hash]);
    expect(drawn.content).toContain(brief); expect(drawn.content).toContain("Keep the original capture");
    expect(drawn.id).toBe(task.id); expect(drawn.done).toBe(false);
    put(file, "Revised outcome and completion criteria\n");
    failure(["draw", task.id, "--file", file, "--if-match", task.hash], 3);
    failure(["draw", task.id, "--file", file], 2);
    const updated = json(["update", task.id, "--file", file, "--if-match", drawn.hash]);
    expect(updated.content).toContain("Revised outcome and completion criteria");
    expect(updated.content).not.toContain("Parse before saving.");
    expect(updated.content).toContain("Keep the original capture");
  });
  test("fletch copies binary or stdin material and preserves artifact add as an alias", () => {
    const task = capture("Supporting material");
    const source = join(root, "screenshot.png"), bytes = Buffer.from([137, 80, 78, 71, 0, 255]); put(source, bytes);
    const screenshot = json(["fletch", task.id, "--file", source]);
    expect(screenshot.path).toBe(support(task, "screenshot.png"));
    expect(readFileSync(screenshot.path)).toEqual(bytes); expect(readFileSync(source)).toEqual(bytes);
    const research = json(["artifact", "add", task.id, "--stdin", "--name", "research.md"], root, "Research findings\n");
    expect(text(research.path)).toBe("Research findings\n");
    expect(json<Artifact[]>(["artifact", "list", task.id]).map(a => a.name)).toEqual(["research.md", "screenshot.png"]);
    failure(["fletch", task.id, "--file", source], 3);
    for (const name of ["resume.md", "../escape.md"]) {
      const result = run(["fletch", task.id, "--stdin", "--name", name, "--json"], root, "No\n");
      expect(result.code).toBe(2); expect(result.stdout).toBe("");
    }
    failure(["fletch", task.id], 2); failure(["fletch", task.id, "--stdin"], 2);
    expect(text(task.path)).toBe(task.content);
  });
});


describe("quest project bootstrap", () => {
  test("quest --link binds the repository root from a nested directory", () => {
    const dir = repo("quest linked repo", null), nested = join(dir, "nested");
    mkdirSync(nested);
    const result = json<{ project: string; path: string; link_path: string }>(["quest", "Project Name", "--project", "custom-id", "--prefix", "CU", "--link"], nested);
    expect(result.project).toBe("custom-id");
    expect(result.link_path).toBe(join(realpathSync(dir), ".shortbow.json"));
    expect(JSON.parse(text(result.link_path))).toEqual({ version: 1, project: "custom-id" });
    expect(text(result.path)).toContain("# Project Name\n");
    const content = text(result.path);
    const metadata = parseYaml(content.match(/^---\n([\s\S]*?)\n---/)![1]!);
    expect(metadata.repositories).toEqual([realpathSync(dir)]);
    expect(content.split("## Repositories and context")[1]).toContain(realpathSync(dir));
    expect(content).not.toContain(realpathSync(nested));
    expect(existsSync(join(nested, ".shortbow.json"))).toBe(false);
    const captured = run(["quiver", "add", "--json", "Uses linked project"], nested);
    expect(captured.code, captured.stderr).toBe(0);
    const task = JSON.parse(captured.stdout) as Task;
    expect(task.project).toBe("custom-id");
  });
  test("quest --link populates context from a Jujutsu-only root without Git", () => {
    const dir = join(root, "quest-jj"), nested = join(dir, "nested/deep");
    mkdirSync(join(dir, ".jj"), { recursive: true });
    mkdirSync(nested, { recursive: true });
    env.PATH = join(root, "no-executables");
    const result = json<{ path: string; link_path: string }>(["quest", "Local quest", "--prefix", "LQ", "--link"], nested);
    const content = text(result.path);
    const metadata = parseYaml(content.match(/^---\n([\s\S]*?)\n---/)![1]!);
    expect(metadata.repositories).toEqual([realpathSync(dir)]);
    expect(content.split("## Repositories and context")[1]).toContain(realpathSync(dir));
    expect(content).not.toContain(realpathSync(nested));
    expect(result.link_path).toBe(join(realpathSync(dir), ".shortbow.json"));
  });
  test("quest --link preserves matching marker metadata and an existing brief", () => {
    const dir = repo("already-linked", "existing");
    const first = json<{ path: string }>(["quest", "Existing"], dir);
    const custom = text(first.path) + "# Custom brief\n"; put(first.path, custom);
    put(join(dir, ".shortbow.json"), JSON.stringify({ version: 1, project: "existing", custom: true }));
    const result = json<{ created: boolean; link_path: string }>(["quest", "Existing", "--link"], dir);
    expect(result.created).toBe(false);
    expect(text(first.path)).toBe(custom);
    expect(JSON.parse(text(result.link_path)).custom).toBe(true);
  });
  test("quest --link rejects conflicting or malformed bindings before creating storage", () => {
    rmSync(work, { recursive: true });
    const dir = repo("conflicting", "other"), path = join(dir, ".shortbow.json");
    for (const marker of [text(path), "invalid json"]) {
      put(path, marker);
      const result = run(["quest", "New Project", "--prefix", "NP", "--link", "--json"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(text(path)).toBe(marker);
      expect(existsSync(work)).toBe(false);
    }
  });
  test("quest --link requires a local root and rejects unrelated commands", () => {
    rmSync(work, { recursive: true });
    const result = failure(["quest", "No Repo", "--prefix", "NR", "--link"], 1);
    expect(result.stderr).toContain("Not in a local project root");
    expect(existsSync(work)).toBe(false);
    failure(["quiver", "list", "--link"], 2);
  });
  test("quest creates a named project from the template without binding a repository", () => {
    const dir = repo("quest-repo", "other");
    const marker = text(join(dir, ".shortbow.json"));
    const result = json<{ project: string; path: string; tasks_path: string; archive_path: string; hash: string; created: boolean }>(["quest", "Project Name", "--prefix", "PN"], dir);
    expect(result.project).toBe("project-name");
    expect(result.path).toBe(join(work, "projects/project-name/PROJECT.md"));
    expect(result.tasks_path).toBe(join(work, "projects/project-name/tasks"));
    expect(result.archive_path).toBe(join(work, "projects/project-name/archive"));
    expect(result.created).toBe(true);
    expect(result.hash).toBe(hash(text(result.path)));
    expect(text(result.path)).toContain("kind: project\n");
    expect(text(result.path)).toContain("# Project Name\n");
    for (const heading of ["Outcome", "Current milestone", "Milestones", "Constraints and accepted decisions", "Repositories and context", "Completion condition"]) {
      expect(text(result.path)).toContain(`## ${heading}\n`);
    }
    expect(readdirSync(result.tasks_path)).toEqual([]);
    expect(readdirSync(result.archive_path)).toEqual([]);
    expect(readdirSync(dirname(result.path)).sort()).toEqual(["PROJECT.md", "archive", "tasks", "tasks.base"]);
    expect(text(join(dir, ".shortbow.json"))).toBe(marker);
    const task = capture("Work on the new project", ["--project", result.project]);
    const loaded = json<Task & { project_content: string }>(["nock", task.id]);
    expect(loaded.project_content).toBe(text(result.path));
  });
  test("quest preserves an existing brief and tasks when repeated", () => {
    const first = json<{ project: string; path: string; hash: string }>(["quest", "Repeat Project", "--prefix", "RP"]);
    const custom = text(first.path) + "\n## My notes\nDo not overwrite.\n"; put(first.path, custom);
    const task = capture("Existing task", ["--project", first.project]);
    const second = json<{ path: string; hash: string; created: boolean }>(["quest", "Repeat Project"]);
    expect(second.created).toBe(false); expect(second.path).toBe(first.path); expect(second.hash).toBe(hash(custom));
    expect(text(first.path)).toBe(custom); expect(text(task.path)).toBe(task.content);
    const human = run(["quest", "Repeat Project"]);
    expect(human.code, human.stderr).toBe(0); expect(human.stdout.trim()).toBe(first.path);
  });
  test("quest supports an explicit project ID while preserving the display name", () => {
    const result = json<{ project: string; path: string }>(["quest", "A Project: Research", "--project", "research_2", "--prefix", "RS"]);
    expect(result.project).toBe("research_2");
    expect(result.path).toBe(join(work, "projects/research_2/PROJECT.md"));
    expect(text(result.path)).toContain("# A Project: Research\n");
    expect(existsSync(join(root, ".shortbow.json"))).toBe(false);
    for (const [name, project] of [["  Café   Planning  ", "cafe-planning"], ["stable_id-", "stable_id-"], ["日本語", "jp-project"]] as const) {
      const args = ["quest", name, "--prefix", project === "cafe-planning" ? "CP" : project === "stable_id-" ? "SI" : "JP", ...(project === "jp-project" ? ["--project", project] : [])];
      expect(json<{ project: string }>(args).project).toBe(project);
    }
  });
  test("quest rejects invalid names, IDs and flags without creating storage", () => {
    rmSync(work, { recursive: true });
    for (const args of [
      ["quest"], ["quest", "One", "Two"], ["quest", "   "], ["quest", "!!!"],
      ["quest", "Bad\nName"], ["quest", "Name", "--project", "../escape"],
      ["quest", "Name", "--general"], ["quest", "Name", "--all-projects"], ["quest", "Name", "--replace"],
    ]) failure(args, 2);
    expect(existsSync(work)).toBe(false);
  });
  test("quest fills missing project storage and adds prefixes without replacing user content", () => {
    const task = capture("Existing capture", ["--project", "existing"]);
    const path = join(work, "projects/existing/PROJECT.md"), original = text(path);
    expect(json<{ created: boolean }>(["quest", "Existing"]).created).toBe(false);
    expect(text(path)).toBe(original); expect(text(task.path)).toBe(task.content);
    const mobile = join(work, "projects/partial/tasks/mobile.md"); put(mobile, "Keep the mobile note\n");
    const partial = json<{ path: string; created: boolean }>(["quest", "Partial", "--prefix", "PA"]);
    expect(partial.created).toBe(true); expect(text(partial.path)).toContain("## Outcome\n");
    expect(text(mobile)).toBe("Keep the mobile note\n");
    const oldBrief = join(work, "projects/brief-only/PROJECT.md"); put(oldBrief, "# User project\n");
    expect(json<{ created: boolean }>(["quest", "Brief Only", "--prefix", "BO"]).created).toBe(false);
    expect(text(oldBrief)).toContain("# User project\n"); expect(text(oldBrief)).toContain("prefix: BO\n"); expect(readdirSync(join(dirname(oldBrief), "tasks"))).toEqual([]);
  });
  test("quest refuses unsafe or occupied brief paths before creating a tasks folder", () => {
    const brief = join(work, "projects/collision/PROJECT.md"); mkdirSync(brief, { recursive: true });
    failure(["quest", "Collision", "--prefix", "ZZ"], 3);
    expect(existsSync(join(work, "projects/collision/tasks"))).toBe(false);
    rmSync(brief, { recursive: true });
    const external = join(root, "external.md"); put(external, "Keep external content\n"); symlinkSync(external, brief);
    failure(["quest", "Collision", "--prefix", "ZZ"]);
    expect(text(external)).toBe("Keep external content\n");
    expect(existsSync(join(work, "projects/collision/tasks"))).toBe(false);
    const outside = join(root, "outside"); mkdirSync(outside); symlinkSync(outside, join(work, "projects/unsafe-linked"));
    failure(["quest", "Unsafe Linked", "--prefix", "ZZ"]);
    expect(readdirSync(outside)).toEqual([]);
    const occupiedTasks = join(work, "projects/occupied/tasks"); put(occupiedTasks, "Not a directory\n");
    failure(["quest", "Occupied", "--prefix", "ZZ"]);
    expect(text(occupiedTasks)).toBe("Not a directory\n");
    expect(existsSync(join(dirname(occupiedTasks), "PROJECT.md"))).toBe(false);
  });
});


describe("ordinary project routing and legacy boundaries", () => {
  test("config sets an existing default independently and preserves unrelated keys", () => {
    put(config, JSON.stringify({ work_root: work, custom: { keep: true } }));
    expect(json<{ default_project: null }>(["config", "show"]).default_project).toBeNull();
    json(["config", "set", "--default-project", "bar"]);
    expect(JSON.parse(text(config))).toEqual({ work_root: work, default_project: "bar", custom: { keep: true } });
    expect(capture("Use configured default").project).toBe("bar");
    const before = text(config);
    failure(["config", "set", "--default-project", "missing"]);
    expect(text(config)).toBe(before);
  });
  test("invalid retained default configuration cannot cause a partial config update", () => {
    for (const value of [42, null, "../escape"]) {
      const original = JSON.stringify({ work_root: work, default_project: value, custom: "keep" });
      put(config, original);
      failure(["config", "set", "--work-root", join(root, "other-work")]);
      expect(text(config)).toBe(original);
      json(["config", "set", "--default-project", "bar"]);
      expect(JSON.parse(text(config))).toEqual({ work_root: work, default_project: "bar", custom: "keep" });
    }
  });
  test("missing or invalid defaults fail without unassigned saves or implicit projects", () => {
    for (const value of [undefined, "missing", "../escape"]) {
      put(config, JSON.stringify({ work_root: work, default_project: value }));
      failure(["capture", "Keep explicit ownership"]);
      expect(existsSync(join(work, "unassigned"))).toBe(false);
      expect(existsSync(join(work, "projects/missing"))).toBe(false);
      if (value !== "../escape") {
        expect(capture("Explicit project still works", ["--project", "bar"]).project).toBe("bar");
      } else {
        // Invalid configuration is rejected before command routing is evaluated.
        failure(["capture", "--project", "bar", "Invalid configuration"]);
      }
    }
  });
  test("removed unassigned storage is neither searched nor mutated", () => {
    const old = join(work, "unassigned/old.md");
    const pending = join(work, "unassigned/mobile.md");
    put(old, "---\nid: T-OLD\ndone: false\n---\nOld task\n");
    put(pending, "Pending ignored note\n");
    const before = text(old);
    expect(json<Task[]>(["list", "--all-projects"])).toEqual([]);
    for (const command of ["show", "done", "reopen"]) failure([command, "T-OLD"]);
    failure(["adopt", pending, "--if-match", hash(text(pending))]);
    expect(text(pending)).toBe("Pending ignored note\n");
    const task = capture("Ordinary task");
    for (const flag of ["--general", "--unassigned"]) {
      for (const args of [["list", flag], ["show", task.id, flag], ["capture", flag, "No destination"], ["route", task.id, flag, "--if-match", task.hash]]) {
        expect(failure(args, 2).stderr).toContain(`Unknown option: ${flag}`);
      }
    }
    expect(text(old)).toBe(before);
    failure(["route", task.id, "--project", "missing", "--if-match", task.hash]);
    expect(existsSync(join(work, "projects/missing"))).toBe(false);
    const dir = repo("missing-project-link", null);
    expect(run(["project", "link", "missing", "--json"], dir).code).not.toBe(0);
    expect(existsSync(join(dir, ".shortbow.json"))).toBe(false);
  });
  test("quest requires a noninteractive prefix, validates it, and keeps it unique and immutable", () => {
    const path = join(work, "projects/new-project/PROJECT.md");
    failure(["quest", "New Project"]);
    expect(existsSync(path)).toBe(false);
    for (const prefix of ["sb", "SB1", "S-B", "", "IN"]) {
      failure(["quest", "New Project", "--prefix", prefix]);
      expect(existsSync(path)).toBe(false);
    }
    json(["quest", "New Project", "--prefix", "SB"]);
    expect(text(path)).toContain("prefix: SB\n");
    const before = text(path);
    json(["quest", "New Project"]);
    failure(["quest", "New Project", "--prefix", "XX"]);
    expect(text(path)).toBe(before);
    failure(["quest", "Another Project", "--prefix", "SB"]);
    expect(existsSync(join(work, "projects/another-project"))).toBe(false);
    expect(capture("First", ["--project", "new-project"]).id).toBe("T-SB00001");
    expect(capture("Independent counter", ["--project", "foo"]).id).toBe("T-FO00001");
    expect(capture("Second", ["--project", "new-project"]).id).toBe("T-SB00002");
  });
  test("prefixless existing briefs require a prefix and preserve their exact original content", () => {
    const path = join(work, "projects/legacy-project/PROJECT.md");
    const original = "---\ncustom: [keep, this]\n---\n# My brief\nDo not rewrite.\n";
    put(path, original);
    failure(["quest", "Legacy Project"]);
    expect(text(path)).toBe(original);
    json(["quest", "Legacy Project", "--prefix", "LP"]);
    const additions = 'kind: project\nproject: "legacy-project"\nprefix: LP\n';
    expect(text(path)).toBe(original.replace("---\n", "---\n" + additions));
    expect(capture("Owned", ["--project", "legacy-project"]).id).toBe("T-LP00001");
  });
});
