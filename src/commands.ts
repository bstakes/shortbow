// Shared by executable argument validation and read-only completion context.
export const commandGroups = ['config', 'project', 'artifact', 'quiver', 'question', 'decision'];
export const aliases: Record<string, string> = { capture: 'quiver add', list: 'quiver list', show: 'nock', update: 'draw', 'artifact add': 'fletch' };
export const flags = new Set(['json', 'help', 'stdin', 'replace', 'link', 'all-projects', 'all', 'danger-mode', 'clear-priority', 'clear-due', 'overdue', 'batch', 'enable', 'disable']);
export const valued = new Set(['project', 'project-dir', 'prefix', 'outcome', 'milestone', 'default-project', 'file', 'filename', 'if-match', 'name', 'work-root', 'priority', 'sort', 'due', 'due-before', 'due-after', 'audience', 'group', 'title', 'speaker', 'source-hash', 'sources-file']);
export const repeatable = new Set(['reconsiders', 'from', 'supersedes']);
const scoped = ['json', 'project', 'project-dir'];
const listFilters = ['sort', 'priority', 'overdue', 'due-before', 'due-after'];
const discussionInput = ['stdin', 'file'];
const questionWriteOptions = [...scoped, ...discussionInput, 'if-match', 'speaker'];
const sealOptions = [...scoped, ...discussionInput, 'source-hash'];
export const discussions: Record<string, { operands: number; optionalOperand?: boolean; content?: 'text' | 'stream'; options: string[] }> = {
  hone: { operands: 1, content: 'text', options: [...questionWriteOptions, 'group', 'title', 'batch', 'reconsiders'] },
  'question list': { operands: 1, options: scoped },
  'question show': { operands: 2, optionalOperand: true, options: scoped },
  'question reply': { operands: 3, content: 'text', options: questionWriteOptions },
  'question resolve': { operands: 3, content: 'text', options: [...questionWriteOptions, 'from', 'supersedes'] },
  'question reopen': { operands: 3, content: 'text', options: questionWriteOptions },
  'decision seal': { operands: 2, content: 'stream', options: sealOptions },
  'decision correct': { operands: 2, content: 'stream', options: [...sealOptions, 'if-match'] },
  'decision sources': { operands: 1, options: scoped },
  'decision digest': { operands: 1, content: 'stream', options: [...scoped, ...discussionInput, 'if-match', 'sources-file'] },
  'decision show': { operands: 1, optionalOperand: true, options: scoped },
};
export const allowed: Record<string, string[]> = {
  init: ['json', 'work-root'],
  'config show': ['json'], 'config set': ['json', 'work-root', 'default-project'],
  'project link': ['json', 'replace'], 'project register': ['json', 'replace'], 'project export': ['json'], 'project bases': [...scoped, 'enable', 'disable'],
  'project view': [...scoped, ...listFilters, 'audience'],
  quest: [...scoped, 'prefix', 'link', 'outcome', 'milestone'],
  'quiver add': [...scoped, 'stdin', 'file', 'filename', 'due'], 'quiver list': [...scoped, 'all-projects', 'all', ...listFilters], nock: scoped,
  task: [...scoped, 'priority', 'clear-priority', 'due', 'clear-due', 'if-match'],
  adopt: [...scoped, 'if-match'], draw: [...scoped, 'file', 'if-match', 'danger-mode'],
  checkpoint: [...scoped, 'stdin', 'file', 'if-match'],
  fletch: [...scoped, 'stdin', 'file', 'name'], 'artifact list': scoped,
  'artifact replace': [...scoped, 'stdin', 'file', 'if-match'],
  done: [...scoped, 'if-match'], reopen: [...scoped, 'if-match'], route: [...scoped, 'if-match'],
  archive: [...scoped, 'all-projects'],
  healer: [...scoped, 'all-projects'],
};

export function commandKey(command: string, sub?: string): string {
  const requested = sub === undefined ? command : `${command} ${sub}`;
  return Object.hasOwn(aliases, requested) ? aliases[requested]! : requested;
}

export function optionsFor(key: string): string[] | undefined {
  return Object.hasOwn(discussions, key) ? discussions[key]!.options : Object.hasOwn(allowed, key) ? allowed[key] : undefined;
}

export function takesTaskId(key: string): boolean {
  return Object.hasOwn(discussions, key) || ['nock', 'task', 'draw', 'done', 'reopen', 'checkpoint', 'fletch', 'artifact list', 'artifact replace', 'route'].includes(key);
}

// Minimum operands for discussion commands, exact arity for fixed commands.
// Capture consumes free text instead of having a fixed arity.
export function commandOperands(key: string): number | undefined {
  if (Object.hasOwn(discussions, key)) return discussions[key]!.operands;
  return key === 'quiver add' ? undefined : key === 'init' || key === 'quiver list' || key === 'archive' || key === 'healer' || key === 'project bases' || key === 'project view' || key.startsWith('config ') ? 0 : key === 'artifact replace' ? 2 : 1;
}
