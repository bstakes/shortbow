import { expect, test } from 'bun:test';
import { captured, completionText, parseNote } from './notes.ts';

for (const field of ['"id": T-other', '"\\u0069d": T-other', '? id\n: T-other', 'id: T-other', '<<: {id: T-other}', '"<<": {id: T-other}', 'custom: &a {id: T-other}\nother: *a', '"done": true', '"shortbow_brief": T-other']) test(`SB-R4 reserved/merge/alias guard ${field}`, () => {
  expect(() => completionText(parseNote(captured('Keep', 'T-safe').replace('done: false', `done: false\n${field}`)), true)).toThrow();
});
