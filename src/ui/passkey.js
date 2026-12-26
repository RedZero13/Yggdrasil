import { h, icon } from './dom.js';
import { call } from './state.js';
import { drawing } from './sync.js';

const WHY = {
  bluetooth: 'Bluetooth is off, or Yggdrasil isn’t allowed to use it. The phone has to show that it’s near. Turn it on in the computer’s settings, then try again.',
  declined: 'The phone said no.', none: 'That phone has no passkey for this site.', failed: 'The phone couldn’t be reached. Check that both are online and Bluetooth is on.',
};

/** Which passkey to use, then the code for the phone, then how it's going. One dialog, changing as it goes. */
export function passkeyDialog({ open, close }) {
  let el = null;
  return (now) => {
    if (!now) { if (el) { el = null; close(); } return; }
    const { kind, host, phase, code, why } = now;
    const making = kind === 'create';
    const cancel = h('button', { type: 'button', onclick: () => choose('cancel') }, 'Cancel');
    const choose = (how) => { if (how === 'cancel' || how === 'native') { el = null; close(); } call('passkeyChoose', how); };
    const option = (how, sign, label, help) => h('button', { type: 'button', onclick: () => choose(how) }, icon(sign, 22), h('strong', label), h('span.help', help));
    const title = h('h2', { id: 'passkey-h' }, making ? `Create a passkey for ${host}` : `Sign in to ${host} with a passkey`);
    const body = phase === 'choose' ? [h('div.choices', option('phone', 'smartphone', 'iPhone, iPad or Android phone', making ? 'Kept in iCloud Keychain, Google Password Manager or another app on it.' : 'From iCloud Keychain, Google Password Manager or another app on it.'), option('native', 'usb', 'Security key', 'A key you plug in.')), h('div.actions', cancel)]
      : phase === 'scan' ? [h('p', { role: 'status' }, 'Point the phone’s camera at this code and follow it there. Keep the phone close, with Bluetooth on for both.'), drawing(code, 'QR code for the phone’s camera'), h('div.actions', cancel)]
        : phase === 'failed' ? [h('p.problem', { role: 'alert' }, WHY[why] ?? WHY.failed), h('div.actions', cancel, h('button.primary', { type: 'button', onclick: () => choose('phone') }, 'Try again'))]
          : [h('p', { role: 'status' }, phase === 'connect' ? 'Phone found. Connecting…' : 'Carry on on your phone.'), h('div.actions', cancel)];
    const fresh = !el;
    el ??= h('div.floating.popover.passkey', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'passkey-h' });
    el.replaceChildren(title, ...body);
    if (fresh) open(el, () => { if (el) { el = null; call('passkeyChoose', 'cancel'); } }); else (el.querySelector('.primary') ?? cancel).focus();
  };
}

/** A security key can hold several passkeys for one site. */
export function accountPicker({ host, items }, { close }) {
  return h('div.floating.popover.passkey', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'accounts-h' }, h('h2', { id: 'accounts-h' }, `Sign in to ${host} as`),
    h('div.choices', items.map((a) => h('button', { type: 'button', translate: 'no', onclick: () => { close(); call('passkeyAccount', a.id); } }, icon('user-round', 18), h('strong', a.name || 'Unnamed account')))), h('div.actions', h('button', { type: 'button', onclick: () => { close(); call('passkeyAccount', null); } }, 'Cancel')));
}
