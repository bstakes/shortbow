import { expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parse } from 'yaml';

const skill = resolve(import.meta.dir, '../skills/shortbow');

function loadSkill(directory: string) {
  const text = readFileSync(join(directory, 'SKILL.md'), 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(text);
  expect(match).not.toBeNull();
  return { metadata: parse(match![1]!), body: match![2]! };
}

test('Shortbow skill has portable Agent Skills metadata and instructions', () => {
  const { metadata, body } = loadSkill(skill);
  expect(metadata.name).toBe(basename(skill));
  expect(metadata.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  expect(metadata.name.length).toBeLessThanOrEqual(64);
  expect(typeof metadata.description).toBe('string');
  expect(metadata.description.trim().length).toBeGreaterThan(0);
  expect(metadata.description.length).toBeLessThanOrEqual(1024);
  expect(body.trim().length).toBeGreaterThan(0);
});

test('skill loads through a consumer symlink and as a standalone directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'shortbow-skills-'));
  try {
    const consumer = join(root, 'skills');
    mkdirSync(consumer);
    const linked = join(consumer, 'shortbow');
    symlinkSync(skill, linked, 'dir');
    expect(loadSkill(linked)).toEqual(loadSkill(skill));

    const copied = join(root, 'garden', 'shortbow');
    cpSync(linked, copied, { recursive: true, dereference: true });
    expect(loadSkill(copied)).toEqual(loadSkill(skill));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
