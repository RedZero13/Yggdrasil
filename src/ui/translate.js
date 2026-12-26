import { h } from './dom.js';
import { call } from './state.js';

/** The panel under the address bar. It says what will be fetched before anything is. */
export function translatePanel(found, close) {
  const choose = (list, value, label) => { const el = h('select', list.map((l) => h('option', { value: l.code, selected: l.code === value }, l.name))); return [el, h('label.field', label, el)]; };
  const [from, fromField] = choose([...(found.from ? [] : [{ code: '', name: 'Choose' }]), ...found.sources], found.from, 'From');
  const [to, toField] = choose(found.targets, found.to, 'Into');
  const help = h('p.help', { role: 'status' });
  const go = h('button.primary', { type: 'submit' }, found.phase ? 'Translate again' : 'Translate');
  const tick = (what, text) => h('label.check', h('input', { type: 'checkbox', checked: found[what], onchange() { call('rememberLanguage', from.value, this.checked ? what : ''); for (const el of ticks.querySelectorAll('input')) if (el !== this) el.checked = false; } }), h('span', text));
  const ticks = h('fieldset.plain');
  const draw = () => {
    const s = found.sources.find((l) => l.code === from.value);
    const same = from.value === to.value;
    go.disabled = !s || same || (to.value === found.to && s.bytes === null);
    help.textContent = same ? 'Choose two different languages.' : `Translated on this computer. The page isn’t sent anywhere.${s?.bytes && to.value === found.to ? ` ${s.name} is downloaded first, ${Math.round(s.bytes / 1e6)} MB, once.` : ''}`;
    ticks.replaceChildren(...(s ? [h('legend.sr', 'From now on'), tick('always', `Always translate ${s.name}`), tick('never', `Never offer for ${s.name}`)] : []));
  };
  from.onchange = () => { found.always = found.never = false; draw(); };
  to.onchange = draw;
  draw();
  return h('div.floating.popover', { role: 'dialog', 'aria-label': 'Translate this page' }, h('h2', 'Translate this page'),
    h('form.stack', { onsubmit: (e) => { e.preventDefault(); close(false); call('translate', from.value, to.value); } }, fromField, toField, help, ticks,
      h('div.actions', go, found.phase ? h('button', { type: 'button', onclick: () => { close(false); call('untranslate'); } }, 'Show original') : '')));
}
