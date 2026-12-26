/** Arithmetic for the command field. Returns a number, or null if `text` isn't a sum. No eval. */
export function calculate(text) {
  if (!/^[\d\s.,+\-*/x×÷^%()]+$/i.test(text) || !/\d\s*[+\-*/x×÷^%]|\)/i.test(text)) return null;
  const tokens = text.replace(/,/g, '').replace(/[x×]/gi, '*').replace(/÷/g, '/').match(/\d+\.?\d*|\.\d+|[+\-*/^%()]/g) ?? [];
  let i = 0;
  const fail = () => { throw new Error('syntax'); };
  const primary = () => {
    const t = tokens[i++];
    if (t === '(') { const v = sum(); if (tokens[i++] !== ')') fail(); return v; }
    if (t === undefined || !/^[\d.]/.test(t)) fail();
    return Number(t);
  };
  // "50%" is a postfix percent unless something to divide by follows it.
  const postfix = () => {
    let v = primary();
    while (tokens[i] === '%' && !/^[\d.(]/.test(tokens[i + 1] ?? '')) { i++; v /= 100; }
    return v;
  };
  const unary = () => (tokens[i] === '-' ? (i++, -unary()) : tokens[i] === '+' ? (i++, unary()) : power());
  const power = () => { const base = postfix(); return tokens[i] === '^' ? (i++, base ** unary()) : base; };
  const product = () => {
    let v = unary();
    while (['*', '/', '%'].includes(tokens[i])) {
      const op = tokens[i++]; const r = unary();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const sum = () => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  try {
    const v = sum();
    if (i !== tokens.length || !Number.isFinite(v)) return null;
    return Number(v.toPrecision(12));
  } catch { return null; }
}
