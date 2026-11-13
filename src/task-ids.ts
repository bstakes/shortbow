import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validPrefix } from './project.ts';
import { create, ensure, fail, Failure, readOwned, safePath } from './storage.ts';

// Prefix ownership survives project deletion so a historical namespace cannot be
// reassigned. Exclusive creation also arbitrates competing project registrations.
export function claimProjectPrefix(root: string, prefix: string, project: string) {
  if (!validPrefix(prefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
  const directory = safePath(root, join(root, '.shortbow', 'prefixes'));
  ensure(root, directory);
  const path = safePath(root, join(directory, prefix));
  try { create(root, path, project); }
  catch (error) {
    if (!(error instanceof Failure) || error.code !== 3) throw error;
    if (readOwned(root, path).toString() !== project) fail(`Project prefix ${prefix} already belongs to another project`, 3);
  }
}

// Permanent reservations prevent reuse after deletion and arbitrate local writers
// without a lock that could be left behind by a crashed process.
export function reserveTaskId(root: string, prefix: string, existingIds: Iterable<string>) {
  if (!validPrefix(prefix)) fail('Project prefix must contain uppercase letters A-Z only', 2);
  const directory = safePath(root, join(root, '.shortbow', 'task-ids'));
  ensure(root, directory);
  const pattern = new RegExp(`^T-${prefix}(\\d{5})$`);
  const exhausted = () => fail(`Task ID sequence exhausted at T-${prefix}99999`);
  let last = 0;
  for (const id of [...existingIds, ...readdirSync(directory)]) {
    const match = pattern.exec(id);
    if (!match) continue;
    const number = Number(match[1]);
    if (number >= 99999) exhausted();
    last = Math.max(last, number);
  }
  while (last < 99999) {
    const id = `T-${prefix}${String(++last).padStart(5, '0')}`;
    const path = safePath(root, join(directory, id));
    try {
      writeFileSync(path, '', { flag: 'wx' });
      return id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  return exhausted();
}
