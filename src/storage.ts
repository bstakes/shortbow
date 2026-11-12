import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class Failure extends Error { constructor(message: string, public code = 1) { super(message); } }
export function fail(message: string, code = 1): never { throw new Failure(message, code); }
export const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const freshId = () => `T-${randomUUID()}`;
export function safePath(root: string, path: string) {
  root = resolve(root); path = resolve(path);
  const rel = relative(root, path);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail('Path escapes owned storage');
  let current = root;
  for (const part of ['', ...rel.split(sep).filter(Boolean)]) {
    if (part) current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) fail(`Symlink is not allowed: ${current}`); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  return path;
}
export function readOwned(root: string, path: string): Buffer { safePath(root, path); return readFileSync(path); }
export function ensure(root: string, dir: string) { safePath(root, dir); mkdirSync(dir, { recursive: true }); safePath(root, dir); }
export function create(root: string, path: string, bytes: string | Uint8Array) {
  safePath(root, path); ensure(root, dirname(path));
  const temp = join(dirname(path), `.shortbow-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, bytes, { flag: 'wx' });
    safePath(root, path);
    // An exclusive hard-link publishes complete bytes without clobbering a note.
    linkSync(temp, path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') fail(`Destination exists: ${path}`, 3);
    throw e;
  } finally { try { rmSync(temp, { force: true }); } catch { /* retain the original failure */ } }
}
export function guardedReplace(root: string, path: string, bytes: string | Uint8Array, expected: string) {
  safePath(root, path);
  const temp = join(dirname(path), `.shortbow-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, bytes, { flag: 'wx' });
    if (hash(readOwned(root, path)) !== expected) fail(`Stale content: ${path}`, 3);
    renameSync(temp, path);
  } finally { try { rmSync(temp, { force: true }); } catch { /* retain the original failure */ } }
}
export function checkHash(bytes: Uint8Array, expected: string | undefined, required = false) {
  if (!expected && required) fail('--if-match is required', 2);
  if (expected && hash(bytes) !== expected) fail('Stale content hash', 3);
}
export const present = existsSync;
