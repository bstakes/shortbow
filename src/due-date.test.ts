import { expect, test } from 'bun:test';
import { localToday, parseDueDate, validateDueDate } from './due-date.ts';

const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12);
const parse = (input: string, now = at(2024, 1, 31), setting = false) => parseDueDate(input, { now, setting });

test('explicit calendar dates validate without rollover, times or timezone conversion', () => {
  for (const date of ['0001-01-01', '2024-02-29', '9999-12-31']) {
    expect(() => validateDueDate(date)).not.toThrow();
    expect(parse(date)).toBe(date);
  }
  for (const date of ['0000-01-01', '2023-02-29', '2024-04-31', '2024-00-10', '2024-13-01', '2024-01-00', '2024-1-01', '24-01-01', '+010000-01-01', '2024-01-01T00:00:00Z', '01/31/2024', '2024-01-01 trailing', '2024-01-01\n', null, 20240101, true, [], {}]) {
    expect(() => validateDueDate(date), String(date)).toThrow();
  }
});

test('relative syntax covers days, weeks, months, years and natural day words', () => {
  for (const [input, result] of [
    ['5d', '2024-02-05'], ['1w', '2024-02-07'], ['+2 weeks', '2024-02-14'],
    ['2mo', '2024-03-31'], ['2 months', '2024-03-31'], ['in 3 months', '2024-04-30'],
    ['1y', '2025-01-31'], ['in 2 years', '2026-01-31'], ['1 yr', '2025-01-31'],
    ['today', '2024-01-31'], ['tomorrow', '2024-02-01'], ['yesterday', '2024-01-30'],
    ['0d', '2024-01-31'], ['  ToMoRrOw  ', '2024-02-01'],
    ['-1w', '2024-01-24'], ['2 weeks ago', '2024-01-17'], ['1mo ago', '2023-12-31'],
  ]) expect(parse(input!), input).toBe(result!);
});

test('months and years clamp to month end rather than overflowing or approximating days', () => {
  expect(parse('1mo')).toBe('2024-02-29');
  expect(parse('1mo', at(2023, 1, 31))).toBe('2023-02-28');
  expect(parse('1mo', at(2024, 3, 31))).toBe('2024-04-30');
  expect(parse('-1mo', at(2024, 3, 31))).toBe('2024-02-29');
  expect(parse('1y', at(2024, 2, 29))).toBe('2025-02-28');
  expect(parse('2mo')).toBe('2024-03-31');
  expect(parse('1d', at(2024, 12, 31))).toBe('2025-01-01');
});

test('next and last weekday are strictly future or past, even on the same weekday', () => {
  const friday = at(2024, 2, 2);
  expect(parse('next Friday', friday)).toBe('2024-02-09');
  expect(parse('last Friday', friday)).toBe('2024-01-26');
  expect(parse('next Monday', friday)).toBe('2024-02-05');
  expect(parse('last Monday', friday)).toBe('2024-01-29');
  expect(parse('next Sunday', friday)).toBe('2024-02-04');
});

test('only setting rejects past dates; today and historical filter bounds are valid', () => {
  for (const input of ['yesterday', '-1d', '1 month ago', '2023-01-01', 'last Friday']) {
    expect(() => parse(input, at(2024, 1, 31), true), input).toThrow('past');
    expect(() => parse(input), input).not.toThrow();
  }
  for (const input of ['today', '0d', '2024-01-31', 'tomorrow']) expect(() => parse(input, at(2024, 1, 31), true)).not.toThrow();
});

test('reject ambiguous, partial, fractional, time-based, conflicting and out-of-range inputs', () => {
  for (const input of ['', 'garbage', 'constructor', '__proto__', 'toString', '1m', '1h', '1.5d', '1e2d', '5d junk', 'tomorrow at 5pm', 'today or tomorrow', 'in -1d', 'in +1d', 'in 2d ago', '-2d ago', 'next Funday', 'Friday', '1w 2d', '9007199254740992d', '999999999mo']) {
    expect(() => parse(input), input).toThrow();
  }
  expect(() => parse('1d', at(9999, 12, 31))).toThrow();
  const first = new Date(0); first.setFullYear(1, 0, 1);
  expect(() => parse('-1d', first)).toThrow();
  expect(() => localToday(new Date(NaN))).toThrow();
});

test('local midnight and DST calendar arithmetic work in different timezones', () => {
  const module = new URL('./due-date.ts', import.meta.url).pathname;
  const code = `import { parseDueDate, localToday } from ${JSON.stringify(module)};
    const now = new Date('2024-03-10T07:30:00Z');
    console.log(JSON.stringify([localToday(now), parseDueDate('1d', { now }), parseDueDate('1w', { now })]));`;
  for (const [zone, expected] of [
    ['America/Los_Angeles', ['2024-03-09', '2024-03-10', '2024-03-16']],
    ['Pacific/Kiritimati', ['2024-03-10', '2024-03-11', '2024-03-17']],
    ['UTC', ['2024-03-10', '2024-03-11', '2024-03-17']],
  ] as const) {
    const result = Bun.spawnSync([process.execPath, '-e', code], { env: { ...process.env, TZ: zone }, stdout: 'pipe', stderr: 'pipe' });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(JSON.parse(result.stdout.toString()), zone).toEqual(expected);
  }
});
