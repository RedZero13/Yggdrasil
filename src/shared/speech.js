// What speech recognition needs that has nothing to do with sound: languages, scripts, and what a dictated word means.

/** Languages that speech can be written down in. The first five have a model of their own. The rest share one that knows many. */
export const SPOKEN = ['en', 'de', 'es', 'fr', 'pt', 'hi', 'ar', 'bn', 'gu', 'id', 'it', 'ja', 'kn', 'ko', 'ml', 'mr', 'nl', 'pa', 'pl', 'ru', 'ta', 'te', 'tr', 'uk', 'ur', 'vi'];

/** 'en-GB' → 'en', or null for a language nothing here understands. */
export const spokenIn = (tag) => { const l = String(tag ?? '').toLowerCase().split(/[-_]/)[0]; return SPOKEN.includes(l) ? l : null; };

// Indian scripts share one plan in Unicode, 128 places each. The shared model hears Hindi well but now and then writes it in a neighbour's letters.
const BLOCK = { hi: 0x900, mr: 0x900, bn: 0x980, pa: 0xA00, gu: 0xA80, te: 0xC00, kn: 0xC80, ml: 0xD00 };
export function inScript(text, lang) {
  const base = BLOCK[lang];
  if (!base) return text;
  return text.replace(/[\u0900-\u0D7F]/g, (c) => {
    const at = c.charCodeAt(0);
    if (at === 0x964 || at === 0x965) return c; // Both full stops are shared by all of them.
    const to = String.fromCharCode(base + (at & 0x7F));
    return /\p{L}|\p{M}|\p{N}/u.test(to) ? to : c;
  });
}

const BREAKS = {
  en: [/[\s,.]*\bnew paragraph\b[\s,.]*/gi, /[\s,.]*\bnew line\b[\s,.]*/gi], es: [/[\s,.]*\bnuevo párrafo\b[\s,.]*/gi, /[\s,.]*\bnueva línea\b[\s,.]*/gi],
  de: [/[\s,.]*\bneuer absatz\b[\s,.]*/gi, /[\s,.]*\bneue zeile\b[\s,.]*/gi], fr: [/[\s,.]*\bnouveau paragraphe\b[\s,.]*/gi, /[\s,.]*\b(?:nouvelle ligne|à la ligne)(?![\p{L}])[\s,.]*/giu],
  pt: [/[\s,.]*\bnovo parágrafo\b[\s,.]*/gi, /[\s,.]*\bnova linha\b[\s,.]*/gi], hi: [/[\s,.।]*नया पैराग्राफ[\s,.।]*/g, /[\s,.।]*नई (?:लाइन|पंक्ति)[\s,.।]*/g],
};
/** Dictated words as they should be typed: “new line” starts one. A space joins them to what came before. */
export function dictated(text, lang, first) {
  const [paragraph, line] = BREAKS[lang] ?? [];
  let s = text.trim().replace(/\s+([,.!?;:।])/g, '$1');
  if (paragraph) s = s.replace(paragraph, '\n\n').replace(line, '\n');
  if (!s) return '';
  return (first || s.startsWith('\n') ? '' : ' ') + s;
}

/** The lines of a caption: what was said lately, and what is being said now. Never more than `max` letters. */
export function captionText(done, now, max = 190) {
  const all = [...done.map((d) => d.text), now].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (all.length <= max) return all;
  const cut = all.slice(-max);
  return cut.slice(cut.search(/\s/) + 1);
}
