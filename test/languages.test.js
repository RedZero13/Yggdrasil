import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect, languageCode, languageName, TARGETS } from '../src/shared/languages.js';

const TEXTS = {
  en: 'The government announced new measures on Thursday to support farmers after weeks of protests that spread across the country.',
  fr: 'Le gouvernement a annoncé jeudi de nouvelles mesures pour soutenir les agriculteurs, après des semaines de manifestations dans tout le pays.',
  es: 'El Gobierno anunció el jueves nuevas medidas para apoyar a los agricultores, después de semanas de protestas que se extendieron por todo el país.',
  pt: 'O governo anunciou na quinta-feira novas medidas para apoiar os agricultores, depois de semanas de protestos que não paravam em todo o país.',
  it: 'Il governo ha annunciato giovedì nuove misure per sostenere gli agricoltori, dopo settimane di proteste che si sono diffuse nel paese.',
  de: 'Die Regierung kündigte am Donnerstag neue Maßnahmen an, um die Landwirte nach wochenlangen Protesten im ganzen Land zu unterstützen, und das ist nicht alles.',
  nl: 'De regering kondigde donderdag nieuwe maatregelen aan om de boeren te steunen, na weken van protesten in het hele land die niet ophielden.',
  sv: 'Regeringen meddelade på torsdagen nya åtgärder för att stödja jordbrukarna efter veckor av protester som spred sig över hela landet och inte slutade.',
  pl: 'Rząd ogłosił w czwartek nowe środki, aby wesprzeć rolników po tygodniach protestów, które się rozprzestrzeniły na cały kraj i nie ustają.',
  tr: 'Hükümet perşembe günü çiftçileri desteklemek için yeni önlemler açıkladı ve bu protestolar ülke genelinde haftalar sonra da çok yaygın bir hal aldı.',
  vi: 'Chính phủ đã công bố các biện pháp mới vào thứ Năm để hỗ trợ nông dân sau nhiều tuần biểu tình trên cả nước và không có dấu hiệu dừng lại.',
  hi: 'सरकार ने गुरुवार को किसानों के समर्थन के लिए नए उपायों की घोषणा की और यह पूरे देश में फैल गया।',
  ja: '政府は木曜日、全国で数週間にわたる抗議活動の後、農家を支援するための新しい措置を発表した。これは最初の一歩である。',
  zh: '政府周四宣布了支持农民的新措施,此前全国各地持续数周的抗议活动。这是政府对农民要求的第一个回应,后来还会有更多的措施。',
  'zh-Hant': '政府週四宣布了支持農民的新措施,此前全國各地持續數週的抗議活動。這是政府對農民要求的第一個回應,後來還會有更多的措施。',
  ko: '정부는 목요일 전국적으로 몇 주간의 시위가 이어진 후 농민들을 지원하기 위한 새로운 조치를 발표했다고 밝혔다.',
  ru: 'Правительство объявило в четверг о новых мерах поддержки фермеров после нескольких недель протестов по всей стране, и это ещё не всё.',
  uk: 'Уряд оголосив у четвер про нові заходи підтримки фермерів після кількох тижнів протестів по всій країні, і це ще не все.',
  ar: 'أعلنت الحكومة يوم الخميس عن تدابير جديدة لدعم المزارعين بعد أسابيع من الاحتجاجات في جميع أنحاء البلاد.',
};

test('languages are told apart by their words, whatever the page claims', () => {
  for (const [code, text] of Object.entries(TEXTS)) for (const claim of ['', 'en-US']) assert.equal(detect(text, claim), code, `${code}, claiming "${claim}"`);
  assert.equal(detect('OK'), '');
  assert.equal(detect('Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore', 'la'), 'la');
});

test('near twins are left to the page', () => {
  const text = 'Regjeringen kunngjorde torsdag nye tiltak for å støtte bøndene etter uker med protester som har spredt seg over hele landet, og det er ikke alt.';
  assert.equal(detect(text, 'da'), 'da');
  assert.equal(detect(text, 'no'), 'nb');
});

test('codes', () => {
  assert.deepEqual(['pt-BR', 'zh-TW', 'zh_CN', 'no', 'EN', '', null, 'x-klingon'].map(languageCode), ['pt', 'zh-Hant', 'zh', 'nb', 'en', '', '', '']);
  for (const t of TARGETS) assert.notEqual(languageName(t), t);
});

test('every model is complete', () => {
  const { base, pairs } = JSON.parse(fs.readFileSync(new URL('../resources/languages.json', import.meta.url), 'utf8'));
  assert.match(base, /^https:\/\/storage\.googleapis\.com\//);
  for (const [k, m] of Object.entries(pairs)) assert.ok([3, 4].includes(m.files.length) && /^[0-9a-f]{64}$/.test(m.hash) && m.bytes > 1e6, k);
  for (const t of TARGETS) assert.ok(t === 'en' || pairs[`en>${t}`], t);
});
