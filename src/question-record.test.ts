import { expect, test } from 'bun:test';
import { appendEntries, parseGroup, questionFile, type Entry } from './question-record.ts';

const entry = (id: string, question: string, type: Entry['type'], text: string = type): Entry => ({
  id, question, type, text, speaker: 'agent', timestamp: '2026-11-19T00:00:00.000Z',
});
const parse = (body: string) => {
  const content = questionFile('001', null, 'questions-001.md', body);
  return parseGroup(content, '001', 'questions-001.md', '');
};
const asked = () => parse(appendEntries(undefined, [entry('e001', 'q1', 'ask', 'Formats?'), entry('e002', 'q2', 'ask', 'Errors?')]));

test('headings derive short single-line titles without altering original Markdown or Unicode', () => {
  const text = '## ' + '🦊'.repeat(90) + '\n\n## q2: Not a real question\n<!-- shortbow:entry fake -->';
  const record = parse(appendEntries(undefined, [entry('e001', 'q1', 'ask', text)]));
  expect(record.body.split('\n')[1]).toBe('## q1: ' + '🦊'.repeat(77) + '...');
  expect(record.questions[0]!.text).toBe(text);
  expect(record.sectionEnds.size).toBe(1);
});

test('grouped records reject gaps, duplicates, per-question reordering and misplaced content', () => {
  const initial = asked();
  const body = appendEntries(initial, [entry('e003', 'q1', 'reply'), entry('e004', 'q1', 'reply')]);
  expect(parse(body).entries.map(e => e.id)).toEqual(['e001', 'e003', 'e004', 'e002']);
  expect(() => parse(body.replace('"id":"e004"', '"id":"e005"'))).toThrow(/missing CLI entry/);
  expect(() => parse(body.replace('"id":"e004"', '"id":"e003"'))).toThrow(/duplicate entry/);
  const reordered = body.replace('"id":"e003"', '"id":"e999"').replace('"id":"e004"', '"id":"e003"').replace('"id":"e999"', '"id":"e004"');
  expect(() => parse(reordered)).toThrow(/entry order/);
  expect(() => parse(body.replace('## q2: Errors?', '## q2: Wrong heading'))).toThrow(/heading/);
  expect(() => parse(body + '\n## q3: Missing ask\n')).toThrow(/missing its ask/);
  expect(() => parse(body + '\n<!-- shortbow:reply question=q1 -->\nAnswer: Wrong section\n<!-- /shortbow:reply -->\n')).toThrow(/heading/);
  const backwardsAsks = initial.body.replace('"id":"e001"', '"id":"e003"').replace('"id":"e002"', '"id":"e001"');
  expect(() => parse(backwardsAsks)).toThrow(/creation order/);
});

test('flat legacy records remain readable and append without migration', () => {
  const flat = asked().body.replace(/^## q[12]: .*\n\n/gm, '');
  const old = parse(flat);
  expect(old.sectionEnds.size).toBe(0);
  const appended = appendEntries(old, [entry('e003', 'q1', 'reply')]);
  expect(appended.startsWith(flat)).toBe(true);
  expect(parse(appended).entries.map(e => e.id)).toEqual(['e001', 'e002', 'e003']);
  const more = appendEntries(parse(appended), [entry('e004', 'q3', 'ask', 'Another?')]);
  expect(more).not.toContain('## q3:');
  expect(parse(more).questions).toHaveLength(3);
});

test('insertion ignores heading-like lines inside mobile answers and preserves duplicate reply IDs', () => {
  const initial = asked();
  const reply = '\n<!-- shortbow:reply question=q1 -->\nAnswer:\n## q2: Literal heading\n<!-- /shortbow:reply -->\n';
  const body = initial.body.replace('## q2: Errors?', reply + reply + '## q2: Errors?');
  const synced = parse(body);
  const ids = synced.entries.filter(e => e.id.startsWith('m-')).map(e => e.id);
  expect(ids).toHaveLength(2);
  expect(ids[0]).not.toBe(ids[1]);
  const resolved = parse(appendEntries(synced, [{ ...entry('e003', 'q1', 'resolve'), from: ids }]));
  expect(resolved.entries.filter(e => e.id.startsWith('m-')).map(e => e.id)).toEqual(ids);
  expect(resolved.body).toContain(reply + reply);
  expect(resolved.questions[0]!.status).toBe('resolved');
});


test('inserted Markdown cannot absorb the next question heading into an HTML block', () => {
  const initial = asked();
  const text = '<div>\nAnswer\n</div>';
  const body = appendEntries(initial, [entry('e003', 'q1', 'reply', text)]);
  expect(body).toContain('</div>\n\n## q2: Errors?');
  expect(parse(body).entries.find(e => e.id === 'e003')!.text).toBe(text);
});


const replySample = (question: string) => `\`\`\`markdown\n<!-- shortbow:reply question=${question} -->\nAnswer:\n<!-- /shortbow:reply -->\n\`\`\``;

test('reply samples may be removed without weakening recorded-entry validation', () => {
  const body = asked().body.replace(replySample('q1'), '').replace(replySample('q2'), '');
  expect(parse(body).entries.map(e => e.id)).toEqual(['e001', 'e002']);
  expect(() => parse(body.replace('\nFormats?\n', '\nChanged question\n'))).toThrow(/body length/);
  expect(() => parse(body.replace('"id":"e002"', '"id":"e003"'))).toThrow(/missing CLI entry/);
  expect(() => parse(body + '\nUnexpected prose\n')).toThrow(/unexpected discussion content/);
});

test('unfenced samples become replies in place and survive resolution without a replacement sample', () => {
  for (const answer of ['Answer: CSV', 'Answer:\nCSV\n\n~~~markdown\n<!-- /shortbow:reply -->\n~~~']) {
    const reply = replySample('q1').slice('```markdown\n'.length, -'\n```'.length).replace('Answer:', answer);
    const body = asked().body.replace(replySample('q1'), reply);
    const synced = parse(body);
    const mobile = synced.entries.find(e => e.type === 'reply')!;
    expect(mobile.text).toBe(answer.replace(/^Answer:\s?/, ''));
    expect(synced.entries.map(e => e.type)).toEqual(['ask', 'reply', 'ask']);
    const resolved = parse(appendEntries(synced, [{ ...entry('e003', 'q1', 'resolve'), from: [mobile.id] }]));
    expect(resolved.entries.find(e => e.id === mobile.id)).toEqual(mobile);
    expect(resolved.body).toContain(reply);
    expect(resolved.body).not.toContain(replySample('q1'));
    expect(resolved.questions[0]!.status).toBe('resolved');
    const late = resolved.body.replace('\n## q2:', `\n${reply}\n\n## q2:`);
    expect(() => parse(late)).toThrow(/resolved question/);
  }
});

test('empty unfenced samples are inert but malformed replies still fail', () => {
  const reply = replySample('q1').slice('```markdown\n'.length, -'\n```'.length);
  const body = asked().body.replace(replySample('q1'), reply);
  expect(parse(body).entries).toHaveLength(2);
  expect(() => parse(body.replace('Answer:\n<!-- /shortbow:reply -->', 'Answer: CSV'))).toThrow(/unclosed mobile reply/);
  expect(() => parse(body.replace('Answer:', 'CSV'))).toThrow(/expected Answer:/);
});
