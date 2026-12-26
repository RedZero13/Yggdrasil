import { h, icon, iconButton, reconcile } from './dom.js';
import { call } from './state.js';

const clock = (s) => { const t = Math.max(0, Math.floor(s)); const m = Math.floor(t / 60) % 60; return `${t >= 3600 ? `${Math.floor(t / 3600)}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`; };

/** Choosing what to play and on which television. The list keeps up as they answer. */
export function castDialog({ close }) {
  const tvs = h('div.rows', { role: 'radiogroup', 'aria-label': 'Televisions' });
  const none = h('p.help', { role: 'status' });
  const go = h('button.primary', { type: 'submit' }, 'Play');
  let now = { items: [] };
  const what = h('div.segments', { role: 'radiogroup', 'aria-label': 'What to play' });
  const mac = h('div.airplay', { hidden: true });
  const form = h('form.floating.popover.devices', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cast-h', onsubmit(e) {
    e.preventDefault();
    const data = new FormData(form);
    if (!data.get('tv')) return;
    close(true);
    call('castTo', data.get('tv'), data.get('what'));
  }, onchange: () => draw() }, h('h2', { id: 'cast-h' }, 'Play on a TV'), what, tvs, none, mac,
  h('div.actions', h('button', { type: 'button', onclick: () => close() }, 'Cancel'), go));
  const option = (value, label, on) => h('label', h('input', { type: 'radio', name: 'what', value, checked: on }), h('span', label));
  const act = (command, label, help) => h('div.setting', h('div', h('strong', label), h('p.help', help)), h('button', { type: 'button', onclick: () => { close(true); call(command); } }, 'Open'));
  function draw() {
    const chosen = new FormData(form).get('what');
    const items = now.items.filter((x) => chosen === 'video' || x.kind === 'cast');
    reconcile(tvs, items, (x) => x.id, (x) => h('label.row.pick', h('input', { type: 'radio', name: 'tv', value: x.id, required: true }), icon('cast', 18), h('span.title', { translate: 'no' }), h('span.meta', { translate: 'no' })), (el, x) => { el.querySelector('.title').textContent = x.name; el.querySelector('.meta').textContent = x.about; });
    none.textContent = items.length ? '' : now.items.length ? 'The televisions found can only play videos, not a tab or the screen.' : 'Looking for televisions on this network…';
    go.disabled = !items.length;
  }
  return { form, show(list) {
    if (!what.childElementCount) {
      what.append(...[list.video && option('video', 'This video', true), list.page && option('tab', 'This tab', !list.video), option('screen', 'The whole screen', !list.video && !list.page)].filter(Boolean));
      if (list.mac) {
        mac.hidden = false;
        mac.append(h('h3', 'AirPlay'), ...[list.airplay && act('airplayVideo', 'Play this video', 'Opens in a small window with an AirPlay button.'),
          act('airplayMirror', 'Mirror the screen', 'Opens Displays in System Settings. Choose your TV from the menu there.'),
          list.page && act('airplaySafari', 'Open this page in Safari', 'For services that only allow AirPlay there.')].filter(Boolean));
      }
    }
    now = list;
    draw();
  } };
}

/** What a television is playing, and the few buttons that matter. */
export function castRow() {
  let now = null;
  let timer;
  const title = h('span.title', { role: 'status' });
  const play = iconButton('pause', 'Pause', () => call('castDo', 'toggle'));
  const place = h('input', { type: 'range', min: 0, step: 5, 'aria-label': 'Position in the video', onchange() { call('castDo', 'seek', Number(this.value)); } });
  const time = h('span.meta');
  const volume = h('input', { type: 'range', min: 0, max: 100, step: 5, onchange() { call('castDo', 'volume', Number(this.value) / 100); } });
  const loud = h('label.volume', 'Volume', volume);
  const row = h('div.casting', { role: 'group', 'aria-label': 'Playing on a TV' }, icon('cast', 18), title, play, place, time, loud, h('button', { onclick: () => call('castDo', 'stop') }, 'Stop casting'));
  const at = () => Math.min(now.duration ?? Infinity, now.time + (now.playing ? (Date.now() - now.at) / 1000 : 0));
  const tick = () => { if (!now?.duration) return; if (document.activeElement !== place || !place.matches(':active')) place.value = at(); time.textContent = `${clock(at())} / ${clock(now.duration)}`; place.setAttribute('aria-valuetext', time.textContent); };
  return { row, get on() { return !!now; }, update(n) {
    now = n;
    clearInterval(timer);
    if (!n) return;
    const text = n.buffering ? `Connecting to ${n.device}` : `Playing on ${n.device}`;
    if (title.textContent !== text) title.textContent = text;
    play.replaceChildren(icon(n.playing ? 'pause' : 'play', 18));
    play.title = n.playing ? 'Pause' : 'Play';
    play.setAttribute('aria-label', play.title);
    place.hidden = time.hidden = !n.duration;
    if (n.duration) place.max = Math.ceil(n.duration);
    loud.hidden = n.volume === null;
    if (n.volume !== null && !volume.matches(':active')) volume.value = Math.round(n.volume * 100);
    tick();
    timer = setInterval(tick, 1000);
  } };
}
