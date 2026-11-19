import { isMap, isScalar, stringify } from 'yaml';
import { parseNote } from './notes.ts';
import { fail, hash } from './storage.ts';

export type Status = 'open' | 'resolved';
export type Speaker = 'user' | 'agent' | 'unknown';
export type Action = 'ask' | 'reply' | 'resolve' | 'reopen';
export interface Entry {
  id: string;
  question: string;
  type: Action;
  speaker: Speaker;
  timestamp: string | null;
  text: string;
  reconsiders?: string[];
  supersedes?: string[];
  from?: string[];
}
export interface Question {
  id: string;
  text: string;
  status: Status;
  reconsiders: string[];
  latest_reply?: Entry;
  resolution?: Entry;
}
export const numberId = (n: number) => String(n).padStart(3, '0');
export const groupId = (s: unknown): s is string => typeof s === 'string' && /^(?:00[1-9]|0[1-9]\d|[1-9]\d{2,})$/.test(s) && Number.isSafeInteger(Number(s));
export const managedFilename = /^(?:questions-\d{3,}\.md|sealed-\d{3,}\.md|decision-digest\.md)$/i;
export const managedKinds = new Set(['shortbow-questions', 'shortbow-sealed', 'shortbow-digest']);
const decisionRef = /^(?:00[1-9]|0[1-9]\d|[1-9]\d{2,})\/q[1-9]\d*\/e\d{3,}$/;
const speakerValues: readonly string[] = ['user', 'agent', 'unknown'];
const entryStart = '<!-- shortbow:entry ';
const replyStart = (question: string) => `<!-- shortbow:reply question=${question} -->`;
const replyEnd = '<!-- /shortbow:reply -->';
const template = (question: string) => `\`\`\`markdown\n${replyStart(question)}\nAnswer:\n${replyEnd}\n\`\`\``;

function questionHeading(question: string, text: string) {
  const firstLine = text.trim().split(/\r?\n/).find(line => line.trim()) ?? question;
  const title = firstLine.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/\s+/g, ' ').trim();
  const short = [...title];
  return `## ${question}: ${short.length > 80 ? short.slice(0, 77).join('') + '...' : title}`;
}

export function integrity(message: string): never { return fail(`Integrity error: ${message}`, 4); }
export function requireGroupId(id: string) { if (!groupId(id)) fail('Invalid question group ID', 2); }
export function speaker(value = 'unknown'): Speaker {
  if (!speakerValues.includes(value)) fail('--speaker must be user, agent, or unknown', 2);
  return value as Speaker;
}
export const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(s => typeof s === 'string');
export function frontmatter(metadata: object) { return `---\n${stringify(metadata, { lineWidth: 0 })}---\n`; }
function checkMetadataKeys(note: ReturnType<typeof parseNote>) {
  if (!isMap(note.document?.contents)) integrity('missing question frontmatter');
  const seen = new Set();
  for (const pair of note.document.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string' || pair.key.value === '<<' || seen.has(pair.key.value)) integrity('ambiguous question frontmatter keys');
    seen.add(pair.key.value);
  }
}

function apply(questions: Map<string, Question>, entries: Map<string, Entry>, entry: Entry) {
  if (entries.has(entry.id)) integrity(`duplicate entry ID ${entry.id}`);
  const q = questions.get(entry.question);
  if (entry.type === 'ask') {
    if (q || entry.question !== `q${questions.size + 1}`) integrity(`invalid or repeated question ID ${entry.question}`);
    questions.set(entry.question, { id: entry.question, text: entry.text, status: 'open', reconsiders: entry.reconsiders ?? [] });
  } else {
    if (!q) integrity(`${entry.id} references unknown question ${entry.question}`);
    if (entry.type === 'reopen') {
      if (q.status !== 'resolved') integrity(`${entry.id} reopens an open question ${q.id}`);
      q.status = 'open';
      delete q.resolution;
    } else {
      if (q.status !== 'open') integrity(`${entry.id} acts on resolved question ${q.id}`);
      if (entry.type === 'reply') q.latest_reply = entry;
      else {
        for (const ref of entry.from ?? []) {
          if (entries.get(ref)?.question !== q.id) integrity(`${entry.id} references invalid supporting entry ${ref}`);
        }
        q.resolution = entry;
        q.status = 'resolved';
      }
    }
  }
  entries.set(entry.id, entry);
}

function readHeader(line: string): Omit<Entry, 'text'> & { length: number } {
  let v: unknown;
  try { v = JSON.parse(line); } catch { integrity('malformed CLI entry header'); }
  const type = object(v) ? v.type : undefined;
  const extras = type === 'ask' ? ['reconsiders'] : type === 'resolve' ? ['from', 'supersedes'] : [];
  const allowed = ['id', 'question', 'type', 'speaker', 'timestamp', 'length', ...extras];
  if (!object(v) || Object.keys(v).some(key => !allowed.includes(key)) || typeof v.id !== 'string' || !/^e\d{3,}$/.test(v.id) ||
      typeof v.question !== 'string' || !/^q[1-9]\d*$/.test(v.question) ||
      typeof type !== 'string' || !['ask', 'reply', 'resolve', 'reopen'].includes(type) ||
      typeof v.speaker !== 'string' || !speakerValues.includes(v.speaker) ||
      typeof v.timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.timestamp) || !Number.isFinite(Date.parse(v.timestamp)) ||
      typeof v.length !== 'number' || !Number.isSafeInteger(v.length) || v.length <= 0) integrity('invalid CLI entry header');
  for (const key of extras) if (Object.hasOwn(v, key)) {
    const refs = v[key];
    if (!strings(refs) || new Set(refs).size !== refs.length || (key !== 'from' && refs.some(ref => !decisionRef.test(ref)))) integrity(`invalid ${key} references in ${v.id}`);
  }
  return v as unknown as ReturnType<typeof readHeader>;
}

type Line = { text: string; next: number };
function lineAt(body: string, start: number): Line {
  const end = body.indexOf('\n', start);
  return end === -1 ? { text: body.slice(start), next: body.length } : { text: body.slice(start, end).replace(/\r$/, ''), next: end + 1 };
}

function readMobile(body: string, at: number, question: string) {
  const first = lineAt(body, at);
  if (!/^Answer:(?:[ \t].*)?$/.test(first.text)) integrity(`expected Answer: in mobile reply for ${question}`);
  const textStart = first.text === 'Answer:' ? first.next : at + 'Answer: '.length;
  let cursor = first.next, fenced: { char: string; length: number } | undefined;
  // An inline answer can also start a fenced block.
  if (textStart < first.next && textStart < at + first.text.length) cursor = textStart;
  while (cursor < body.length) {
    const line = lineAt(body, cursor);
    if (!fenced && cursor >= first.next && line.text === replyEnd) {
      return { text: body.slice(textStart, cursor).replace(/\r?\n$/, ''), next: line.next };
    }
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (f) {
      const mark = f[1]!, info = f[2]!;
      if (!fenced && (mark[0] !== '`' || !info.includes('`'))) fenced = { char: mark[0]!, length: mark.length };
      else if (fenced && fenced.char === mark[0] && mark.length >= fenced.length && !info.trim()) fenced = undefined;
    }
    if (!fenced && /^<!-- (?:shortbow:reply |shortbow:entry )/.test(line.text)) integrity(`unclosed mobile reply for ${question} before another entry`);
    cursor = line.next;
  }
  return integrity(`missing closing marker in mobile reply for ${question}`);
}

export function parseGroup(content: string, group: string, path: string, digest: string) {
  const note = parseNote(content);
  checkMetadataKeys(note);
  const metadata = note.metadata;
  if (metadata.kind !== 'shortbow-questions' || metadata.version !== 1 || metadata.group !== group ||
      (metadata.title !== undefined && (typeof metadata.title !== 'string' || !metadata.title.trim() || /[\r\n]/.test(metadata.title)))) integrity('invalid question file identity or title');
  const title = (metadata.title as string | undefined) ?? null;
  const body = content.slice(note.end), questions = new Map<string, Question>(), entries = new Map<string, Entry>();
  const mobile = new Map<string, number>(), sectionEnds = new Map<string, number>();
  const cliIds = new Set<string>(), lastIds = new Map<string, number>();
  let at = 0, cliCount = 0, lastAsk = 0, section: string | undefined, pendingHeading: string | undefined;
  while (at < body.length) {
    const line = lineAt(body, at);
    const lineStart = at;
    at = line.next;
    if (!line.text.trim()) continue;
    const heading = /^## (q[1-9]\d*): .+$/.exec(line.text);
    if (heading) {
      if (pendingHeading || sectionEnds.has(heading[1]!) || questions.has(heading[1]!)) integrity('invalid or repeated question heading');
      if (!section && entries.size) integrity('cannot mix flat and grouped discussion entries');
      if (section) sectionEnds.set(section, lineStart);
      section = heading[1]!;
      sectionEnds.set(section, body.length);
      pendingHeading = line.text;
      continue;
    }
    if (line.text.startsWith(entryStart) && line.text.endsWith(' -->')) {
      const { length, ...header } = readHeader(line.text.slice(entryStart.length, -4));
      cliCount++;
      if (cliIds.has(header.id)) integrity(`duplicate entry ID ${header.id}`);
      cliIds.add(header.id);
      const sequence = Number(header.id.slice(1));
      if (!Number.isSafeInteger(sequence) || header.id !== `e${numberId(sequence)}` || sequence <= (lastIds.get(header.question) ?? 0)) integrity(`invalid CLI entry order for ${header.id}`);
      lastIds.set(header.question, sequence);
      if (header.type === 'ask') {
        if (sequence <= lastAsk) integrity('question asks are not in creation order');
        lastAsk = sequence;
      }
      if (!section && header.id !== `e${numberId(cliCount)}`) integrity('invalid flat CLI entry order');
      if (section && (header.question !== section || (pendingHeading ? header.type !== 'ask' : header.type === 'ask'))) integrity('entry does not match its question heading');
      if (body[at] !== '\n') integrity(`missing Markdown separator for ${header.id}`);
      at++;
      const text = body.slice(at, at + length);
      at += length;
      if (!text.trim() || text.length !== length || body[at] !== '\n') integrity(`invalid Markdown body length for ${header.id}`);
      at++;
      if (pendingHeading && pendingHeading !== questionHeading(header.question, text)) integrity('question heading does not match its ask');
      pendingHeading = undefined;
      apply(questions, entries, { ...header, text });
      if (header.type === 'ask') {
        const copyable = `\n${template(header.question)}\n`;
        // The empty sample is guidance, not recorded discussion history.
        if (body.startsWith(copyable, at)) at += copyable.length;
      }
      continue;
    }
    const opening = /^<!-- shortbow:reply question=(q[1-9]\d*) -->$/.exec(line.text);
    if (opening) {
      const question = opening[1]!;
      if (pendingHeading || (section && question !== section)) integrity('mobile reply does not match its question heading');
      const answer = readMobile(body, at, question);
      at = answer.next;
      if (answer.text.trim()) {
        const key = hash(`${question}\0${answer.text}`), occurrence = (mobile.get(key) ?? 0) + 1;
        mobile.set(key, occurrence);
        apply(questions, entries, { id: `m-${key}-${occurrence}`, question, type: 'reply', speaker: 'user', timestamp: null, text: answer.text });
      }
      continue;
    }
    integrity(`unexpected discussion content near line ${content.slice(0, note.end + at).split('\n').length - 1}; check entry markers and preserve the original text`);
  }
  if (pendingHeading) integrity('question heading is missing its ask');
  for (let n = 1; n <= cliCount; n++) if (!cliIds.has(`e${numberId(n)}`)) integrity(`missing CLI entry e${numberId(n)}`);
  if (!questions.size) integrity('question group is empty');
  const all = [...questions.values()];
  const status: Status = all.every(q => q.status === 'resolved') ? 'resolved' : 'open';
  const derived = projections(all);
  let current: unknown;
  try {
    const stored = note.document!.get('questions', true);
    if (isMap(stored)) current = stored.toJSON();
  } catch { /* warn and rebuild on a guarded write */ }
  const stale = metadata.status !== status || !object(current) || Object.keys(current).length !== all.length || Object.entries(derived).some(([id, q]) => {
    const stored = current[id];
    return !object(stored) || Object.keys(stored).length !== Object.keys(q).length || stored.status !== q.status || stored.resolution !== q.resolution;
  });
  return { group, path, hash: digest, content, body, title, questions: all, entries: [...entries.values()], status, cliCount, sectionEnds,
    warnings: stale ? [`${path}: Derived question metadata is stale or malformed; using discussion history.`] : [] };
}
export type QuestionGroup = ReturnType<typeof parseGroup>;

function projections(questions: Pick<Question, 'id' | 'status' | 'resolution'>[]) {
  return Object.fromEntries(questions.map(q => [q.id, { status: q.status, ...(q.resolution ? { resolution: q.resolution.id } : {}) }]));
}

export function appendEntries(previous: QuestionGroup | undefined, appended: Entry[]) {
  let body = previous?.body ?? '';
  const grouped = !previous || previous.sectionEnds.size > 0;
  const insertions = new Map<number, string>();
  for (const entry of appended) {
    const { text, ...metadata } = entry;
    const header = JSON.stringify({ ...metadata, length: text.length }).replaceAll('-->', '--\\u003e');
    const at = grouped && entry.type !== 'ask' ? previous?.sectionEnds.get(entry.question) : body.length;
    if (at === undefined) integrity(`missing question section for ${entry.question}`);
    let block = `\n${grouped && entry.type === 'ask' ? questionHeading(entry.question, text) + '\n\n' : ''}${entryStart}${header} -->\n\n${text}\n`;
    if (entry.type === 'ask') block += `\n${template(entry.question)}\n`;
    else block += '\n'; // Separate a following heading from Markdown such as HTML blocks.
    insertions.set(at, (insertions.get(at) ?? '') + block);
  }
  for (const [at, block] of [...insertions].sort(([a], [b]) => b - a)) {
    const separator = at > 0 && body[at - 1] !== '\n' ? '\n' : '';
    body = body.slice(0, at) + separator + block + body.slice(at);
  }
  return body;
}

export function questionFile(group: string, title: string | null, path: string, body: string) {
  const base = { kind: 'shortbow-questions', version: 1, group, ...(title === null ? {} : { title }) };
  const view = parseGroup(frontmatter(base) + body, group, path, '');
  return frontmatter({ ...base, status: view.status, questions: projections(view.questions) }) + body;
}
