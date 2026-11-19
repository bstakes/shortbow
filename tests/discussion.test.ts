import { afterEach, beforeEach, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { hash } from '../src/storage.ts';

const cli = resolve(import.meta.dir, '../src/cli.ts');
let root: string, work: string, argsEnv: Record<string, string | undefined>, task: { id: string; path: string; hash: string };
const command = (...args: string[]) => [process.execPath, 'run', cli, ...args];
const options = () => ({ cwd: root, env: argsEnv, stdout: 'pipe', stderr: 'pipe' } as const);
function run(...args: string[]) {
  const p = Bun.spawnSync(command(...args), options());
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}
function json(...args: string[]) {
  const result = run(...args);
  expect(result.code, result.err).toBe(0);
  return JSON.parse(result.out);
}
function refuses(message: string | RegExp, ...args: string[]) {
  const result = run(...args);
  expect(result.code).not.toBe(0);
  expect(result.err).toMatch(message);
}
const file = (name: string, text: string) => { const path = join(root, name); writeFileSync(path, text); return path; };
const content = (path: string) => readFileSync(path, 'utf8');
const hone = (text = 'What should we do?', ...opts: string[]) => json('hone', task.id, '--json', ...opts, text);
const show = (group = '001', ...q: string[]) => json('question', 'show', task.id, group, ...q, '--json');
const state = () => json('nock', task.id, '--json').discussion;
const resolveQ = (question: string, expected: string, group = '001', ...opts: string[]) => json('question', 'resolve', task.id, group, question, '--json', '--if-match', expected, ...opts, 'Accepted answer');
const seal = (record: { group: string; hash: string }) => json('decision', 'seal', task.id, record.group, '--json', '--source-hash', record.hash, '--file', file('seal.md', 'Accepted conclusions.'));
const sources = () => json('decision', 'sources', task.id, '--json');
const digestArgs = (snapshot: unknown, expected?: string) => ['decision', 'digest', task.id, '--json', '--sources-file', file('snapshot.json', JSON.stringify(snapshot)), '--file', file('digest.md', 'Current decisions.'), ...(expected === undefined ? [] : ['--if-match', expected])];
const body = (text: string) => text.slice(text.indexOf('\n---\n', 4) + 5);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shortbow-discussion-'));
  work = join(root, 'work');
  mkdirSync(join(root, 'config/shortbow'), { recursive: true });
  writeFileSync(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work, default_project: 'test' }));
  argsEnv = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') };
  json('quest', 'test', '--prefix', 'TS', '--json');
  task = json('capture', '--json', '--filename', 'decisions-for-task', 'Draft the import behavior');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('atomic batch, exact Markdown framing, independent lifecycle, and completion without a seal', () => {
  const path = join(dirname(task.path), 'decisions-for-task');
  const batch = (questions: unknown[], ...opts: string[]) => ['hone', task.id, '--json', '--batch', '--file', file('batch.json', JSON.stringify({ questions })), ...opts];
  refuses(/position 2/, ...batch([{ text: 'Good' }, { text: 'Bad', id: 'q7' }]));
  expect(existsSync(path)).toBe(false);
  const markdown = '## Heading 🦊\n\n```markdown\n<!-- shortbow:entry fake -->\n<!-- /shortbow:reply -->\n```\n\nSecond paragraph';
  const first = json(...batch([{ text: markdown }, { text: 'q2 text' }]));
  expect(first.questions).toEqual([{ question_id: 'q1', entry_id: 'e001', status: 'open' }, { question_id: 'q2', entry_id: 'e002', status: 'open' }]);
  const old = content(first.path);
  expect(show('001', 'q1').entries.map((e: { text: string }) => e.text)).toEqual([markdown]);
  refuses(/decision reference/i, ...batch([{ text: 'Good' }, { text: 'Bad ref', reconsiders: ['002/q1/e004'] }], '--group', '001', '--if-match', first.hash));
  refuses(/stale/i, ...batch([{ text: 'Good' }], '--group', '001', '--if-match', hash('old')));
  expect(content(first.path)).toBe(old);
  const more = json(...batch([{ text: 'q3 text' }, { text: 'q4 text' }], '--group', '001', '--if-match', first.hash));
  expect(more.questions.map((q: { entry_id: string }) => q.entry_id)).toEqual(['e003', 'e004']);
  expect(body(content(first.path)).startsWith(body(old))).toBe(true);
  const reply = json('question', 'reply', task.id, '001', 'q1', '--json', '--if-match', more.hash, '--speaker', 'user', 'My reply', '--file', 'literal');
  expect(show('001', 'q1').entries.at(-1).text).toBe('My reply --file literal');
  expect(reply.status).toBe('open');
  let write = resolveQ('q1', reply.hash, '001', '--from', 'e005');
  refuses(/already resolved/, 'question', 'reply', task.id, '001', 'q1', '--if-match', write.hash, 'Extra');
  write = json('question', 'reopen', task.id, '001', 'q1', '--json', '--if-match', write.hash, 'Revisit');
  expect(show('001', 'q1').questions[0].resolution).toBeUndefined();
  refuses(/q1.*q4/, 'done', task.id, '--if-match', task.hash);
  for (const q of ['q1', 'q2', 'q3', 'q4']) write = resolveQ(q, write.hash);
  expect(state().groups[0]).toMatchObject({ status: 'resolved', sealing: 'unsealed' });
  expect(json('done', task.id, '--json', '--if-match', task.hash).done).toBe(true);
  refuses(/reopen the task/i, 'hone', task.id, 'One more');
});

test('question headings keep interleaved replies, resolutions and reopenings with their question', () => {
  const asked = json('hone', task.id, '--json', '--batch', '--file', file('batch.json', JSON.stringify({ questions: [
    { text: 'Which formats?\n\nKeep the original question body.' },
    { text: 'How should errors be handled?' },
  ] })));
  const original = content(asked.path);
  expect(original).toContain('\n## q1: Which formats?\n');
  expect(original).toContain('\n## q2: How should errors be handled?\n');
  const q2Block = original.slice(original.indexOf('\n## q2:'));
  const reply = json('question', 'reply', task.id, '001', 'q1', '--json', '--if-match', asked.hash, 'CSV only');
  expect(content(asked.path).endsWith(q2Block)).toBe(true);
  expect(content(asked.path).indexOf('CSV only')).toBeLessThan(content(asked.path).indexOf('\n## q2:'));
  const resolved = resolveQ('q1', reply.hash, '001', '--from', reply.entry_id);
  const reopened = json('question', 'reopen', task.id, '001', 'q1', '--json', '--if-match', resolved.hash, 'Consider JSON too');
  const secondReply = json('question', 'reply', task.id, '001', 'q2', '--json', '--if-match', reopened.hash, 'Stop on errors');
  const added = hone('Another question?', '--group', '001', '--if-match', secondReply.hash);
  expect(added.entry_id).toBe('e007');
  const written = content(asked.path);
  expect(written.indexOf('Consider JSON too')).toBeLessThan(written.indexOf('\n## q2:'));
  expect(written.indexOf('Stop on errors')).toBeGreaterThan(written.indexOf('\n## q2:'));
  expect(written.indexOf('Stop on errors')).toBeLessThan(written.indexOf('\n## q3:'));
  expect(show('001', 'q1').entries.map((entry: { type: string }) => entry.type)).toEqual(['ask', 'reply', 'resolve', 'reopen']);
  expect(show().questions.map((q: { status: string }) => q.status)).toEqual(['open', 'open', 'open']);
  expect(state().warnings).toEqual([]);
});

test('unfencing an in-place sample retains reply IDs and bytes through CLI writes and sealing', () => {
  const asked = json('hone', task.id, '--json', '--batch', '--file', file('batch.json', JSON.stringify({ questions: [
    { text: 'Which formats?' }, { text: 'What about errors?' },
  ] })));
  const original = content(asked.path);
  const sample = /```markdown\n([\s\S]*?)\n```/.exec(original)!;
  const mobileBlock = sample[1]!.replace('Answer:', 'Answer: CSV from my phone');
  writeFileSync(asked.path, original.replace(sample[0], mobileBlock));
  const synced = show();
  const mobile = synced.entries.find((entry: { text: string }) => entry.text === 'CSV from my phone');
  expect(mobile.id).toMatch(/^m-/);
  const resolved = resolveQ('q1', synced.hash, '001', '--from', mobile.id);
  const written = content(asked.path);
  expect(written).toContain(mobileBlock.trim());
  expect(written.indexOf('CSV from my phone')).toBeLessThan(written.indexOf('Accepted answer'));
  expect(written.indexOf('Accepted answer')).toBeLessThan(written.indexOf('\n## q2:'));
  expect(show('001', 'q1').entries.map((entry: { id: string }) => entry.id)).toEqual(['e001', mobile.id, resolved.entry_id]);
  const done = resolveQ('q2', resolved.hash);
  const beforeSeal = content(asked.path);
  seal(done);
  expect(content(asked.path)).toBe(beforeSeal);
  expect(state().warnings).toEqual([]);
});

test('Obsidian appends need only answer text and give durable reply IDs and stale guards', () => {
  const asked = hone();
  expect(show().entries).toHaveLength(1);
  const original = content(asked.path), template = /```markdown\n([\s\S]*?)\n```/.exec(original)![1]!;
  const answer = template.replace('Answer:', 'Answer:\n### My answer\n\n~~~markdown\n<!-- /shortbow:reply -->\n~~~');
  appendFileSync(asked.path, `\n${template}\n\n${answer}\n`);
  const read = show();
  expect(read.entries).toHaveLength(2);
  const mobile = read.entries[1];
  expect(mobile).toMatchObject({ type: 'reply', speaker: 'user', timestamp: null, text: '### My answer\n\n~~~markdown\n<!-- /shortbow:reply -->\n~~~' });
  expect(mobile.id).toMatch(/^m-/);
  expect(state().groups[0].questions[0].latest_reply.id).toBe(mobile.id);
  expect(read.hash).not.toBe(asked.hash);
  appendFileSync(asked.path, `\n${answer}\n`);
  const duplicated = show();
  expect(duplicated.entries[1].id).toBe(mobile.id);
  expect(duplicated.entries[2].id).not.toBe(mobile.id);
  refuses(/stale/i, 'question', 'resolve', task.id, '001', 'q1', '--if-match', read.hash, '--from', mobile.id, 'Final');
  const resolved = resolveQ('q1', duplicated.hash, '001', '--from', mobile.id, '--from', duplicated.entries[2].id);
  expect(show().entries.at(-1).from).toEqual([mobile.id, duplicated.entries[2].id]);
  const beforeSeal = content(asked.path);
  seal(resolved);
  expect(content(asked.path)).toBe(beforeSeal);
  appendFileSync(asked.path, `\n${template.replace('Answer:', 'Answer: Delayed phone reply')}\n`);
  const integrity = state();
  expect(integrity.warnings.length).toBeGreaterThan(0);
  expect(integrity.invalid.some((bad: { content?: string }) => bad.content?.includes('Delayed phone reply'))).toBe(true);
  expect(content(asked.path)).toContain('Delayed phone reply');
  refuses(/integrity|sealed/i, 'hone', task.id, '--group', '001', '--if-match', hash(content(asked.path)), 'Bypass seal');
  refuses(/cannot verify/i, 'done', task.id);
  rmSync(asked.path);
  expect(state().warnings.join(' ')).toMatch(/not found/);
  refuses(/sealed discussion source is missing/i, 'done', task.id);
});

test('malformed projected status warns but never replaces history as the source of truth', () => {
  const asked = hone();
  const original = content(asked.path);
  writeFileSync(asked.path, original.replace('status: open', 'status: gone'));
  expect(state()).toMatchObject({ warnings: [expect.stringMatching(/stale or malformed/)], groups: [{ status: 'open' }] });
  refuses(/open questions/, 'done', task.id);
  resolveQ('q1', show().hash);
  expect(state().warnings).toEqual([]);
  appendFileSync(asked.path, '\n<!-- shortbow:reply question=q1 -->\nAnswer: Unclosed draft\n');
  const view = state();
  expect(view.warnings.join(' ')).toMatch(/closing marker/);
  expect(view.invalid[0].content).toContain('Unclosed draft');
  refuses(/cannot verify/i, 'done', task.id);
});

test('seals, digest snapshots, explicit supersession, and package moves', () => {
  const asked = hone();
  const draft = file('seal.md', 'Summary');
  refuses(/resolved/i, 'decision', 'seal', task.id, '001', '--source-hash', asked.hash, '--file', draft);
  const first = resolveQ('q1', asked.hash);
  refuses(/stale/i, 'decision', 'seal', task.id, '001', '--source-hash', asked.hash, '--file', draft);
  const bytes = content(first.path);
  const summary = seal(first);
  expect(content(first.path)).toBe(bytes);
  const snapshot = sources();
  const initial = json(...digestArgs(snapshot));
  expect(state().coverage.status).toBe('current');
  refuses(/hash|exists/i, ...digestArgs(snapshot));
  refuses(/stale/i, 'decision', 'correct', task.id, '001', '--source-hash', first.hash, '--if-match', asked.hash, '--file', draft);
  const corrected = json('decision', 'correct', task.id, '001', '--json', '--source-hash', first.hash, '--if-match', summary.hash, '--file', draft);
  expect(content(corrected.path)).toContain('001/q1/e002');
  expect(state().coverage).toMatchObject({ status: 'stale' });
  refuses(/stale|changed/i, ...digestArgs(snapshot, initial.hash));
  const correctedSnapshot = sources();
  const second = hone('A different decision?', '--reconsiders', '001/q1/e002');
  expect(state().groups[1].questions[0]).toMatchObject({ status: 'open', reconsiders: ['001/q1/e002'] });
  expect(state().coverage.status).toBe('stale');
  refuses(/decision reference/i, 'question', 'resolve', task.id, '002', 'q1', '--if-match', second.hash, '--supersedes', '001/q1/e001', 'Invalid target');
  const accepted = resolveQ('q1', second.hash, '002', '--supersedes', '001/q1/e002');
  expect(state().groups[1].questions[0].resolution).toMatchObject({ text: 'Accepted answer', supersedes: ['001/q1/e002'] });
  seal(accepted);
  refuses(/stale|set|missing/i, ...digestArgs(correctedSnapshot, initial.hash));
  const current = sources();
  refuses(/duplicate/i, ...digestArgs({ ...current, sources: [...current.sources, current.sources[0]] }, initial.hash));
  refuses(/hash|content/i, ...digestArgs({ ...current, sources: current.sources.map((s: { content: string }) => ({ ...s, content: 'Wrong' })) }, initial.hash));
  expect(content(initial.path)).toContain('Current decisions.');
  json(...digestArgs(current, initial.hash));
  refuses(/reserved/i, 'fletch', task.id, '--name', 'SEALED-001.md', '--file', draft);
  refuses(/reserved/i, 'fletch', task.id, '--name', 'other.md', '--file', corrected.path);
  refuses(/reserved/i, 'artifact', 'replace', task.id, 'questions-001.md', '--file', draft, '--if-match', first.hash);
  expect(json('artifact', 'list', task.id, '--json').some((artifact: { name: string }) => artifact.name === 'sealed-001.md')).toBe(true);
  json('quest', 'next', '--prefix', 'NX', '--json');
  const moved = json('route', task.id, '--project', 'next', '--if-match', task.hash, '--json');
  const folder = join(dirname(moved.path), basename(moved.path, '.md'));
  expect(content(join(folder, 'questions-001.md'))).toBe(bytes);
  const renamed = join(dirname(moved.path), 'new-name.md');
  renameSync(moved.path, renamed);
  json('healer', '--project', 'next', '--json');
  const archived = json('done', task.id, '--if-match', task.hash, '--json');
  expect(archived.path).toContain('/archive/');
  json('reopen', task.id, '--json');
  expect(state().coverage.status).toBe('current');
  expect(show().sealing).toBe('sealed');
  expect(show().hash).toBe(first.hash);
}, 20_000);

test('concurrent mutations from the same snapshot cannot both publish', async () => {
  const initial = hone();
  const branches = ['first', 'second'].map(text => Bun.spawn(command('question', 'reply', task.id, '001', 'q1', '--json', '--if-match', initial.hash, text), options()));
  const statuses = await Promise.all(branches.map(p => p.exited));
  expect(statuses.sort()).toEqual([0, 3]);
  expect(show().entries).toHaveLength(2);
  expect(existsSync(join(work, '.shortbow-task-lock'))).toBe(false);
});
