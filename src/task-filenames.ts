import { linkSync, lstatSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fail, readOwned, safePath } from './storage.ts';
import { decodeText, identity, parseNote } from './notes.ts';
import { guardPendingRoute } from './route.ts';

// The filename stem is also the default Obsidian title. Identity stays in metadata.
export function taskFilename(name: string): string {
  if (!name.trim() || name.startsWith('.') || /[/\\\x00-\x1f\x7f]/.test(name) || (extname(name) !== '' && extname(name) !== '.md')) {
    fail('Task filename must be a single visible name with an optional .md extension', 2);
  }
  const stem = name.endsWith('.md') ? name.slice(0, -3) : name;
  const normalized = stem.normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1-$2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1-$2')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  if (!normalized) fail('Task filename must contain a letter or number', 2);
  return `${normalized}.md`;
}

export function healTaskFilenames(root: string, folder: string, report: { renamed: { from: string; to: string }[]; issues: string[] }) {
  const names = readdirSync(safePath(root, folder)).sort();
  const plans: { from: string; to: string; name: string; target: string }[] = [];
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    const from = join(folder, name);
    try {
      safePath(root, from);
      if (!lstatSync(from).isFile()) continue;
      const task = identity(parseNote(decodeText(readOwned(root, from))), true);
      if (!task) continue;
      const target = taskFilename(name);
      if (target === name) continue;
      if (task.id) guardPendingRoute(root, task.id);
      plans.push({ from, to: join(folder, target), name, target });
    } catch (error) { report.issues.push(`${from}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  for (const plan of plans) {
    const { from, to, name, target } = plan;
    try {
      if (plans.some(other => other !== plan && other.target === target)) fail(`Task filename collision: ${to}`, 3);
      safePath(root, from); safePath(root, to);
      let destination;
      try { destination = lstatSync(to); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (destination) {
        const source = lstatSync(from);
        // On case-insensitive volumes a case-only destination names the source.
        // A separately listed entry, including a hard link, is still a collision.
        if (names.includes(target) || name.toLowerCase() !== target || source.dev !== destination.dev || source.ino !== destination.ino) {
          fail(`Task filename collision: ${to}`, 3);
        }
        renameSync(from, to);
      } else {
        // Exclusive publication cannot clobber a destination created after preflight.
        linkSync(from, to);
        unlinkSync(from);
      }
      report.renamed.push({ from, to });
    } catch (error) { report.issues.push(`${from}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}
