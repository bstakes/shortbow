import { linkSync, lstatSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { fail, readOwned, safePath } from './storage.ts';
import { decodeText, identity, parseNote } from './notes.ts';
import { guardPendingRoute, supportContainer } from './route.ts';
import { ensureSupportOwner, findOwnedSupport, resolveSupport, supportDirectory } from './task-support.ts';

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

// Active and archived records share one project-wide name namespace.
export function assertTaskNameAvailable(root: string, folders: string[], filename: string, excluded: string[] = []) {
  const target = taskFilename(filename).slice(0, -3);
  for (const folder of folders) {
    if (!supportContainer(root, folder)) continue;
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (excluded.includes(path)) continue;
      let stem: string;
      try { stem = taskFilename(name.endsWith('.md') ? name : `${name}.md`).slice(0, -3); }
      catch { continue; }
      if (stem === target) fail(`Task filename collision: ${path}`, 3);
    }
  }
}

export function healTaskFilenames(root: string, folders: string[], report: { renamed: { from: string; to: string }[]; issues: string[] }, directProject?: string) {
  const identities = new Map<string, string[]>();
  for (const folder of folders) for (const name of readdirSync(safePath(root, folder))) {
    if (!name.endsWith('.md')) continue;
    const path = join(folder, name);
    try {
      const task = identity(parseNote(decodeText(readOwned(root, path))), true);
      if (task?.id) identities.set(task.id, [...(identities.get(task.id) ?? []), path]);
    } catch { /* The per-note repair reports malformed and unsafe definitions below. */ }
  }
  for (const folder of folders) for (const name of readdirSync(safePath(root, folder)).sort()) {
    if (!name.endsWith('.md')) continue;
    const from = join(folder, name);
    try {
      safePath(root, from);
      if (!lstatSync(from).isFile()) continue;
      const task = identity(parseNote(decodeText(readOwned(root, from))), true);
      if (!task) continue;
      if (task.id && identities.get(task.id)!.length > 1) fail(`Duplicate task ID: ${task.id}`, 3);
      const target = taskFilename(name), to = join(folder, target);
      if (task.id) guardPendingRoute(root, task.id, directProject);
      let sourceSupport = task.id ? resolveSupport(root, from, task.id) : supportDirectory(from);
      if (task.id) {
        const owned = folders.flatMap(area => findOwnedSupport(root, area, task.id!));
        if (owned.length > 1 || (owned.length === 1 && supportContainer(root, sourceSupport) && owned[0] !== sourceSupport)) fail(`Ambiguous task support: ${from}`, 3);
        if (owned.length === 1) sourceSupport = owned[0]!;
      }
      const hasSupport = task.id !== null && supportContainer(root, sourceSupport);
      const destinationSupport = supportDirectory(to);
      assertTaskNameAvailable(root, folders, target, [from, ...(hasSupport ? [sourceSupport] : [])]);
      if (hasSupport) ensureSupportOwner(root, sourceSupport, task.id!);
      if (target !== name) {
        safePath(root, to);
        let destination;
        try { destination = lstatSync(to); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        if (destination) {
          const source = lstatSync(from);
          // A case-only rename on a case-insensitive volume names the same entry.
          if (readdirSync(folder).includes(target) || name.toLowerCase() !== target || source.dev !== destination.dev || source.ino !== destination.ino) fail(`Task filename collision: ${to}`, 3);
          renameSync(from, to);
        } else {
          linkSync(from, to);
          unlinkSync(from);
        }
        report.renamed.push({ from, to });
      }
      if (hasSupport && sourceSupport !== destinationSupport) {
        safePath(root, sourceSupport); safePath(root, destinationSupport);
        if (supportContainer(root, destinationSupport)) {
          const source = lstatSync(sourceSupport), destination = lstatSync(destinationSupport);
          if (readdirSync(dirname(destinationSupport)).includes(basename(destinationSupport)) ||
              source.dev !== destination.dev || source.ino !== destination.ino) fail(`Task support collision: ${destinationSupport}`, 3);
        }
        renameSync(sourceSupport, destinationSupport);
        report.renamed.push({ from: sourceSupport, to: destinationSupport });
      }
    } catch (error) { report.issues.push(`${from}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}
