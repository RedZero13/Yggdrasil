/** Canonical accelerator text ("Mod+Shift+T") from a key event. Mod is Cmd on macOS, Ctrl elsewhere. */
export function accelerator({ key, code, ctrl, meta, alt, shift }, mac) {
  if (!key || ['Control', 'Meta', 'Alt', 'Shift', 'AltGraph'].includes(key)) return null;
  const mod = mac ? meta : ctrl;
  const extra = mac ? ctrl : meta;
  let k = key.length === 1 ? key.toUpperCase() : key;
  // Shift and Option change `key` ("!" for 1, "†" for T), so read the physical key instead.
  if ((shift || alt) && /^(Key[A-Z]|Digit\d)$/.test(code ?? '')) k = code.slice(-1);
  if (shift && /^Bracket/.test(code ?? '')) k = code === 'BracketLeft' ? '[' : ']';
  if (k === 'Dead') return null; // An accent on its way, unless it was a shortcut's letter.
  if (k === ' ') k = 'Space';
  if (k === '=' || (k === '+' && mod)) k = 'Plus';
  const named = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc' };
  k = named[k] ?? k;
  return [mod && 'Mod', extra && (mac ? 'Ctrl' : 'Super'), alt && 'Alt', shift && k !== 'Plus' && 'Shift', k].filter(Boolean).join('+');
}

export function prettyKey(acc, mac) {
  if (!acc) return '';
  if (!mac) return acc.replace('Mod', 'Ctrl').replace('Plus', '+');
  return acc.replace('Mod', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replace('Ctrl', '⌃').replace('Plus', '+').replace('Backspace', '⌫').replaceAll(/\+(?=.)/g, '');
}
