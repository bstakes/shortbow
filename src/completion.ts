import { basename } from 'node:path';
import { aliases, allowed, commandGroups, commandKey, commandOperands, discussions, flags, optionsFor, repeatable, takesTaskId, valued } from './commands.ts';
import { completionScript } from './completion-shells.ts';
import { parseNote } from './notes.ts';
import type { Shortbow, Scope } from './shortbow.ts';
import { Workspace } from './workspace.ts';
import { fail } from './storage.ts';

export interface CompletionContext {
  key: string;
  taskPosition: boolean;
  prefix: string;
  scope: Scope;
  allProjects: boolean;
  all: boolean;
  flagNames?: string[];
}

// COMP_WORDS and zsh words retain syntactic quotes and escapes. Strip only
// those static delimiters. Never eval, expand variables, or run substitutions.
function shellWord(word: string): string {
  let result = '', quote = '';
  for (let i = 0; i < word.length; i++) {
    const char = word[i]!;
    if (quote === "'") {
      if (char === "'") quote = '';
      else result += char;
    } else if (char === '\\' && i + 1 < word.length) {
      const next = word[i + 1]!;
      if (!quote || '$`"\\\n'.includes(next)) {
        if (next !== '\n') result += next;
        i++;
      } else result += char;
    } else if (char === quote) quote = '';
    else if (!quote && (char === "'" || char === '"')) quote = char;
    else result += char;
  }
  return result;
}

// Parse only context, never inputs or required write operands. Options share the
// executable's command metadata, so completion cannot grant unsupported scope.
export function completionContext(words: string[], cursor: number): CompletionContext | null {
  if (!Number.isSafeInteger(cursor) || cursor < 1 || cursor > words.length) return null;
  words = words.map(shellWord);
  if (cursor === words.length) words.push('');
  const command = words[1];
  if (!command || cursor <= 1) return null;
  const grouped = commandGroups.includes(command);
  if (grouped && cursor <= 2) return null;
  const key = commandKey(command, grouped ? words[2] : undefined);
  const allowed = optionsFor(key);
  if (!allowed) return null;
  const options: Record<string, string | boolean> = {};
  const seen = new Set<string>();
  let operands = 0, literal = false, taskPosition = false;
  let flagPrefix: string | undefined;
  const discussion = Object.hasOwn(discussions, key) ? discussions[key] : undefined;
  const textAfter = key === 'quiver add' ? 0 : discussion?.content === 'text' ? discussion.operands : undefined;
  const requiredOperands = commandOperands(key) ?? 0;
  for (let i = grouped ? 3 : 2; i < words.length; i++) {
    const word = words[i]!;
    if (i === cursor && !literal && (word.startsWith('-') || (word === '' && operands >= requiredOperands))) {
      flagPrefix = word;
      continue;
    }
    if (!literal && word === '--') {
      if (i === cursor) return null;
      literal = true;
      continue;
    }
    if (!literal && word.startsWith('--')) {
      if (i === cursor) return null;
      const option = word.slice(2);
      if (!allowed.includes(option) || (seen.has(option) && !repeatable.has(option))) return null;
      seen.add(option);
      if (flags.has(option)) options[option] = true;
      else if (valued.has(option) || repeatable.has(option)) {
        const value = words[i + 1];
        if (i + 1 === cursor || value === undefined || value.startsWith('--')) return null;
        options[option] = value;
        i++;
      } else return null;
    } else {
      if (i === cursor) taskPosition = operands === 0 && takesTaskId(key);
      operands++;
      // Text beyond required discussion operands is not parsed as options.
      if (textAfter !== undefined && operands > textAfter) break;
    }
  }
  return {
    key, taskPosition, prefix: words[cursor]!,
    // Route's --project selects the destination, not the source task scope.
    scope: key === 'route' ? {} : { ...(typeof options.project === 'string' ? { project: options.project } : {}), ...(typeof options['project-dir'] === 'string' ? { 'project-dir': options['project-dir'] } : {}) },
    allProjects: options['all-projects'] === true,
    all: options.all === true,
    flagNames: flagPrefix === undefined ? undefined : [...allowed, 'help']
      .filter(option => (!seen.has(option) || repeatable.has(option))
        && !(['project', 'project-dir', 'all-projects'].includes(option) && key !== 'quest' && ['project', 'project-dir', 'all-projects'].some(other => other !== option && seen.has(other))))
      .map(option => `--${option}`).filter(option => option.startsWith(flagPrefix!)).sort(),
  };
}

function displayText(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function completionTitle(task: { id: string | null; path: string; content: string }): string {
  const stem = basename(task.path, '.md');
  if (stem.toLowerCase() !== task.id?.toLowerCase()) return displayText(stem) || task.id || '';
  const body = task.content.slice(parseNote(task.content).end);
  const line = body.split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith('<!--') && !/^#{1,6}\s+(Original capture|Current brief)$/i.test(line));
  return displayText(line?.replace(/^#{1,6}\s+/, '') ?? stem) || task.id || '';
}

function commandCandidates(words: string[], cursor: number): string | null {
  const group = shellWord(words[1] ?? '');
  if (cursor !== 1 && !(cursor === 2 && [...commandGroups, 'completion'].includes(group))) return null;
  // Derive public names and aliases from the same inventory as validation.
  // The completion protocol itself is internal; only shell modes are offered.
  const keys = [...Object.keys(allowed), ...Object.keys(discussions), ...Object.keys(aliases), 'completion bash', 'completion zsh'];
  const preceding = cursor === 1 ? '' : `${group} `;
  const prefix = shellWord(words[cursor] ?? '');
  if (prefix.startsWith('-')) return '--help'.startsWith(prefix) ? '--help\t\n' : '';
  const names = new Set(keys.filter(key => key.startsWith(preceding)).map(key => key.slice(preceding.length).split(' ')[0]!));
  return [...names].filter(name => name.startsWith(prefix)).sort().map(name => `${name}\t\n`).join('');
}

export function completionCandidates(words: string[], cursor: number, app?: Pick<Shortbow, 'list'>): string {
  if (!Number.isSafeInteger(cursor) || cursor < 1 || cursor > words.length) return '';
  const commands = commandCandidates(words, cursor);
  if (commands !== null) return commands;
  const context = completionContext(words, cursor);
  if (context?.flagNames !== undefined) return context.flagNames.map(name => `${name}\t\n`).join('');
  if (!context?.taskPosition) return '';
  try {
    const tasks = (app ?? new Workspace()).list(context.scope, context.allProjects, context.all);
    const counts = new Map<string, number>();
    for (const task of tasks) if (task.id) counts.set(task.id, (counts.get(task.id) ?? 0) + 1);
    return tasks.filter(task => task.id && /^T-[A-Za-z0-9_-]+$/.test(task.id) && counts.get(task.id) === 1 && task.id.startsWith(context.prefix))
      .sort((a, b) => a.id!.localeCompare(b.id!))
      .map(task => `${task.id}\t${completionTitle(task)}\n`).join('');
  } catch {
    // Tab completion must not prompt, initialize configuration, or print errors
    // into the data stream when storage or scope cannot be read.
    return '';
  }
}

export function runCompletion(args: string[]): void {
  const [mode, index, separator, ...words] = args;
  if ((mode === 'bash' || mode === 'zsh') && args.length === 1) {
    process.stdout.write(completionScript(mode));
    return;
  }
  if (mode === 'candidates' && index !== undefined && /^(0|[1-9][0-9]*)$/.test(index) && separator === '--') {
    process.stdout.write(completionCandidates(words, Number(index)));
    return;
  }
  fail('Usage: shortbow completion bash|zsh | candidates <cursor> -- <shell words>', 2);
}
