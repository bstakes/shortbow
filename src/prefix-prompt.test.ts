import { expect, test } from 'bun:test';
import { resolveProjectPrefix } from './prefix-prompt.ts';

const neverAsk = async () => { throw new Error('Should not prompt'); };

test('an explicit prefix or existing project prefix does not prompt', async () => {
  expect(await resolveProjectPrefix('SB', null, false, neverAsk)).toBe('SB');
  expect(await resolveProjectPrefix(undefined, 'SB', true, neverAsk)).toBe('SB');
  expect(await resolveProjectPrefix(undefined, 'SB', false, neverAsk)).toBe('SB');
});

test('missing mandatory prefix prompts only in an interactive terminal', async () => {
  let prompted = 0;
  const ask = async () => { prompted++; return ' SB '; };
  expect(await resolveProjectPrefix(undefined, null, true, ask)).toBe('SB');
  expect(prompted).toBe(1);
  await expect(resolveProjectPrefix(undefined, null, false, neverAsk)).rejects.toThrow('--prefix');
});

test('invalid or cancelled interactive input cannot supply a prefix', async () => {
  for (const text of ['', 'sb', 'SB1', '../SB']) {
    await expect(resolveProjectPrefix(undefined, null, true, async () => text)).rejects.toThrow('uppercase');
  }
  await expect(resolveProjectPrefix(undefined, null, true, async () => { throw new Error('Cancelled'); })).rejects.toThrow('Cancelled');
});
