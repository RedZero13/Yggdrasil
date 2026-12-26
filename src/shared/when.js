// Finds a time in what someone typed: "call Sam tomorrow 3pm" → { text: "call Sam", due }.

import { locale } from './language.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNIT = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
const MORNING = 9;
const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';

export function parseWhen(input, now = new Date()) {
  let text = ` ${input} `;
  const take = (re) => { const m = text.match(re); if (m) text = text.replace(m[0], ' '); return m; };
  const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const done = (due) => ({ text: text.replace(/\s+/g, ' ').trim(), due: due?.getTime() ?? null });

  const soon = take(/\sin (an?|\d+(?:\.\d+)?) ?(m|h|d|w)(?:in|inute|r|our|ay|eek)?s?(?=\s)/i);
  if (soon) return done(new Date(now.getTime() + (/^an?$/i.test(soon[1]) ? 1 : Number(soon[1])) * UNIT[soon[2].toLowerCase()]));

  let date = null;
  let hour = null;
  let minute = 0;
  let m;
  if ((m = take(/\s(?:on )?(today|tonight|tomorrow|tmrw)(?=\s)/i))) {
    date = day(/^to(day|night)$/i.test(m[1]) ? 0 : 1);
    if (/night/i.test(m[1])) hour = 20;
  } else if ((m = take(new RegExp(`\\s(?:on |next |this )?(${DAYS.map((d) => `${d}|${d.slice(0, 3)}`).join('|')})(?=\\s)`, 'i')))) {
    const n = DAYS.findIndex((d) => d.startsWith(m[1].toLowerCase()));
    date = day((n - now.getDay() + 7) % 7 || 7);
  } else if ((m = take(/\snext week(?=\s)/i))) date = day(((1 - now.getDay() + 7) % 7) || 7);
  else if ((m = take(/\s(?:on )?(\d{4})-(\d\d)-(\d\d)(?=\s)/))) date = new Date(Number(m[1]), m[2] - 1, Number(m[3]));
  else if ((m = take(new RegExp(`\\s(?:on )?(\\d{1,2})(?:st|nd|rd|th)? ${month}(?=\\s)`, 'i')) ?? take(new RegExp(`\\s(?:on )?${month} (\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'i')))) {
    const [d, mo] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    date = new Date(now.getFullYear(), MONTHS.indexOf(mo.toLowerCase()), Number(d));
    if (date < day(0)) date.setFullYear(date.getFullYear() + 1);
  }

  // A bare number is only a time after "at", or with am/pm or minutes.
  if ((m = take(/\s(?:at )?(\d{1,2})(?::(\d\d))? ?(am|pm)(?=\s)/i) ?? take(/\s(?:at )?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/) ?? take(/\sat ([01]?\d|2[0-3])(?=\s)/))) {
    hour = Number(m[1]);
    minute = Number(m[2] ?? 0);
    if (m[3]) hour = (hour % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  } else if ((m = take(/\s(?:at |in the )?(noon|morning|afternoon|evening)(?=\s)/i))) hour = { noon: 12, morning: MORNING, afternoon: 14, evening: 18 }[m[1].toLowerCase()];

  if (!date && hour === null) return { text: input.trim(), due: null };
  const due = date ?? day(0);
  due.setHours(hour ?? MORNING, minute, 0, 0);
  if (!date && due <= now) due.setDate(due.getDate() + 1);
  return done(due);
}

/** The usual moments to bring something back. */
export function laterTimes(now = new Date()) {
  const at = (days, hour) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
  return [
    ['In three hours', now.getTime() + 3 * UNIT.h],
    ...(now.getHours() < 17 ? [['This evening', at(0, 18)]] : []),
    ['Tomorrow morning', at(1, MORNING)],
    ['Next Monday', at(((1 - now.getDay() + 7) % 7) || 7, MORNING)],
  ];
}

/** "Today 15:00", "Tomorrow 09:00", "Friday 09:00" or "3 Mar 09:00". */
export function sayWhen(t, now = new Date(), hour12 = false) {
  const d = new Date(t);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / UNIT.d);
  const l = locale()?.startsWith('en') === false ? locale() : 'en-GB';
  const name = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 1 && days < 7 ? d.toLocaleDateString(l, { weekday: 'long' }) : d.toLocaleDateString(l, { day: 'numeric', month: 'short' });
  return `${name} ${d.toLocaleTimeString(l, { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12 })}`;
}
