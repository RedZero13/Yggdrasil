// The interface in other languages. English is the source: each language is a list of what the English says and what to say
// instead, with {0} where something goes in. What's missing stays in English.
export const INTERFACE = [['en', 'English'], ['es', 'Español'], ['hi', 'हिन्दी']];

/** The language to use, from the setting and what the computer uses. */
export const pickLanguage = (setting, system = []) => (setting !== 'system' ? setting : system.map((s) => s.split('-')[0]).find((s) => INTERFACE.some(([id]) => id === s)) ?? 'en');

let dates;
/** Dates are written the computer's own way, unless a language was chosen that it doesn't use. */
export function datesIn(setting, system = []) {
  const lang = pickLanguage(setting, system);
  dates = system.find((s) => s.split('-')[0] === lang) ?? (setting === 'system' ? undefined : lang);
}
/** What to give toLocaleDateString. Nothing means the computer's own. */
export const locale = () => dates;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @returns a function that says something in that language, or gives back what it was given */
export function translator(words) {
  const patterns = Object.keys(words).filter((k) => /\{\d\}/.test(k)).map((k) => {
    const order = [...k.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1]));
    const literal = k.replace(/\{\d\}/g, '');
    return { counts: !/^[A-Z]/.test(k) && literal.replace(/[^a-z]/gi, '').length < 4, size: literal.length, order, test: new RegExp(`^${k.split(/\{\d\}/).map(escape).join('([^]*?)')}$`), to: words[k] };
  }).sort((a, b) => b.size - a.size);
  const known = new Map();

  function find(text, deep) {
    if (Object.hasOwn(words, text)) return words[text];
    for (const p of patterns) {
      const m = p.test.exec(text);
      if (!m || (p.counts && !m.slice(1).every((x) => /^\d/.test(x)))) continue; // “{0} of {1}” is for numbers, not for any sentence with “of” in it.
      const parts = [];
      p.order.forEach((n, i) => { parts[n] = m[i + 1]; });
      return p.to.replace(/\{(\d)\}/g, (_, n) => (deep < 3 ? say(parts[n] ?? '', deep + 1) : parts[n] ?? ''));
    }
    return text;
  }
  function say(text, deep = 0) {
    if (typeof text !== 'string' || text.length > 600) return text;
    const core = text.trim();
    if (!/[a-z]/i.test(core)) return text;
    let to = known.get(core);
    if (to === undefined) {
      to = find(core, deep);
      if (known.size > 4000) known.clear();
      known.set(core, to);
    }
    return to === core ? text : text.replace(core, () => to);
  }
  return say;
}
