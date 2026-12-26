// The one way to the app around this page. Android checks that messages come from this page and no other.
const port = globalThis.yggNative;
const waits = new Map();
const hears = {};
let n = 0;

/** Tells the app to do something. */
export const tell = (what, args = {}) => port.postMessage(JSON.stringify({ ...args, do: what }));
/** Asks the app for something, and waits for the answer. */
export const ask = (what, args = {}) => new Promise((yes, no) => { waits.set(++n, [yes, no]); port.postMessage(JSON.stringify({ ...args, do: what, n })); });
/** Runs `then` whenever the app says something happened. */
export const on = (what, then) => { hears[what] = then; };

port.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.re === undefined) { hears[m.on]?.(m); return; }
  const [yes, no] = waits.get(m.re) ?? [];
  waits.delete(m.re);
  if ('no' in m) no?.(new Error(m.no)); else yes?.(m.ok);
};

export const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
export const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
