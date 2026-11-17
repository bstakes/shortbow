import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseNote } from '../src/notes.ts';
import { resolveProjectPrefix, resolveProjectTemplate } from '../src/prefix-prompt.ts';
import { Shortbow } from '../src/shortbow.ts';

let root: string, work: string, repo: string;
const cli = resolve(import.meta.dir, '../src/cli.ts');
const neverAsk = async () => { throw new Error('Should not prompt'); };
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shortbow-quest-template-')));
  work = join(root, 'work'); repo = join(root, 'repository');
  mkdirSync(repo); mkdirSync(join(root, 'config/shortbow'), { recursive: true });
  writeFileSync(join(root, 'config/shortbow/config.json'), JSON.stringify({ work_root: work }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function run(args: string[], cwd = repo) {
  const result = Bun.spawnSync([process.execPath, 'run', cli, ...args], {
    cwd, env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), PATH: '' }, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore',
  });
  return { code: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
}

test('new interactive templates ask in order and skip explicitly supplied fields', async () => {
  const questions: string[] = [];
  const ask = async (question: string) => { questions.push(question); return questions.length === 1 ? ' Useful result ' : ' Alpha '; };
  expect(await resolveProjectTemplate({}, true, true, ask)).toEqual({ outcome: 'Useful result', milestone: 'Alpha' });
  expect(questions).toEqual(['Outcome: ', 'Current milestone: ']);
  expect(await resolveProjectTemplate({ outcome: 'Given' }, true, true, async question => {
    expect(question).toBe('Current milestone: '); return 'Next';
  })).toEqual({ outcome: 'Given', milestone: 'Next' });
  expect(await resolveProjectTemplate({ outcome: 'Given', milestone: 'Next' }, true, true, neverAsk)).toEqual({ outcome: 'Given', milestone: 'Next' });
});

test('noninteractive calls and existing briefs never ask for template parts', async () => {
  for (const [created, interactive] of [[true, false], [false, true], [false, false]]) {
    expect(await resolveProjectTemplate({}, created!, interactive!, neverAsk)).toEqual({});
  }
});

test('invalid supplied values and cancelled answers cannot reach persistence', async () => {
  const app = new Shortbow(work);
  mkdirSync(join(repo, '.jj'));
  for (const bad of ['', '  ', 'two\nlines', 'tab\ttext', 'bad\0text', 'bad\u007f', 'bad\u2028text']) {
    for (const key of ['outcome', 'milestone']) {
      await expect(resolveProjectTemplate({ [key]: bad }, true, false, neverAsk)).rejects.toThrow('single-line');
      expect(() => app.quest('New', undefined, false, 'NW', { [key]: bad })).toThrow('single-line');
    }
  }
  for (const cancelledAt of ['prefix', 'outcome', 'milestone']) {
    let calls = 0;
    const create = async () => {
      const prefix = await resolveProjectPrefix(undefined, null, true, async () => {
        if (cancelledAt === 'prefix') throw new Error('Cancelled');
        return 'NW';
      });
      const template = await resolveProjectTemplate({}, true, true, async () => {
        if (++calls === (cancelledAt === 'outcome' ? 1 : 2)) throw new Error('Cancelled');
        return 'Good answer';
      });
      app.quest('New', undefined, true, prefix, template);
    };
    await expect(create()).rejects.toThrow('Cancelled');
    expect(existsSync(work)).toBe(false);
    expect(existsSync(join(repo, '.shortbow.json'))).toBe(false);
  }
});

test('JSON and piped calls preserve optional defaults and accept automation input', () => {
  for (const json of [[], ['--json']]) {
    const name = json.length ? 'JSON' : 'Piped';
    const result = run(['quest', name, '--prefix', name === 'JSON' ? 'JS' : 'PI', ...json]);
    expect(result.code, result.error).toBe(0);
    expect(result.error).toBe('');
    expect(readFileSync(join(work, 'projects', name.toLowerCase(), 'PROJECT.md'), 'utf8')).toContain('What useful result this project should produce.');
  }
  const explicit = run(['quest', 'Explicit', '--prefix', 'EX', '--outcome', ' Ship a tool ', '--milestone', ' Alpha ', '--json']);
  expect(explicit.code, explicit.error).toBe(0);
  const brief = readFileSync(JSON.parse(explicit.out).path, 'utf8');
  expect(brief).toContain('## Outcome\n\nShip a tool\n');
  expect(brief).toContain('## Current milestone\n\nAlpha\n');
  expect(run(['quest', 'Missing', '--json']).code).toBe(2);
});

test('CLI validates options before any project, prefix claim or link is written', () => {
  mkdirSync(join(repo, '.jj'));
  for (const args of [
    ['--outcome', ''], ['--milestone', '  '], ['--outcome', 'two\nlines'],
    ['--milestone'], ['--outcome', 'one', '--outcome', 'two'],
  ]) {
    expect(run(['quest', 'Invalid', '--prefix', 'IN', '--link', '--json', ...args]).code).toBe(2);
    expect(existsSync(work)).toBe(false);
    expect(existsSync(join(repo, '.shortbow.json'))).toBe(false);
  }
});

for (const kind of ['jj', 'binding']) test(`nested ${kind} link autofills canonical root without Git; repeats preserve bytes`, () => {
  if (kind === 'jj') mkdirSync(join(repo, '.jj'));
  else writeFileSync(join(repo, '.shortbow.json'), JSON.stringify({ version: 1, project: 'new', custom: 'keep' }));
  const nested = join(repo, 'src/deep'); mkdirSync(nested, { recursive: true });
  const alias = join(root, 'alias'); symlinkSync(repo, alias);
  const first = run(['quest', 'New', '--prefix', 'NW', '--link', '--outcome', 'Useful result', '--milestone', 'Alpha', '--json'], join(alias, 'src/deep'));
  expect(first.code, first.error).toBe(0);
  const result = JSON.parse(first.out), brief = readFileSync(result.path, 'utf8');
  expect(parseNote(brief).document?.toJSON().repositories).toEqual([repo]);
  expect(brief).toContain(`## Repositories and context\n\nLocal repository root: ${JSON.stringify(repo)}`);
  expect(brief).not.toContain(nested);
  expect(existsSync(join(nested, '.shortbow.json'))).toBe(false);
  const custom = brief + '\nUser notes.\r\n'; writeFileSync(result.path, custom);
  for (const link of [[], ['--link']]) {
    const repeat = run(['quest', 'New', '--outcome', 'Ignored', '--milestone', 'Ignored', '--json', ...link], nested);
    expect(repeat.code, repeat.error).toBe(0);
    expect(JSON.parse(repeat.out).created).toBe(false);
    expect(readFileSync(result.path, 'utf8')).toBe(custom);
  }
});

test('without --link no repository context or binding is changed; old briefs are not backfilled', () => {
  mkdirSync(join(repo, '.jj'));
  const marker = join(repo, '.shortbow.json'), original = '{"version":1,"project":"other","custom":true}\n';
  writeFileSync(marker, original);
  const first = run(['quest', 'New', '--prefix', 'NW', '--json']);
  expect(first.code, first.error).toBe(0);
  const path = JSON.parse(first.out).path, brief = readFileSync(path, 'utf8');
  expect(parseNote(brief).document?.toJSON().repositories).toEqual([]);
  expect(readFileSync(marker, 'utf8')).toBe(original);
  writeFileSync(marker, '{"version":1,"project":"new"}\n');
  expect(run(['quest', 'New', '--link', '--json']).code).toBe(0);
  expect(readFileSync(path, 'utf8')).toBe(brief);
});
