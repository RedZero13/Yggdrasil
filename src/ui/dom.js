import ICONS from './icons.js';

/** h('button.primary', { onclick }, 'Save') */
export function h(tag, props, ...children) {
  if (props instanceof Node || typeof props === 'string' || Array.isArray(props)) { children.unshift(props); props = null; }
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') || k === 'value' || k === 'checked' || k === 'textContent') el[k] = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'class') el.className += ` ${v}`;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': size > 20 ? 1.5 : 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  svg.innerHTML = ICONS[name];
  return svg;
}

export const iconButton = (name, label, onclick, props = {}) => h('button.icon', { 'aria-label': label, title: label, onclick, ...props }, icon(name));

export const hostname = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url ?? ''; } };

/** A site's icon, or a letter on a colour that stays the same for that host. */
export function favicon(src, url, size = 16) {
  if (src) return h('img.fav', { src, alt: '', width: size, height: size, draggable: 'false', onerror() { this.replaceWith(favicon(null, url, size)); } });
  const host = hostname(url);
  if (!host) return h('span.fav', { style: `width:${size}px;height:${size}px` }, icon('globe', size));
  let n = 0;
  for (const c of host) n = (n * 31 + c.charCodeAt(0)) % 360;
  return h('span.fav.letter', { style: `--n:${n};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.6)}px`, 'aria-hidden': 'true' }, host[0].toUpperCase());
}

/** Keyed update that keeps existing elements, so hover, focus and drags survive. */
export function reconcile(parent, items, key, create, update) {
  const old = new Map([...parent.children].map((el) => [el.dataset.key, el]));
  let at = parent.firstElementChild;
  for (const item of items) {
    const k = String(key(item));
    let el = old.get(k);
    if (el) old.delete(k);
    else { el = create(item); el.dataset.key = k; }
    update?.(el, item);
    if (el === at) at = at.nextElementSibling;
    else parent.insertBefore(el, at);
  }
  for (const el of old.values()) el.remove();
}

export const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(0, Math.round(n / 1e3))} KB`);
export const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
