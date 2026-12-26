import { h, icon, iconButton } from './dom.js';
import { call } from './state.js';
import { countries } from '../shared/forms.js';
import { masterForm } from './passwords.js';

const TITLE = { person: 'address', card: 'card' };
const labelled = (label, control, note) => h('label.field', h('span', label), note ? h('span.help', note) : '', control);

function editor(kind, item, redraw) {
  const input = (key, props = {}) => h('input', { name: key, value: item?.[key] ?? '', autocomplete: 'off', ...props });
  const problem = h('p.problem', { role: 'alert' });
  const fields = kind === 'card' ? [
    labelled('Card number', input('number', { inputmode: 'numeric', maxlength: 30, required: !item, value: '' }), item ? 'Leave empty to keep the one ending in ' + item.title.slice(-4) : ''),
    labelled('Name on card', input('holder')),
    labelled('Expiry date', input('exp', { inputmode: 'numeric', maxlength: 7, required: true, value: item ? `${String(item.month).padStart(2, '0')}/${item.year}` : '' }), 'Format: MM/YY'),
  ] : [
    labelled('Name', input('name', { required: true })), labelled('Company', input('organization')),
    labelled('Address', input('line1')), labelled('Address, second line', input('line2')),
    labelled('City', input('city')), labelled('State or region', input('region')), labelled('Postcode', input('postcode')),
    labelled('Country', h('select', { name: 'country' }, h('option', { value: '' }, ''), countries().map(([code, name]) => h('option', { value: code, selected: item?.country === code }, name)))),
    labelled('Email', input('email', { type: 'email' })), labelled('Phone', input('tel', { type: 'tel' })),
  ];
  const el = h('form.stack.edit', { onsubmit: async (e) => {
    e.preventDefault();
    if (await call('saveForm', kind, { id: item?.id, ...Object.fromEntries(new FormData(el)) })) { el.remove(); redraw(); } else problem.textContent = kind === 'card' ? 'Check the card number and the expiry date. One of them can’t be right.' : 'Add a name, and an address, email or phone number.';
  } }, h('h3', `${item ? 'Edit' : 'Add'} ${TITLE[kind]}`), fields, kind === 'card' ? h('p.help', 'The security code on the card is never saved. You’ll be the one to type it.') : '', problem,
  h('div.actions', h('button.primary', item ? 'Save' : `Add ${TITLE[kind]}`), h('button', { type: 'button', onclick: () => { el.remove(); redraw(); } }, 'Cancel')));
  return el;
}

/** The Addresses and cards view inside Library. */
export async function drawForms({ list, tools, search, query, redraw, current }) {
  const { state, people, cards } = await call('forms');
  if (!current() || (state === 'open' && !query && list.querySelector('form.edit'))) return; // Someone has started typing in the meantime.
  search.hidden = state !== 'open';
  if (state === 'damaged') { list.replaceChildren(h('p.empty', 'This couldn’t be opened. Unlock your system keychain, then try again. Nothing has been deleted.')); return; }
  if (state !== 'open') {
    if (!list.querySelector(`[data-kind="forms:${state}"]`)) list.replaceChildren(h('div', { 'data-kind': `forms:${state}` }, masterForm(state, () => { list.replaceChildren(); redraw(); }, true)));
    return;
  }
  const add = (kind) => h('button', { onclick: () => { const form = editor(kind, null, redraw); list.prepend(form); form.querySelector('input').focus(); } }, `Add ${TITLE[kind]}`);
  const row = (kind) => (i) => {
    const remove = iconButton('trash-2', `Delete ${i.title}`, () => {
      if (remove.dataset.sure) { call('removeForm', kind, i.id).then(redraw); return; }
      remove.dataset.sure = '1'; remove.replaceChildren('Delete?'); remove.classList.add('sure');
      remove.onblur = () => { delete remove.dataset.sure; remove.classList.remove('sure'); remove.replaceChildren(icon('trash-2')); };
    });
    const el = h('div.row', h('span.link', icon(kind === 'card' ? 'credit-card' : 'map-pin'), h('span.title', i.title), h('span.sub', i.sub)), i.expired ? h('span.num', 'Expired') : '',
      iconButton('pencil', `Edit ${i.title}`, () => { const form = editor(kind, i, redraw); el.replaceWith(form); form.querySelector('input').focus(); }), remove);
    return el;
  };
  const shown = (xs) => xs.filter((i) => !query || `${i.title} ${i.sub}`.toLowerCase().includes(query));
  const section = (title, kind, xs, none) => [h('h3', title), ...shown(xs).map(row(kind)), shown(xs).length ? '' : h('p.empty', query ? `Nothing matches “${query}”.` : none)];
  list.replaceChildren(...section('Addresses', 'person', people, 'Fill in an address somewhere and Yggdrasil will offer to save it.'), ...section('Cards', 'card', cards, 'Cards are encrypted along with your passwords, and never sent anywhere until you pick one.'));
  tools.replaceChildren(add('person'), add('card'));
}

/** What to fill in on this page, and what the page will get. */
export function formChoices({ kind, host, names, items }, pick) {
  const list = new Intl.ListFormat('en').format(names);
  return h('div.floating.popover', { role: 'dialog', 'aria-label': kind === 'card' ? 'Fill in a card' : 'Fill in an address' }, h('h2', kind === 'card' ? 'Fill in a card' : 'Fill in an address'),
    items.length ? h('p.help', `${host} gets: ${list}.${kind === 'card' ? ' You type the security code.' : ''}`) : h('p.help', `You have no ${kind === 'card' ? 'cards' : 'addresses'} saved yet.`),
    h('div.menu', items.map((i) => h('button', { onclick: pick('fillForm', i.id) }, icon(kind === 'card' ? 'credit-card' : 'map-pin'), h('span.title', i.title), h('span.sub', i.expired ? 'Expired' : i.sub))),
      h('button', { onclick: pick('command', 'open.forms') }, icon('library'), 'Addresses and cards')));
}
