import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { identity, parseNote } from './notes.ts';
import { projectBrief, projectPrefixText, readProjectPrefix, validPrefix } from './project.ts';

test('project brief fills the project template without changing its guidance', () => {
  const name = 'Research: "CSV" imports', project = 'csv-imports';
  const template = readFileSync(join(import.meta.dir, '../shortbow-starter/vault/Work/Templates/Project.md'), 'utf8');
  const brief = projectBrief(name, project, 'SB');
  expect(brief).toBe(template.replace('project: ""', `project: ${JSON.stringify(project)}\nprefix: SB`).replace('# Project name', `# ${name}`));
  const note = parseNote(brief);
  expect(note.document?.toJSON()).toEqual({ kind: 'project', project, prefix: 'SB', status: 'active', repositories: [] });
  expect(identity(note, true)).toBeNull();
});

test('prefixes are nonempty uppercase ASCII letters only', () => {
  for (const prefix of ['A', 'SB', 'PROJECT']) expect(validPrefix(prefix)).toBe(true);
  for (const prefix of ['', 'sb', 'Sb', 'S1', '1', 'S-B', ' SB', 'SB ', 'SB\n', 'SB\r\n', 'É', 'ＳＢ']) {
    expect(validPrefix(prefix)).toBe(false);
    expect(() => projectBrief('Example', 'example', prefix)).toThrow('Invalid project prefix');
    expect(() => projectPrefixText('legacy', 'example', prefix)).toThrow('Invalid project prefix');
  }
});

test('legacy briefs acquire metadata without changing body bytes', () => {
  for (const raw of ['# Legacy\n\nKeep this body.\n', '# Legacy\r\n\r\nKeep this body.', '']) {
    expect(readProjectPrefix(raw, 'legacy')).toBeNull();
    const newline = raw.includes('\r\n') ? '\r\n' : '\n';
    const updated = projectPrefixText(raw, 'legacy', 'SB');
    expect(updated).toBe(['---', 'kind: project', 'project: "legacy"', 'prefix: SB', '---', ''].join(newline) + raw);
    expect(readProjectPrefix(updated, 'legacy')).toBe('SB');
  }
});

test('adding a prefix preserves existing YAML, comments, CRLF and body', () => {
  const raw = '---\r\n# Important comment\r\nkind: project # keep\r\nproject: "legacy"\r\ncustom: {nested: [one, two]} # opaque\r\n---\r\n\r\n# Legacy\r\nBody without trailing newline';
  expect(readProjectPrefix(raw, 'legacy')).toBeNull();
  const updated = projectPrefixText(raw, 'legacy', 'SB');
  expect(updated).toBe('---\r\nprefix: SB\r\n' + raw.slice(5));
  expect(readProjectPrefix(updated, 'legacy')).toBe('SB');
  expect(projectPrefixText(updated, 'legacy', 'SB')).toBe(updated);
});

test('existing valid prefixes are immutable and equal values remain byte-identical', () => {
  const raw = '---\nprefix: "SB" # original\n---\nOld brief';
  expect(readProjectPrefix(raw, 'legacy')).toBe('SB');
  expect(projectPrefixText(raw, 'legacy', 'SB')).toBe(raw);
  expect(() => projectPrefixText(raw, 'legacy', 'OTHER')).toThrow('Project prefix is immutable');
});

test('project identity and stored prefixes must be valid and unambiguous', () => {
  const fronts = [
    'kind: task', 'project: other', 'project: 12', 'kind: null',
    'prefix: null', 'prefix: 12', 'prefix: sb', 'prefix: SB1', 'prefix: ""',
    'prefix: "SB\\n"', 'prefix: [SB]', 'prefix: {value: SB}',
    'prefix: SB\nprefix: SB', 'project: legacy\nproject: legacy',
    'kind: project\nkind: project', 'custom: one\ncustom: two',
    '"prefix": SB', '? prefix\n: SB', 'prefix : SB', ' prefix: SB',
    '"project": legacy', '? project\n: legacy', 'project : legacy',
    'prefix: |\n  SB', 'project: >-\n  legacy',
    '{prefix: SB}', 'custom: &x SB\nprefix: *x',
    'custom: &x {value: SB}', '<<: {prefix: SB}',
  ];
  for (const front of fronts) {
    const raw = `---\n${front}\n---\nBody`;
    expect(() => readProjectPrefix(raw, 'legacy')).toThrow();
    expect(() => projectPrefixText(raw, 'legacy', 'SB')).toThrow();
  }
  for (const raw of ['---\nprefix: SB', '\uFEFF---\nprefix: SB\n---\n']) {
    expect(() => readProjectPrefix(raw, 'legacy')).toThrow();
    expect(() => projectPrefixText(raw, 'legacy', 'SB')).toThrow();
  }
});
