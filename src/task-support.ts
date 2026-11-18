import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { create, fail, readOwned, safePath } from './storage.ts';

const ownerFile = '.shortbow-task-id';

export function supportDirectory(definition: string): string {
  return join(dirname(definition), basename(definition, '.md'));
}

function directory(root: string, folder: string): boolean {
  safePath(root, folder);
  let stat;
  try { stat = lstatSync(folder); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  if (!stat.isDirectory()) fail(`Unsafe support container: ${folder}`, 3);
  readdirSync(folder);
  return true;
}

function owner(root: string, folder: string): string | undefined {
  const path = safePath(root, join(folder, ownerFile));
  try {
    if (!lstatSync(path).isFile()) fail(`Unsafe support ownership marker: ${path}`, 3);
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  const id = readOwned(root, path).toString().trim();
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail(`Invalid support ownership marker: ${path}`, 3);
  return id;
}

function validateOwner(root: string, folder: string, id: string) {
  const existing = owner(root, folder);
  if (existing !== undefined && existing !== id) fail(`Support ownership mismatch: ${folder}`, 3);
  return existing;
}

export function resolveSupport(root: string, definition: string, id: string): string {
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
  const canonical = supportDirectory(definition), legacy = join(dirname(definition), id);
  const canonicalExists = directory(root, canonical);
  const legacyExists = legacy !== canonical && directory(root, legacy);
  if (canonicalExists && legacyExists) {
    const a = lstatSync(canonical), b = lstatSync(legacy);
    if (a.dev !== b.dev || a.ino !== b.ino) fail(`Ambiguous task support: ${canonical} and ${legacy}`, 3);
  }
  const owned = findOwnedSupport(root, dirname(definition), id);
  if (owned.length > 1) fail(`Ambiguous task support ownership: ${id}`, 3);
  if (canonicalExists || legacyExists) {
    const folder = canonicalExists ? canonical : legacy;
    const existingOwner = validateOwner(root, folder, id);
    if (existingOwner === undefined && !legacyExists && canonical !== legacy) fail(`Unowned support directory collision: ${folder}`, 3);
    const stat = lstatSync(folder);
    // Return the listed spelling, not an alias that owned-directory guards reject.
    const actual = readdirSync(dirname(folder)).find(name => {
      const candidate = lstatSync(join(dirname(folder), name));
      return candidate.isDirectory() && candidate.dev === stat.dev && candidate.ino === stat.ino;
    });
    if (actual === undefined) fail(`Support directory disappeared: ${folder}`, 3);
    const resolved = safePath(root, join(dirname(folder), actual));
    if (owned.length && owned[0] !== resolved) fail(`Ambiguous task support: ${resolved} and ${owned[0]}`, 3);
    return resolved;
  }
  return owned[0] ?? canonical;
}

export function ensureSupportOwner(root: string, folder: string, id: string): void {
  if (!/^T-[A-Za-z0-9_-]+$/.test(id)) fail('Invalid task ID', 2);
  if (directory(root, folder) && validateOwner(root, folder, id) !== undefined) return;
  create(root, join(folder, ownerFile), `${id}\n`);
}

// Scan only sibling directories. Links are unrelated entries, never search targets.
// Invalid or unreadable markers fail closed so the healer can report them.
export function findOwnedSupport(root: string, folder: string, id: string): string[] {
  safePath(root, folder);
  const matches: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const path = safePath(root, join(folder, entry.name));
    if (owner(root, path) === id) matches.push(path);
  }
  return matches.sort();
}
