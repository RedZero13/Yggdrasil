// Addresses and payment cards: what's in one, whether it makes sense, and the forms a page may want it in.

export const PERSON = ['name', 'organization', 'line1', 'line2', 'city', 'region', 'postcode', 'country', 'email', 'tel'];
const CARD = ['holder', 'number', 'month', 'year'];
/** Fields a page may have, in the words shown before anything is filled in. */
export const FIELDS = {
  name: 'name', given: 'name', family: 'name', organization: 'company', street: 'street', line1: 'street', line2: 'street', city: 'city', region: 'region', postcode: 'postcode',
  country: 'country', email: 'email', tel: 'phone', holder: 'name', number: 'card number', exp: 'expiry date', month: 'expiry date', year: 'expiry date',
};

const CODES = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
const names = new Intl.DisplayNames(['en'], { type: 'region' });
export const countries = () => CODES.map((code) => [code, names.of(code)]).sort((a, b) => a[1].localeCompare(b[1]));
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
/** A two-letter code from a code or an English name. Empty if it's neither. */
export function countryCode(text) {
  const t = plain(text);
  if (t === 'uk') return 'GB';
  if (t === 'usa') return 'US';
  return CODES.find((c) => c.toLowerCase() === t) ?? (t ? CODES.find((c) => plain(names.of(c)) === t) : '') ?? '';
}

const text = (v, max = 200) => (typeof v === 'string' ? v : '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, max);
const digits = (v) => (typeof v === 'string' ? v : '').replace(/\D/g, '');

/** The check digit every card number ends in. */
export function validNumber(number) {
  if (!/^\d{12,19}$/.test(number) || /^0+$/.test(number)) return false;
  let sum = 0;
  for (let i = 0; i < number.length; i++) { let d = Number(number.at(-1 - i)); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
export const brand = (n) => (/^4/.test(n) ? 'Visa' : /^(5[1-5]|2(2[2-9]|[3-6]|7[01]|720))/.test(n) ? 'Mastercard' : /^3[47]/.test(n) ? 'American Express' : /^(6011|65|64[4-9])/.test(n) ? 'Discover'
  : /^3(0[0-5]|[68])/.test(n) ? 'Diners Club' : /^35/.test(n) ? 'JCB' : /^(60|81|82|508)/.test(n) ? 'RuPay' : /^62/.test(n) ? 'UnionPay' : 'Card');

/** What was typed, tidied up, or null if it isn't an address someone would want kept. */
export function tidyPerson(raw) {
  const lines = String(raw?.street ?? '').split(/\r?\n/);
  const from = { ...raw, name: raw?.name || [raw?.given, raw?.family].filter(Boolean).join(' '), line1: raw?.line1 || lines[0], line2: raw?.line2 || lines.slice(1).join(', '), country: countryCode(raw?.country) };
  const out = Object.fromEntries(PERSON.map((k) => [k, text(from[k])]));
  return out.name && (out.line1 || out.email || out.tel) ? out : null;
}
/** The security code isn't among the fields, so it can't be stored by mistake. */
export function tidyCard(raw) {
  const number = digits(raw?.number);
  const [m, y] = raw?.exp ? (/^\s*(\d{1,2})\s*[/.\- ]?\s*(\d{4}|\d{2})\s*$/.exec(raw.exp)?.slice(1) ?? []) : [digits(raw?.month), digits(raw?.year)];
  const month = Number(m);
  const year = Number(y) + (String(y).length === 2 ? 2000 : 0);
  if (!validNumber(number) || !(month >= 1 && month <= 12) || !(year >= 2000 && year < 2100)) return null;
  return { holder: text(raw?.holder), number, month, year };
}
export const same = (kind, a, b) => (kind === 'card' ? a.number === b.number : ['name', 'line1', 'postcode', 'email'].every((k) => plain(a[k]) === plain(b[k])));
export const keysOf = (kind) => (kind === 'card' ? CARD : PERSON);

/** Everything a form might ask for, worked out from what's stored. */
export function valuesFor(kind, item) {
  const words = (item.name ?? item.holder ?? '').split(/\s+/);
  if (kind === 'card') {
    const month = String(item.month).padStart(2, '0');
    return { holder: item.holder, number: item.number, month, year: String(item.year) };
  }
  return { ...Object.fromEntries(PERSON.map((k) => [k, item[k]])), given: words.length > 1 ? words.slice(0, -1).join(' ') : words[0], family: words.length > 1 ? words.at(-1) : '', street: [item.line1, item.line2].filter(Boolean).join('\n'), countryName: item.country ? names.of(item.country) : '' };
}

/** How one is shown in lists. A card never shows more than its last four digits. */
export const summary = (kind, i) => (kind === 'card' ? { id: i.id, title: `${brand(i.number)} ending in ${i.number.slice(-4)}`, sub: [i.holder, `${String(i.month).padStart(2, '0')}/${i.year}`].filter(Boolean).join(', '), holder: i.holder, month: i.month, year: i.year, expired: new Date(i.year, i.month) <= new Date() }
  : { ...i, title: i.name, sub: [i.line1, i.postcode, i.city].filter(Boolean).join(', ') || i.email || i.tel });
