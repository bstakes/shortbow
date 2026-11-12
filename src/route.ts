import { existsSync, lstatSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { checkHash, create, ensure, fail, hash, readOwned, safePath } from './storage.ts';

interface Move { from: string; to: string; digest: string; directory: boolean }
interface Journal { version: 1; id: string; project: string | null; moves: Move[] }
export type RouteBoundary = 'journal-saved' | 'support-moved' | 'definition-moved';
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
  const source = join(dirname(from), id), destination = join(dirname(to), id);
  if (supportContainer(root, source)) treeHash(root, source);
  if (from !== to && supportContainer(root, destination)) fail('Route destination collision', 3);
}
export function journalPath(root: string, id: string) { return safePath(root, join(root, '.shortbow/routes', `${id}.json`)); }
function validDefinition(root: string, path: string, id: string) {
  safePath(root, path);
  const rel = path.slice(resolve(root).length + 1).replaceAll('\\', '/');
  if (!/^(unassigned|projects\/[a-z0-9][a-z0-9_-]*\/tasks)\/[^/]+\.md$/.test(rel)) fail('Invalid route journal definition');
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid route identity');
}
function loadJournal(root: string, id: string): Journal | null {
  const path = journalPath(root, id);
  if (!existsSync(path)) return null;
  const j = JSON.parse(readOwned(root, path).toString()) as Journal;
  if (j.version !== 1 || j.id !== id || !Array.isArray(j.moves) || j.moves.length < 1 || j.moves.length > 2) fail('Invalid route journal');
  const definition = j.moves[j.moves.length - 1]!;
  if (definition.directory !== false) fail('Invalid route journal');
  for (const p of [definition.from, definition.to]) { if (typeof p !== 'string' || p !== resolve(p)) fail('Invalid route path'); validDefinition(root, p, id); }
  if (definition.from === definition.to || basename(definition.from) !== basename(definition.to)) fail('Invalid route journal');
  if (j.project !== null && (typeof j.project !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(j.project))) fail('Invalid route project');
  const destination = j.project === null ? join(root, 'unassigned') : join(root, 'projects', j.project, 'tasks');
  if (dirname(definition.to) !== destination) fail('Route journal destination mismatch');
  if (j.moves.length === 2) {
    const support = j.moves[0]!;
    if (support.directory !== true || support.from !== join(dirname(definition.from), id) || support.to !== join(dirname(definition.to), id)) fail('Invalid route support journal');
  }
  for (const m of j.moves) if (typeof m.digest !== 'string' || !/^[a-f0-9]{64}$/.test(m.digest)) fail('Invalid route digest');
  return j;
}
// A pending journal owns both endpoints until the original route is retried.
export function guardPendingRoute(root: string, id: string) {
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
  const j = loadJournal(root, id);
  if (!j) return;
  const def = j.moves[j.moves.length - 1]!;
  fail(`Pending route journal ${journalPath(root, id)}: ${def.from} -> ${def.to}; retry the original route before mutating this task`, 3);
}
function checkAbsentSupport(root: string, j: Journal) {
  if (j.moves.length !== 1) return;
  const def = j.moves[0]!;
  for (const endpoint of [def.from, def.to]) {
    const support = safePath(root, join(dirname(endpoint), j.id));
    if (existsSync(support)) fail(`Route support appeared: ${support}; pending journal ${journalPath(root, j.id)} (${def.from} -> ${def.to})`, 3);
  }
}
export function resumeRoute(root: string, id: string, project: string | null, expected: string | undefined, hook?: RouteHook): string | null {
  const j = loadJournal(root, id); if (!j) return null;
  if (j.project !== project) fail('An interrupted route must be retried to its original destination', 3);
  const def = j.moves[j.moves.length - 1]!;
  checkAbsentSupport(root, j);
  const defPath = existsSync(def.from) ? def.from : def.to;
  checkHash(readOwned(root, defPath), expected, true);
  // Check every remaining source and completed destination before continuing.
  for (const m of j.moves) {
    safePath(root, m.from); safePath(root, m.to);
    if (existsSync(m.from) && existsSync(m.to)) fail(`Route destination exists: ${m.to}`, 3);
    const existing = existsSync(m.from) ? m.from : m.to;
    if (!existsSync(existing)) fail('Interrupted route is missing a recorded file');
    if (treeHash(root, existing) !== m.digest) fail('Route content changed during interruption', 3);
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
export function startRoute(root: string, id: string, from: string, to: string, project: string | null, expected: string | undefined, hook?: RouteHook) {
  checkHash(readOwned(root, from), expected, true);
  preflightSupport(root, id, from, to);
  if (from === to) return to;
  const fromSupport = safePath(root, join(dirname(from), id));
  const toSupport = safePath(root, join(dirname(to), id));
  safePath(root, to);
  if (existsSync(to) || existsSync(toSupport)) fail('Route destination collision', 3);
  const moves: Move[] = [];
  if (existsSync(fromSupport)) moves.push({ from: fromSupport, to: toSupport, digest: treeHash(root, fromSupport), directory: true });
  moves.push({ from, to, digest: hash(readOwned(root, from)), directory: false });
  const j: Journal = { version: 1, id, project, moves };
  create(root, journalPath(root, id), JSON.stringify(j) + '\n');
  hook?.('journal-saved');
  return resumeRoute(root, id, project, expected, hook)!;
}
