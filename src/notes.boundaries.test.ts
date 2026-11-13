import { expect, test } from 'bun:test';
import { adoptText, captured, completionText, identity, parseNote, updateText } from './notes.ts';

const valid = ['custom: [one, two]', '"custom": true', '? custom\n: keep', '? "another key"\n: "literal &word"', 'summary: see *this* one\n# ask &dave', 'description: |\n  literal *words &names\n  ? not a key here'];
for (const extra of valid) for (const n of ['\n', '\r\n']) test(`SB-C3 source ranges ${JSON.stringify(extra)} newline ${n.length}`, () => {
  const raw = captured('Body  bytes', 'T-range').replace('done: false', `done: false # keep\n${extra}`).replaceAll('\n', n);
  expect(completionText(parseNote(raw), true)).toBe(raw.replace('done: false', 'done: true'));
  expect(completionText(parseNote(completionText(parseNote(raw), true)), false)).toBe(raw);
  const mobile = `---${n}${extra.replaceAll('\n', n)}${n}---${n}Body  bytes${n}`;
  const adopted = adoptText(parseNote(mobile), () => 'T-00001'); expect(adopted).toContain(mobile.slice(4 + (n.length - 1)));
  expect(identity(parseNote(adopted))!.done).toBe(false);
  expect(updateText(parseNote(raw), 'Brief')).toContain(extra.replaceAll('\n', n));
});
for (const extra of ['"id": T-other', '? id\n: T-other', '<<: {id: T-other}', 'custom: &metadata {x: 1}']) test(`SB-C3 unsafe ${extra}`, () => {
  const raw = captured('Keep', 'T-safe').replace('done: false', `done: false\n${extra}`);
  expect(() => completionText(parseNote(raw), true)).toThrow();
});
test('SB-C3 opaque unknown aliases and complex keys remain readable, not mutable', () => {
  const raw = captured('Keep', 'T-opaque').replace('done: false', 'done: false\ncustom: &a [one]\nother: *a\n? [complex, key]\n: value');
  expect(identity(parseNote(raw))!.id).toBe('T-opaque');
  expect(() => completionText(parseNote(raw), true)).toThrow();
});
test('SB-C3 flow frontmatter cannot be adopted by inserting block fields', () => {
  expect(() => adoptText(parseNote('---\n{custom: keep}\n---\nBody\n'), () => 'T-00001')).toThrow();
});
