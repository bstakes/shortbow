import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Shortbow } from '../../src/shortbow.ts';
import { captured } from '../../src/notes.ts';
import { Failure, hash } from '../../src/storage.ts';

let root: string, app: Shortbow;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-final-')); app = new Shortbow(root, 'inbox'); app.quest('inbox', undefined, false, 'IN'); app.quest('target', undefined, false, 'TG'); app.quest('fresh', undefined, false, 'FR'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
function importedTask(text: string) {
  const path = join(app.prepare('inbox'), 'legacy.md');
  writeFileSync(path, captured(text, 'T-legacy'));
  return app.find('T-legacy');
}
function put(path: string, text: string) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }
function snapshot(path = root): unknown { return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map(e => [e.name, e.isDirectory() ? snapshot(join(path, e.name)) : readFileSync(join(path, e.name)).toString('hex')]); }
function collision(action: () => unknown) { try { action(); throw new Error('Expected collision'); } catch (e) { expect(e).toBeInstanceOf(Failure); expect((e as Failure).code).toBe(3); } }

for (const kinds of ['kind: task\nkind: project', 'kind: project\nkind: project', 'kind: project\nkind: task', 'kind: task\n"kind": project', 'kind: project\n? kind\n: project']) {
  test(`ambiguous discriminator blocks targeted operations: ${JSON.stringify(kinds)}`, () => {
    const task = importedTask('Keep valid');
    const bad = join(app.folder('inbox'), 'ambiguous.md');
    put(bad, `---\n${kinds}\nid: ${task.id}\ndone: false\n---\nKeep ambiguous\n`);
    const before = snapshot(), diagnostics = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(app.list({ project: 'inbox' }).map(t => t.id)).toEqual([task.id]);
      expect(diagnostics.mock.calls.flat().join('\n')).toContain(bad);
      for (const action of [() => app.find(task.id!), () => app.complete(task.id!, true, task.hash), () => app.update(task.id!, 'Brief', task.hash), () => app.checkpoint(task.id!, Buffer.from('handoff'), undefined), () => app.route(task.id!, { project: 'target' }, task.hash)]) expect(action).toThrow(bad);
      expect(snapshot()).toEqual(before);
    } finally { diagnostics.mockRestore(); }
  });
}
test('single foreign discriminator ignores unrelated task-only layouts, including quoted kind', () => {
  const task = importedTask('Keep valid');
  for (const kind of ['kind: project', '"kind": project', '? kind\n: project']) {
    put(join(app.folder('inbox'), 'project.md'), `---\n${kind}\n"id": ${task.id}\nid: ${task.id}\ndone: not-a-boolean\n---\n`);
    expect(app.find(task.id!).path).toBe(task.path);
  }
});
test('project aliases fail before preparation and noncanonical directories are diagnosed', () => {
  const actual = join(root, 'projects/MyProject'); mkdirSync(actual, { recursive: true });
  const task = importedTask('Keep source');
  const before = snapshot();
  if (existsSync(join(root, 'projects/myproject'))) {
    collision(() => app.prepare('myproject'));
    collision(() => app.capture('Keep', { project: 'myproject' }));
    collision(() => app.route(task.id!, { project: 'myproject' }, task.hash));
    expect(snapshot()).toEqual(before);
  } else {
    app.quest('myproject', undefined, false, 'MY');
    const task = app.capture('Separate physical name', { project: 'myproject' });
    expect(app.find(task.id!).path).toBe(task.path);
  }
  const diagnostics = spyOn(console, 'error').mockImplementation(() => {});
  try { app.projects(); expect(diagnostics.mock.calls.flat().join('\n')).toContain(actual); }
  finally { diagnostics.mockRestore(); }
});
test('unsafe project folders do not block unrelated lookup or completion but reject explicit scopes and writes', () => {
  const diagnostics = spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const [index, spelling] of ['projects/p/Tasks'].entries()) {
      const work = join(root, String(index)), app = new Shortbow(work);
      app.quest('inbox', undefined, false, 'IN');
      const path = join(app.prepare('inbox'), 'legacy.md');
      writeFileSync(path, captured('Keep legacy usable', 'T-legacy'));
      const task = app.find('T-legacy');
      const unsafe = join(work, spelling);
      put(join(unsafe, 'hidden.md'), '---\nkind: task\nid: T-hidden\ndone: false\n---\nKeep hidden\n');
      const aliases = existsSync(join(work, 'projects/p/tasks'));
      expect(app.find(task.id!).path).toBe(task.path);
      expect(app.complete(task.id!, true, task.hash).done).toBe(true);
      if (aliases) {
        expect(app.projects()).toEqual(['inbox']);
        expect(diagnostics.mock.calls.flat().join('\n')).toContain(join(work, 'projects/p'));
        const before = snapshot();
        for (const action of [
          () => app.find('T-hidden', { project: 'p' }),
          () => app.list({ project: 'p' }),
          () => app.prepare('p'),
          () => app.capture('Rejected', { project: 'p' }),
          () => app.route(task.id!, { project: 'p' }, task.hash),
          () => app.checkpoint('T-hidden', Buffer.from('Rejected'), undefined, { project: 'p' }),
          () => app.artifactWrite('T-hidden', 'data.bin', Buffer.from('Rejected'), false, undefined, { project: 'p' }),
        ]) collision(action);
        expect(snapshot()).toEqual(before);
      }
    }
  } finally { diagnostics.mockRestore(); }
});
test('support aliases do not expose, write or route another ID support; definitions stay usable', () => {
  const folder = app.prepare('inbox');
  for (const [name, id] of [['a', 'T-Case'], ['b', 'T-case']]) put(join(folder, `${name}.md`), `---\nkind: task\nid: ${id}\ndone: false\n---\nKeep ${name}\n`);
  const resume = join(folder, 'a/resume.md'); put(resume, 'Owner handoff');
  put(join(folder, 'a/data.bin'), 'Owner artifact');
  put(join(folder, 'a/.shortbow-task-id'), 'T-Case\n');
  put(join(folder, 'B/resume.md'), 'Private aliased handoff');
  put(join(folder, 'B/data.bin'), 'Private aliased artifact');
  const insensitive = existsSync(join(folder, 'b'));
  const diagnostics = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const owner = app.find('T-Case'), other = app.find('T-case');
    expect(owner.checkpoint_path).toBe(resume);
    expect(other.checkpoint_path).toBeNull(); expect(other.artifacts).toEqual([]);
    if (insensitive) {
      expect(diagnostics.mock.calls.flat().join('\n')).toContain('Unavailable support');
      const before = snapshot();
      collision(() => app.checkpoint('T-case', Buffer.from('Wrong'), hash('Owner handoff')));
      collision(() => app.artifactWrite('T-case', 'data.bin', Buffer.from('Wrong'), true, hash('Owner artifact')));
      collision(() => app.artifactWrite('T-case', 'new.bin', Buffer.from('Wrong'), false, undefined));
      collision(() => app.route('T-case', { project: 'target' }, other.hash));
      expect(snapshot()).toEqual(before);
    } else {
      app.checkpoint('T-case', Buffer.from('Separate handoff'), undefined);
      expect(app.find('T-case').checkpoint_path).toBe(join(folder, 'b/resume.md'));
    }
    if (insensitive) {
      const before = snapshot();
      collision(() => app.complete('T-case', true, other.hash));
      expect(snapshot()).toEqual(before);
    } else expect(app.complete('T-case', true, other.hash).done).toBe(true);
    app.checkpoint('T-Case', Buffer.from('Owner update'), hash('Owner handoff'));
    expect(readFileSync(resume, 'utf8')).toBe('Owner update');
    const fresh = app.capture('Fresh', { project: 'fresh' });
    app.checkpoint(fresh.id!, Buffer.from('Fresh handoff'), undefined);
    expect(app.route(fresh.id!, { project: 'target' }, fresh.hash).checkpoint_path).toBe(join(app.folder('target'), basename(fresh.path, '.md'), 'resume.md'));
  } finally { diagnostics.mockRestore(); }
});
test('route retry rejects an aliased support endpoint before moving journaled bytes', () => {
  const folder = app.prepare('inbox'), definition = join(folder, 'source.md');
  put(definition, '---\nkind: task\nid: T-case\ndone: false\n---\nKeep source\n');
  const task = app.find('T-case');
  app.checkpoint('T-case', Buffer.from('Keep handoff'), undefined);
  expect(() => app.route('T-case', { project: 'target' }, task.hash, boundary => {
    if (boundary === 'journal-saved') throw new Error('Interrupted');
  })).toThrow('Interrupted');
  renameSync(join(folder, 'source'), join(folder, 'Source'));
  if (existsSync(join(folder, 'source'))) {
    const before = snapshot();
    collision(() => app.route('T-case', { project: 'target' }, task.hash));
    expect(snapshot()).toEqual(before);
  }
});

test('uppercase project-root alias is diagnosed and rejected without writes', () => {
  const work = join(root, 'uppercase-root'), app = new Shortbow(work);
  put(join(work, 'Projects/inbox/PROJECT.md'), '---\nkind: project\nproject: inbox\nprefix: IN\n---\nKeep brief\n');
  put(join(work, 'Projects/inbox/tasks/task.md'), captured('Keep hidden', 'T-hidden'));
  const before = snapshot(), diagnostics = spyOn(console, 'error').mockImplementation(() => {});
  try {
    if (existsSync(join(work, 'projects'))) {
      expect(() => app.find('T-hidden')).toThrow();
      for (const action of [() => app.list({ project: 'inbox' }), () => app.prepare('inbox'), () => app.capture('Rejected', { project: 'inbox' })]) collision(action);
    } else {
      expect(app.projects()).toEqual([]);
      expect(() => app.find('T-hidden')).toThrow();
    }
    expect(snapshot()).toEqual(before);
  } finally { diagnostics.mockRestore(); }
});
