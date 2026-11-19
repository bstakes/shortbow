import { describe, expect, test } from 'bun:test';
import { aliases, allowed, commandGroups, discussions } from './commands.ts';
import { completionCandidates, completionContext, completionTitle } from './completion.ts';

const context = (...args: string[]) => completionContext(['shortbow', ...args], args.length);

const tokens = (words: string[], cursor = words.length - 1) => completionCandidates(words, cursor).trim().split('\n').filter(Boolean).map(row => row.split('\t')[0]);

describe('command name completion', () => {
  test('offers every public root command and alias without reading task storage', () => {
    const app = { list: () => { throw new Error('Command names must not read tasks'); } };
    const rows = completionCandidates(['shortbow', ''], 1, app);
    const names = rows.trim().split('\n').map(row => row.split('\t')[0]);
    const expected = [...new Set([...Object.keys(allowed), ...Object.keys(discussions), ...Object.keys(aliases), 'completion'].map(key => key.split(' ')[0]))].sort();
    expect(names).toEqual(expected);
    expect(tokens(['shortbow'], 1)).toEqual(expected);
    expect(tokens(['shortbow', 'qu'])).toEqual(['quest', 'question', 'quiver']);
    expect(tokens(['shortbow', '"qu'])).toEqual(['quest', 'question', 'quiver']);
    expect(tokens(['shortbow', 'not-a-command'])).toEqual([]);
  });

  test('offers only valid subcommands for each group, including aliases and shell modes', () => {
    const keys = [...Object.keys(allowed), ...Object.keys(discussions), ...Object.keys(aliases)];
    for (const group of commandGroups) {
      const expected = [...new Set(keys.filter(key => key.startsWith(`${group} `)).map(key => key.split(' ')[1]))].sort();
      expect(tokens(['shortbow', group, '']), group).toEqual(expected);
      expect(tokens(['shortbow', group], 2), group).toEqual(expected);
    }
    expect(tokens(['shortbow', 'quiver', 'l'])).toEqual(['list']);
    expect(tokens(['shortbow', 'artifact', 'a'])).toEqual(['add']);
    expect(tokens(['shortbow', 'completion', ''])).toEqual(['bash', 'zsh']);
    expect(tokens(['shortbow', 'completion', 'z'])).toEqual(['zsh']);
    expect(tokens(['shortbow', 'quiver', 'unknown'])).toEqual([]);
  });

  test('does not leak command names into operands, text or option values', () => {
    for (const words of [['shortbow', 'capture', 'qu'], ['shortbow', 'nock', '--project', 'qu'], ['shortbow', 'quiver', 'add', 'qu'], ['shortbow', 'config', 'set', 'qu'], ['shortbow', 'unknown', 'qu'], ['shortbow', 'completion', 'zsh', 'qu']]) {
      expect(tokens(words)).toEqual([]);
    }
    expect(tokens(['shortbow', 'qu', 'list'], 1)).toEqual(['quest', 'question', 'quiver']);
    expect(tokens(['shortbow', 'quiver', 'l', '--all'], 2)).toEqual(['list']);
  });
});

describe('completion command context', () => {
  test('all task commands and aliases complete their first operand only', () => {
    const commands = ['nock', 'show', 'task', 'draw', 'update', 'done', 'reopen', 'checkpoint', 'fletch', 'artifact add', 'artifact list', 'artifact replace', 'route', ...Object.keys(discussions)];
    for (const command of commands) {
      const words = command.split(' ');
      expect(context(...words, 'T-')?.taskPosition, command).toBe(true);
      expect(context(...words, 'T-EX00001', '')?.taskPosition, command).toBe(false);
    }
  });

  test('unrelated operands, command names, option names and values have no task matches', () => {
    for (const args of [[], ['quiver', 'list', ''], ['list', ''], ['quest', ''], ['adopt', ''], ['capture', ''], ['nock', '--p'], ['nock', '--project', ''], ['draw', '--file', 'T-'], ['question', 'reply', 'T-EX00001', '001', 'q1', 'T-']]) {
      expect(completionCandidates(['shortbow', ...args], args.length), args.join(' ')).toBe('');
    }
  });

  test('understands options on either side of cursor and literal operands', () => {
    expect(context('nock', '--project', 'foo', 'T-')?.scope).toEqual({ project: 'foo' });
    expect(completionContext(['shortbow', 'nock', 'T-', '--project', 'bar'], 2)?.scope).toEqual({ project: 'bar' });
    expect(context('draw', '--file', 'file with spaces', '--if-match', 'hash', 'T-')?.taskPosition).toBe(true);
    expect(context('nock', '--', 'T-')?.taskPosition).toBe(true);
    expect(context('nock', '--', '--project')?.scope).toEqual({});
    expect(completionContext(['shortbow', 'nock'], 2)?.taskPosition).toBe(true);
    expect(context('route', '--project', 'destination', 'T-')?.scope).toEqual({});
  });

  test('normalizes static shell quoting and escapes without evaluating expressions', () => {
    for (const project of ['"alpha"', "'alpha'", 'al"ph"a', 'al\\pha']) {
      expect(context('nock', '--project', project, 'T-')?.scope).toEqual({ project: 'alpha' });
    }
    expect(context('nock', '"T-AL')?.prefix).toBe('T-AL');
    expect(context('nock', "'T-AL'")?.prefix).toBe('T-AL');
    expect(context('nock', '--project', '"$PROJECT"', 'T-')?.scope).toEqual({ project: '$PROJECT' });
    expect(context('nock', '--project', "'$(touch nope)'", 'T-')?.scope).toEqual({ project: '$(touch nope)' });
  });

  test('scope and visibility options cannot exceed command support', () => {
    for (const command of ['nock', 'draw', 'reopen', 'hone']) {
      for (const options of [['--all'], ['--all-projects'], ['--all', '--all-projects'], ['--unassigned'], ['--general']]) {
        expect(context(command, ...options, 'T-')).toBeNull();
      }
    }
    for (const options of [[], ['--all'], ['--all-projects'], ['--all-projects', '--all']]) {
      const result = context('quiver', 'list', ...options, '');
      expect(result?.all).toBe(options.includes('--all'));
      expect(result?.allProjects).toBe(options.includes('--all-projects'));
      expect(result?.taskPosition).toBe(false);
    }
    // Guard the actual executable metadata, not a separate list of flags.
    expect(allowed.nock).not.toContain('all-projects');
  });

  test('rejects malformed context and does not interpret text as scope', () => {
    for (const args of [['nock', '--project', 'foo', '--project', 'bar', ''], ['nock', '--unknown', ''], ['nock', '--project', '--json', ''], ['constructor', ''], ['artifact', 'constructor', '']]) {
      expect(context(...args)).toBeNull();
    }
    expect(context('hone', 'T-EX00001', 'Text', '--project', 'foo')?.scope).toEqual({});
    for (const index of [-1, 0, 99, NaN, 1.5]) expect(completionContext(['shortbow', 'nock', ''], index)).toBeNull();
  });

  test('passes scope to existing task listing without input reads', () => {
    const calls: unknown[] = [];
    const app = { list: (...args: unknown[]) => { calls.push(args); return []; } };
    expect(completionCandidates(['shortbow', 'draw', '--project', 'foo', '--file', '/missing', 'T-'], 6, app)).toBe('');
    expect(calls).toEqual([[{ project: 'foo' }, false, false]]);
    expect(completionCandidates(['shortbow', 'nock', ''], 2, { list: () => { throw new Error('Unavailable'); } })).toBe('');
  });
});

describe('completion titles', () => {
  test('uses human filenames, with body fallback for ID-named tasks', () => {
    expect(completionTitle({ id: 'T-EX00001', path: '/tasks/import-preview.md', content: '' })).toBe('import-preview');
    expect(completionTitle({ id: 'T-EX00001', path: '/tasks/t-ex00001.md', content: '---\nid: T-EX00001\n---\n\n## Original capture\n\nImport a preview\n' })).toBe('Import a preview');
    expect(completionTitle({ id: 'T-EX00001', path: '/tasks/t-ex00001.md', content: '' })).toBe('t-ex00001');
  });
  test('removes terminal controls and protocol separators without evaluating shell characters', () => {
    expect(completionTitle({ id: 'T-EX00001', path: '/tasks/t-ex00001.md', content: '# Title\twith\x1b[31m $HOME $(touch nope) `echo nope`\u202e' })).toBe('Title with [31m $HOME $(touch nope) `echo nope`');
  });
});
