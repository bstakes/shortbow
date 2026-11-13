import { expect, test } from 'bun:test';
import { adoptText, captured, parseNote, updateText } from './notes.ts';

test('minimal capture has no brief ownership or empty form', () => {
  const text = captured('Keep me', 'T-test');
  expect(text).not.toContain('Current brief');
  expect(text).not.toContain('shortbow');
});
for (const body of ['No final newline', '\r\nVoice note\r\n\r\n', '<!-- shortbow:brief:start -->\nOld literal text\n<!-- shortbow:brief:end -->\n<!-- shortbow:brief:star -->']) {
  test(`first update preserves every mobile body byte: ${JSON.stringify(body)}`, () => {
    const adopted = adoptText(parseNote(body), () => 'T-00001');
    const first = updateText(parseNote(adopted), 'First useful brief');
    expect(parseNote(first).raw.slice(parseNote(first).end).startsWith(body)).toBe(true);
    const second = updateText(parseNote(first + '\nPersonal suffix\n'), 'Second useful brief');
    expect(second).toContain(body);
    expect(second).not.toContain('First useful brief');
    expect(second).toContain('Second useful brief');
    expect(second.endsWith('\nPersonal suffix\n')).toBe(true);
  });
}
test('blank first brief does not create ownership', () => {
  expect(() => updateText(parseNote(captured('Keep', 'T-test')), ' \n')).toThrow();
});
