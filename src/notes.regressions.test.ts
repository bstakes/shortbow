import { expect, test } from 'bun:test';
import { briefMarkers, captured, completionText, parseNote, updateText } from './notes.ts';

test('SB-D2 scalar/comment punctuation is preserved by done, reopen and update', () => {
  const extra = 'summary: see *this* one, [&friend and dash-*word\n# ask &dave\nquoted: "Use *wildcard and &friend"\nblock: | # keep &comment\n  *literal &words\n';
  const source = captured('Keep', 'T-punctuation').replace('done: false\n', `done: false\n${extra}`).replaceAll('\n', '\r\n');
  const done = completionText(parseNote(source), true);
  expect(done).toBe(source.replace('done: false', 'done: true'));
  expect(completionText(parseNote(done), false)).toBe(source);
  expect(updateText(parseNote(source), 'Brief')).toContain(extra.replaceAll('\n', '\r\n'));
});
for (const field of ['done: &completion false', 'done: false\ncustom: &metadata {x: 1}', 'done: false\ncustom: [ &value one, *value ]', 'done: false\n<<: {id: T-other}', 'done: false\n"id": T-other']) test(`SB-D2 unsafe syntax stays rejected: ${field}`, () => {
  const source = captured('Keep', 'T-safe').replace('done: false', field);
  expect(() => completionText(parseNote(source), true)).toThrow();
  expect(() => updateText(parseNote(source), 'Brief')).toThrow();
});
test('SB-D6 bare owned token is data and does not poison subsequent updates', () => {
  const first = updateText(parseNote(captured('Keep', 'T-brief')), 'First');
  const token = parseNote(first).metadata.shortbow_brief as string;
  const second = updateText(parseNote(first), `Literal ${token} is data\n${token}\n<!-- ${token} -->\n<! prose ${token}`);
  const third = updateText(parseNote(second), 'Third');
  expect(third).toContain('Third'); expect(third).not.toContain('is data'); expect(third).toContain('Keep');
});
test('SB-D6 full injection and missing, duplicated, damaged or inline boundaries fail', () => {
  const first = updateText(parseNote(captured('Keep', 'T-brief')), 'First');
  const { start, end } = briefMarkers(parseNote(first).metadata.shortbow_brief as string);
  expect(() => updateText(parseNote(first), start)).toThrow();
  for (const damaged of [first.replace(start, ''), first.replace(end, ''), first + `\n${start}\n`, first + `\n${end}\n`, first.replace(':start -->', ':star -->'), first.replace(start, `prefix ${start}`), first.replace(end, `${end} suffix`), first + `\n${start.replace(':start -->', ':star -->')}\n`, first.replace(end, `${end} ${start.replace(':start -->', ':star -->')}`)]) {
    expect(() => updateText(parseNote(damaged), 'Next')).toThrow();
  }
});
