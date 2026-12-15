import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { decodeText, parseNote } from './notes.ts';
import { configPath, entryExists, loadConfig, localRoot, markerSnapshot, Shortbow, validProject, type Scope } from './shortbow.ts';
import { create, fail, Failure, guardedReplace, hash, readOwned, safePath } from './storage.ts';
import { readProjectPrefix, type ProjectTemplate } from './project.ts';

interface Entry { path?: string; obsidian_bases?: boolean }
interface Location { app: Shortbow; project: string; path: string; discovered?: boolean }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const inside = (parent: string, child: string) => {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};
const markers = ['.git', '.jj', '.shortbow.json'];
function getOwn<T>(record: Record<string, T>, key: string): T | undefined { return Object.hasOwn(record, key) ? record[key] : undefined; }
function checkScope(scope: Scope, all = false) {
  if (Number(scope.project !== undefined) + Number(scope['project-dir'] !== undefined) + Number(all) > 1) fail('Use only one of --project, --project-dir or --all-projects', 2);
  if (scope.project !== undefined && !validProject(scope.project)) fail('Invalid project ID', 2);
  if (scope['project-dir'] !== undefined && !scope['project-dir'].trim()) fail('--project-dir requires a path', 2);
}
function canonicalDirectory(path: string, allowMissing = false) {
  path = resolve(path);
  if (!entryExists(path)) {
    if (allowMissing) {
      let parent = dirname(path);
      while (!entryExists(parent)) parent = dirname(parent);
      if (!lstatSync(parent).isDirectory()) fail(`Invalid project directory parent: ${parent}`);
      return join(realpathSync(parent), relative(parent, path));
    }
    fail(`Configured project directory is missing: ${path}`);
  }
  if (!lstatSync(path).isDirectory()) fail(`Invalid project directory: ${path}`);
  return realpathSync(path);
}
function boundPath(root: string, path: string) {
  if (path !== '.' && (/[\\:\x00-\x1f\x7f]/.test(path) || path.startsWith('~') || path.split('/').some(part => part === '.' || part === '..' || !part))) fail(`Invalid repository marker path at ${root}: ${path}`);
  let directory = root;
  if (path !== '.') for (const part of path.split('/')) {
    directory = safePath(root, join(directory, part));
    if (markers.some(name => entryExists(join(directory, name)))) fail(`Repository marker path crosses a nested root: ${directory}`);
  }
  return directory;
}
function locatorConfig(bytes?: Buffer) {
  const raw = bytes ? loadConfig(bytes) : {};
  const root = raw.work_root;
  if (root !== undefined && (typeof root !== 'string' || !isAbsolute(root))) fail('Configuration requires absolute work_root');
  const defaultProject = raw.default_project;
  if (defaultProject !== undefined && (typeof defaultProject !== 'string' || !validProject(defaultProject))) fail('Configuration requires a valid default_project');
  const projects = raw.projects ?? {};
  if (!object(projects)) fail('Invalid projects configuration');
  return { raw, root, defaultProject, projects };
}
function entry(projects: Record<string, unknown>, id: string): Entry {
  const value = getOwn(projects, id);
  if (value === undefined) return {};
  if (!object(value) || (value.path !== undefined && (typeof value.path !== 'string' || !isAbsolute(value.path))) || (value.obsidian_bases !== undefined && typeof value.obsidian_bases !== 'boolean')) fail(`Invalid projects.${id} configuration`);
  return value as Entry;
}
function snapshot() {
  const file = configPath();
  const bytes = entryExists(file) ? readOwned(dirname(file), file) : undefined;
  return { file, bytes, ...locatorConfig(bytes) };
}
function saveEntry(config: ReturnType<typeof snapshot>, project: string, update: Entry) {
  const previous = getOwn(config.projects, project);
  const projects = { ...config.projects, [project]: { ...(object(previous) ? previous : {}), ...update } };
  const bytes = JSON.stringify({ ...config.raw, projects }, null, 2) + '\n';
  if (config.bytes) guardedReplace(dirname(config.file), config.file, bytes, hash(config.bytes));
  else create(dirname(config.file), config.file, bytes);
}
function portable(path: string, expected?: string, manageBase = false): Location {
  path = canonicalDirectory(path);
  const brief = safePath(path, join(path, 'PROJECT.md'));
  if (!entryExists(brief) || !lstatSync(brief).isFile()) fail(`Missing or invalid project brief: ${brief}`);
  const text = decodeText(readOwned(path, brief));
  const project = parseNote(text).metadata.project;
  if (typeof project !== 'string' || !validProject(project)) fail(`Project brief requires a canonical project ID: ${brief}`);
  if (expected !== undefined && expected !== project) fail(`Project identity mismatch at ${brief}: expected ${expected}, found ${project}`);
  const prefix = readProjectPrefix(text, project);
  const claims = safePath(path, join(path, '.shortbow', 'prefixes'));
  if (entryExists(claims)) {
    const names = readdirSync(claims);
    if (names.some(name => name !== prefix || readOwned(path, join(claims, name)).toString() !== project)) fail(`Project prefix claim disagrees with ${brief}`, 3);
  }
  const app = new Shortbow(path, project, project, manageBase);
  app.destination({ project });
  return { app, project, path };
}
function binding(strict: boolean) {
  try {
    const root = localRoot();
    const marker = root && markerSnapshot(root);
    return root && marker ? { root, ...marker } : undefined;
  } catch (error) { if (strict) throw error; return undefined; }
}
function checkedBound(location: NonNullable<ReturnType<typeof binding>>, manageBase = false) {
  return portable(boundPath(location.root, location.value.path as string), location.value.project as string, manageBase);
}
function legacy(root: string, project: string, manageBase = false): Location {
  const app = new Shortbow(root, project, undefined, manageBase);
  app.destination({ project });
  return { project, app, path: app.projectDirectory(project) };
}
function combine(locations: Location[]) {
  const result = new Map<string, Location>();
  for (const item of locations) {
    const path = realpathSync(item.path), existing = result.get(item.project);
    if (existing && realpathSync(existing.path) !== path) fail(`Ambiguous project ${item.project}: ${existing.path}, ${item.path}; select --project-dir`, 3);
    for (const other of result.values()) {
      const otherPath = realpathSync(other.path);
      if (other.project !== item.project && (inside(otherPath, path) || inside(path, otherPath))) fail(`Overlapping project directories: ${other.path}, ${item.path}`, 3);
    }
    // Prefer the legacy store if both locators identify it; its lock and ledger still live at work_root.
    if (!existing || !item.app.directProject) result.set(item.project, item);
  }
  return [...result.values()];
}

export class Workspace {
  private exact(project: string, config: ReturnType<typeof snapshot>, bound?: ReturnType<typeof binding>) {
    const declared = entry(config.projects, project);
    const local = config.root && join(config.root, 'projects', project);
    const candidates: Location[] = [];
    if (declared.path) candidates.push(portable(declared.path, project, declared.obsidian_bases));
    if (local && (entryExists(local) || !declared.path && bound?.value.project !== project)) candidates.push(legacy(config.root!, project, declared.obsidian_bases));
    if (bound?.value.version === 2 && bound.value.project === project) candidates.push(checkedBound(bound, declared.obsidian_bases));
    if (!candidates.length) fail(`Unknown project ${project}; register its directory or create it with quest --prefix`);
    return combine(candidates)[0]!;
  }
  select(scope: Scope): Location {
    checkScope(scope);
    if (scope['project-dir'] !== undefined) {
      const project = portable(scope['project-dir']);
      const config = snapshot();
      const local = config.root && join(config.root, 'projects', project.project);
      if (local && entryExists(local) && realpathSync(local) === project.path) return legacy(config.root!, project.project, entry(config.projects, project.project).obsidian_bases);
      return portable(project.path, project.project, entry(config.projects, project.project).obsidian_bases);
    }
    if (scope.project !== undefined) return this.exact(scope.project, snapshot(), binding(false));
    const bound = binding(true);
    const config = snapshot();
    if (bound?.value.version === 2) return checkedBound(bound, entry(config.projects, bound.value.project as string).obsidian_bases);
    const project = (bound?.value.project as string | undefined) ?? config.defaultProject;
    if (project === undefined) {
      if (!config.bytes) loadConfig();
      fail('No default project configured. Create a project with quest --prefix, then run shortbow config set --default-project <id>');
    }
    return this.exact(project, config);
  }
  private known() {
    const config = snapshot();
    const bound = binding(false);
    if (!config.bytes && bound?.value.version !== 2) loadConfig();
    const result: Location[] = [];
    for (const project of Object.keys(config.projects)) {
      if (!validProject(project)) fail(`Invalid projects configuration key: ${project}`);
      const value = entry(config.projects, project);
      if (value.path) result.push(portable(value.path, project, value.obsidian_bases));
    }
    if (config.root) {
      safePath(config.root, config.root);
      const app = new Shortbow(config.root);
      for (const project of app.projects()) {
        const path = app.projectDirectory(project);
        // Keep malformed collection entries available to the existing healer.
        result.push({ app: new Shortbow(config.root, project, undefined, entry(config.projects, project).obsidian_bases), project, path, discovered: true });
      }
    }
    if (bound?.value.version === 2) result.push(checkedBound(bound, entry(config.projects, bound.value.project as string).obsidian_bases));
    return combine(result).sort((a, b) => a.project.localeCompare(b.project));
  }
  forTask(id: string, scope: Scope): Location {
    checkScope(scope);
    if (scope.project !== undefined || scope['project-dir'] !== undefined) return this.select(scope);
    if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
    const matches = this.known().flatMap(location => {
      try { return [{ location, task: location.app.find(id, { project: location.project, discovered: location.discovered }) }]; }
      catch (error) { if (error instanceof Failure && error.message === 'Task not found') return []; throw error; }
    });
    if (matches.length > 1) fail(`Duplicate task ID: ${matches.map(({ task }) => task.path).join(', ')}`, 3);
    if (!matches.length) fail('Task not found');
    return matches[0]!.location;
  }
  private checkPrefix(project: string, path: string, prefix: string) {
    const config = snapshot();
    const locations: string[] = [];
    if (config.root && entryExists(config.root)) {
      const app = new Shortbow(config.root);
      locations.push(...app.projects().map(id => join(app.projectDirectory(id), 'PROJECT.md')));
      const claim = safePath(config.root, join(config.root, '.shortbow', 'prefixes', prefix));
      if (entryExists(claim) && readOwned(config.root, claim).toString() !== project) fail(`Project prefix ${prefix} already belongs to another project`, 3);
    }
    for (const [id] of Object.entries(config.projects)) {
      const registered = entry(config.projects, id).path;
      if (registered) locations.push(join(registered, 'PROJECT.md'));
    }
    const bound = binding(false);
    if (bound?.value.version === 2 && bound.value.project !== project) locations.push(join(boundPath(bound.root, bound.value.path as string), 'PROJECT.md'));
    for (const brief of locations) {
      if (!entryExists(brief) || realpathSync(dirname(brief)) === path) continue;
      const body = decodeText(readOwned(dirname(brief), brief));
      const id = parseNote(body).metadata.project ?? relative(dirname(dirname(brief)), dirname(brief));
      if (typeof id === 'string' && id !== project && readProjectPrefix(body, id) === prefix) fail(`Project prefix ${prefix} already belongs to ${id}`, 3);
    }
  }
  capture(text: string, scope: Scope & { filename?: string; due?: string }) {
    if (!text.trim()) fail('Capture text is required', 2);
    const selected = this.select(scope);
    this.checkPrefix(selected.project, selected.path, selected.app.projectPrefix(selected.project));
    return selected.app.capture(text, { ...scope, project: selected.project });
  }
  list(scope: Scope, allProjects = false, all = false, options: Parameters<Shortbow['list']>[3] = {}) {
    checkScope(scope, allProjects);
    const selected = allProjects ? this.known() : [this.select(scope)];
    const tasks = selected.flatMap(({ app, project, discovered }) => app.list({ project, discovered }, false, all, options));
    if (allProjects && options.sort === 'priority') tasks.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity));
    if (allProjects && options.sort === 'due') tasks.sort((a, b) => (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99'));
    return tasks;
  }
  archive(scope: Scope, all: boolean) {
    checkScope(scope, all);
    if (!all) {
      const { app, project } = this.select(scope);
      return app.archive({ project });
    }
    const selected = this.known();
    // Search the whole set for duplicate IDs before the first move.
    const ids = new Set<string>();
    for (const { app, project, discovered } of selected) for (const task of app.list({ project, discovered }, false, true)) {
      if (task.id && ids.has(task.id)) fail(`Duplicate task ID: ${task.id}`, 3);
      if (task.id) ids.add(task.id);
    }
    return selected.flatMap(({ app, project, discovered }) => app.archive({ project, discovered }));
  }
  healer(scope: Scope, all: boolean) {
    checkScope(scope, all);
    const config = snapshot();
    const bound = binding(!all && scope.project === undefined && scope['project-dir'] === undefined);
    if (config.root && !Object.keys(config.projects).length && bound?.value.version !== 2 && scope['project-dir'] === undefined) return new Shortbow(config.root).healer(scope, all);
    const selected = all ? this.known() : [this.select(scope)];
    return selected.flatMap(({ app, project }) => app.healer({ project }));
  }
  adopt(path: string, expected: string | undefined, scope: Scope) {
    if (scope['project-dir'] !== undefined || scope.project !== undefined) return this.select(scope).app.adopt(path, expected);
    const directory = dirname(resolve(path));
    const location = this.known().find(({ app, project }) => [app.folder(project), app.folder(project, true)].includes(directory));
    if (!location) fail('Adoption requires an immediate project definition');
    return location.app.adopt(path, expected);
  }
  route(id: string, scope: Scope, expected: string | undefined) {
    if (scope.project === undefined && scope['project-dir'] === undefined) fail('Route requires an explicit --project destination', 2);
    const destination = this.select(scope);
    const source = this.forTask(id, {});
    if (source.app.root !== destination.app.root) fail('Routing between independently stored projects is not supported');
    return destination.app.route(id, { project: destination.project }, expected);
  }
  legacyQuest() {
    const { root, bytes } = snapshot();
    if (!bytes) loadConfig();
    if (!root) fail('No work folder configured; pass --project-dir to quest');
    return new Shortbow(root);
  }
  questTarget(name: string, requested: string | undefined, path: string | undefined) {
    if (path === undefined) return this.legacyQuest();
    if (!path.trim()) fail('--project-dir requires a path', 2);
    const directory = canonicalDirectory(path, true);
    const { project } = Shortbow.questIdentity(name, requested);
    return new Shortbow(directory, project, project);
  }
  private checkRegistration(location: Location, config: ReturnType<typeof snapshot>, replace: boolean) {
    const previous = entry(config.projects, location.project).path;
    if (previous && entryExists(previous) && canonicalDirectory(previous) !== location.path) fail(`Retire the old project directory before changing its registration: ${previous}`, 3);
    if (previous && !entryExists(previous) && resolve(previous) !== location.path && !replace) fail(`Project ${location.project} already registered at ${previous}; use --replace`, 3);
    const collection = config.root && new Shortbow(config.root);
    if (collection) for (const id of collection.projects()) {
      const current = realpathSync(collection.projectDirectory(id));
      if (current === location.path && id === location.project) continue;
      if (id === location.project || inside(current, location.path) || inside(location.path, current)) fail(`Conflicting collection project at ${current}`, 3);
    }
    for (const [id] of Object.entries(config.projects)) {
      const path = entry(config.projects, id).path;
      if (id === location.project || !path) continue;
      const current = entryExists(path) ? canonicalDirectory(path) : resolve(path);
      if (inside(current, location.path) || inside(location.path, current)) fail(`Overlapping project directories: ${current}, ${location.path}`, 3);
    }
  }
  register(path: string, replace: boolean) {
    const location = portable(path), config = snapshot();
    this.checkRegistration(location, config, replace);
    const local = config.root && join(config.root, 'projects', location.project);
    if (!local || !entryExists(local) || realpathSync(local) !== location.path) {
      const prefix = readProjectPrefix(decodeText(readOwned(location.path, join(location.path, 'PROJECT.md'))), location.project);
      if (prefix) {
        this.checkPrefix(location.project, location.path, prefix);
        if (config.root) {
          const ledger = safePath(config.root, join(config.root, '.shortbow', 'task-ids'));
          const pattern = new RegExp(`^T-${prefix}[0-9]{5}$`);
          if (entryExists(ledger) && readdirSync(ledger).some(id => pattern.test(id) && !entryExists(safePath(location.path, join(location.path, '.shortbow', 'task-ids', id))))) {
            fail(`Legacy reservations for ${location.project} are missing at ${location.path}; restore the collection directory and run project export before moving`, 3);
          }
        }
      }
      saveEntry(config, location.project, { path: location.path });
    }
    return { project: location.project, path: location.path };
  }
  private planBinding(project: string, directory: string, replace: boolean) {
    const root = localRoot(); if (!root) fail('Not in a local project root (.git, .jj, or .shortbow.json)');
    const existing = markerSnapshot(root), path = join(root, '.shortbow.json');
    if (existing && existing.value.project !== project && !replace) fail('Conflicting project binding; use project link <project> --replace', 3);
    const value = { ...existing?.value, version: 1, project };
    delete (value as Record<string, unknown>).path;
    if (inside(root, directory)) {
      const relativePath = relative(root, directory).split(sep).join('/') || '.';
      boundPath(root, relativePath);
      Object.assign(value, { version: 2, path: relativePath });
    }
    return { value, publish: () => {
      const bytes = JSON.stringify(value, null, 2) + '\n';
      if (existing) guardedReplace(root, path, bytes, existing.hash); else create(root, path, bytes);
      return { project, path, hash: hash(bytes) };
    } };
  }
  link(project: string, replace: boolean) {
    const selected = this.select({ project });
    if (!selected.app.directProject) return selected.app.link(project, replace);
    selected.app.projectPrefix(project);
    return this.planBinding(project, selected.path, replace).publish();
  }
  quest(app: Shortbow, name: string, requested: string | undefined, link: boolean, prefix: string, template: ProjectTemplate) {
    const { project } = Shortbow.questIdentity(name, requested);
    const path = app.projectDirectory(project);
    this.checkPrefix(project, path, prefix);
    if (!app.directProject) {
      if (entry(snapshot().projects, project).path) fail(`Project ${project} is already registered; select --project-dir`, 3);
      return app.quest(name, requested, link, prefix, template);
    }
    const config = snapshot();
    const registration = { app, project, path };
    this.checkRegistration(registration, config, false);
    if (config.root && resolve(config.root, 'projects', project) === path) fail('Use quest without --project-dir to create a collection project', 2);
    const binding = link ? this.planBinding(project, path, false) : undefined;
    if (binding && binding.value.version !== 2) fail('quest --link with --project-dir requires a directory inside the local root', 2);
    if (!entryExists(join(path, 'PROJECT.md'))) for (const area of ['tasks', 'archive']) {
      const folder = safePath(path, join(path, area));
      if (entryExists(folder) && (!lstatSync(folder).isDirectory() || readdirSync(folder).length)) fail(`Project task directory is not empty: ${folder}`, 3);
    }
    else portable(path, project);
    const result = app.quest(name, project, false, prefix, template);
    if (binding) return { ...result, link_path: binding.publish().path };
    saveEntry(config, project, { path });
    return result;
  }
  bases(scope: Scope, enabled: boolean) {
    const { app, project } = this.select(scope), config = snapshot();
    const path = enabled ? app.enableBase(project) : null;
    saveEntry(config, project, { obsidian_bases: enabled });
    return { project, enabled, path };
  }
}
