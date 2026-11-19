import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fail, safePath } from './storage.ts';

// Use a work-root lock because healer can rename several tasks in one operation.
// A holder never removes somebody else's lock or silently recovers a crashed lock.
export function withTaskLock<T>(root: string, run: () => T): T {
  const lock = safePath(root, join(root, '.shortbow-task-lock'));
  try { mkdirSync(lock); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return run(); // No work root, hence no existing task to lock.
    if (code === 'EEXIST') fail(`Shortbow task storage is busy: ${lock}. Retry after the other command finishes.`, 3);
    throw error;
  }
  const owner = lstatSync(lock);
  try { return run(); }
  finally {
    const current = lstatSync(lock);
    if (owner.dev !== current.dev || owner.ino !== current.ino || !current.isDirectory()) fail(`Task lock changed while held: ${lock}`, 3);
    rmdirSync(lock);
  }
}
