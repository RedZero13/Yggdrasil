// Works out which language a text is in, without asking anyone. Good enough to offer a translation, which is all it's for.

const WORDS = Object.fromEntries(Object.entries({
  en: 'the of and to in is that for it with as was are this have from',
  fr: 'le la les des est et une dans pour que qui sur pas du au avec ce sont plus nous vous',
  es: 'el la los las de que y en una por con para es del se no como más pero su',
  pt: 'o a os as de que e em uma por com para é do da não se mais como mas ao são você',
  gl: 'o a os as de que e unha por con para é do da non se máis como ao son galego tamén',
  ca: 'el la els les de que i en una per amb és del no es com més però dels aquest són',
  it: 'il lo la gli di che e un una per con è del della non si come più sono nel alla',
  ro: 'și în de la cu pe nu este că un o din care pentru mai sunt fi au prin',
  de: 'der die das und ist ein eine nicht mit auf für den dem von zu sich im auch wird als',
  nl: 'de het een en van is niet dat op te voor met zijn er aan ook bij naar wordt om',
  af: 'die en van is nie het wat in vir met op aan dit sy ook om sal hulle was',
  sv: 'och att det som en på är av för med den till inte har om ett jag från kan',
  da: 'og at det som en på er af for med den til ikke har om et jeg fra kan blev',
  nb: 'og at det som en på er av for med den til ikke har om et jeg fra kan ble',
  is: 'og að er sem á því ekki við um með til það en var fyrir hann af eru',
  fi: 'ja on ei että se oli hän mutta ovat myös kun niin joka tai kuin sen ole mukaan',
  et: 'ja on ei et see oli ta aga ka kui või mis tema selle oma kes pole ning',
  hu: 'a az és hogy nem is egy van meg ez de volt csak már mint vagy ha azt',
  pl: 'i w na z że się nie do to jest o jak ale po co za od przez są dla',
  cs: 'a v na že se je z do to s o jako ale po by pro jsou byl které podle',
  sk: 'a v na že sa je z do to s o ako ale po by pre sú bol ktoré podľa',
  sl: 'in je v na da se za so z ki pa ne kot bi po tudi iz bil lahko',
  hr: 'i je u na da se za su s koji a ne kao bi od ali što nije sve biti',
  sq: 'dhe në të e një për me që nuk është nga si më u ka se do kjo',
  lt: 'ir yra kad į iš su tai kaip ne buvo jis bet už dėl nuo ar apie',
  lv: 'un ir ka no uz ar tas par kā ne bija bet arī viņš pie lai to',
  tr: 've bir bu için ile da de çok olarak daha gibi olan değil ne var kadar sonra',
  az: 'və bir bu üçün ilə da də çox olaraq daha kimi olan deyil nə var qədər sonra',
  id: 'yang dan di dengan untuk pada tidak ini dari dalam akan adalah itu karena bisa oleh telah',
  ms: 'yang dan di dengan untuk pada tidak ini dari dalam akan ialah itu kerana boleh oleh telah',
  tl: 'ang ng sa na at mga ay ito para hindi may siya ko niya kung rin ni',
  vi: 'và của là có không được một cho trong với các người này đã những khi để',
  eu: 'eta da ez bat du dira ere izan zen baina hau dute egin bere edo dela',
}).map(([k, v]) => [k, new Set(v.split(' '))]));

const SCRIPTS = [
  [/[\u3040-\u30ff]/g, () => 'ja'], [/[\uac00-\ud7af]/g, () => 'ko'],
  [/[\u4e00-\u9fff]/g, (t) => ((t.match(/[們這個國說時會學與為來對後發點開關過還]/g)?.length ?? 0) > (t.match(/[们这个国说时会学与为来对后发点开关过还]/g)?.length ?? 0) ? 'zh-Hant' : 'zh')],
  [/[\u0400-\u04ff]/g, (t) => (/[ђјљњћџ]/i.test(t) ? 'sr' : /ў/i.test(t) ? 'be' : /[їєґ]/i.test(t) || /\bі\b|і/i.test(t) ? 'uk' : /[ыэ]/i.test(t) ? 'ru' : /ъ/i.test(t) ? 'bg' : 'ru')],
  [/[\u0600-\u06ff]/g, (t) => (/[ٹڈےں]/.test(t) ? 'ur' : /[پچژگ]/.test(t) ? 'fa' : 'ar')],
  [/[\u0590-\u05ff]/g, () => 'he'], [/[\u0370-\u03ff]/g, () => 'el'], [/[\u0900-\u097f]/g, (t) => (/ळ|आहे|आणि/.test(t) ? 'mr' : 'hi')],
  [/[\u0980-\u09ff]/g, () => 'bn'], [/[\u0a80-\u0aff]/g, () => 'gu'], [/[\u0b80-\u0bff]/g, () => 'ta'], [/[\u0c00-\u0c7f]/g, () => 'te'],
  [/[\u0c80-\u0cff]/g, () => 'kn'], [/[\u0d00-\u0d7f]/g, () => 'ml'], [/[\u0e00-\u0e7f]/g, () => 'th'],
];

/** One code per language that can be told apart here: "pt-BR" is pt, "zh-TW" is zh-Hant. */
export function languageCode(tag) {
  const t = String(tag ?? '').trim().toLowerCase().replaceAll('_', '-');
  if (/^zh-(hant|tw|hk|mo)/.test(t)) return 'zh-Hant';
  const [base] = t.split('-');
  return { no: 'nb', nn: 'nb', iw: 'he', in: 'id', fil: 'tl' }[base] ?? (/^[a-z]{2,3}$/.test(base) ? base : '');
}

/** The language of a text, or '' if there's too little to go on. `said` is what the page claims, which is often its template's language. */
export function detect(text, said = '') {
  const claim = languageCode(said);
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 40) return '';
  const counts = SCRIPTS.map(([re, name]) => [text.match(re)?.length ?? 0, name]);
  if (counts[0][0] > letters * 0.05) return 'ja'; // Japanese is mostly Chinese characters.
  const [most, name] = counts.reduce((a, b) => (b[0] > a[0] ? b : a));
  if (most > letters * 0.4) { const found = name(text); return found === 'ar' && claim === 'ug' ? 'ug' : found; }
  const words = text.toLowerCase().match(/\p{L}+/gu);
  const scores = Object.entries(WORDS).map(([k, set]) => [k, words.filter((w) => set.has(w)).length / words.length]).sort((a, b) => b[1] - a[1]);
  const [best, score] = scores[0];
  if (score < 0.12 || words.length < 12) return claim;
  if (claim === 'bs' && best === 'hr') return 'bs';
  const claimed = scores.find(([k]) => k === claim)?.[1] ?? 0;
  return claimed > score * 0.8 ? claim : best; // Danish and Norwegian, or Spanish and Galician, are too close to overrule a page.
}

export const TARGETS = ['en', 'ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'cs', 'da', 'de', 'el', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sq', 'sr', 'sv', 'ta', 'te', 'th', 'tl', 'tr', 'uk', 'ur', 'vi', 'zh', 'zh-Hant'];
const names = new Intl.DisplayNames('en', { type: 'language' });
export const languageName = (code) => ({ zh: 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)', nb: 'Norwegian', tl: 'Filipino' })[code] ?? names.of(code);
