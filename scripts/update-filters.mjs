// Refreshes the bundled filter snapshot so blocking works on first launch, before any network request.
import { gzipSync } from 'node:zlib';
import { writeFile, mkdir } from 'node:fs/promises';
import { LISTS, RESOURCES_URL, DANGERS_URL } from '../src/shared/filter-lists.js';
import { hostsIn, pack } from '../src/shared/dangers.js';

const out = new URL('../resources/filters/', import.meta.url);
await mkdir(out, { recursive: true });
const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
};
let total = 0;
for (const group of Object.keys(LISTS)) {
  const text = (await Promise.all(LISTS[group].urls.map(get))).join('\n');
  const gz = gzipSync(text, { level: 9 });
  total += gz.length;
  await writeFile(new URL(`${group}.txt.gz`, out), gz);
}
await writeFile(new URL('resources.json.gz', out), gzipSync(await get(RESOURCES_URL), { level: 9 }));
const suffixes = await get('https://raw.githubusercontent.com/publicsuffix/list/main/public_suffix_list.dat'); // The phone app's; MPL-2.0.
await writeFile(new URL('suffixes.txt.gz', out), gzipSync(suffixes.split('\n').filter((l) => l && !l.startsWith('//')).join('\n'), { level: 9 }));
await writeFile(new URL('dangers.bin.gz', out), gzipSync(pack(hostsIn(await get(DANGERS_URL))), { level: 9 }));
await writeFile(new URL('snapshot.json', out), JSON.stringify({ date: new Date().toISOString() }) + '\n');
console.log(`Filter snapshot updated (${(total / 1024).toFixed(0)} KB compressed).`);
