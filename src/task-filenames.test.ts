import { expect, test } from 'bun:test';
import { taskFilename } from './task-filenames.ts';

test.each([
  ['Readable task.md', 'readable-task.md'],
  ['  Déjà_vu -- task! ', 'deja-vu-task.md'],
  ['fixHTTPServer', 'fix-http-server.md'],
  ['調査 notes', '調査-notes.md'],
  ['T-SB00001', 't-sb00001.md'],
  ['already-kebab-case.md', 'already-kebab-case.md'],
])('normalizes %s to %s', (input, expected) => {
  expect(taskFilename(input)).toBe(expected);
  expect(taskFilename(expected)).toBe(expected);
});

test.each(['', ' ', '---', '!!!.md', '.hidden.md', '../escape', 'nested/file', 'nested\\file', 'note.txt', 'line\nfeed'])('rejects unsafe or empty stem %s', input => {
  expect(() => taskFilename(input)).toThrow('Task filename');
});
