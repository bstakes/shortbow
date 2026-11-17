import { existsSync, lstatSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { adoptText, captured, completionText, decodeText, identity, mentionsExactIdentity, parseNote, updateText } from './notes.ts';
import { checkHash, create, ensure, fail, guardedReplace, hash, readOwned, safePath } from './storage.ts';
import { claimProjectPrefix, reserveTaskId } from './task-ids.ts';
import { projectBrief, projectPrefixText, readProjectPrefix, validPrefix } from './project.ts';

import { guardPendingRoute, pendingRoute, preflightSupport, supportContainer, resumeRoute, startRoute, type RouteHook } from './route.ts';

export interface Scope { general?: boolean; unassigned?: boolean; project?: string }
export interface Task { id: string | null; done: boolean; project: string | null; path: string; hash: string; content: string; project_path: string | null; checkpoint_path: string | null; artifacts: string[] }
export const validProject = (p: string) => /^[a-z0-9][a-z0-9_-]*$/.test(p);
export function configPath() { return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'shortbow/config.json'); }
function loadConfig(bytes?: Buffer): Record<string, unknown> {
  if (bytes === undefined) {
    try { bytes = readFileSync(configPath()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(`No Shortbow configuration found at ${configPath()}. Run "shortbow init" or "shortbow init --work-root <absolute-path>" to create it.`);
      throw error;
    }
  }
  const value = JSON.parse(bytes.toString());
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Invalid configuration');
  return value;
}
export function configShow() {
  const config = loadConfig();
  if (typeof config.work_root !== 'string' || !isAbsolute(config.work_root)) fail('Configuration requires absolute work_root');
  if (config.default_project !== undefined && (typeof config.default_project !== 'string' || !validProject(config.default_project))) fail('Configuration requires a valid default_project');
  return { path: configPath(), work_root: config.work_root, default_project: (config.default_project as string | undefined) ?? null };
}
export function configInit(root = join(homedir(), 'shortbow')) {
  if (!isAbsolute(root)) fail('--work-root must be absolute', 2);
  const path = configPath();
  if (entryExists(path)) fail(`Configuration already exists at ${path}. Use "shortbow config set --work-root <absolute-path>" to change it.`, 3);
  create(dirname(path), path, JSON.stringify({ work_root: root }, null, 2) + '\n');
  return configShow();
}
// Internal fault injection after reading a mutation snapshot; never exposed by CLI.
export type SnapshotHook = () => void;
export function configSet(root?: string, hook?: SnapshotHook, defaultProject?: string) {
  if (root !== undefined && !isAbsolute(root)) fail('--work-root must be absolute', 2);
  if (root === undefined && defaultProject === undefined) fail('Supply --work-root or --default-project', 2);
  const path = configPath();
  const snapshot = existsSync(path) ? readOwned(dirname(path), path) : null;
  const config = snapshot === null ? {} : loadConfig(snapshot);
  const workRoot = root ?? config.work_root;
  if (typeof workRoot !== 'string' || !isAbsolute(workRoot)) fail('Configuration requires absolute work_root; run shortbow init');
  const selectedDefault = defaultProject ?? config.default_project;
  if (selectedDefault !== undefined && (typeof selectedDefault !== 'string' || !validProject(selectedDefault))) fail('Configuration requires a valid default_project');
  if (defaultProject !== undefined) new Shortbow(workRoot).projectPrefix(defaultProject);
  hook?.();
  const bytes = JSON.stringify({ ...config, work_root: workRoot, ...(defaultProject === undefined ? {} : { default_project: defaultProject }) }, null, 2) + '\n';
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
  constructor(public root = configShow().work_root, private readonly defaultProject?: string) {}
  private configuredDefault() {
    let project = this.defaultProject;
    if (project === undefined) {
      const config = configShow();
      if (resolve(config.work_root) === resolve(this.root)) project = config.default_project ?? undefined;
    }
    if (project === undefined) fail('No default project configured. Create a project with quest --prefix, then run shortbow config set --default-project <id>');
    this.projectPrefix(project);
    return project;
  }
  destination(scope: Scope, repoDefault = true): string {
    if (scope.general || scope.unassigned) fail('Unassigned is legacy storage, not a destination; use --project', 2);
    if (scope.project !== undefined) { if (!validProject(scope.project)) fail('Invalid project ID', 2); return scope.project; }
    if (!repoDefault) fail('An explicit --project is required', 2);
    const root = gitRoot();
    return (root ? marker(root)?.project as string | undefined : undefined) ?? this.configuredDefault();
  }
  private readScope(scope: Scope): string | null {
    if ((scope.general || scope.unassigned) && scope.project !== undefined) fail('Conflicting destination', 2);
    return scope.general || scope.unassigned ? null : this.destination(scope);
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
  folder(project: string | null, archived = false) { return this.ownedDirectory(project === null ? join(this.root, 'unassigned') : join(this.root, 'projects', project, archived ? 'archive' : 'tasks')); }
  private preflightBrief(project: string | null) {
    if (project === null) return;
    this.folder(project);
    const path = safePath(this.root, join(this.root, 'projects', project, 'PROJECT.md'));
    try {
      if (!lstatSync(path).isFile()) fail(`Project brief collision: ${path}`, 3);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  projectPrefix(project: string): string {
    if (!validProject(project)) fail('Invalid project ID', 2);
    this.preflightBrief(project);
    const path = join(this.root, 'projects', project, 'PROJECT.md');
    if (!entryExists(path)) fail(`Unknown project ${project}; create it with quest --prefix <PREFIX>`);
    const prefix = readProjectPrefix(decodeText(readOwned(this.root, path)), project);
    if (prefix === null) fail(`Project ${project} requires a prefix; run quest ${project} --project ${project} --prefix <PREFIX>`);
    return prefix;
  }
  prepare(project: string | null) {
    this.preflightBrief(project);
    if (project !== null) this.projectPrefix(project);
    const folder = this.folder(project); ensure(this.root, folder);
    return folder;
  }
  private questIdentity(name: string, requestedProject?: string) {
    const title = name.trim();
    if (!title || /[\x00-\x1f\x7f]/.test(name)) fail('Use a nonempty, single-line project name', 2);
    const slug = validProject(title) ? title : title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
    const project = requestedProject ?? slug;
    if (!validProject(project)) fail('Invalid project ID; use --project <id> to choose a canonical ID', 2);
    return { title, project };
  }
  prefixForQuest(name: string, requestedProject?: string) {
    const { project } = this.questIdentity(name, requestedProject);
    this.preflightBrief(project);
    const path = join(this.root, 'projects', project, 'PROJECT.md');
    return entryExists(path) ? readProjectPrefix(decodeText(readOwned(this.root, path)), project) : null;
  }
  quest(name: string, requestedProject?: string, link = false, requestedPrefix?: string) {
    const { title, project } = this.questIdentity(name, requestedProject);
    const publishLink = link ? this.planLink(project, false) : undefined;
    this.preflightBrief(project);
    const folder = this.folder(project), archive = this.folder(project, true), path = join(dirname(folder), 'PROJECT.md');
    supportContainer(this.root, archive);
    const created = !entryExists(path);
    const snapshot = created ? null : readOwned(this.root, path);
    const storedPrefix = snapshot === null ? null : readProjectPrefix(decodeText(snapshot), project);
    const prefix = requestedPrefix ?? storedPrefix;
    if (!prefix) fail('Project prefix is required; pass --prefix <PREFIX>', 2);
    if (!validPrefix(prefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
    const bytes = Buffer.from(snapshot === null ? projectBrief(title, project, prefix) : projectPrefixText(decodeText(snapshot), project, prefix));
    for (const other of this.projects()) {
      if (other === project) continue;
      const brief = safePath(this.root, join(this.root, 'projects', other, 'PROJECT.md'));
      if (existsSync(brief) && readProjectPrefix(decodeText(readOwned(this.root, brief)), other) === prefix) fail(`Project prefix ${prefix} already belongs to ${other}`, 3);
    }
    claimProjectPrefix(this.root, prefix, project);
    ensure(this.root, folder);
    ensure(this.root, archive);
    if (created) create(this.root, path, bytes);
    else if (!bytes.equals(snapshot!)) guardedReplace(this.root, path, bytes, hash(snapshot!));
    const binding = publishLink?.();
    return { name: title, project, prefix, path, tasks_path: folder, archive_path: archive, hash: hash(bytes), created, ...(binding ? { link_path: binding.path } : {}) };
  }
  healer(scope: Scope = {}, allProjects = false) {
    if (scope.general || scope.unassigned) fail('Healer operates on projects, not legacy unassigned storage', 2);
    if (allProjects && scope.project !== undefined) fail('--all-projects conflicts with --project', 2);
    if (scope.project !== undefined && !validProject(scope.project)) fail('Invalid project ID', 2);
    const projectsPath = this.ownedDirectory(join(this.root, 'projects'));
    const names = supportContainer(this.root, projectsPath) ? readdirSync(projectsPath).sort() : [];
    // Inspect all briefs before repairs so duplicate prefixes cannot be hidden by scope.
    const reports = names.map(project => {
      const report = { project, path: join(projectsPath, project), created: [] as string[], issues: [] as string[] };
      let prefix: string | undefined;
      try {
        if (!validProject(project)) fail('Noncanonical project ID; choose a lowercase ID manually');
        supportContainer(this.root, this.ownedDirectory(report.path)) || fail('Missing project directory');
        const brief = this.ownedDirectory(join(report.path, 'PROJECT.md'));
        if (!entryExists(brief)) fail(`Missing project brief: ${brief}; restore it or use quest --prefix <PREFIX>`);
        if (!lstatSync(brief).isFile()) fail(`Project brief collision: ${brief}`, 3);
        const storedPrefix = readProjectPrefix(decodeText(readOwned(this.root, brief)), project);
        if (storedPrefix === null) fail(`Project ${project} requires a prefix; run quest ${project} --project ${project} --prefix <PREFIX>`);
        prefix = storedPrefix;
        const claim = safePath(this.root, join(this.root, '.shortbow', 'prefixes', prefix));
        if (entryExists(claim) && decodeText(readOwned(this.root, claim)) !== project) fail(`Project prefix ${prefix} is claimed by another project`);
      } catch (error) { report.issues.push(error instanceof Error ? error.message : String(error)); }
      return { report, prefix };
    });
    const owners = new Map<string, string[]>();
    for (const { report, prefix } of reports) if (prefix) owners.set(prefix, [...(owners.get(prefix) ?? []), report.project]);
    for (const { report, prefix } of reports) {
      if (prefix && owners.get(prefix)!.length > 1) report.issues.push(`Duplicate prefix ${prefix}: ${owners.get(prefix)!.join(', ')}`);
    }
    const selected = scope.project === undefined ? reports : reports.filter(({ report }) => report.project === scope.project);
    if (scope.project !== undefined && selected.length === 0) {
      return [{ project: scope.project, path: join(projectsPath, scope.project), created: [] as string[], issues: [`Unknown project ${scope.project}; create it with quest --prefix <PREFIX>`] }];
    }
    for (const { report } of selected) {
      if (report.issues.length) continue;
      try {
        const folders = [this.folder(report.project), this.folder(report.project, true)];
        // Preflight both destinations before creating either one. Never replace a collision.
        const missing = folders.filter(path => !supportContainer(this.root, path));
        for (const path of missing) { ensure(this.root, path); report.created.push(path); }
      } catch (error) { report.issues.push(error instanceof Error ? error.message : String(error)); }
    }
    return selected.map(({ report }) => report);
  }
  capture(text: string, scope: Scope & { filename?: string }) {
    if (!text.trim()) fail('Capture text is required', 2);
    if (scope.general || scope.unassigned) fail('Cannot capture into legacy unassigned storage; use --project', 2);
    let filename = scope.filename;
    if (filename !== undefined) {
      if (!filename.trim() || filename.startsWith('.') || /[/\\\x00-\x1f\x7f]/.test(filename) || (extname(filename) !== '' && extname(filename) !== '.md')) {
        fail('Task filename must be a single visible name with an optional .md extension', 2);
      }
      if (!filename.endsWith('.md')) filename += '.md';
    }
    let project: string, warning: string | null = null;
    try { project = this.destination(scope); }
    catch (e) { project = this.configuredDefault(); warning = `Saved in default project ${project}: ${(e as Error).message}`; }
    const folder = this.prepare(project);
    if (filename !== undefined && entryExists(join(folder, filename))) fail(`Destination already exists: ${join(folder, filename)}`, 3);
    const id = this.allocateTaskId(project);
    const path = join(folder, filename ?? `${id}.md`);
    create(this.root, path, captured(text, id));
    return { ...this.readTask(path, project)!, warning };
  }
  private allocateTaskId(project: string | null) {
    if (project === null) fail('Move this unassigned note into a project before adoption; a project prefix is required');
    const prefix = this.projectPrefix(project);
    claimProjectPrefix(this.root, prefix, project);
    const projects = [null, ...this.projects()];
    const ids = projects.flatMap(project => {
      const folders = project === null ? [this.folder(project)] : [this.folder(project), this.folder(project, true)];
      // Archived definitions and orphan support still own their namespace.
      const names = folders.flatMap(folder => existsSync(folder) ? readdirSync(folder).map(name => name.replace(/\.md$/, '')) : []);
      return [...names, ...this.identityTasks(project).flatMap(task => task.id === null ? [] : [task.id])];
    });
    const id = reserveTaskId(this.root, prefix, ids);
    // Discovery skips malformed notes, but they must not silently donate an ID.
    for (const project of projects) this.identityTasks(project, undefined, id);
    return id;
  }
  readTask(path: string, project: string | null): Task | null {
    this.ownedDirectory(dirname(path));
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
  listProject(project: string | null, excludedPath?: string, targetId?: string, archived = false) {
    const folder = this.folder(project, archived);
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
  private identityTasks(project: string | null, excludedPath?: string, targetId?: string) {
    return [false, ...(project === null ? [] : [true])].flatMap(archived => this.listProject(project, excludedPath, targetId, archived));
  }
  list(scope: Scope, allProjects = false, all = false) {
    if (allProjects && (scope.general || scope.unassigned || scope.project !== undefined)) fail('--all-projects conflicts with --unassigned, --general and --project', 2);
    const projects = allProjects ? [null, ...this.projects().sort()] : [this.readScope(scope)];
    return projects.flatMap(project => all ? this.identityTasks(project) : this.listProject(project).filter(task => !task.done));
  }
  projects() {
    const path = safePath(this.root, join(this.root, 'projects'));
    if (!existsSync(path)) return [];
    return readdirSync(path, { withFileTypes: true }).filter(entry => {
      const project = join(path, entry.name);
      if (!validProject(entry.name)) { console.error(`${project}: Skipping noncanonical project entry`); return false; }
      if (!entry.isDirectory()) { console.error(`${project}: Skipping non-directory project entry`); return false; }
      safePath(this.root, project);
      try { this.folder(entry.name); this.folder(entry.name, true); }
      catch (error) { console.error(`${project}: Skipping unsafe project entry: ${(error as Error).message}`); return false; }
      return true;
    }).map(entry => entry.name);
  }
  find(id: string, scope: Scope = {}): Task {
    if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
    const projects = scope.general || scope.unassigned || scope.project !== undefined ? [this.readScope(scope)] : [null, ...this.projects()];
    const tasks = projects.flatMap(project => this.identityTasks(project, undefined, id)).filter(task => task.id === id);
    if (tasks.length > 1) fail(`Duplicate task ID: ${tasks.map(t => t.path).join(', ')}`, 3);
    if (!tasks.length) fail('Task not found');
    return tasks[0]!;
  }
  load(id: string, scope: Scope = {}) {
    const task = this.find(id, scope);
    const context = (path: string | null): string | null => {
      if (path === null) return null;
      try {
        if (!lstatSync(path).isFile()) fail('Context is not a regular file');
        return decodeText(readOwned(this.root, path));
      }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`${path}: Unavailable context: ${(error as Error).message}`);
        return null;
      }
    };
    return { ...task, project_content: context(task.project_path), checkpoint_content: context(task.checkpoint_path) };
  }
  adopt(path: string, expected: string | undefined) {
    if (!expected) fail('--if-match is required', 2);
    path = resolve(path);
    safePath(this.root, path);
    let project: string | null;
    if (dirname(path) === this.folder(null)) project = null;
    else {
      const candidates = this.projects().filter(p => [this.folder(p), this.folder(p, true)].includes(dirname(path)));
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
    const next = adoptText(note, () => this.allocateTaskId(project));
    const id = identity(parseNote(next))!.id;
    const duplicates = [null, ...this.projects()].flatMap(p => this.identityTasks(p, path, id!)).filter(t => t.id === id);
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
  private pendingMove(id: string) {
    const journal = pendingRoute(this.root, id);
    if (journal) for (const move of journal.moves) for (const endpoint of [move.from, move.to]) {
      this.ownedDirectory(dirname(endpoint));
      this.ownedDirectory(join(dirname(endpoint), id));
    }
    return journal;
  }
  private preflightMove(task: Task, to: string) {
    this.ownedDirectory(dirname(to));
    if (entryExists(to)) fail(`Move destination collision: ${to}`, 3);
    if (task.id !== null) {
      this.ownedDirectory(join(dirname(task.path), task.id));
      this.ownedDirectory(join(dirname(to), task.id));
      preflightSupport(this.root, task.id, task.path, to);
    }
  }
  private relocateCompletion(task: Task, done: boolean, next: string, hook?: RouteHook) {
    const to = task.project === null ? task.path : join(this.folder(task.project, done), basename(task.path));
    if (task.path === to) {
      guardedReplace(this.root, task.path, next, task.hash);
      return this.readTask(task.path, task.project)!;
    }
    this.preflightMove(task, to);
    const path = startRoute(this.root, task.id!, task.path, to, task.project, task.hash, hook, { operation: done ? 'archive' : 'reopen', content: next });
    return this.readTask(path, task.project)!;
  }
  complete(id: string, done: boolean, expected: string | undefined, scope: Scope = {}, hook?: RouteHook) {
    const operation = done ? 'archive' : 'reopen';
    const pending = this.pendingMove(id);
    if (pending && pending.operation !== operation) guardPendingRoute(this.root, id);
    const task = this.find(id, scope);
    const resumed = resumeRoute(this.root, id, task.project, expected, hook, operation);
    if (resumed) return this.readTask(resumed, task.project)!;
    const bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected);
    const next = completionText(parseNote(decodeText(bytes)), done);
    return this.relocateCompletion({ ...task, hash: hash(bytes) }, done, next, hook);
  }
  archive(scope: Scope = {}, allProjects = false, hook?: RouteHook) {
    if (scope.general || scope.unassigned) fail('Archive requires a project, not legacy unassigned storage', 2);
    if (allProjects && scope.project !== undefined) fail('--all-projects conflicts with --project', 2);
    const projects = allProjects ? this.projects().sort() : [this.destination(scope)];
    const results: Task[] = [];
    // A definition may already be archived while its interruption journal remains.
    const journals = safePath(this.root, join(this.root, '.shortbow/routes'));
    if (existsSync(journals)) for (const name of readdirSync(journals).sort()) {
      if (!/^T-[A-Za-z0-9_-]+\.json$/.test(name)) continue;
      const id = name.slice(0, -5), journal = pendingRoute(this.root, id);
      if (journal?.operation !== 'archive' || journal.project === null || !projects.includes(journal.project)) continue;
      this.pendingMove(id);
      const task = this.find(id);
      const path = resumeRoute(this.root, id, task.project, undefined, hook, 'archive')!;
      results.push(this.readTask(path, task.project)!);
    }
    for (const project of projects) for (const task of this.listProject(project)) {
      if (!task.done) continue;
      if (task.id !== null) {
        guardPendingRoute(this.root, task.id);
        const found = this.find(task.id);
        if (found.path !== task.path) fail(`Ambiguous archive identity: ${task.path}`, 3);
        results.push(this.relocateCompletion(task, true, task.content, hook));
      } else {
        const to = join(this.folder(project, true), basename(task.path));
        this.preflightMove(task, to);
        ensure(this.root, dirname(to));
        checkHash(readOwned(this.root, task.path), task.hash, true);
        safePath(this.root, to);
        if (entryExists(to)) fail(`Move destination collision: ${to}`, 3);
        renameSync(task.path, to);
        results.push(this.readTask(to, project)!);
      }
    }
    return results;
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
    if (scope.project === undefined && !scope.general && !scope.unassigned) fail('Route requires an explicit --project destination', 2);
    if (!expected) fail('--if-match is required', 2);
    const project = this.destination(scope, false);
    this.preflightBrief(project);
    this.projectPrefix(project);
    this.ownedDirectory(join(this.folder(project), id));
    // A retry can move support before the primary definition is discoverable.
    // Guard both journal endpoints before handing control to route recovery;
    // resumeRoute still performs its full journal, digest and stale checks.
    this.pendingMove(id);
    const task = this.find(id);
    const resumed = resumeRoute(this.root, id, project, expected, hook);
    if (resumed) return this.readTask(resumed, project)!;
    const archived = task.project !== null && dirname(task.path) === this.folder(task.project, true);
    const to = join(this.folder(project, archived), basename(task.path));
    this.ownedDirectory(join(dirname(task.path), id));
    // Collision checks happen before directory preparation or journal publication.
    if (task.path !== to && (entryExists(to) || entryExists(join(dirname(to), id)))) fail('Route destination collision', 3);
    checkHash(readOwned(this.root, task.path), expected, true);
    preflightSupport(this.root, id, task.path, to);
    this.prepare(project);
    const path = startRoute(this.root, id, task.path, to, project, expected, hook);
    return this.readTask(path, project)!;
  }
  private planLink(project: string, replace: boolean) {
    if (!validProject(project)) fail('Invalid project ID', 2);
    const root = gitRoot(); if (!root) fail('Not in a Git checkout');
    const snapshot = markerSnapshot(root), old = snapshot?.value, path = join(root, '.shortbow.json');
    if (old && old.project !== project && !replace) fail('Conflicting project binding; use project link <project> --replace', 3);
    return () => {
      this.prepare(project);
      const bytes = JSON.stringify({ ...old, version: 1, project }, null, 2) + '\n';
      if (snapshot) guardedReplace(root, path, bytes, snapshot.hash);
      else create(root, path, bytes);
      return { project, path, hash: hash(bytes) };
    };
  }
  link(project: string, replace: boolean, hook?: SnapshotHook) {
    const publishLink = this.planLink(project, replace);
    hook?.();
    return publishLink();
  }
}
