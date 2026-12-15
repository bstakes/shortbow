import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { adoptText, captured, completionText, decodeText, dueText, hasSavedBrief, identity, mentionsExactIdentity, parseNote, priorityText, updateText, validatePriority } from './notes.ts';
import { checkHash, create, ensure, fail, guardedReplace, hash, readOwned, safePath } from './storage.ts';
import { claimProjectPrefix, reserveTaskId } from './task-ids.ts';
import { projectBrief, projectPrefixText, readProjectPrefix, validPrefix, validateProjectTemplate, type ProjectTemplate } from './project.ts';
import { tasksBase } from './tasks-base.ts';
import { assertTaskNameAvailable, healTaskFilenames, taskFilename } from './task-filenames.ts';
import { ensureSupportOwner, resolveSupport, supportDirectory } from './task-support.ts';

import { guardPendingRoute, pendingRoute, preflightSupport, supportContainer, resumeRoute, startRoute, type RouteHook } from './route.ts';
import { Discussion } from './discussion.ts';
import { managedFilename, managedKinds } from './question-record.ts';
import { withTaskLock } from './task-lock.ts';
import { localToday, parseDueDate } from './due-date.ts';
import { projectTask, sortProjectTasks, type Audience, type ProjectAction, type ProjectView } from './project-view.ts';

export interface Scope { project?: string; 'project-dir'?: string; discovered?: boolean }
export interface Task { id: string | null; done: boolean; priority?: number; due?: string; project: string; path: string; hash: string; content: string; project_path: string | null; checkpoint_path: string | null; artifacts: string[] }
export interface TaskListOptions { priority?: number; sort?: 'priority' | 'due'; overdue?: boolean; dueBefore?: string; dueAfter?: string }
export const validProject = (p: string) => /^[a-z0-9][a-z0-9_-]*$/.test(p);
export function configPath() { return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'shortbow/config.json'); }
export function loadConfig(bytes?: Buffer): Record<string, unknown> {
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
  if (config.work_root !== undefined && (typeof config.work_root !== 'string' || !isAbsolute(config.work_root))) fail('Configuration requires absolute work_root');
  if (config.default_project !== undefined && (typeof config.default_project !== 'string' || !validProject(config.default_project))) fail('Configuration requires a valid default_project');
  return { path: configPath(), work_root: config.work_root ?? null, default_project: (config.default_project as string | undefined) ?? null, ...(config.projects === undefined ? {} : { projects: config.projects }) };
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
  const snapshot = entryExists(path) ? readOwned(dirname(path), path) : null;
  const config = snapshot === null ? {} : loadConfig(snapshot);
  const workRoot = root ?? config.work_root;
  if (workRoot !== undefined && (typeof workRoot !== 'string' || !isAbsolute(workRoot))) fail('Configuration requires absolute work_root; run shortbow init');
  const selectedDefault = defaultProject ?? config.default_project;
  if (selectedDefault !== undefined && (typeof selectedDefault !== 'string' || !validProject(selectedDefault))) fail('Configuration requires a valid default_project');
  if (defaultProject !== undefined) {
    const entries = config.projects as Record<string, { path?: unknown }> | undefined;
    const registered = entries && Object.hasOwn(entries, defaultProject) ? entries[defaultProject]?.path : undefined;
    if (registered !== undefined) {
      if (typeof registered !== 'string' || !isAbsolute(registered)) fail(`Invalid projects.${defaultProject} configuration`);
      const brief = readOwned(registered, join(registered, 'PROJECT.md'));
      if (parseNote(decodeText(brief)).metadata.project !== defaultProject) fail(`Project identity mismatch: ${registered}`);
      if (workRoot && entryExists(join(workRoot, 'projects', defaultProject)) && realpathSync(join(workRoot, 'projects', defaultProject)) !== realpathSync(registered)) fail(`Ambiguous project ${defaultProject}`, 3);
      new Shortbow(registered, defaultProject, defaultProject).projectPrefix(defaultProject);
    } else {
      if (workRoot === undefined) fail(`Unknown project ${defaultProject}; register a project directory first`);
      new Shortbow(workRoot).projectPrefix(defaultProject);
    }
  }
  hook?.();
  const bytes = JSON.stringify({ ...config, work_root: workRoot, ...(defaultProject === undefined ? {} : { default_project: defaultProject }) }, null, 2) + '\n';
  if (snapshot !== null) guardedReplace(dirname(path), path, bytes, hash(snapshot));
  else create(dirname(path), path, bytes);
  return configShow();
}
function gitRoot(cwd: string): string {
  // Repository-selection environment variables must not redirect local discovery.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && !key.startsWith('GIT_CONFIG_')) delete env[key];
  const result = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) fail(`Invalid Git checkout: ${cwd}`);
  const output = decodeText(result.stdout);
  if (!output.endsWith('\n')) fail('Invalid Git root output');
  const root = output.slice(0, -1);
  if (!isAbsolute(root) || root.includes('\0')) fail('Invalid Git root output');
  if (realpathSync(root) !== cwd) fail(`Git root does not match local boundary: ${cwd}`);
  return root;
}
export function localRoot(): string | null {
  let root = realpathSync(process.cwd());
  while (true) {
    let found = false;
    for (const name of ['.git', '.jj', '.shortbow.json']) {
      const path = join(root, name);
      if (!entryExists(path)) continue;
      const stat = lstatSync(path);
      const validType = name === '.jj' ? stat.isDirectory() : name === '.git' ? stat.isDirectory() || stat.isFile() : stat.isFile();
      if (stat.isSymbolicLink() || !validType) fail(`Unsafe local root marker: ${path}`);
      found = true;
      if (name === '.git') gitRoot(root);
    }
    if (found) return root;
    const parent = dirname(root);
    if (parent === root) return null;
    root = parent;
  }
}
// Presence is about the directory entry, including links with missing targets.
export function entryExists(path: string) {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
export function markerSnapshot(root: string) {
  const path = safePath(root, join(root, '.shortbow.json'));
  if (!entryExists(path)) return null;
  const bytes = readOwned(root, path);
  const value = JSON.parse(decodeText(bytes));
  if (!value || (value.version !== 1 && value.version !== 2) || typeof value.project !== 'string' || !validProject(value.project) || (value.version === 1 && Object.hasOwn(value, 'path')) || (value.version === 2 && typeof value.path !== 'string')) fail('Invalid repository marker');
  return { value: value as Record<string, unknown>, hash: hash(bytes) };
}
function marker(root: string) { return markerSnapshot(root)?.value ?? null; }
function managedArtifact(bytes: Uint8Array) {
  // Binary artifacts and unrelated prose stay opaque; valid managed frontmatter is reserved.
  const prefix = Buffer.from(bytes.subarray(0, 5)).toString();
  if (!prefix.startsWith('---\n') && prefix !== '---\r\n') return false;
  try { return managedKinds.has(String(parseNote(decodeText(bytes)).metadata.kind)); }
  catch { return false; }
}
export class Shortbow {
  constructor(public root = configShow().work_root ?? fail('No work folder configured'), private readonly defaultProject?: string, public readonly directProject?: string, private readonly manageBase = false) {}
  projectDirectory(project: string) {
    if (!validProject(project) || (this.directProject && this.directProject !== project)) fail(`Invalid project ID for storage: ${project}`, 2);
    return this.directProject ? this.root : join(this.root, 'projects', project);
  }
  private lock<T>(run: () => T) { return withTaskLock(this.root, run, !!this.directProject); }
  private configuredDefault() {
    let project = this.defaultProject;
    if (project === undefined) {
      const config = configShow();
      if (config.work_root && resolve(config.work_root) === resolve(this.root)) project = config.default_project ?? undefined;
    }
    if (project === undefined) fail('No default project configured. Create a project with quest --prefix, then run shortbow config set --default-project <id>');
    return project;
  }
  private checkScope(scope: Scope, allProjects = false) {
    if (allProjects && scope.project !== undefined) fail('--all-projects conflicts with --project', 2);
    if (scope.project !== undefined && !validProject(scope.project)) fail('Invalid project ID', 2);
  }
  private resolveProject(scope: Scope, repoDefault = true): string {
    this.checkScope(scope);
    if (scope.project !== undefined) return scope.project;
    if (!repoDefault) fail('An explicit --project is required', 2);
    const root = localRoot();
    const project = (root ? marker(root)?.project as string | undefined : undefined) ?? this.configuredDefault();
    if (!validProject(project)) fail('Invalid project ID', 2);
    return project;
  }
  private requireProject(project: string) {
    if (!validProject(project)) fail('Invalid project ID', 2);
    this.preflightBrief(project);
    const path = join(this.projectDirectory(project), 'PROJECT.md');
    if (!entryExists(path)) fail(`Unknown project ${project}; create it with quest --prefix <PREFIX>`);
    readOwned(this.root, path);
    return project;
  }
  destination(scope: Scope, repoDefault = true): string {
    return this.requireProject(this.resolveProject(scope, repoDefault));
  }
  private selectedProjects(scope: Scope, allProjects: boolean) {
    this.checkScope(scope, allProjects);
    return allProjects ? this.projects().sort() : [scope.discovered && scope.project !== undefined ? scope.project : this.destination(scope)];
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
  folder(project: string, archived = false) {
    if (typeof project !== 'string' || !validProject(project)) fail('Invalid project ID', 2);
    return this.ownedDirectory(join(this.projectDirectory(project), archived ? 'archive' : 'tasks'));
  }
  private preflightBrief(project: string) {
    this.folder(project);
    const path = safePath(this.root, join(this.projectDirectory(project), 'PROJECT.md'));
    try {
      if (!lstatSync(path).isFile()) fail(`Project brief collision: ${path}`, 3);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  private preflightTasksBase(project: string) {
    const path = this.ownedDirectory(join(this.projectDirectory(project), 'tasks.base'));
    if (entryExists(path) && !lstatSync(path).isFile()) fail(`Task Base collision: ${path}`, 3);
    return path;
  }
  private inVault(project: string) {
    const path = resolve(this.projectDirectory(project));
    let ancestor = dirname(path);
    if (entryExists(join(path, '.obsidian'))) return false;
    for (;;) {
      const marker = join(ancestor, '.obsidian');
      if (entryExists(marker)) return lstatSync(marker).isDirectory() && !relative(ancestor, path).split(sep).some(part => part.startsWith('.'));
      const parent = dirname(ancestor);
      if (parent === ancestor) return false;
      ancestor = parent;
    }
  }
  enableBase(project: string) {
    return this.lock(() => {
      this.requireProject(project);
      if (!this.inVault(project)) fail('Project must be inside an Obsidian vault (below its root, without hidden directories)');
      const path = this.preflightTasksBase(project);
      if (!entryExists(path)) create(this.root, path, tasksBase);
      return path;
    });
  }
  exportProject(project: string) {
    if (this.directProject) fail('This project already stores its reservations locally');
    return this.lock(() => {
      const prefix = this.projectPrefix(project), path = this.projectDirectory(project);
      const journals = safePath(this.root, join(this.root, '.shortbow', 'routes'));
      if (entryExists(journals) && readdirSync(journals).some(name => name.endsWith('.json'))) fail('Finish pending collection task moves before exporting a project', 3);
      const claim = safePath(this.root, join(this.root, '.shortbow', 'prefixes', prefix));
      if (entryExists(claim) && readOwned(this.root, claim).toString() !== project) fail(`Project prefix ${prefix} already belongs to another project`, 3);
      const ledger = safePath(this.root, join(this.root, '.shortbow', 'task-ids'));
      const ids = entryExists(ledger) ? readdirSync(ledger).filter(id => new RegExp(`^T-${prefix}[0-9]{5}$`).test(id)) : [];
      const reservations = ids.map(id => {
        const bytes = readOwned(this.root, join(ledger, id));
        const target = safePath(path, join(path, '.shortbow', 'task-ids', id));
        const present = entryExists(target);
        if (present && !readOwned(path, target).equals(bytes)) fail(`Staged reservation differs: ${target}`, 3);
        return { bytes, target, present };
      });
      const brief = join(path, 'PROJECT.md'), before = readOwned(path, brief);
      const after = projectPrefixText(decodeText(before), project, prefix, true);
      claimProjectPrefix(path, prefix, project);
      for (const { bytes, target, present } of reservations) if (!present) create(path, target, bytes);
      if (after !== decodeText(before)) guardedReplace(path, brief, after, hash(before));
      return { project, path, reservations: ids.length };
    });
  }
  projectPrefix(project: string): string {
    if (!validProject(project)) fail('Invalid project ID', 2);
    this.preflightBrief(project);
    const path = join(this.projectDirectory(project), 'PROJECT.md');
    if (!entryExists(path)) fail(`Unknown project ${project}; create it with quest --prefix <PREFIX>`);
    const prefix = readProjectPrefix(decodeText(readOwned(this.root, path)), project);
    if (prefix === null) fail(`Project ${project} requires a prefix; run quest ${project} --project ${project} --prefix <PREFIX>`);
    return prefix;
  }
  prepare(project: string) {
    this.preflightBrief(project);
    this.projectPrefix(project);
    const folder = this.folder(project); ensure(this.root, folder);
    return folder;
  }
  static questIdentity(name: string, requestedProject?: string) {
    const title = name.trim();
    if (!title || /[\x00-\x1f\x7f]/.test(name)) fail('Use a nonempty, single-line project name', 2);
    const slug = validProject(title) ? title : title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
    const project = requestedProject ?? slug;
    if (!validProject(project)) fail('Invalid project ID; use --project <id> to choose a canonical ID', 2);
    return { title, project };
  }
  templateNeededForQuest(name: string, requestedProject?: string) {
    const { project } = Shortbow.questIdentity(name, requestedProject);
    this.preflightBrief(project);
    return !entryExists(join(this.projectDirectory(project), 'PROJECT.md'));
  }
  prefixForQuest(name: string, requestedProject?: string) {
    const { project } = Shortbow.questIdentity(name, requestedProject);
    this.preflightBrief(project);
    const path = join(this.projectDirectory(project), 'PROJECT.md');
    return entryExists(path) ? readProjectPrefix(decodeText(readOwned(this.root, path)), project) : null;
  }
  quest(name: string, requestedProject?: string, link = false, requestedPrefix?: string, template: ProjectTemplate = {}) {
    if (!this.directProject) return this.questLocked(name, requestedProject, link, requestedPrefix, template);
    Shortbow.questIdentity(name, requestedProject);
    validateProjectTemplate(template);
    if (requestedPrefix !== undefined && !validPrefix(requestedPrefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
    ensure(this.root, this.root);
    return this.lock(() => this.questLocked(name, requestedProject, link, requestedPrefix, template));
  }
  private questLocked(name: string, requestedProject: string | undefined, link: boolean, requestedPrefix: string | undefined, template: ProjectTemplate) {
    const { title, project } = Shortbow.questIdentity(name, requestedProject);
    const context = validateProjectTemplate(template);
    const publishLink = link ? this.planLink(project, false) : undefined;
    this.preflightBrief(project);
    const folder = this.folder(project), archive = this.folder(project, true), path = join(dirname(folder), 'PROJECT.md');
    supportContainer(this.root, folder);
    supportContainer(this.root, archive);
    // Refuse unsafe existing view entries without generating a Base by default.
    this.preflightTasksBase(project);
    const created = !entryExists(path);
    const snapshot = created ? null : readOwned(this.root, path);
    const storedPrefix = snapshot === null ? null : readProjectPrefix(decodeText(snapshot), project);
    const prefix = requestedPrefix ?? storedPrefix;
    if (!prefix) fail('Project prefix is required; pass --prefix <PREFIX>', 2);
    if (!validPrefix(prefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
    const bytes = Buffer.from(snapshot === null ? projectBrief(title, project, prefix, context, publishLink?.root) : projectPrefixText(decodeText(snapshot), project, prefix));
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
    return this.lock(() => this.healLocked(scope, allProjects));
  }
  private healLocked(scope: Scope, allProjects: boolean) {
    this.checkScope(scope, allProjects);
    // Resolve routing normally, but let the report diagnose missing/unsafe briefs.
    const selectedProject = allProjects ? undefined : this.resolveProject(scope);
    const projectsPath = this.directProject ? dirname(this.root) : this.ownedDirectory(join(this.root, 'projects'));
    if (selectedProject !== undefined && !entryExists(this.projectDirectory(selectedProject))) {
      fail(`Unknown project ${selectedProject}; create it with quest --prefix <PREFIX>`);
    }
    const names = this.directProject ? [this.directProject] : supportContainer(this.root, projectsPath) ? readdirSync(projectsPath).sort() : [];
    // Inspect all briefs before repairs so duplicate prefixes cannot be hidden by scope.
    const reports = names.map(project => {
      const report = { project, path: this.directProject ? this.root : join(projectsPath, project), created: [] as string[], renamed: [] as { from: string; to: string }[], issues: [] as string[] };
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
    const selected = selectedProject === undefined ? reports : reports.filter(({ report }) => report.project === selectedProject);
    for (const { report } of selected) {
      if (report.issues.length) continue;
      try {
        const folders = [this.folder(report.project), this.folder(report.project, true)];
        // Preflight all destinations before creating anything. Never replace a collision.
        const missing = folders.filter(path => !supportContainer(this.root, path));
        const base = this.preflightTasksBase(report.project);
        const missingBase = this.manageBase && !entryExists(base) && this.inVault(report.project);
        for (const path of missing) { ensure(this.root, path); report.created.push(path); }
        if (missingBase) { create(this.root, base, tasksBase); report.created.push(base); }
        healTaskFilenames(this.root, folders, report, this.directProject);
        for (const task of this.identityTasks(report.project)) {
          if (task.id === null) continue;
          try {
            guardPendingRoute(this.root, task.id, this.directProject);
            report.issues.push(...this.discussionFor(task).overview().warnings);
          } catch (error) { report.issues.push(`${task.path}: ${(error as Error).message}`); }
        }
      } catch (error) { report.issues.push(error instanceof Error ? error.message : String(error)); }
    }
    return selected.map(({ report }) => report);
  }
  capture(text: string, scope: Scope & { filename?: string; due?: string }) {
    return this.directProject ? this.lock(() => this.captureLocked(text, scope)) : this.captureLocked(text, scope);
  }
  private captureLocked(text: string, scope: Scope & { filename?: string; due?: string }) {
    if (!text.trim()) fail('Capture text is required', 2);
    const due = scope.due === undefined ? undefined : parseDueDate(scope.due, { setting: true });
    const filename = scope.filename === undefined ? undefined : taskFilename(scope.filename);
    if (filename !== undefined && managedFilename.test(filename)) fail('Reserved discussion or decision filename', 2);
    const project = this.destination(scope);
    const folder = this.prepare(project);
    if (filename !== undefined) assertTaskNameAvailable(this.root, [folder, this.folder(project, true)], filename);
    const id = this.allocateTaskId(project);
    const path = join(folder, filename ?? taskFilename(id));
    assertTaskNameAvailable(this.root, [folder, this.folder(project, true)], basename(path));
    const content = captured(text, id);
    create(this.root, path, due === undefined ? content : dueText(parseNote(content), due));
    return this.readTask(path, project)!;
  }
  private allocateTaskId(project: string) {
    const prefix = this.projectPrefix(project);
    claimProjectPrefix(this.root, prefix, project);
    const projects = this.projects();
    const ids = projects.flatMap(project => {
      const folders = [this.folder(project), this.folder(project, true)];
      // Archived definitions and orphan support still own their namespace.
      const names = folders.flatMap(folder => existsSync(folder) ? readdirSync(folder).map(name => name.replace(/\.md$/, '')) : []);
      return [...names.map(name => /^t-[a-z]+\d{5}$/.test(name) ? name.toUpperCase() : name), ...this.identityTasks(project).flatMap(task => task.id === null ? [] : [task.id])];
    });
    const id = reserveTaskId(this.root, prefix, ids);
    // Discovery skips malformed notes, but they must not silently donate an ID.
    for (const project of projects) this.identityTasks(project, undefined, id);
    return id;
  }
  readTask(path: string, project: string): Task | null {
    this.ownedDirectory(dirname(path));
    const bytes = readOwned(this.root, path), content = decodeText(bytes);
    const note = parseNote(content), info = identity(note, true);
    if (!info) return null;
    let checkpoint_path: string | null = null;
    const artifacts: string[] = [];
    if (info.id) {
      let support = supportDirectory(path);
      try {
        support = resolveSupport(this.root, path, info.id);
        this.ownedDirectory(support);
        if (supportContainer(this.root, support)) for (const name of readdirSync(support).sort()) {
          const file = join(support, name);
          if (name === '.shortbow-task-id') continue;
          // Classify without following links; optional unsafe entries do not hide
          // the definition. supportPath still rejects writes through any link.
          if (!lstatSync(file).isFile()) { console.error(`${file}: Skipping non-regular support entry`); continue; }
          safePath(this.root, file);
          if (name === 'resume.md') checkpoint_path = file;
          else artifacts.push(file);
        }
      } catch (error) { checkpoint_path = null; artifacts.length = 0; console.error(`${support}: Unavailable support: ${(error as Error).message}`); }
    }
    return { ...info, ...(note.metadata.priority === undefined ? {} : { priority: note.metadata.priority as number }), ...(note.metadata.due === undefined ? {} : { due: note.metadata.due as string }), project, path, hash: hash(bytes), content, project_path: join(this.projectDirectory(project), 'PROJECT.md'), checkpoint_path, artifacts };
  }
  listProject(project: string, excludedPath?: string, targetId?: string, archived = false) {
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
  private identityTasks(project: string, excludedPath?: string, targetId?: string) {
    return [false, true].flatMap(archived => this.listProject(project, excludedPath, targetId, archived));
  }
  list(scope: Scope, allProjects = false, all = false, options: TaskListOptions = {}, now = new Date()) {
    if (options.priority !== undefined) validatePriority(options.priority);
    if (options.sort !== undefined && !['priority', 'due'].includes(options.sort)) fail('--sort must be priority or due', 2);
    const today = localToday(now);
    const before = options.dueBefore === undefined ? undefined : parseDueDate(options.dueBefore, { now });
    const after = options.dueAfter === undefined ? undefined : parseDueDate(options.dueAfter, { now });
    if (before !== undefined && after !== undefined && after > before) fail('--due-after must be on or before --due-before', 2);
    const projects = this.selectedProjects(scope, allProjects);
    const tasks = projects.flatMap(project => all ? this.identityTasks(project) : this.listProject(project).filter(task => !task.done))
      .filter(task => (options.priority === undefined || task.priority === options.priority)
        && (!options.overdue || (task.due !== undefined && task.due < today))
        && (before === undefined || (task.due !== undefined && task.due <= before))
        && (after === undefined || (task.due !== undefined && task.due >= after)));
    if (options.sort === 'priority') tasks.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity));
    if (options.sort === 'due') tasks.sort((a, b) => (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99'));
    return tasks;
  }

  projectView(project: string, audience: Audience, options: TaskListOptions): ProjectView {
    return this.lock(() => {
      const view: ProjectView = { project, audience, tasks: [], unregistered: [], warnings: [] };
      const now = new Date(), today = localToday(now), seen = new Set<string>();
      for (const task of this.list({ project }, false, false, options, now)) {
        const { id, path } = task;
        if (!id) {
          view.unregistered.push({ kind: 'register_note', path });
          continue;
        }
        if (seen.has(id)) fail(`Duplicate task ID: ${id}`, 3);
        seen.add(id);
        const actions: ProjectAction[] = [];
        const note = parseNote(task.content);
        try {
          guardPendingRoute(this.root, id, this.directProject);
          const discussion = this.discussionFor(task).projectActions();
          actions.push(...discussion.actions);
          view.warnings.push(...discussion.warnings);
          const brief = hasSavedBrief(note);
          actions.push({ audience: 'agent', kind: brief || task.checkpoint_path ? 'continue' : 'plan', path: task.checkpoint_path ?? path });
        } catch (error) {
          view.warnings.push(`${path}: Cannot verify task context: ${(error as Error).message}`);
        }
        actions.sort((a, b) => Number(b.audience === audience) - Number(a.audience === audience));
        view.tasks.push(projectTask({ ...task, id }, note, today, actions));
      }
      if (options.sort === undefined) sortProjectTasks(view.tasks, audience);
      return view;
    });
  }
  projects() {
    if (this.directProject) return [this.directProject];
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
    this.checkScope(scope);
    const projects = scope.project !== undefined ? this.selectedProjects(scope, false) : this.projects();
    const tasks = projects.flatMap(project => this.identityTasks(project, undefined, id)).filter(task => task.id === id);
    if (tasks.length > 1) fail(`Duplicate task ID: ${tasks.map(t => t.path).join(', ')}`, 3);
    if (!tasks.length) fail('Task not found');
    return tasks[0]!;
  }
  load(id: string, scope: Scope = {}) {
    return this.lock(() => this.loadLocked(id, scope));
  }
  private loadLocked(id: string, scope: Scope) {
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
    let discussion: ReturnType<Discussion['overview']>;
    try {
      guardPendingRoute(this.root, id, this.directProject);
      discussion = this.discussionFor(task).overview();
    } catch (error) {
      discussion = { groups: [], digest: null, coverage: { status: 'invalid', missing: [], new: [], changed: [] },
        warnings: [`${task.path}: Cannot verify task discussion: ${(error as Error).message}`], invalid: [] };
    }
    const hasDiscussion = discussion.groups.length || discussion.digest || discussion.warnings.length;
    return { ...task, project_content: context(task.project_path), checkpoint_content: context(task.checkpoint_path), ...(hasDiscussion ? { discussion } : {}) };
  }
  private discussionFor(task: Task) {
    const folder = this.ownedDirectory(resolveSupport(this.root, task.path, task.id!));
    supportContainer(this.root, folder);
    return new Discussion(this.root, folder, task.id!, () => ensureSupportOwner(this.root, folder, task.id!), task.done);
  }
  discussion<T>(id: string, scope: Scope, operation: (store: Discussion) => T, options: { write: boolean }) {
    return this.lock(() => {
      const task = this.find(id, scope);
      guardPendingRoute(this.root, id, this.directProject);
      if (options.write) this.checkTaskName(task.path, task.project, id);
      return operation(this.discussionFor(task));
    });
  }
  adopt(path: string, expected: string | undefined) {
    return this.lock(() => this.adoptLocked(path, expected));
  }
  private adoptLocked(path: string, expected: string | undefined) {
    if (!expected) fail('--if-match is required', 2);
    path = resolve(path);
    safePath(this.root, path);
    const candidates = this.projects().filter(p => [this.folder(p), this.folder(p, true)].includes(dirname(path)));
    if (candidates.length !== 1) fail('Adoption requires an immediate project definition');
    const project = this.requireProject(candidates[0]!);
    if (!basename(path).endsWith('.md')) fail('Adoption requires Markdown');
    const bytes = readOwned(this.root, path); checkHash(bytes, expected, true);
    const note = parseNote(decodeText(bytes));
    if (managedFilename.test(basename(path)) || managedKinds.has(String(note.metadata.kind))) fail('Cannot adopt a managed discussion or decision note', 2);
    const storedId = note.metadata.id;
    if (storedId !== undefined) {
      if (typeof storedId !== 'string' || !/^T-[A-Za-z0-9_-]+$/.test(storedId)) fail('Invalid identity');
      guardPendingRoute(this.root, storedId, this.directProject);
    }
    this.checkTaskName(path, project, storedId as string | undefined);
    const next = adoptText(note, () => this.allocateTaskId(project));
    const id = identity(parseNote(next))!.id;
    const duplicates = this.projects().flatMap(p => this.identityTasks(p, path, id!)).filter(t => t.id === id);
    if (duplicates.length) fail('Duplicate task ID', 3);
    guardedReplace(this.root, path, next, hash(bytes));
    return this.readTask(path, project)!;
  }
  update(id: string, brief: string, expected: string | undefined, scope: Scope = {}, dangerMode = false) {
    return this.lock(() => this.updateLocked(id, brief, expected, scope, dangerMode));
  }
  private updateLocked(id: string, brief: string, expected: string | undefined, scope: Scope, dangerMode: boolean) {
    if (!expected && (!dangerMode || expected !== undefined)) fail('--if-match is required', 2);
    guardPendingRoute(this.root, id, this.directProject);
    const task = this.find(id, scope), bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected);
    const next = updateText(parseNote(decodeText(bytes)), brief);
    guardedReplace(this.root, task.path, next, hash(bytes));
    return this.readTask(task.path, task.project)!;
  }
  setPriority(id: string, priority: number | null, expected: string | undefined, scope: Scope = {}) {
    return this.lock(() => this.setPriorityLocked(id, priority, expected, scope));
  }
  private setPriorityLocked(id: string, priority: number | null, expected: string | undefined, scope: Scope) {
    if (priority !== null) validatePriority(priority);
    guardPendingRoute(this.root, id, this.directProject);
    const task = this.find(id, scope), bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected);
    const next = priorityText(parseNote(decodeText(bytes)), priority);
    guardedReplace(this.root, task.path, next, hash(bytes));
    return this.readTask(task.path, task.project)!;
  }
  setDue(id: string, value: string | null, expected: string | undefined, scope: Scope = {}) {
    return this.lock(() => {
      const due = value === null ? null : parseDueDate(value, { setting: true });
      guardPendingRoute(this.root, id, this.directProject);
      const task = this.find(id, scope), bytes = readOwned(this.root, task.path);
      checkHash(bytes, expected);
      const next = dueText(parseNote(decodeText(bytes)), due);
      guardedReplace(this.root, task.path, next, hash(bytes));
      return this.readTask(task.path, task.project)!;
    });
  }
  private pendingMove(id: string) {
    const journal = pendingRoute(this.root, id, this.directProject);
    if (journal) for (const move of journal.moves) for (const endpoint of [move.from, move.to]) {
      this.ownedDirectory(dirname(endpoint));
      if (move.directory) this.ownedDirectory(endpoint);
      else safePath(this.root, supportDirectory(endpoint));
    }
    if (journal) {
      const definition = journal.moves[journal.moves.length - 1]!;
      assertTaskNameAvailable(this.root, [this.folder(journal.project), this.folder(journal.project, true)],
        basename(definition.to), journal.moves.flatMap(move => [move.from, move.to]));
    }
    return journal;
  }
  private preflightMove(task: Task, to: string) {
    this.ownedDirectory(dirname(to));
    this.checkTaskName(to, task.project, task.id ?? undefined, task.path);
    if (entryExists(to)) fail(`Move destination collision: ${to}`, 3);
    if (task.id !== null) {
      this.ownedDirectory(resolveSupport(this.root, task.path, task.id));
      this.ownedDirectory(supportDirectory(to));
      preflightSupport(this.root, task.id, task.path, to);
    }
  }
  private relocateCompletion(task: Task, done: boolean, next: string, hook?: RouteHook) {
    const to = join(this.folder(task.project, done), basename(task.path));
    if (task.path === to) {
      guardedReplace(this.root, task.path, next, task.hash);
      return this.readTask(task.path, task.project)!;
    }
    this.preflightMove(task, to);
    const path = startRoute(this.root, task.id!, task.path, to, task.project, task.hash, hook, { operation: done ? 'archive' : 'reopen', content: next }, this.directProject);
    return this.readTask(path, task.project)!;
  }
  complete(id: string, done: boolean, expected: string | undefined, scope: Scope = {}, hook?: RouteHook) {
    return this.lock(() => this.completeLocked(id, done, expected, scope, hook));
  }
  private completeLocked(id: string, done: boolean, expected: string | undefined, scope: Scope, hook?: RouteHook) {
    const operation = done ? 'archive' : 'reopen';
    const pending = this.pendingMove(id);
    if (pending && pending.operation !== operation) guardPendingRoute(this.root, id, this.directProject);
    const task = this.find(id, scope);
    const resumed = resumeRoute(this.root, id, task.project, expected, hook, operation, this.directProject);
    if (resumed) return this.readTask(resumed, task.project)!;
    const bytes = readOwned(this.root, task.path);
    checkHash(bytes, expected);
    if (done) this.discussionFor(task).requireResolved();
    const next = completionText(parseNote(decodeText(bytes)), done);
    return this.relocateCompletion({ ...task, hash: hash(bytes) }, done, next, hook);
  }
  archive(scope: Scope = {}, allProjects = false, hook?: RouteHook) {
    return this.lock(() => this.archiveLocked(scope, allProjects, hook));
  }
  private archiveLocked(scope: Scope, allProjects: boolean, hook?: RouteHook) {
    const projects = this.selectedProjects(scope, allProjects);
    const results: Task[] = [];
    // A definition may already be archived while its interruption journal remains.
    const journals = safePath(this.root, join(this.root, '.shortbow/routes'));
    if (existsSync(journals)) for (const name of readdirSync(journals).sort()) {
      if (!/^T-[A-Za-z0-9_-]+\.json$/.test(name)) continue;
      const id = name.slice(0, -5), journal = pendingRoute(this.root, id, this.directProject);
      if (journal?.operation !== 'archive' || !projects.includes(journal.project)) continue;
      this.pendingMove(id);
      const task = this.find(id);
      const path = resumeRoute(this.root, id, task.project, undefined, hook, 'archive', this.directProject)!;
      results.push(this.readTask(path, task.project)!);
    }
    for (const project of projects) for (const task of this.listProject(project)) {
      if (!task.done) continue;
      if (task.id !== null) {
        guardPendingRoute(this.root, task.id, this.directProject);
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
  private checkTaskName(path: string, project: string, id?: string, source = path) {
    const support = id ? resolveSupport(this.root, source, id) : supportDirectory(source);
    const folders = [this.folder(project), this.folder(project, true)];
    const exclusions = folders.includes(dirname(source)) ? [source, ...(id ? [support] : [])] : [];
    assertTaskNameAvailable(this.root, folders, basename(path), exclusions);
  }
  supportPath(task: Task, name: string) {
    if (!name || name === '.' || name === '..' || /[/\\\\\x00-\x1f]/.test(name) || isAbsolute(name)) fail('Use a safe single filename', 2);
    if (name.toLowerCase() === '.shortbow-task-id') fail('Reserved support filename', 2);
    this.checkTaskName(task.path, task.project, task.id!);
    const support = this.ownedDirectory(resolveSupport(this.root, task.path, task.id!));
    supportContainer(this.root, support);
    return safePath(this.root, join(support, name));
  }
  checkpoint(id: string, bytes: Uint8Array, expected: string | undefined, scope: Scope = {}) {
    return this.lock(() => this.checkpointLocked(id, bytes, expected, scope));
  }
  private checkpointLocked(id: string, bytes: Uint8Array, expected: string | undefined, scope: Scope) {
    guardPendingRoute(this.root, id, this.directProject);
    const task = this.find(id, scope), path = this.supportPath(task, 'resume.md');
    if (existsSync(path)) {
      const old = readOwned(this.root, path); checkHash(old, expected, true);
      ensureSupportOwner(this.root, dirname(path), id);
      guardedReplace(this.root, path, bytes, hash(old));
    } else {
      if (expected) fail('Checkpoint no longer exists', 3);
      ensureSupportOwner(this.root, dirname(path), id);
      create(this.root, path, bytes);
    }
    return { path, hash: hash(bytes) };
  }
  artifactList(id: string, scope: Scope = {}) {
    const task = this.find(id, scope);
    return task.artifacts.map(path => ({ name: basename(path), path, hash: hash(readOwned(this.root, path)) }));
  }
  artifactWrite(id: string, name: string, bytes: Uint8Array, replace: boolean, expected: string | undefined, scope: Scope = {}) {
    return this.lock(() => this.artifactWriteLocked(id, name, bytes, replace, expected, scope));
  }
  private artifactWriteLocked(id: string, name: string, bytes: Uint8Array, replace: boolean, expected: string | undefined, scope: Scope) {
    if (managedFilename.test(name) || managedArtifact(bytes)) fail('Reserved discussion or decision artifact', 2);
    if (name.toLowerCase() === 'resume.md') fail('resume.md is reserved for checkpoint commands', 2);
    guardPendingRoute(this.root, id, this.directProject);
    const task = this.find(id, scope), path = this.supportPath(task, name);
    if (replace) {
      if (!expected) fail('--if-match is required', 2);
      if (!existsSync(path)) fail('Artifact does not exist', 3);
      const old = readOwned(this.root, path); checkHash(old, expected, true);
      if (managedArtifact(old)) fail('Cannot replace a managed discussion or decision artifact', 2);
      ensureSupportOwner(this.root, dirname(path), id);
      guardedReplace(this.root, path, bytes, hash(old));
    } else {
      if (entryExists(path)) fail(`Destination already exists: ${path}`, 3);
      ensureSupportOwner(this.root, dirname(path), id);
      create(this.root, path, bytes);
    }
    return { path, hash: hash(bytes) };
  }
  route(id: string, scope: Scope, expected: string | undefined, hook?: RouteHook) {
    return this.lock(() => this.routeLocked(id, scope, expected, hook));
  }
  private routeLocked(id: string, scope: Scope, expected: string | undefined, hook?: RouteHook) {
    if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
    if (scope.project === undefined) fail('Route requires an explicit --project destination', 2);
    if (!expected) fail('--if-match is required', 2);
    const project = this.destination(scope, false);
    this.preflightBrief(project);
    this.projectPrefix(project);
    // A retry can move support before the primary definition is discoverable.
    // Guard both journal endpoints before handing control to route recovery;
    // resumeRoute still performs its full journal, digest and stale checks.
    this.pendingMove(id);
    const task = this.find(id);
    const resumed = resumeRoute(this.root, id, project, expected, hook, 'route', this.directProject);
    if (resumed) return this.readTask(resumed, project)!;
    const archived = dirname(task.path) === this.folder(task.project, true);
    const to = join(this.folder(project, archived), basename(task.path));
    this.ownedDirectory(resolveSupport(this.root, task.path, id));
    this.checkTaskName(to, project, id, task.path);
    // Collision checks happen before directory preparation or journal publication.
    if (task.path !== to && (entryExists(to) || entryExists(supportDirectory(to)))) fail('Route destination collision', 3);
    checkHash(readOwned(this.root, task.path), expected, true);
    preflightSupport(this.root, id, task.path, to);
    this.prepare(project);
    const path = startRoute(this.root, id, task.path, to, project, expected, hook, undefined, this.directProject);
    return this.readTask(path, project)!;
  }
  private planLink(project: string, replace: boolean) {
    if (!validProject(project)) fail('Invalid project ID', 2);
    const root = localRoot(); if (!root) fail('Not in a local project root (.git, .jj, or .shortbow.json)');
    const snapshot = markerSnapshot(root), old = snapshot?.value, path = join(root, '.shortbow.json');
    if (old && old.project !== project && !replace) fail('Conflicting project binding; use project link <project> --replace', 3);
    return Object.assign(() => {
      this.prepare(project);
      const attributes = { ...old };
      delete attributes.path;
      const bytes = JSON.stringify({ ...attributes, version: 1, project }, null, 2) + '\n';
      if (snapshot) guardedReplace(root, path, bytes, snapshot.hash);
      else create(root, path, bytes);
      return { project, path, hash: hash(bytes) };
    }, { root });
  }
  link(project: string, replace: boolean, hook?: SnapshotHook) {
    const publishLink = this.planLink(project, replace);
    hook?.();
    return publishLink();
  }
}
