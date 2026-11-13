import { expect, test } from 'bun:test';
import { adoptText, briefMarkers, captured, completionText, identity, parseNote, updateText } from './notes.ts';

const original = updateText(parseNote(captured('Original request', 'T-unit')), 'Initial brief');
const { start: BRIEF_START, end: BRIEF_END } = briefMarkers(parseNote(original).metadata.shortbow_brief as string);
test('CRLF, comments, complex unknown metadata, capture and unrelated body bytes survive mutations', () => {
  const source = original.replace('done: false', 'done: false # keep\ncustom: {one: [a, b]}\n# comment').replaceAll('\n', '\r\n') + '\r\n## User notes\r\nKeep  spaces.\r\n';
  const done = completionText(parseNote(source), true);
  expect(done).toBe(source.replace('done: false', 'done: true'));
  const updated = updateText(parseNote(done), '---\nid: T-evil\ndone: false\n---\nLiteral brief\n');
  expect(identity(parseNote(updated))).toEqual({ id: 'T-unit', done: true });
  expect(updated).toContain('custom: {one: [a, b]}\r\n# comment');
  expect(updated).toContain('Original request\r\n');
  expect(updated.endsWith('\r\n## User notes\r\nKeep  spaces.\r\n')).toBe(true);
});
for (const [label, source] of [
  ['missing end', original.replace(BRIEF_END, '')],
  ['missing start', original.replace(BRIEF_START, '')],
  ['duplicate start', original + `\n${BRIEF_START}\n`],
  ['duplicate end', original + `\n${BRIEF_END}\n`],
  ['partial marker', original.replace(':start -->', ':star -->')],
  ['inline start', original.replace(BRIEF_START, `prefix ${BRIEF_START}`)],
  ['inline end', original.replace(BRIEF_END, `${BRIEF_END} suffix`)],
  ['reversed markers', original.replace(BRIEF_START, 'TEMP').replace(BRIEF_END, BRIEF_START).replace('TEMP', BRIEF_END)],
] as const) test(`definition update rejects ${label}`, () => { expect(() => updateText(parseNote(source), 'New')).toThrow(); });
test('replacement text cannot inject managed boundaries', () => {
  expect(() => updateText(parseNote(original), `bad\n${BRIEF_START}\n`)).toThrow();
});
for (const metadata of [
  'done: false\ndone: true',
  'done: false\n"done": true',
  'done: false\n\'done\': true',
  '"done": false',
  'done : false',
  'done: "false"',
  'done: &completion false',
  'done: false\ncustom: &metadata {x: 1}',
  'done: false\n<<: {id: T-merged}',
  'done: false\nid: T-duplicate',
]) test(`unsafe metadata is rejected: ${JSON.stringify(metadata)}`, () => {
  const source = original.replace('done: false', metadata);
  expect(() => completionText(parseNote(source), true)).toThrow();
  expect(() => updateText(parseNote(source), 'New')).toThrow();
});
test('mobile adoption preserves exact body and existing raw frontmatter', () => {
  const body = '\n# Voice\n\n---\nLiteral body\n';
  const source = '---\n# keep\ncustom: [1, 2]\n---\n' + body;
  const next = adoptText(parseNote(source), () => 'T-00001');
  expect(next).toContain('# keep\ncustom: [1, 2]\n---\n' + body);
  expect(identity(parseNote(next))!.id).toMatch(/^T-/);
  expect(adoptText(parseNote(next), () => { throw new Error('Must retain existing ID'); })).toBe(next);
});
test('status is opaque metadata and missing done defaults false', () => {
  for (const status of ['done', 'captured', 'review', 'blocked']) {
    const next = adoptText(parseNote(`---\nstatus: ${status}\n---\nKeep body\n`), () => 'T-00001');
    expect(next).toContain(`status: ${status}\n---\nKeep body\n`);
    expect(identity(parseNote(next))!.done).toBe(false);
    expect(adoptText(parseNote(next), () => { throw new Error('Must retain existing ID'); })).toBe(next);
  }
});
