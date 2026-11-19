import { expect, test } from 'bun:test';
import { adoptText, dueText, identity, parseNote } from './notes.ts';

const task = (field: string, newline = '\n') => ['---', 'kind: task', 'id: T-test', 'done: false', field, '---', '', 'Body stays.', ''].join('\n').replaceAll('\n', newline);

test('due date writes preserve comments, unrelated source bytes and CRLF', () => {
  const raw = task('due: 2024-02-29 # leap\npriority: 2\ncustom: [one, two]\n# comment', '\r\n');
  const next = dueText(parseNote(raw), '2028-03-31');
  expect(next).toBe(raw.replace('due: 2024-02-29', 'due: 2028-03-31'));
  expect(dueText(parseNote(next), null)).toBe(raw.replace('due: 2024-02-29 # leap\r\n', ''));
  expect(dueText(parseNote(raw), '2024-02-29')).toBe(raw);
});

test('due date insertion, quoted values and idempotent clearing round trip', () => {
  const raw = task('custom: value');
  expect(dueText(parseNote(raw), null)).toBe(raw);
  const next = dueText(parseNote(raw), '2024-02-29');
  expect(parseNote(next).metadata.due).toBe('2024-02-29');
  expect(dueText(parseNote(next), null)).toBe(raw);
  const quoted = task('due: "2024-02-29" # keep');
  expect(dueText(parseNote(quoted), '2025-01-01')).toBe(quoted.replace('"2024-02-29"', '2025-01-01'));
});

test('invalid due values and unsafe layouts block writes and adoption', () => {
  for (const field of ['due: 2023-02-29', 'due: 2024-04-31', 'due: 0000-01-01', 'due: 5d', 'due: null', 'due: true', 'due: 20240101', 'due: [2024-01-01]', 'due: 2024-01-01\ndue: 2025-01-01', '"due": 2024-01-01', '? due\n: 2024-01-01', 'due: &date 2024-01-01', 'due: |\n  2024-01-01']) {
    const raw = task(field);
    expect(() => dueText(parseNote(raw), '2028-01-01'), field).toThrow();
    expect(() => dueText(parseNote(raw), null), field).toThrow();
    expect(() => adoptText(parseNote(raw), () => 'T-unused'), field).toThrow();
  }
});

test('pending notes validate due dates; non-task values stay opaque and overdue is valid', () => {
  expect(identity(parseNote('---\ndue: 2000-01-01\n---\nMobile'), true)).toEqual({ id: null, done: false });
  expect(() => identity(parseNote('---\ndue: tomorrow\n---\nMobile'), true)).toThrow();
  expect(identity(parseNote('---\nkind: project\ndue: arbitrary\n---\n'), true)).toBeNull();
});
