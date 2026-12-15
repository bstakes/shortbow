import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Decisions } from './decision-records.ts';
import { decodeText } from './notes.ts';
import type { ProjectAction } from './project-view.ts';
import { appendEntries, groupId, integrity, numberId, object, parseGroup, questionFile, requireGroupId, speaker, strings, type Entry, type QuestionGroup } from './question-record.ts';
import { checkHash, create, fail, guardedReplace, hash, readOwned, safePath } from './storage.ts';

interface HoneOptions { group?: string; title?: string; expected?: string; speaker?: string; reconsiders?: string[]; batch?: boolean }
interface ReplyOptions { expected?: string; speaker?: string; from?: string[]; supersedes?: string[] }
const questionName = (group: string) => `questions-${group}.md`;
const questionFilename = /^questions-(\d{3,})\.md$/i;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function inputs(text: string, options: HoneOptions) {
  if (!options.batch) {
    if (!text.trim() || !text.isWellFormed()) fail('Question text must be nonempty UTF-8 Markdown', 2);
    return [{ text, reconsiders: options.reconsiders ?? [] }];
  }
  if (options.reconsiders !== undefined) fail('Use per-question reconsiders with --batch', 2);
  let json: unknown;
  try { json = JSON.parse(text); } catch { fail('Invalid question batch JSON', 2); }
  if (!object(json) || Object.keys(json).some(k => k !== 'questions') || !Array.isArray(json.questions) || !json.questions.length) fail('Batch requires a nonempty questions array', 2);
  return json.questions.map((item: unknown, i: number) => {
    if (!object(item) || Object.keys(item).some(k => k !== 'text' && k !== 'reconsiders') ||
        typeof item.text !== 'string' || !item.text.trim() || !item.text.isWellFormed() || (Object.hasOwn(item, 'reconsiders') && !strings(item.reconsiders))) fail(`Invalid question at batch position ${i + 1}`, 2);
    return { text: item.text, reconsiders: (item.reconsiders ?? []) as string[] };
  });
}

export class Discussion {
  private readonly decisions: Decisions;
  constructor(private readonly root: string, private readonly folder: string, task: string, private readonly ensureOwner: () => void, private readonly done: boolean) {
    this.decisions = new Decisions(root, folder, task, ensureOwner, id => this.group(id));
  }

  private names() {
    try { return readdirSync(this.folder).filter(name => questionFilename.test(name)).sort((a, b) => Number(questionFilename.exec(a)![1]) - Number(questionFilename.exec(b)![1])); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  }

  private read(name: string) {
    const path = safePath(this.root, join(this.folder, name));
    if (!lstatSync(path).isFile()) integrity(`non-regular question file at ${path}`);
    const bytes = readOwned(this.root, path);
    return { path, content: decodeText(bytes), hash: hash(bytes) };
  }

  private group(id: string): QuestionGroup {
    requireGroupId(id);
    const name = questionName(id), candidates = this.names().filter(candidate => candidate.toLowerCase() === name);
    if (!candidates.length) fail(`Question group ${id} not found`);
    if (candidates.length !== 1 || candidates[0] !== name) integrity(`question filename spelling collision for group ${id}`);
    return this.readGroup(name);
  }

  private readGroup(name: string) {
    const id = questionFilename.exec(name)![1]!;
    if (name !== questionName(id) || !groupId(id)) integrity(`invalid managed question filename ${name}`);
    const { path, content, hash: digest } = this.read(name);
    return parseGroup(content, id, path, digest);
  }

  private describe(group: QuestionGroup, sealing: 'unsealed' | 'sealed' | 'invalid') {
    const { group: id, title, status, path, hash: digest, questions } = group;
    return { group: id, title, status, path, hash: digest, sealing, question_count: questions.length,
      resolved_count: questions.filter(q => q.status === 'resolved').length };
  }

  overview(inspect?: (group: QuestionGroup) => void) {
    const overview = this.decisions.overview();
    const groups = [];
    for (const name of this.names()) {
      try {
        const group = this.group(questionFilename.exec(name)![1]!);
        let sealing: 'unsealed' | 'sealed' | 'invalid' = 'unsealed';
        if (this.decisions.sealExists(group.group)) {
          try { if (this.decisions.sealed(group.group)) sealing = 'sealed'; }
          catch { sealing = 'invalid'; } // The decision overview already reports the seal error.
        }
        groups.push({ ...this.describe(group, sealing), questions: group.questions });
        if (sealing !== 'invalid') inspect?.(group);
        overview.warnings.push(...group.warnings);
      } catch (error) {
        const path = join(this.folder, name);
        overview.warnings.push(`${path}: ${errorText(error)}. Restore a valid copy or inspect the note before continuing.`);
        try { overview.invalid.push(this.read(name)); } catch { overview.invalid.push({ path }); }
      }
    }
    return { ...overview, groups };
  }

  projectActions() {
    const actions: ProjectAction[] = [];
    const { warnings } = this.overview(group => {
      const replies = new Map<string, Entry>();
      for (const entry of group.entries) {
        if (entry.type === 'reopen') replies.delete(entry.question);
        else if (entry.type === 'reply' && entry.speaker === 'user') replies.set(entry.question, entry);
      }
      for (const question of group.questions) {
        if (question.status !== 'open') continue;
        const reply = replies.get(question.id);
        const ref = `${group.group}/${question.id}`;
        actions.push({ audience: 'human', kind: reply ? 'review_reply' : 'answer_question', path: group.path,
          ref: reply ? `${ref}/${reply.id}` : ref, text: question.text });
      }
    });
    return { actions, warnings };
  }

  questionList() {
    return this.names().map(name => {
      const group = this.group(questionFilename.exec(name)![1]!);
      return { ...this.describe(group, this.decisions.sealed(group.group) ? 'sealed' : 'unsealed'), warnings: group.warnings };
    });
  }

  questionShow(id: string, question?: string) {
    const group = this.group(id);
    const questions = group.questions.filter(q => question === undefined || question === q.id);
    if (!questions.length) fail(`Question ${question} not found in group ${id}`);
    const entries = group.entries.filter(entry => question === undefined || question === entry.question);
    return { ...this.describe(group, this.decisions.sealed(id) ? 'sealed' : 'unsealed'), questions, entries, warnings: group.warnings };
  }

  requireResolved() {
    const names = this.names();
    const recorded = new Set(names.map(name => questionFilename.exec(name)![1]!));
    for (const id of this.decisions.sealedGroupIds()) if (!recorded.has(id)) fail(`Cannot complete task: cannot verify questions in group ${id}; its sealed discussion source is missing`, 3);
    for (const name of names) {
      let group: QuestionGroup;
      try { group = this.group(questionFilename.exec(name)![1]!); }
      catch (error) { fail(`Cannot complete task: cannot verify questions in ${join(this.folder, name)}: ${errorText(error)}`, 3); }
      const open = group.questions.filter(q => q.status === 'open');
      if (open.length) fail(`Cannot complete task: open questions in group ${group.group}: ${open.map(q => q.id).join(', ')}`, 3);
    }
  }

  private validateRefs(refs: string[]) {
    if (new Set(refs).size !== refs.length) fail('Duplicate decision reference', 2);
    for (const ref of refs) {
      const [id, q, entry, extra] = ref.split('/');
      if (id === undefined || !groupId(id) || !/^q[1-9]\d*$/.test(q ?? '') || !/^e\d{3,}$/.test(entry ?? '') || extra !== undefined) fail(`Invalid decision reference: ${ref}`, 2);
      const seal = this.decisions.sealed(id);
      if (!seal || !this.group(id).questions.some(question => question.id === q && question.resolution?.id === entry)) fail(`Decision reference is not a final sealed resolution: ${ref}`, 2);
    }
  }

  private editable(group: string, expected: string | undefined) {
    if (this.done) fail('Reopen the task before changing its questions', 3);
    requireGroupId(group);
    if (!expected) fail('--if-match is required', 2);
    if (this.decisions.sealExists(group)) {
      this.decisions.sealed(group); // Diagnose broken seal provenance instead of treating it as unsealed.
      fail(`Question group ${group} is sealed`, 3);
    }
    const saved = this.group(group);
    checkHash(Buffer.from(saved.content), expected, true);
    return saved;
  }

  private save(group: string, title: string | null, old: QuestionGroup | undefined, entries: Entry[]) {
    const path = safePath(this.root, join(this.folder, questionName(group)));
    const content = questionFile(group, title, path, appendEntries(old, entries));
    const updated = parseGroup(content, group, path, hash(content));
    this.ensureOwner();
    if (old) guardedReplace(this.root, path, content, old.hash);
    else create(this.root, path, content);
    return this.describe(updated, 'unsealed');
  }

  hone(text: string, options: HoneOptions) {
    if (this.done) fail('Reopen the task before changing its questions', 3);
    const attributed = speaker(options.speaker);
    const batch = inputs(text, options);
    const { group, title, expected } = options;
    if (group !== undefined && title !== undefined) fail('--title is only valid when creating a group', 2);
    if (group === undefined && expected !== undefined) fail('--if-match cannot be used to create a group', 2);
    if (title !== undefined && (!title.trim() || /[\r\n]/.test(title))) fail('--title must be nonempty and single-line', 2);
    const old = group === undefined ? undefined : this.editable(group, expected);
    for (const item of batch) this.validateRefs(item.reconsiders);
    const id = old?.group ?? this.nextGroup();
    const timestamp = new Date().toISOString();
    const entries: Entry[] = batch.map((item, i) => ({ id: `e${numberId((old?.cliCount ?? 0) + i + 1)}`, question: `q${(old?.questions.length ?? 0) + i + 1}`,
      type: 'ask', text: item.text, speaker: attributed, timestamp, ...(item.reconsiders.length ? { reconsiders: item.reconsiders } : {}) }));
    const result = this.save(id, old?.title ?? title ?? null, old, entries);
    const questions = entries.map(entry => ({ question_id: entry.question, entry_id: entry.id, status: 'open' as const }));
    return options.batch ? { ...result, questions } : { ...result, question_id: questions[0]!.question_id, entry_id: questions[0]!.entry_id, question_status: 'open' as const };
  }

  private nextGroup() {
    let names: string[];
    try { names = readdirSync(this.folder); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; names = []; }
    let highest = 0;
    for (const name of names) {
      const id = /^(?:questions|sealed)-(\d{3,})\.md$/i.exec(name)?.[1];
      if (id === undefined) continue;
      if (!groupId(id)) integrity(`cannot allocate a group with malformed filename ${name}`);
      highest = Math.max(highest, Number(id));
    }
    if (!Number.isSafeInteger(highest + 1)) fail('Question group sequence exhausted');
    return numberId(highest + 1);
  }

  questionWrite(type: 'reply' | 'resolve' | 'reopen', group: string, question: string, text: string, options: ReplyOptions) {
    if (!text.trim()) fail(`${type} text is required`, 2);
    const attributed = speaker(options.speaker);
    const old = this.editable(group, options.expected);
    const target = old.questions.find(q => q.id === question);
    if (!target) fail(`Question ${question} not found in group ${group}`);
    if (type === 'reopen' ? target.status !== 'resolved' : target.status !== 'open') fail(`${question} is already ${target.status}; cannot ${type}`, 3);
    if (type === 'resolve') {
      this.validateRefs(options.supersedes ?? []);
      if (new Set(options.from).size !== (options.from?.length ?? 0)) fail('Duplicate supporting entry reference', 2);
      for (const id of options.from ?? []) if (!old.entries.some(e => e.id === id && e.question === question)) fail(`Supporting entry ${id} not found for ${question}`, 2);
    }
    const entry: Entry = { id: `e${numberId(old.cliCount + 1)}`, question, type, text, speaker: attributed, timestamp: new Date().toISOString(),
      ...(options.from?.length ? { from: options.from } : {}), ...(options.supersedes?.length ? { supersedes: options.supersedes } : {}) };
    const result = this.save(group, old.title, old, [entry]);
    return { ...result, question_id: question, entry_id: entry.id, question_status: type === 'resolve' ? 'resolved' : 'open' };
  }

  seal(group: string, text: string, sourceHash?: string, ifMatch?: string, correct?: boolean) {
    if (!correct && !this.decisions.sealExists(group)) {
      const record = this.group(group);
      for (const entry of record.entries) this.validateRefs([...(entry.reconsiders ?? []), ...(entry.supersedes ?? [])]);
    }
    return this.decisions.seal(group, text, sourceHash, ifMatch, correct);
  }
  sources() { return this.decisions.sources(); }
  digest(text: string, snapshot: string, ifMatch?: string) { return this.decisions.digest(text, snapshot, ifMatch); }
  decisionShow(group?: string) { return this.decisions.decisionShow(group); }
}
