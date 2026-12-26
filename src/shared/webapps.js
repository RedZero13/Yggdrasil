// Reading web app manifests, by the rules in https://www.w3.org/TR/appmanifest/. Everything in one is the site's word.
const text = (v, max) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : '');
const parse = (v, base) => { try { return new URL(v, base); } catch { return null; } };

export function inScope(url, scope) {
  const [u, s] = [parse(url), parse(scope)];
  return !!u && !!s && u.origin === s.origin && u.pathname.startsWith(s.pathname);
}

/** @returns {{name, url, scope, theme, icons, installable}} Falls back to the page itself wherever the manifest doesn't hold up. */
export function appFrom(manifest, base, page) {
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const here = new URL(page.url);
  let start = m.start_url === undefined ? here : parse(text(m.start_url, 2000), base);
  if (start?.origin !== here.origin) start = here; // A site may only install itself.
  if (!manifest) start = new URL('/', here);
  let scope = parse(text(m.scope, 2000) || '.', m.scope ? base : start);
  if (!scope || !inScope(start.href, scope.href)) scope = new URL('.', start);
  scope.search = ''; scope.hash = '';
  const icons = (Array.isArray(m.icons) ? m.icons.slice(0, 50) : []).flatMap((i) => {
    const src = typeof i?.src === 'string' && parse(i.src, base);
    const size = Math.max(0, ...String(i?.sizes ?? '').split(/\s+/).map((s) => parseInt(s, 10) || 0));
    return src && /^https?:$/.test(src.protocol) ? [{ src: src.href, size, type: String(i.type ?? ''), purpose: String(i.purpose ?? 'any') }] : [];
  });
  const name = text(m.short_name, 60) || text(m.name, 60) || text(page.title, 60) || here.host.replace(/^www\./, '');
  return { name, url: start.href, scope: scope.href, theme: text(m.theme_color, 40), icons, installable: !!text(m.name ?? m.short_name, 60) && ['standalone', 'fullscreen', 'minimal-ui'].includes(m.display) && icons.length > 0 };
}

/** Icon addresses to try, best first: a whole picture near 512 pixels, in a format the system can draw. */
export function bestIcon(icons) {
  const score = (i) => (/svg|webp|avif/i.test(i.type + i.src) ? -4000 : 0) + (/\bany\b/.test(i.purpose) ? 0 : /maskable/.test(i.purpose) ? -500 : -9000) - (i.size >= 192 ? Math.abs(i.size - 512) / 4 : 1000 - i.size);
  return [...icons].sort((a, b) => score(b) - score(a)).slice(0, 4).map((i) => i.src);
}

/** The hue of a #rgb or #rrggbb colour as OKLCH measures it, or null if it's nearly grey. */
export function hueOf(colour) {
  const hex = colour?.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) return null;
  const [r, g, b] = (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)).map((c) => { const v = parseInt(c, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  const [x, y] = [1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  return Math.hypot(x, y) < 0.03 ? null : Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
}
