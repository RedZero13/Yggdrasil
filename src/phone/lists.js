// Newer block lists for Apple's page engine, made ready with the same code that made the ones in the app. Loaded once a week.
import { LISTS } from '/shared/filter-lists.js';
import { contentRules } from '/shared/content-rules.js';
import { ask, fromBase64 } from './native.js';

export async function freshLists() {
  const texts = {};
  for (const [group, { urls }] of Object.entries(LISTS)) {
    const parts = [];
    for (const url of urls) {
      const r = await ask('http', { url, method: 'GET', follow: true });
      if (r.status !== 200) throw new Error(`${url}: ${r.status}`); // All of them or none, so that no list loses its exceptions.
      parts.push(new TextDecoder().decode(fromBase64(r.body)));
    }
    texts[group] = parts.join('\n');
  }
  const { rules, scripts } = contentRules(texts);
  for (const [name, all] of Object.entries(rules)) await ask('rules', { name, text: JSON.stringify(all) });
  await ask('rules', { name: 'scripts', text: JSON.stringify(scripts) });
  await ask('rulesDone', { lists: Object.keys(rules) });
}
