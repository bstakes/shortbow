import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, guardedReplace, hash } from '../../src/storage.ts';
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shortbow-storage-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
test('guard checks the current bytes and cleans an adjacent temporary file on rejection', () => {
  const path = join(root, 'note.md'); create(root, path, 'first');
  const expected = hash(readFileSync(path));
  writeFileSync(path, 'external edit');
  expect(() => guardedReplace(root, path, 'replacement', expected)).toThrow('Stale');
  expect(readFileSync(path, 'utf8')).toBe('external edit');
  expect(readdirSync(root)).toEqual(['note.md']);
});
test('exclusive creates never clobber existing files, including dangling symlinks', () => {
  const path = join(root, 'note.md'); create(root, path, 'first');
  expect(() => create(root, path, 'second')).toThrow('exists');
  expect(readFileSync(path, 'utf8')).toBe('first');
  symlinkSync(join(root, 'absent'), join(root, 'link.md'));
  expect(() => create(root, join(root, 'link.md'), 'bad')).toThrow('Symlink');
});
