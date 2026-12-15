import { isAlias, isMap, isNode, isScalar, parseDocument, visit, type Document } from 'yaml';
import { fail, freshId } from './storage.ts';
import { validateDueDate } from './due-date.ts';

export const BRIEF_START = '<!-- shortbow:brief:start -->';
export const BRIEF_END = '<!-- shortbow:brief:end -->';
export interface Note { raw: string; metadata: Record<string, unknown>; front: string | null; end: number; newline: string; document?: Document }
export function decodeText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { fail('Markdown/text input must be valid UTF-8; refusing a lossy rewrite'); }
}
export function parseNote(raw: string): Note {
  if (raw.startsWith('\uFEFF---')) fail('BOM-prefixed frontmatter requires manual cleanup');
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  if (!/^---\r?\n/.test(raw)) return { raw, metadata: {}, front: null, end: 0, newline };
  const start = raw.indexOf('\n') + 1;
  const rest = raw.slice(start);
  const close = /^---\r?$(?:\n|$)/m.exec(rest);
  if (!close) fail('Unclosed frontmatter');
  const front = rest.slice(0, close.index);
  const document = parseDocument(front, { keepSourceTokens: true, uniqueKeys: false, merge: false, prettyErrors: false });
  if (document.errors.length) fail('Invalid YAML frontmatter');
  if (document.contents !== null && !isMap(document.contents)) fail('Frontmatter must be a mapping');
  // Only scalar top-level names participate in identity. Opaque unknown values
  // remain nodes: discovery need not resolve aliases or normalize their data.
  const metadata: Record<string, unknown> = Object.create(null);
  if (isMap(document.contents)) for (const pair of document.contents.items) {
    if (isScalar(pair.key)) metadata[String(pair.key.value)] = isScalar(pair.value) ? pair.value.value : pair.value;
  }
  return { raw, metadata, front, document, end: start + close.index + close[0].length, newline };
}
const reserved = new Set(['kind', 'id', 'done', 'shortbow_brief', 'priority', 'due']);
function identityLayout(note: Note) {
  if (!isMap(note.document?.contents)) return;
  const seen = new Set<string>();
  for (const pair of note.document.contents.items) {
    if (isScalar(pair.key) && pair.key.value === '<<') fail('Unsafe metadata merge layout');
    if (!isScalar(pair.key) || !reserved.has(String(pair.key.value))) continue;
    const key = String(pair.key.value);
    if (seen.has(key)) fail(`Duplicate ${key} field`);
    seen.add(key);
    // Source tokens distinguish simple keys from explicit keys without guessing
    // from punctuation within unknown scalar values or block scalar contents.
    const offset = pair.key.range![0];
    if ((offset > 0 && note.front![offset - 1] !== '\n') ||
        pair.key.type !== 'PLAIN' || pair.key.source !== key ||
        pair.srcToken?.start.some(t => t.type === 'explicit-key-ind') ||
        note.front!.slice(pair.key.range![1], pair.key.range![1] + 1) !== ':') fail(`Unsafe ${key} field layout`);
  }
}
export function identity(note: Note, allowPending = false) {
  const m = note.metadata;
  // Count semantic keys before using the last-value metadata projection. Foreign
  // notes need no task layout checks, but an ambiguous discriminator is unsafe.
  if (isMap(note.document?.contents) && note.document.contents.items.filter(pair => isScalar(pair.key) && pair.key.value === 'kind').length > 1) fail('Duplicate kind field');
  if (m.kind !== undefined && m.kind !== 'task') return null;
  identityLayout(note);
  if (m.done !== undefined && typeof m.done !== 'boolean') fail('Task completion must be a boolean');
  if (Object.hasOwn(m, 'priority')) validatePriority(m.priority);
  if (Object.hasOwn(m, 'due')) validateDueDate(m.due);
  if (m.id === undefined && allowPending) return { id: null, done: m.done === true };
  if (typeof m.id !== 'string' || !/^T-[A-Za-z0-9_-]+$/.test(m.id)) fail('Invalid or missing task identity');
  if (typeof m.done !== 'boolean') fail('Task completion must be a boolean');
  return { id: m.id, done: m.done };
}
export function captured(text: string, id: string) {
  return `---\nkind: task\nid: ${id}\ndone: false\n---\n\n## Original capture\n\n${text}\n`;
}
export function editable(note: Note) {
  if (note.front === null) return;
  identityLayout(note);
  if (isMap(note.document?.contents) && note.document.contents.flow) fail('Unsafe flow frontmatter layout');
  visit(note.document!, (_key, node) => {
    if (isAlias(node) || (isNode(node) && node.anchor)) fail('Unsafe metadata alias/anchor layout');
    if (isMap(node)) {
      const seen = new Set<unknown>();
      for (const pair of node.items) {
        if (!isScalar(pair.key)) fail('Unsafe complex metadata key');
        if (pair.key.value === '<<') fail('Unsafe metadata merge layout');
        if (seen.has(pair.key.value)) fail('Duplicate metadata key');
        seen.add(pair.key.value);
      }
    }
  });
  if (!isMap(note.document?.contents)) return;
  for (const pair of note.document.contents.items) {
    if (!isScalar(pair.key) || !reserved.has(String(pair.key.value))) continue;
    const key = String(pair.key.value), value = pair.value;
    if (!isScalar(value) || !value.range || value.type === 'BLOCK_LITERAL' || value.type === 'BLOCK_FOLDED' ||
        /[\r\n]/.test(note.front.slice(value.range[0], value.range[1]))) fail(`Unsafe ${key} field`);
    if (key === 'done' && (value.type !== 'PLAIN' || typeof value.value !== 'boolean' ||
        !['true', 'false', 'TRUE', 'FALSE', 'True', 'False'].includes(value.source!))) fail('Unsafe completion field layout');
  }
}
export function adoptText(note: Note, allocateId: () => string) {
  editable(note);
  const m = note.metadata;
  if (m.kind !== undefined && m.kind !== 'task') fail('Cannot adopt a non-task');
  if (m.id !== undefined && (typeof m.id !== 'string' || !/^T-[A-Za-z0-9_-]+$/.test(m.id))) fail('Invalid identity');
  if (m.done !== undefined && typeof m.done !== 'boolean') fail('Invalid completion');
  if (Object.hasOwn(m, 'priority')) validatePriority(m.priority);
  if (Object.hasOwn(m, 'due')) validateDueDate(m.due);
  const additions: string[] = [];
  if (m.kind === undefined) additions.push('kind: task');
  if (m.id === undefined) additions.push(`id: ${allocateId()}`);
  if (m.done === undefined) additions.push('done: false');
  if (!additions.length) return note.raw;
  const n = note.newline;
  if (note.front === null) return `---${n}${additions.join(n)}${n}---${n}${note.raw}`;
  const start = note.raw.indexOf('\n') + 1;
  return note.raw.slice(0, start) + additions.join(n) + n + note.raw.slice(start);
}
export function completionText(note: Note, done: boolean) {
  editable(note); identity(note);
  const pair = (note.document!.contents as import('yaml').YAMLMap).items.find(pair => isScalar(pair.key) && pair.key.value === 'done')!;
  const [a, b] = (pair.value as import('yaml').Scalar).range!;
  const offset = note.raw.indexOf('\n') + 1;
  return note.raw.slice(0, offset + a) + String(done) + note.raw.slice(offset + b);
}
export function validatePriority(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail('Priority must be a positive safe integer', 2);
}
export function priorityText(note: Note, priority: number | null) {
  editable(note); identity(note);
  if (priority !== null) validatePriority(priority);
  const pair = (note.document!.contents as import('yaml').YAMLMap).items.find(pair => isScalar(pair.key) && pair.key.value === 'priority');
  const offset = note.raw.indexOf('\n') + 1;
  if (!pair) return priority === null ? note.raw : note.raw.slice(0, offset) + `priority: ${priority}${note.newline}` + note.raw.slice(offset);
  if (priority === null) {
    const start = offset + (pair.key as import('yaml').Scalar).range![0];
    const end = note.raw.indexOf('\n', offset + (pair.value as import('yaml').Scalar).range![1]);
    return note.raw.slice(0, start) + note.raw.slice(end + 1);
  }
  const [a, b] = (pair.value as import('yaml').Scalar).range!;
  return note.raw.slice(0, offset + a) + String(priority) + note.raw.slice(offset + b);
}
export function dueText(note: Note, due: string | null) {
  editable(note); identity(note);
  if (due !== null) validateDueDate(due);
  const pair = (note.document!.contents as import('yaml').YAMLMap).items.find(pair => isScalar(pair.key) && pair.key.value === 'due');
  const offset = note.raw.indexOf('\n') + 1;
  if (!pair) return due === null ? note.raw : note.raw.slice(0, offset) + `due: ${due}${note.newline}` + note.raw.slice(offset);
  if (due === null) {
    const start = offset + (pair.key as import('yaml').Scalar).range![0];
    const end = note.raw.indexOf('\n', offset + (pair.value as import('yaml').Scalar).range![1]);
    return note.raw.slice(0, start) + note.raw.slice(end + 1);
  }
  const [a, b] = (pair.value as import('yaml').Scalar).range!;
  return note.raw.slice(0, offset + a) + due + note.raw.slice(offset + b);
}
// A random per-section token binds metadata to boundaries; captured marker-like text
// has no ownership. No brief metadata is added until the first useful update.
export function briefMarkers(token: string) {
  return { start: `<!-- shortbow:brief:${token}:start -->`, end: `<!-- shortbow:brief:${token}:end -->` };
}
export function updateText(note: Note, brief: string) {
  editable(note); identity(note);
  if (!brief.trim()) fail('Brief text is required', 2);
  if (/shortbow:brief/i.test(brief)) fail('Replacement cannot inject managed brief boundaries');
  const token = note.metadata.shortbow_brief;
  if (token === undefined) {
    const nextToken = freshId();
    const { start, end } = briefMarkers(nextToken);
    const n = note.newline;
    const offset = note.raw.indexOf('\n') + 1;
    const withOwner = note.raw.slice(0, offset) + `shortbow_brief: ${nextToken}${n}` + note.raw.slice(offset);
    return withOwner + `${n}${n}## Current brief${n}${n}${start}${n}${brief}${brief.endsWith('\n') ? '' : n}${end}${n}`;
  }
  const { a, b } = briefRange(note, token, brief);
  return note.raw.slice(0, a) + note.newline + brief + (brief.endsWith('\n') ? '' : note.newline) + note.raw.slice(b);
}

export function hasSavedBrief(note: Note) {
  const token = note.metadata.shortbow_brief;
  if (token === undefined) return false;
  const { a, b } = briefRange(note, token);
  return !!note.raw.slice(a, b).trim();
}

function briefRange(note: Note, token: unknown, replacement?: string) {
  if (typeof token !== 'string' || !/^T-[a-f0-9-]{36}$/.test(token)) fail('Invalid managed brief ownership');
  const { start, end } = briefMarkers(token);
  const body = note.raw.slice(note.end);
  // Count marker-shaped ownership references, never bare tokens in prose or
  // comments. Also catch extra damaged markers, not just the exact delimiters.
  const ownershipPattern = new RegExp(`(?:<!--[ \t]*shortbow[^\\r\\n]*?|shortbow:brief:)${token}`, 'g');
  if (replacement !== undefined && ownershipPattern.test(replacement)) fail('Replacement cannot inject managed brief ownership');
  const ownedMarkers = body.match(ownershipPattern) ?? [];
  if (body.split(start).length !== 2 || body.split(end).length !== 2 || ownedMarkers.length !== 2 || body.indexOf(start) > body.indexOf(end)) fail('Missing or ambiguous managed brief boundaries');
  const a = note.end + body.indexOf(start) + start.length;
  const b = note.end + body.indexOf(end);
  const startIndex = a - start.length;
  if ((startIndex > 0 && note.raw[startIndex - 1] !== '\n') || !/^\r?\n/.test(note.raw.slice(a)) || (b > 0 && note.raw[b - 1] !== '\n') || !/^(?:\r?\n|$)/.test(note.raw.slice(b + end.length))) fail('Brief boundaries must occupy separate lines');
  return { a, b };
}

// Recover identity evidence only inside frontmatter, even when the rest is
// malformed or not UTF-8. Never use prose or a prefix as identity evidence.
export function mentionsExactIdentity(raw: string, id: string): boolean {
  raw = raw.replace(/^\uFEFF/, '');
  if (!/^---\r?\n/.test(raw)) return false;
  const rest = raw.slice(raw.indexOf('\n') + 1);
  const close = /^---\r?$(?:\n|$)/m.exec(rest);
  const front = close ? rest.slice(0, close.index) : rest;
  try { if (parseNote(`---\n${front}\n---\n`).metadata.id === id) return true; } catch { /* examine independent identity lines */ }
  const lines = front.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!/^(?:id[ \t]*:|["']|\?)/.test(line)) continue;
    try {
      const fragment = line.startsWith('?') ? line + '\n' + (lines[i + 1] ?? '') : line;
      if (parseNote(`---\n${fragment}\n---\n`).metadata.id === id) return true;
    } catch { /* not a recoverable identity scalar */ }
  }
  return false;
}
