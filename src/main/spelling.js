import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const mac = process.platform === 'darwin'; // It has its own checker, which follows the language being typed.
const OURS = path.join(import.meta.dirname, '../../resources/spelling');

/** Chromium fetches a dictionary from Google when it lacks one. English comes with the browser, so for most people nothing is fetched. */
function bringOurs() {
  const to = path.join(app.getPath('userData'), 'Dictionaries');
  try {
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(OURS)) if (f.endsWith('.bdic') && !fs.existsSync(path.join(to, f))) fs.writeFileSync(path.join(to, f), fs.readFileSync(path.join(OURS, f)));
  } catch (err) { console.warn('Spelling:', err.message); }
}

/** The languages asked for that can be checked. With none asked for, the system's own if they come with the browser. */
export function languages(ses, asked) {
  const can = ses.availableSpellCheckerLanguages;
  const find = (l) => can.find((c) => c.toLowerCase() === l.toLowerCase()) ?? can.find((c) => c.split('-')[0].toLowerCase() === l.split('-')[0].toLowerCase());
  const wanted = asked.split(/[\s,]+/).filter(Boolean);
  if (wanted.length) return [...new Set(wanted.map(find).filter(Boolean))];
  const ours = app.getPreferredSystemLanguages().map((l) => (/^en-(GB|IN|AU|NZ|IE|ZA)/i.test(l) ? 'en-GB' : /^en/i.test(l) ? 'en-US' : null)).filter(Boolean);
  return ours.length ? [ours[0]] : ['en-US'];
}

export function checkSpelling(ses, settings) {
  const on = settings.get('forms.spelling');
  if (on && !mac) {
    bringOurs();
    ses.setSpellCheckerLanguages(languages(ses, settings.get('forms.languages')));
  }
  ses.setSpellCheckerEnabled(on);
}
