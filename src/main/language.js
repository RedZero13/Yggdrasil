import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { INTERFACE, datesIn, pickLanguage, translator } from '../shared/language.js';

/** What a language says, or nothing for English, one that isn't there or one that can't be read. */
export function wordsOf(lang) {
  if (lang === 'en' || !INTERFACE.some(([id]) => id === lang)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `../shared/lang/${lang}.json`), 'utf8')); } catch (err) { console.warn('Language:', err.message); return null; }
}

/** What the system draws for us: menus, notifications and questions. */
export let say = (text) => text;
export function setLanguage(setting) {
  datesIn(setting, app.getPreferredSystemLanguages());
  const words = wordsOf(pickLanguage(setting, app.getPreferredSystemLanguages()));
  say = words ? translator(words) : (text) => text;
}
export const sayMenu = (items) => items.map((x) => (x && !x.role ? { ...x, ...(x.label && { label: say(x.label) }), ...(Array.isArray(x.submenu) && { submenu: sayMenu(x.submenu) }) } : x));
