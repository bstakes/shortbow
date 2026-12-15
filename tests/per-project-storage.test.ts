import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { Shortbow } from '../src/shortbow.ts';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string;
let env: Record<string, string | undefined>;

interface Task {
  id: string;
  project: string;
  path: string;
  hash: string;
  checkpoint_path: string | null;
  artifacts: string[];
}

const put = (path: string, contents: string | Buffer) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
};
const projectBrief = (project: string, prefix: string) => `---\nkind: project\nproject: ${project}\nprefix: ${prefix}\n---\n# ${project}\n`;
const git = (path: string) => {
  put(join(path, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(join(path, '.git/config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  mkdirSync(join(path, '.git/objects'), { recursive: true });
  mkdirSync(join(path, '.git/refs/heads'), { recursive: true });
};
function run(args: string[], cwd = root, stdin?: string) {
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], {
    cwd,
    env,
    stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}
function json<T = Record<string, unknown>>(args: string[], cwd = root, stdin?: string): T {
  const result = run([...args, '--json'], cwd, stdin);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as T;
}
function capture(text: string, args: string[] = [], cwd = root): Task {
  return json<Task>(['capture', ...args, '--stdin'], cwd, text);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shortbow-per-project-')));
  env = {
    ...process.env,
    HOME: join(root, 'home'),
    XDG_CONFIG_HOME: join(root, 'config'),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') && !['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'].includes(key)) delete env[key];
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('a manual v2 relative locator works without machine configuration and survives a clone', () => {
  const repository = join(root, 'source');
  const project = join(repository, 'planning');
  git(repository);
  put(join(project, 'PROJECT.md'), projectBrief('planning', 'PL'));
  mkdirSync(join(project, 'tasks'));
  mkdirSync(join(project, 'archive'));
  mkdirSync(join(repository, 'src'));
  put(join(repository, '.shortbow.json'), JSON.stringify({ version: 2, project: 'planning', path: 'planning' }));

  const first = capture('Source checkout task', [], join(repository, 'src'));
  expect(first.project).toBe('planning');
  expect(first.path).toStartWith(join(project, 'tasks'));
  expect(existsSync(join(root, 'config/shortbow/config.json'))).toBe(false);

  const clone = join(root, 'clone');
  cpSync(repository, clone, { recursive: true });
  rmSync(join(clone, 'planning/tasks'), { recursive: true });
  mkdirSync(join(clone, 'planning/tasks'));
  mkdirSync(join(clone, 'nested/deep'), { recursive: true });
  const cloned = capture('Cloned checkout task', [], join(clone, 'nested/deep'));
  expect(cloned.project).toBe('planning');
  expect(cloned.path).toStartWith(join(clone, 'planning/tasks'));
  expect(cloned.path).not.toStartWith(repository);
});

test('quest creates a plain project directory and --link writes only a relative v2 locator', () => {
  const repository = join(root, 'repo');
  const project = join(repository, 'notes/project');
  git(repository);
  mkdirSync(join(repository, 'src/deep'), { recursive: true });

  const result = json<{ project: string; path: string; tasks_path: string; archive_path: string; link_path: string }>(
    ['quest', 'Repo Notes', '--prefix', 'RN', '--project-dir', project, '--link'],
    join(repository, 'src/deep'),
  );
  expect(result.project).toBe('repo-notes');
  expect(result.path).toBe(join(project, 'PROJECT.md'));
  expect(result.tasks_path).toBe(join(project, 'tasks'));
  expect(result.archive_path).toBe(join(project, 'archive'));
  expect(result.link_path).toBe(join(repository, '.shortbow.json'));
  expect(existsSync(join(project, 'tasks.base'))).toBe(false);
  expect(JSON.parse(readFileSync(result.link_path, 'utf8'))).toEqual({
    version: 2,
    project: 'repo-notes',
    path: relative(repository, project),
  });

  const task = capture('Uses the repository-local project', [], join(repository, 'src/deep'));
  expect(task.path).toStartWith(join(project, 'tasks'));
});

test('legacy work-root, registered directory, and repository-local projects coexist', () => {
  const work = join(root, 'legacy-work');
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'legacy' }));
  put(join(work, 'projects/legacy/PROJECT.md'), projectBrief('legacy', 'LG'));
  mkdirSync(join(work, 'projects/legacy/tasks'), { recursive: true });
  mkdirSync(join(work, 'projects/legacy/archive'));

  const directory = join(root, 'standalone');
  json(['quest', 'Directory', '--prefix', 'DR', '--project-dir', directory]);

  const repository = join(root, 'repo');
  const local = join(repository, 'project');
  git(repository);
  json(['quest', 'Local', '--prefix', 'LC', '--project-dir', local, '--link'], repository);

  expect(capture('Legacy', ['--project', 'legacy']).path).toStartWith(join(work, 'projects/legacy/tasks'));
  expect(capture('Directory', ['--project', 'directory']).path).toStartWith(join(directory, 'tasks'));
  expect(capture('Repo local', [], repository).path).toStartWith(join(local, 'tasks'));
});

test('a stale v2 locator fails closed instead of falling back to a legacy project with the same ID', () => {
  const work = join(root, 'work');
  const legacy = join(work, 'projects/shared');
  put(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'shared' }));
  put(join(legacy, 'PROJECT.md'), projectBrief('shared', 'SH'));
  mkdirSync(join(legacy, 'tasks'), { recursive: true });
  mkdirSync(join(legacy, 'archive'));

  const repository = join(root, 'repo');
  git(repository);
  put(join(repository, '.shortbow.json'), JSON.stringify({ version: 2, project: 'shared', path: 'missing-project' }));
  const result = run(['capture', '--json', 'Must not fall back'], repository);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(existsSync(join(legacy, 'tasks/t-sh00001.md'))).toBe(false);
  expect(readFileSync(join(repository, '.shortbow.json'), 'utf8')).toBe(JSON.stringify({ version: 2, project: 'shared', path: 'missing-project' }));
});

test('Bases are opt-in, require a real ancestor .obsidian directory, and use flag syntax', () => {
  const vault = join(root, 'vault');
  const project = join(vault, 'projects/demo');
  json(['quest', 'Demo', '--prefix', 'DM', '--project-dir', project]);
  expect(existsSync(join(project, 'tasks.base'))).toBe(false);

  expect(run(['project', 'bases', 'enable', '--project-dir', project, '--json']).code).toBe(2);
  expect(run(['project', 'bases', '--enable', '--project-dir', project, '--json']).code).not.toBe(0);
  expect(existsSync(join(project, 'tasks.base'))).toBe(false);

  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(vault, '.obsidian'));
  expect(run(['project', 'bases', '--enable', '--project-dir', project, '--json']).code).not.toBe(0);
  rmSync(join(vault, '.obsidian'));
  mkdirSync(join(vault, '.obsidian'));

  json(['project', 'bases', '--enable', '--project-dir', project]);
  expect(existsSync(join(project, 'tasks.base'))).toBe(true);
  json(['project', 'bases', '--disable', '--project', 'demo']);
  expect(existsSync(join(project, 'tasks.base'))).toBe(true);
  rmSync(join(project, 'tasks.base'));
  json(['healer', '--project', 'demo']);
  expect(existsSync(join(project, 'tasks.base'))).toBe(false);
});

test('moving and re-registering a new project preserves IDs, checkpoint, and artifact', () => {
  const original = join(root, 'projects/original');
  json(['quest', 'Movable', '--prefix', 'MV', '--project-dir', original]);
  const first = capture('Carry all task state', ['--project', 'movable']);
  const checkpoint = json<{ path: string }>(['checkpoint', first.id, '--stdin'], root, 'Resume here\n');
  const artifact = json<{ path: string }>(['artifact', 'add', first.id, '--stdin', '--name', 'evidence.txt'], root, 'Evidence\n');

  const moved = join(root, 'moved/project');
  mkdirSync(dirname(moved), { recursive: true });
  renameSync(original, moved);
  expect(run(['show', first.id, '--project', 'movable', '--json']).code).not.toBe(0);
  expect(run(['project', 'register', moved, '--json']).code).not.toBe(0);
  json(['project', 'register', moved, '--replace']);

  const restored = json<Task>(['show', first.id, '--project', 'movable']);
  expect(restored.id).toBe(first.id);
  expect(restored.path).toBe(join(moved, 'tasks', basename(first.path)));
  expect(restored.checkpoint_path).toBe(join(moved, relative(original, checkpoint.path)));
  expect(restored.artifacts).toEqual([join(moved, relative(original, artifact.path))]);
  expect(readFileSync(restored.checkpoint_path!, 'utf8')).toBe('Resume here\n');
  expect(readFileSync(restored.artifacts[0]!, 'utf8')).toBe('Evidence\n');

  const second = capture('Allocate after the move', ['--project', 'movable']);
  expect(second.id).toBe('T-MV00002');
  expect(second.path).toStartWith(join(moved, 'tasks'));
});


test('portable archive and reopen keep support with the definition', () => {
  const project = join(root, 'project');
  json(['quest', 'Portable', '--prefix', 'PO', '--project-dir', project]);
  const first = capture('Portable support', ['--project', 'portable']);
  json(['checkpoint', first.id, '--stdin'], root, 'Keep this');
  const done = json<Task>(['done', first.id]);
  expect(done.path).toBe(join(project, 'archive', basename(first.path)));
  expect(readFileSync(done.checkpoint_path!, 'utf8')).toBe('Keep this');
  const restored = json<Task>(['reopen', first.id]);
  expect(restored.path).toBe(first.path);
  expect(readFileSync(restored.checkpoint_path!, 'utf8')).toBe('Keep this');
});

test('export carries reservations for tasks no longer in the collection project', () => {
  const work = join(root, 'work');
  json(['init', '--work-root', work]);
  json(['quest', 'Legacy', '--prefix', 'LG']);
  const gone = capture('Deleted task', ['--project', 'legacy']);
  rmSync(gone.path);
  json(['project', 'export', 'legacy']);
  json(['project', 'export', 'legacy']);
  const moved = join(root, 'portable');
  renameSync(join(work, 'projects/legacy'), moved);
  json(['project', 'register', moved]);
  expect(capture('No ID reuse', ['--project', 'legacy']).id).toBe('T-LG00002');
});


test('copies with a shared project ID require directory scope for exact lookup', () => {
  const registered = join(root, 'registered');
  json(['quest', 'Shared', '--prefix', 'SH', '--project-dir', registered]);
  const repo = join(root, 'repo'), checkout = join(repo, 'planning');
  mkdirSync(join(repo, '.jj'), { recursive: true });
  cpSync(registered, checkout, { recursive: true });
  put(join(repo, '.shortbow.json'), JSON.stringify({ version: 2, project: 'shared', path: 'planning' }));
  const task = capture('Only in this checkout', [], repo);
  expect(task.path).toStartWith(checkout);
  const ambiguous = run(['nock', task.id, '--project', 'shared', '--json'], repo);
  expect(ambiguous.code).toBe(3);
  expect(ambiguous.stderr).toContain('Ambiguous project');
  expect(json<Task>(['nock', task.id, '--project-dir', checkout], repo).path).toBe(task.path);
});

test('a portable archive journal can be retried after relocating the project', () => {
  const original = join(root, 'portable');
  json(['quest', 'Portable', '--prefix', 'PO', '--project-dir', original]);
  const task = capture('Recover this move', ['--project', 'portable']);
  const app = new Shortbow(original, 'portable', 'portable');
  expect(() => app.complete(task.id, true, task.hash, { project: 'portable' }, boundary => {
    if (boundary === 'journal-saved') throw new Error('interrupted');
  })).toThrow('interrupted');
  const journal = join('.shortbow', 'routes', `${task.id}.json`);
  const persisted = readFileSync(join(original, journal), 'utf8');
  expect(persisted).toContain('tasks/');
  expect(persisted).not.toContain(original);
  const moved = join(root, 'relocated');
  renameSync(original, moved);
  json(['project', 'register', moved, '--replace']);
  const recovered = json<Task>(['done', task.id, '--if-match', task.hash]);
  expect(recovered.path).toBe(join(moved, 'archive', basename(task.path)));
  expect(existsSync(join(moved, journal))).toBe(false);
});

test('route between independent directories fails before publication', () => {
  const source = join(root, 'source'), dest = join(root, 'dest');
  json(['quest', 'Source', '--prefix', 'SO', '--project-dir', source]);
  json(['quest', 'Destination', '--prefix', 'DS', '--project-dir', dest]);
  const task = capture('Do not move me without recovery', ['--project', 'source']);
  const result = run(['route', task.id, '--project', 'destination', '--if-match', task.hash, '--json']);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(existsSync(task.path)).toBe(true);
  expect(existsSync(join(source, '.shortbow/routes'))).toBe(false);
  expect(existsSync(join(dest, '.shortbow/routes'))).toBe(false);
});
