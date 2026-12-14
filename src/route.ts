import { existsSync, lstatSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { checkHash, create, ensure, fail, guardedReplace, hash, readOwned, safePath } from './storage.ts';
import { identity, parseNote } from './notes.ts';
import { ensureSupportOwner, resolveSupport, supportDirectory } from './task-support.ts';

export type MoveOperation = 'route' | 'archive' | 'reopen';
export interface Move { from: string; to: string; digest: string; directory: boolean }
export interface Journal {
  version: 1 | 2; id: string; project: string; moves: Move[];
  operation?: 'archive' | 'reopen';
  completion?: { before: string; content: string };
}
type StoredJournal = Omit<Journal, 'moves'> & { moves: Move[] };
export type RouteBoundary = 'journal-saved' | 'completion-saved' | 'support-moved' | 'definition-moved';
// Test-only dependency injection at consequential filesystem boundaries; no CLI flags.
export type RouteHook = (boundary: RouteBoundary) => void;
function treeHash(root: string, path: string): string {
  safePath(root, path);
  const stat = lstatSync(path);
  if (stat.isFile()) return hash(readOwned(root, path));
  if (!stat.isDirectory()) fail('Unsupported supporting file');
  return hash(JSON.stringify(readdirSync(path).sort().map(name => [name, treeHash(root, join(path, name))])));
}
// Missing support is normal. Existing support must be an accessible directory;
// lstat/safePath reject links before any enumeration or destination preparation.
export function supportContainer(root: string, path: string): boolean {
  safePath(root, path);
  let stat;
  try { stat = lstatSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  if (!stat.isDirectory()) fail(`Unsafe support container: ${path}`, 3);
  readdirSync(path);
  return true;
}
export function preflightSupport(root: string, id: string, from: string, to: string) {
  const source = resolveSupport(root, from, id);
  if (supportContainer(root, source)) treeHash(root, source);
  if (from !== to) {
    for (const destination of supportPaths(to, id)) {
      if (supportContainer(root, destination)) fail('Route destination collision', 3);
    }
  }
}
export function journalPath(root: string, id: string, _directProject?: string) { return safePath(root, join(root, '.shortbow/routes', `${id}.json`)); }
function validDirectProject(project: string | undefined): project is string {
  return typeof project === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(project);
}
function projectDirectory(root: string, project: string, directProject?: string) {
  if (directProject !== undefined) {
    if (!validDirectProject(directProject) || project !== directProject) fail('Invalid direct project');
    return resolve(root);
  }
  return join(root, 'projects', project);
}
function portablePath(root: string, path: string): string {
  safePath(root, path);
  const rel = relative(resolve(root), resolve(path));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) fail('Invalid portable route path');
  return rel.split(sep).join('/');
}
function absolutePortablePath(root: string, path: string): string {
  if (typeof path !== 'string' || !/^(tasks|archive)\/[^/\\]+$/.test(path)) fail('Invalid portable route path');
  return safePath(root, join(resolve(root), ...path.split('/')));
}
function validDefinition(root: string, path: string, id: string, directProject?: string) {
  safePath(root, path);
  const rel = relative(resolve(root), resolve(path)).split(sep).join('/');
  const pattern = directProject === undefined
    ? /^projects\/[a-z0-9][a-z0-9_-]*\/(tasks|archive)\/[^/]+\.md$/
    : /^(tasks|archive)\/[^/]+\.md$/;
  if (!pattern.test(rel)) fail('Invalid route journal definition');
  if (['', '.', '..'].includes(basename(path, '.md'))) fail('Invalid route journal definition');
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid route identity');
}
function ownedSupportMove(root: string, id: string, support: Move, definition: Move): boolean {
  if (typeof support.from !== 'string' || support.from !== resolve(support.from) ||
      dirname(support.from) !== dirname(definition.from) ||
      !/^[^.][^/\\\\]*$/.test(basename(support.from)) ||
      support.to !== supportDirectory(definition.to)) return false;
  safePath(root, support.from); safePath(root, support.to);
  // Renamed definitions may retain an owned old-stem folder. After the move,
  // the destination marker proves the same ownership without changing bytes.
  const folder = existsSync(support.from) ? support.from : support.to;
  const marker = safePath(root, join(folder, '.shortbow-task-id'));
  try { return readOwned(root, marker).toString().trim() === id; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
function validateJournal(root: string, id: string, stored: StoredJournal, directProject?: string): Journal {
  const expectedVersion = directProject === undefined ? 1 : 2;
  if (!stored || stored.version !== expectedVersion || stored.id !== id || !Array.isArray(stored.moves) || stored.moves.length < 1 || stored.moves.length > 2) fail('Invalid route journal');
  if (directProject !== undefined && !validDirectProject(directProject)) fail('Invalid direct project');
  const j: Journal = stored.version === 2
    ? { ...stored, moves: stored.moves.map(move => ({ ...move, from: absolutePortablePath(root, move.from), to: absolutePortablePath(root, move.to) })) }
    : stored;
  const definition = j.moves[j.moves.length - 1]!;
  if (!definition || definition.directory !== false) fail('Invalid route journal');
  if (j.operation !== undefined && j.operation !== 'archive' && j.operation !== 'reopen') fail('Invalid route operation');
  for (const p of [definition.from, definition.to]) { if (typeof p !== 'string' || p !== resolve(p)) fail('Invalid route path'); validDefinition(root, p, id, directProject); }
  if (definition.from === definition.to || basename(definition.from) !== basename(definition.to)) fail('Invalid route journal');
  if (typeof j.project !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(j.project)) fail('Invalid route project');
  const destination = projectDirectory(root, j.project, directProject);
  if (!['tasks', 'archive'].some(area => dirname(definition.to) === join(destination, area))) fail('Route journal destination mismatch');
  if (j.operation !== undefined) {
    const fromArea = j.operation === 'archive' ? 'tasks' : 'archive';
    const toArea = j.operation === 'archive' ? 'archive' : 'tasks';
    if (dirname(definition.from) !== join(destination, fromArea) ||
        dirname(definition.to) !== join(destination, toArea)) fail('Invalid completion move');
    const c = j.completion;
    if (!c || typeof c.before !== 'string' || !/^[a-f0-9]{64}$/.test(c.before) ||
        typeof c.content !== 'string' || hash(c.content) !== definition.digest) fail('Invalid route completion');
    const task = identity(parseNote(c.content));
    if (!task || task.id !== id || task.done !== (j.operation === 'archive')) fail('Invalid route completion identity');
  } else if (j.completion !== undefined) fail('Unexpected route completion');
  if (j.moves.length === 2) {
    const support = j.moves[0]!;
    if (!support || support.directory !== true ||
        (!supportPaths(definition.from, id).includes(support.from) && !ownedSupportMove(root, id, support, definition)) ||
        !supportPaths(definition.to, id).includes(support.to) ||
        // Old version 1 journals used ID folders at both endpoints. New ones
        // always target the definition stem, including when moving legacy support.
        (support.to !== supportDirectory(definition.to) && support.from !== join(dirname(definition.from), id))) fail('Invalid route support journal');
  }
  for (const m of j.moves) if (!m || typeof m.digest !== 'string' || !/^[a-f0-9]{64}$/.test(m.digest)) fail('Invalid route digest');
  return j;
}
export function pendingRoute(root: string, id: string, directProject?: string): Journal | null {
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
  const path = journalPath(root, id, directProject);
  if (!existsSync(path)) return null;
  return validateJournal(root, id, JSON.parse(readOwned(root, path).toString()), directProject);
}
// A pending journal owns both endpoints until the original operation is retried.
export function guardPendingRoute(root: string, id: string, directProject?: string) {
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
  const j = pendingRoute(root, id, directProject);
  if (!j) return;
  const def = j.moves[j.moves.length - 1]!;
  const operation = j.operation ?? 'route';
  fail(`Pending ${operation} journal ${journalPath(root, id, directProject)}: ${def.from} -> ${def.to}; retry the original ${operation} before mutating this task`, 3);
}
function supportPaths(definition: string, id: string): string[] {
  return [...new Set([supportDirectory(definition), join(dirname(definition), id)])];
}
function checkAbsentSupport(root: string, j: Journal) {
  const def = j.moves[j.moves.length - 1]!;
  const recorded = j.moves.filter(move => move.directory).flatMap(move => [move.from, move.to]);
  for (const endpoint of [def.from, def.to]) {
    for (const candidate of supportPaths(endpoint, j.id)) {
      const support = safePath(root, candidate);
      if (recorded.includes(support) || !supportContainer(root, support)) continue;
      // Case-insensitive filesystems can expose the same directory through the
      // stem and legacy ID spelling. That is one container, not a late arrival.
      const stat = lstatSync(support);
      const recordedAlias = recorded.some(path => {
        safePath(root, path);
        if (!existsSync(path)) return false;
        const other = lstatSync(path);
        return stat.dev === other.dev && stat.ino === other.ino;
      });
      if (!recordedAlias) fail(`Route support appeared: ${support}; pending journal ${journalPath(root, j.id)} (${def.from} -> ${def.to})`, 3);
    }
  }
}
export function resumeRoute(root: string, id: string, project: string, expected: string | undefined, hook?: RouteHook, operation: MoveOperation = 'route', directProject?: string): string | null {
  const j = pendingRoute(root, id, directProject); if (!j) return null;
  const def = j.moves[j.moves.length - 1]!;
  const context = `pending journal ${journalPath(root, id, directProject)} (${def.from} -> ${def.to})`;
  if (j.project !== project) fail(`An interrupted route must be retried to its original destination; ${context}`, 3);
  if ((j.operation ?? 'route') !== operation) fail(`An interrupted move must be retried with its original operation; ${context}`, 3);
  checkAbsentSupport(root, j);
  const defPath = existsSync(def.from) ? def.from : def.to;
  if (!j.completion) checkHash(readOwned(root, defPath), expected, true);
  else if (expected !== undefined && expected !== j.completion.before && expected !== def.digest) fail('Stale content hash', 3);
  // Check every remaining source and completed destination before continuing.
  for (const m of j.moves) {
    safePath(root, m.from); safePath(root, m.to);
    if (existsSync(m.from) && existsSync(m.to)) fail(`Route destination exists: ${m.to}`, 3);
    const existing = existsSync(m.from) ? m.from : m.to;
    if (!existsSync(existing)) fail('Interrupted route is missing a recorded file');
    const digest = treeHash(root, existing);
    if (digest !== m.digest && !(m === def && j.completion && existing === def.from && digest === j.completion.before)) fail('Route content changed during interruption', 3);
  }
  // Completion is changed only after every support and collision precondition is checked.
  if (j.completion) {
    if (hash(readOwned(root, defPath)) !== def.digest) {
      guardedReplace(root, defPath, j.completion.content, j.completion.before);
    }
    hook?.('completion-saved');
  }
  for (const m of j.moves) {
    checkAbsentSupport(root, j);
    if (existsSync(m.from)) {
      ensure(root, dirname(m.to)); safePath(root, m.to);
      if (existsSync(m.to)) fail('Route destination exists', 3);
      if (treeHash(root, m.from) !== m.digest) fail('Route source changed', 3);
      renameSync(m.from, m.to);
    }
    hook?.(m.directory ? 'support-moved' : 'definition-moved');
  }
  rmSync(journalPath(root, id));
  return def.to;
}
export function startRoute(root: string, id: string, from: string, to: string, project: string, expected: string | undefined, hook?: RouteHook, transition?: { operation: 'archive' | 'reopen'; content: string }, directProject?: string) {
  const original = readOwned(root, from);
  checkHash(original, expected, true);
  preflightSupport(root, id, from, to);
  if (from === to) {
    if (transition) fail('Invalid completion move');
    return to;
  }
  const fromSupport = resolveSupport(root, from, id);
  const toSupport = safePath(root, supportDirectory(to));
  safePath(root, to);
  if (existsSync(to) || existsSync(toSupport)) fail('Route destination collision', 3);
  const moves: Move[] = [];
  if (existsSync(fromSupport)) {
    // Establish ownership before hashing so migration and interrupted retries
    // retain the association even when the definition is renamed later.
    ensureSupportOwner(root, fromSupport, id);
    moves.push({ from: fromSupport, to: toSupport, digest: treeHash(root, fromSupport), directory: true });
  }
  moves.push({ from, to, digest: hash(transition ? transition.content : original), directory: false });
  const j: Journal = { version: directProject === undefined ? 1 : 2, id, project, moves };
  if (transition) {
    j.operation = transition.operation;
    j.completion = { before: hash(original), content: transition.content };
  }
  const stored: StoredJournal = j.version === 2
    ? { ...j, moves: j.moves.map(move => ({ ...move, from: portablePath(root, move.from), to: portablePath(root, move.to) })) }
    : j;
  validateJournal(root, id, stored, directProject);
  create(root, journalPath(root, id, directProject), JSON.stringify(stored) + '\n');
  hook?.('journal-saved');
  return resumeRoute(root, id, project, expected, hook, transition?.operation ?? 'route', directProject)!;
}
