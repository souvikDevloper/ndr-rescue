// All date rules live here, in IST. The model only reports the words the customer used
// ("day after tomorrow"); this file turns them into a date the TMS will accept.
import { config } from '../config.js';

const DAY = 86400_000;
const IST = 5.5 * 3600_000;
export const SLOTS = ['morning', 'afternoon', 'evening'];
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MAX_AHEAD = 3;
// Latest IST hour at which a slot can still be booked for the same day (our assumption; the TMS has no cut-off).
const SAME_DAY_CUTOFF = { morning: 9, afternoon: 13, evening: 17 };

const istMidnight = (now) => Math.floor((now + IST) / DAY) * DAY; // as a UTC timestamp of the IST calendar day
export const istHour = (now) => Math.floor(((now + IST) % DAY) / 3600_000);
/** Milliseconds until we may message again, 0 when we may do it now. No messages at night. */
export function quietFor(now, from = config.quietFrom, to = config.quietTo) {
  const hour = istHour(now);
  return hour >= from || hour < to ? (to * 3600_000 - ((now + IST) % DAY) + DAY) % DAY : 0;
}
export const dateAt = (now, offset) => new Date(istMidnight(now) + offset * DAY).toISOString().slice(0, 10);
export const offsetOf = (now, date) => Math.round((Date.parse(date) - istMidnight(now)) / DAY);
const isSunday = (date) => new Date(date).getUTCDay() === 0;

/** Why a date and slot cannot be booked, or null when it can. */
export function problemWith(date, slot, now) {
  const offset = offsetOf(now, date);
  if (offset < 0) return 'past';
  if (offset > MAX_AHEAD) return 'too_far';
  if (isSunday(date)) return 'sunday';
  if (offset === 0 && slot && istHour(now) >= SAME_DAY_CUTOFF[slot]) return 'slot_over';
  if (offset === 0 && !slot && istHour(now) >= SAME_DAY_CUTOFF.evening) return 'slot_over';
  return null;
}

/** Closest bookable date to the one asked for, looking later first. */
export function nearestDate(date, slot, now) {
  const wanted = Math.max(0, Math.min(MAX_AHEAD, offsetOf(now, date)));
  for (let offset = wanted; offset <= MAX_AHEAD; offset++) {
    if (!problemWith(dateAt(now, offset), slot, now)) return dateAt(now, offset);
  }
  for (let offset = wanted - 1; offset >= 0; offset--) {
    if (!problemWith(dateAt(now, offset), slot, now)) return dateAt(now, offset);
  }
  return null;
}

export const firstDate = (now, slot) => nearestDate(dateAt(now, 1), slot, now);

export function lastDate(now) {
  return isSunday(dateAt(now, MAX_AHEAD)) ? dateAt(now, MAX_AHEAD - 1) : dateAt(now, MAX_AHEAD);
}

/**
 * @param {string|null} day 'today' | 'tomorrow' | 'day_after_tomorrow' | 'in_3_days' | weekday | 'later' | 'YYYY-MM-DD'
 */
export function dateFromWords(day, now) {
  if (!day) return null;
  const fixed = { today: 0, tomorrow: 1, day_after_tomorrow: 2, in_3_days: 3, later: 7 };
  if (day in fixed) return dateAt(now, fixed[day]);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const target = WEEKDAYS.indexOf(day);
  if (target < 0) return null;
  const today = new Date(istMidnight(now)).getUTCDay();
  return dateAt(now, (target - today + 7) % 7);
}

const LOCALES = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };
export function sayDate(date, lang) {
  const parts = new Intl.DateTimeFormat(LOCALES[lang] || 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .formatToParts(new Date(date))
    .reduce((all, part) => ({ ...all, [part.type]: part.value }), {});
  return `${parts.weekday}, ${parts.day} ${parts.month}`;
}
