import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { adoptText, captured, completionText, decodeText, identity, mentionsExactIdentity, parseNote, updateText } from './notes.ts';
import { checkHash, create, ensure, fail, freshId, guardedReplace, hash, readOwned, safePath } from './storage.ts';

import { guardPendingRoute, journalPath, preflightSupport, supportContainer, resumeRoute, startRoute, type RouteHook } from './route.ts';

export interface Scope { general?: boolean; project?: string }
export interface Task { id: string | null; done: boolean; project: string | null; path: string; hash: string; content: string; project_path: string | null; checkpoint_path: string | null; artifacts: string[] }
export const validProject = (p: string) => /^[a-z0-9][a-z0-9_-]*$/.test(p);
export function configPath() { return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'shortbow/config.json'); }
function loadConfig(bytes: Buffer = readFileSync(configPath())): Record<string, unknown> {
  const value = JSON.parse(bytes.toString());
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid configuration');
  return value;
}
export function configShow() {
  const config = loadConfig();
  if (typeof config.work_root !== 'string' || !isAbsolute(config.work_root)) fail('Configuration requires absolute work_root');
  return { path: configPath(), work_root: config.work_root };
}
// Internal fault injection after reading a mutation snapshot; never exposed by CLI.
export type SnapshotHook = () => void;
export function configSet(root: string, hook?: SnapshotHook) {
  if (!isAbsolute(root)) fail('--work-root must be absolute', 2);
  const path = configPath();
  const snapshot = existsSync(path) ? readOwned(dirname(path), path) : null;
  const config = snapshot === null ? {} : loadConfig(snapshot);
  hook?.();
  const bytes = JSON.stringify({ ...config, work_root: root }, null, 2) + '\n';
  if (snapshot !== null) guardedReplace(dirname(path), path, bytes, hash(snapshot));
  else create(dirname(path), path, bytes);
  return configShow();
}
function gitRoot(): string | null {
  const result = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], { stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) return null;
  const output = decodeText(result.stdout);
  if (!output.endsWith('\n')) fail('Invalid Git root output');
  const root = output.slice(0, -1);
  if (!isAbsolute(root) || root.includes('\0')) fail('Invalid Git root output');
  return root;
}
// Presence is about the directory entry, including links with missing targets.
function entryExists(path: string) {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
function markerSnapshot(root: string) {
  const path = safePath(root, join(root, '.shortbow.json'));
  if (!existsSync(path)) return null;
  const bytes = readOwned(root, path);
  const value = JSON.parse(bytes.toString());
  if (!value || value.version !== 1 || typeof value.project !== 'string' || !validProject(value.project)) fail('Invalid repository marker');
  return { value: value as Record<string, unknown>, hash: hash(bytes) };
}
function marker(root: string) { return markerSnapshot(root)?.value ?? null; }
export class Shortbow {
  constructor(public root = configShow().work_root) {}
  destination(scope: Scope, repoDefault = true): string | null {
    if (scope.general && scope.project !== undefined) fail('Conflicting destination', 2);
    if (scope.project !== undefined) { if (!validProject(scope.project)) fail('Invalid project ID', 2); return scope.project; }
    if (scope.general) return null;
    if (!repoDefault) return null;
    const root = gitRoot();
    return root ? (marker(root)?.project as string | undefined) ?? null : null;
  }
  // An existing physical alias is not the requested logical directory. Check
  // exact entries only when the requested path resolves, allowing distinct
  // physical spellings on case-sensitive storage and ordinary missing paths.
  private ownedDirectory(path: string) {
    path = safePath(this.root, path);
    let parent = resolve(this.root);
    for (const name of relative(parent, path).split(sep).filter(Boolean)) {
      const child = join(parent, name);
      if (!entryExists(child)) break;
      if (!readdirSync(parent).includes(name)) fail(`Directory spelling collision: ${child}`, 3);
      parent = child;
    }
    return path;
  }
  folder(project: string | null) { return this.ownedDirectory(project === null ? join(this.root, 'unassigned') : join(this.root, 'projects', project, 'tasks')); }
  private preflightBrief(project: string | null) {
    if (project === null) return;
    this.folder(project);
    const path = safePath(this.root, join(this.root, 'projects', project, 'PROJECT.md'));
    try {
      if (!lstatSync(path).isFile()) fail(`Project brief collision: ${path}`, 3);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  prepare(project: string | null) {
    this.preflightBrief(project);
    const folder = this.folder(project); ensure(this.root, folder);
    if (project !== null) {
      const path = join(this.root, 'projects', project, 'PROJECT.md');
      if (!existsSync(path)) create(this.root, path, `# ${project}\n`);
    }
    return folder;
  }
  capture(text: string, scope: Scope) {
    if (!text.trim()) fail('Capture text is required', 2);
    let project: string | null = null, warning: string | null = null;
    try { project = this.destination(scope); } catch (e) { warning = `Saved in General: ${(e as Error).message}`; }
    const id = freshId();
    const path = join(this.prepare(project), `${id}.md`);
    create(this.root, path, captured(text, id));
    return { ...this.readTask(path, project)!, warning };
  }
  readTask(path: string, project: string | null): Task | null {
    this.folder(project);
    const bytes = readOwned(this.root, path), content = decodeText(bytes);
    const info = identity(parseNote(content), true);
    if (!info) return null;
    let checkpoint_path: string | null = null;
    const artifacts: string[] = [];
    if (info.id) {
      const support = join(dirname(path), info.id);
      try {
        this.ownedDirectory(support);
        if (supportContainer(this.root, support)) for (const name of readdirSync(support).sort()) {
          const file = join(support, name);
          // Classify without following links; optional unsafe entries do not hide
          // the definition. supportPath still rejects writes through any link.
          if (!lstatSync(file).isFile()) { console.error(`${file}: Skipping non-regular support entry`); continue; }
          safePath(this.root, file);
          if (name === 'resume.md') checkpoint_path = file;
          else artifacts.push(file);
        }
      } catch (error) { checkpoint_path = null; artifacts.length = 0; console.error(`${support}: Unavailable support: ${(error as Error).message}`); }
    }
    return { ...info, project, path, hash: hash(bytes), content, project_path: project === null ? null : join(this.root, 'projects', project, 'PROJECT.md'), checkpoint_path, artifacts };
  }
  listProject(project: string | null, excludedPath?: string, targetId?: string) {
    const folder = this.folder(project);
    if (!existsSync(folder)) return [];
    const results: Task[] = [];
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (!entry.name.endsWith('.md') || join(folder, entry.name) === excludedPath) continue;
      const path = join(folder, entry.name);
      if (!entry.isFile()) { console.error(`${path}: Skipping non-regular note entry`); continue; }
      try {
        const task = this.readTask(path, project); if (task) results.push(task);
      } catch (error) {
        const diagnostic = `${path}: ${(error as Error).message}`;
        // Discovery is read-only and per-entry. A malformed candidate must still
        // block operations on its identity (including a valid duplicate elsewhere).
        if (targetId) {
          const raw = readOwned(this.root, path).toString();
          if (mentionsExactIdentity(raw, targetId)) fail(diagnostic);
        }
        console.error(diagnostic);
      }
    }
    return results;
  }
  list(scope: Scope) { return this.listProject(this.destination(scope)); }
  projects() {
    const path = safePath(this.root, join(this.root, 'projects'));
    if (!existsSync(path)) return [];
    return readdirSync(path, { withFileTypes: true }).filter(entry => {
      const project = join(path, entry.name);
      if (!validProject(entry.name)) { console.error(`${project}: Skipping noncanonical project entry`); return false; }
      if (!entry.isDirectory()) { console.error(`${project}: Skipping non-directory project entry`); return false; }
      safePath(this.root, project);
      try { this.folder(entry.name); }
      catch (error) { console.error(`${project}: Skipping unsafe project entry: ${(error as Error).message}`); return false; }
      return true;
    }).map(entry => entry.name);
  }
  find(id: string, scope: Scope = {}): Task {
    if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
    const projects = scope.general || scope.project !== undefined ? [this.destination(scope, false)] : [null, ...this.projects()];
    const tasks = projects.flatMap(project => this.listProject(project, undefined, id)).filter(task => task.id === id);
    if (tasks.length > 1) fail(`Duplicate task ID: ${tasks.map(t => t.path).join(', ')}`, 3);
    if (!tasks.length) fail('Task not found');
    return tasks[0]!;
  }
  adopt(path: string, expected: string | undefined) {
    if (!expected) fail('--if-match is required', 2);
    path = resolve(path);
    safePath(this.root, path);
    let project: string | null;
    if (dirname(path) === this.folder(null)) project = null;
    else {
      const candidates = this.projects().filter(p => dirname(path) === this.folder(p));
      if (candidates.length !== 1) fail('Adoption requires an immediate destination definition');
      project = candidates[0]!;
    }
    if (!basename(path).endsWith('.md')) fail('Adoption requires Markdown');
    const bytes = readOwned(this.root, path); checkHash(bytes, expected, true);
    const note = parseNote(decodeText(bytes));
    const storedId = note.metadata.id;
    if (storedId !== undefined) {
      if (typeof storedId !== 'string' || !/^T-[A-Za-z0-9_-]+$/.test(storedId)) fail('Invalid identity');
      guardPendingRoute(this.root, storedId);
    }
    const next = adoptText(note);
    const id = identity(parseNote(next))!.id;
    const duplicates = [null, ...this.projects()].flatMap(p => this.listProject(p, path, id!)).filter(t => t.id === id);
    if (duplicates.length) fail('Duplicate task ID', 3);
    guardedReplace(this.root, path, next, hash(bytes));
    return this.readTask(path, project)!;
  }
  update(id: string, brief: string, expected: string | undefined, scope: Scope = {}) {
    if (!expected) fail('--if-match is required', 2);
    guardPendingRoute(this.root, id);
    const task = this.find(id, scope), bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected, true);
    const next = updateText(parseNote(decodeText(bytes)), brief);
    guardedReplace(this.root, task.path, next, hash(bytes));
    return this.readTask(task.path, task.project)!;
  }
  complete(id: string, done: boolean, expected: string | undefined, scope: Scope = {}) {
    guardPendingRoute(this.root, id);
    const task = this.find(id, scope), bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected);
    const next = completionText(parseNote(decodeText(bytes)), done);
    guardedReplace(this.root, task.path, next, hash(bytes));
    return this.readTask(task.path, task.project)!;
  }
  supportPath(task: Task, name: string) {
    if (!name || name === '.' || name === '..' || /[/\\\\\x00-\x1f]/.test(name) || isAbsolute(name)) fail('Use a safe single filename', 2);
    const support = this.ownedDirectory(join(dirname(task.path), task.id!));
    supportContainer(this.root, support);
    return safePath(this.root, join(support, name));
  }
  checkpoint(id: string, bytes: Uint8Array, expected: string | undefined, scope: Scope = {}) {
    guardPendingRoute(this.root, id);
    const task = this.find(id, scope), path = this.supportPath(task, 'resume.md');
    if (existsSync(path)) { const old = readOwned(this.root, path); checkHash(old, expected, true); guardedReplace(this.root, path, bytes, hash(old)); }
    else { if (expected) fail('Checkpoint no longer exists', 3); create(this.root, path, bytes); }
    return { path, hash: hash(bytes) };
  }
  artifactList(id: string, scope: Scope = {}) {
    const task = this.find(id, scope);
    return task.artifacts.map(path => ({ name: basename(path), path, hash: hash(readOwned(this.root, path)) }));
  }
  artifactWrite(id: string, name: string, bytes: Uint8Array, replace: boolean, expected: string | undefined, scope: Scope = {}) {
    if (name.toLowerCase() === 'resume.md') fail('resume.md is reserved for checkpoint commands', 2);
    guardPendingRoute(this.root, id);
    const task = this.find(id, scope), path = this.supportPath(task, name);
    if (replace) {
      if (!expected) fail('--if-match is required', 2);
      if (!existsSync(path)) fail('Artifact does not exist', 3);
      const old = readOwned(this.root, path); checkHash(old, expected, true); guardedReplace(this.root, path, bytes, hash(old));
    } else create(this.root, path, bytes);
    return { path, hash: hash(bytes) };
  }
  route(id: string, scope: Scope, expected: string | undefined, hook?: RouteHook) {
    if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
    if (!scope.general && scope.project === undefined) fail('Route requires an explicit destination', 2);
    if (!expected) fail('--if-match is required', 2);
    const project = this.destination(scope, false);
    this.preflightBrief(project);
    this.ownedDirectory(join(this.folder(project), id));
    // A retry can move support before the primary definition is discoverable.
    // Guard both journal endpoints before handing control to route recovery;
    // resumeRoute still performs its full journal, digest and stale checks.
    const pending = journalPath(this.root, id);
    if (existsSync(pending)) {
      const journal = JSON.parse(readOwned(this.root, pending).toString());
      if (Array.isArray(journal?.moves)) for (const move of journal.moves) {
        for (const endpoint of [move?.from, move?.to]) if (typeof endpoint === 'string') {
          this.ownedDirectory(dirname(endpoint));
          this.ownedDirectory(join(dirname(endpoint), id));
        }
      }
    }
    const resumed = resumeRoute(this.root, id, project, expected, hook);
    if (resumed) return this.readTask(resumed, project)!;
    const task = this.find(id);
    const to = join(this.folder(project), basename(task.path));
    this.ownedDirectory(join(dirname(task.path), id));
    // Collision checks happen before project creation or journal publication.
    if (task.path !== to && (entryExists(to) || entryExists(join(dirname(to), id)))) fail('Route destination collision', 3);
    checkHash(readOwned(this.root, task.path), expected, true);
    preflightSupport(this.root, id, task.path, to);
    this.prepare(project);
    const path = startRoute(this.root, id, task.path, to, project, expected, hook);
    return this.readTask(path, project)!;
  }
  link(project: string, replace: boolean, hook?: SnapshotHook) {
    if (!validProject(project)) fail('Invalid project ID', 2);
    const root = gitRoot(); if (!root) fail('Not in a Git checkout');
    const snapshot = markerSnapshot(root), old = snapshot?.value, path = join(root, '.shortbow.json');
    hook?.();
    if (old && old.project !== project && !replace) fail('Conflicting project binding; use --replace', 3);
    this.prepare(project);
    const bytes = JSON.stringify({ ...old, version: 1, project }, null, 2) + '\n';
    if (snapshot) guardedReplace(root, path, bytes, snapshot.hash);
    else create(root, path, bytes);
    return { project, path, hash: hash(bytes) };
  }
}
