/** RFC 4180 rows, as exported by every password manager. */
export function parseCsv(text) {
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}

const COLUMNS = { url: ['url', 'login_uri', 'website', 'web site', 'urls', 'location'], user: ['username', 'login_username', 'user', 'login', 'email'], pass: ['password', 'login_password'] };

/** Reads exports from Chrome, Edge, Brave, Firefox, Safari, Bitwarden, 1Password and similar. */
export function parsePasswords(text) {
  const [head, ...rows] = parseCsv(text);
  if (!head) return null;
  const names = head.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, options]) => [k, options.map((o) => names.indexOf(o)).find((i) => i >= 0) ?? -1]));
  if (at.url < 0 || at.pass < 0) return null;
  return rows.map((r) => ({ url: r[at.url]?.split(',')[0].trim() ?? '', user: r[at.user] ?? '', pass: r[at.pass] ?? '' })).filter((x) => x.url && x.pass);
}

export function toPasswordsCsv(items) {
  const q = (v) => `"${String(v).replaceAll('"', '""')}"`;
  return ['name,url,username,password', ...items.map((i) => [new URL(i.origin).hostname, i.origin, i.user, i.pass].map(q).join(','))].join('\r\n') + '\r\n';
}
