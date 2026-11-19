import { Temporal } from '@js-temporal/polyfill';
import { fail } from './storage.ts';

const dateShape = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const inputHelp = 'Use YYYY-MM-DD, today/tomorrow/yesterday, an offset such as 5d, 1w, 2mo, in 3 months or 2 weeks ago, or next/last Friday.';

export function validateDueDate(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !dateShape.test(value)) fail('Due date must be a valid YYYY-MM-DD calendar date', 2);
  try { Temporal.PlainDate.from(value, { overflow: 'reject' }); }
  catch { fail('Due date must be a valid YYYY-MM-DD calendar date', 2); }
}

export function localToday(now = new Date()): string {
  // Read local fields once. UTC serialization would change the day near midnight.
  const value = `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  validateDueDate(value);
  return value;
}

function relativeDate(text: string, today: Temporal.PlainDate): Temporal.PlainDate {
  const day = new Map([['today', 0], ['tomorrow', 1], ['yesterday', -1]]).get(text);
  if (day !== undefined) return today.add({ days: day });
  const weekday = /^(next|last) (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.exec(text);
  if (weekday) {
    const target = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].indexOf(weekday[2]!) + 1;
    const delta = weekday[1] === 'next' ? (target - today.dayOfWeek + 7) % 7 || 7 : -((today.dayOfWeek - target + 7) % 7 || 7);
    return today.add({ days: delta });
  }
  const offset = /^(?:(in)\s+)?([+-]?\d+)\s*(d|days?|w|weeks?|mo|mos|months?|y|yr|yrs|years?)(?:\s+(ago))?$/.exec(text);
  if (!offset || (offset[1] && offset[4]) || ((offset[1] || offset[4]) && /^[+-]/.test(offset[2]!))) fail(`Invalid due date input. ${inputHelp}`, 2);
  const amount = Number(offset[2]) * (offset[4] ? -1 : 1);
  if (!Number.isSafeInteger(amount)) fail('Due date offset is too large', 2);
  const unit = offset[3]!;
  const duration = unit.startsWith('d') ? { days: amount } : unit.startsWith('w') ? { weeks: amount } : unit.startsWith('mo') ? { months: amount } : { years: amount };
  return today.add(duration, { overflow: 'constrain' });
}

export function parseDueDate(input: string, options: { now?: Date; setting?: boolean } = {}): string {
  const today = localToday(options.now);
  const text = input.trim().toLowerCase();
  let result: string;
  if (/^\d{4}-/.test(text)) {
    validateDueDate(text);
    result = text;
  } else {
    try { result = relativeDate(text, Temporal.PlainDate.from(today)).toString(); }
    catch (error) {
      if (error instanceof RangeError) fail('Due date is outside the supported calendar range, 0001-01-01 through 9999-12-31', 2);
      throw error;
    }
    validateDueDate(result);
  }
  if (options.setting && result < today) fail('Due date cannot be in the past', 2);
  return result;
}
