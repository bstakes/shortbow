import { expect, test } from 'bun:test';
import { adoptText, identity, parseNote, priorityText } from './notes.ts';

const task = (field: string, newline = '\n') => ['---', 'kind: task', 'id: T-test', 'done: false', field, '---', '', 'Body stays.', ''].join('\n').replaceAll('\n', newline);

test('priority writes preserve CRLF, comments and unknown fields', () => {
  const raw = task('priority: 12 # urgency\ncustom: value\n# unrelated comment', '\r\n');
  const next = priorityText(parseNote(raw), 2);
  expect(next).toBe(raw.replace('priority: 12', 'priority: 2'));
  expect(priorityText(parseNote(next), null)).toBe(raw.replace('priority: 12 # urgency\r\n', ''));
  expect(priorityText(parseNote(raw), 12)).toBe(raw);
});

test('unset clearing is idempotent and setting maximum safe integer round-trips', () => {
  const raw = task('custom: value');
  expect(priorityText(parseNote(raw), null)).toBe(raw);
  const next = priorityText(parseNote(raw), Number.MAX_SAFE_INTEGER);
  expect(parseNote(next).metadata.priority).toBe(Number.MAX_SAFE_INTEGER);
  expect(priorityText(parseNote(next), null)).toBe(raw);
});

test('unsafe priority layouts and invalid values block writes and adoption', () => {
  for (const field of ['priority: 1\npriority: 2', '"priority": 1', '? priority\n: 1', 'priority: &p 1', 'priority: |\n  1', 'priority: null', 'priority: 0', 'priority: 9007199254740992']) {
    const raw = task(field);
    expect(() => priorityText(parseNote(raw), 1), field).toThrow();
    expect(() => priorityText(parseNote(raw), null), field).toThrow();
    expect(() => adoptText(parseNote(raw), () => 'T-unused'), field).toThrow();
  }
});

test('pending captures validate priority, but non-task priority stays opaque', () => {
  expect(identity(parseNote('---\npriority: 1\n---\nMobile'), true)).toEqual({ id: null, done: false });
  expect(() => identity(parseNote('---\npriority: 0\n---\nMobile'), true)).toThrow();
  expect(identity(parseNote('---\nkind: project\npriority: arbitrary\n---\n'), true)).toBeNull();
});
