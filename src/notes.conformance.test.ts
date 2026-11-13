import { expect, test } from 'bun:test';
import { adoptText, completionText, parseNote, updateText } from './notes.ts';

for (const field of ['done: "True"', 'done: yes', 'done: 1', 'done: null', 'done: [true]', 'done: &b true', 'done: true\ndone: false', '"done": true', 'done: >\n  true', 'done: true\nx: &x yes\ny: *x', 'done: true\n<<: { x: yes }']) {
  test(`SB-E2 unsafe completion remains rejected: ${field}`, () => {
    const note = parseNote(`---\nkind: task\nid: T-mobile\n${field}\n---\nKeep\n`);
    for (const action of [() => adoptText(note, () => 'T-00001'), () => updateText(note, 'Brief'), () => completionText(note, true)]) expect(action).toThrow();
  });
}
