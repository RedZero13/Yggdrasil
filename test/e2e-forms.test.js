import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, typing, until, wait } from './harness.js';
import { brand, countryCode, summary, tidyCard, tidyPerson, validNumber, valuesFor } from '../src/shared/forms.js';

let net; let k; let at;
const field = (id, attrs = '') => `<input id="${id}" ${attrs}>`;
const PAGES = {
  '/': '<title>Shop</title><a href="/address">x</a>',
  '/address': `<title>Address</title><form action="/done">${field('n', 'autocomplete="shipping name"')}${field('a', 'autocomplete="shipping address-line1"')}${field('c', 'autocomplete="shipping address-level2"')}${field('z', 'autocomplete="shipping postal-code"')}
    <select id="k" autocomplete="shipping country"><option value=""></option><option value="IN">India</option><option value="GB">United Kingdom</option></select>${field('bn', 'autocomplete="billing name"')}${field('trap', 'autocomplete="shipping tel" style="opacity:0"')}<button id="go">Continue</button></form>`,
  '/guess': `<title>Guess</title><form action="/done">${field('firstName')}${field('lastName')}<label for="q1">Street address</label>${field('q1')}<label for="q2">Town or city</label>${field('q2')}${field('zip_code')}${field('country')}<button>Go</button></form>`,
  '/pay': `<title>Pay</title><form action="/done">${field('h', 'autocomplete="cc-name"')}${field('num', 'autocomplete="cc-number"')}${field('e', 'autocomplete="cc-exp" placeholder="MM / YY"')}${field('cvc', 'autocomplete="cc-csc"')}<button id="go">Pay</button></form>`,
  '/split': `<title>Split</title><form>${field('cardNumber')}<select id="m" name="expMonth"><option>01<option>04</select><select id="y" name="expYear"><option value="2031">31<option value="2032">32</select></form>`,
  '/login': `<title>Login</title><form>${field('n', 'autocomplete="name"')}${field('e', 'type="email"')}<input type="password" id="p"></form>`,
  '/done': '<title>Done</title>',
};
before(async () => {
  net = await serve(PAGES);
  at = (p) => `http://localhost:${net.port}${p}`;
  k = await launch({ port: net.port, env: { YGG_KEYCHAIN: 'off' }, settings: { 'shields.https': false } });
});
after(async () => { await k?.close(); await net?.close(); });
const { type } = typing(() => k);
const enter = async (id) => { await k.main(() => globalThis.yggBrowser.lastWindow.current.view.webContents.focus()); await until(async () => { await k.page(`document.getElementById('${id}').blur(); document.getElementById('${id}').focus(); 1`); await wait(60); return (await k.current()).fields; }, 'the button'); };
const value = (id) => k.page(`document.getElementById('${id}').value`);
const press = () => k.page(`document.getElementById('go').click(); 1`);

test('card numbers, dates, names and countries are understood', () => {
  assert.ok(validNumber('4242424242424242') && validNumber('378282246310005'));
  assert.ok(!validNumber('4242424242424241') && !validNumber('0000000000000000') && !validNumber('4242'));
  assert.deepEqual(['4242', '5555', '2221', '3782', '6521', '6011', '9'].map(brand), ['Visa', 'Mastercard', 'Mastercard', 'American Express', 'Discover', 'Discover', 'Card']);
  assert.deepEqual(tidyCard({ holder: ' Ada  L ', number: '4242 4242 4242 4242', exp: '4/31', csc: '123' }), { holder: 'Ada  L', number: '4242424242424242', month: 4, year: 2031 });
  assert.equal(tidyCard({ number: '4242424242424242', exp: '13/31' }), null);
  assert.deepEqual(['in', 'India', 'UK', 'Türkiye', 'nowhere', ''].map(countryCode), ['IN', 'IN', 'GB', 'TR', '', '']);
  const p = tidyPerson({ given: 'Ada', family: 'Lovelace', street: '12 Hill Rd\nFlat 3', country: 'India' });
  assert.deepEqual([p.name, p.line1, p.line2, p.country], ['Ada Lovelace', '12 Hill Rd', 'Flat 3', 'IN']);
  assert.deepEqual((({ given, family, street, countryName }) => [given, family, street, countryName])(valuesFor('person', p)), ['Ada', 'Lovelace', '12 Hill Rd\nFlat 3', 'India']);
  assert.ok(!JSON.stringify(summary('card', { id: 1, holder: 'A', number: '4242424242424242', month: 4, year: 2031 })).includes('42424'));
});

test('a typed address is offered for saving, and asks for a master password where there’s no keychain', async () => {
  await k.go(at('/address'));
  assert.equal((await k.current()).fields, null, 'no button before a field is entered');
  for (const [id, text] of [['n', 'Ada Lovelace'], ['a', '12 Hill Road'], ['c', 'Pune'], ['z', '411001']]) await type(id, text);
  await k.page(`document.getElementById('k').value = 'IN'; 1`);
  await press();
  const ask = k.ui.getByRole('alertdialog');
  await ask.getByText('can be saved for next time').waitFor();
  await ask.getByRole('button', { name: 'Save', exact: true }).click();
  const box = k.ui.getByRole('dialog', { name: 'Passwords' });
  await box.getByLabel('Master password').fill('correct horse');
  await box.getByLabel('Repeat it').fill('correct horse');
  await box.getByRole('button', { name: 'Create' }).click();
  const [saved] = await until(async () => { const { people } = await k.call('forms'); return people.length && people; });
  assert.deepEqual([saved.name, saved.line1, saved.city, saved.postcode, saved.country], ['Ada Lovelace', '12 Hill Road', 'Pune', '411001', 'IN']);
});

test('it’s filled only when picked, only into what can be seen, and only this half of the form', async () => {
  await k.go(at('/address'));
  await enter('n');
  assert.equal(await value('n'), '');
  await k.ui.getByRole('button', { name: 'Fill in an address' }).click();
  const box = k.ui.getByRole('dialog', { name: 'Fill in an address' });
  await box.getByText('localhost gets: name, street, city, postcode, and country.').waitFor();
  await box.getByRole('button', { name: /Ada Lovelace/ }).click();
  await until(async () => (await value('z')) === '411001');
  assert.deepEqual([await value('n'), await value('a'), await value('c'), await value('k')], ['Ada Lovelace', '12 Hill Road', 'Pune', 'IN']);
  assert.deepEqual([await value('bn'), await value('trap')], ['', ''], 'the billing half and a hidden field stay empty');
});

test('forms that don’t say what they want are worked out', async () => {
  await k.go(at('/guess'));
  await enter('q1');
  const [{ id }] = (await k.call('forms')).people;
  assert.equal(await k.call('fillForm', id), true);
  await until(async () => (await value('zip_code')) === '411001');
  assert.deepEqual([await value('firstName'), await value('lastName'), await value('q1'), await value('q2'), await value('country')], ['Ada', 'Lovelace', '12 Hill Road', 'Pune', 'India']);
});

test('a card is saved without its security code, and filled in every shape of form', async () => {
  await k.go(at('/pay'));
  for (const [id, text] of [['h', 'Ada Lovelace'], ['num', '4242 4242 4242 4242'], ['e', '04/31'], ['cvc', '987']]) await type(id, text);
  await press();
  await k.ui.getByRole('alertdialog').getByText('Visa ending in 4242').waitFor();
  await k.ui.getByRole('alertdialog').getByRole('button', { name: 'Save', exact: true }).click();
  const [card] = await until(async () => { const { cards } = await k.call('forms'); return cards.length && cards; });
  // Its id and the time it was saved are left out: any three digits can turn up in those.
  const kept = await k.main(() => globalThis.yggBrowser.passwords.vault.data.cards.map(({ id: _i, changed: _c, used: _u, ...rest }) => rest));
  assert.ok(kept[0].number === '4242424242424242' && !JSON.stringify(kept).includes('987') && !Object.keys(kept[0]).some((n) => /cv[cv]|code|security/i.test(n)), JSON.stringify(kept));
  await k.go(at('/pay'));
  await enter('num');
  await k.call('fillForm', card.id);
  await until(async () => (await value('num')) === '4242424242424242');
  assert.deepEqual([await value('h'), await value('e'), await value('cvc')], ['Ada Lovelace', '04/31', '']);
  await k.go(at('/split'));
  await enter('cardNumber');
  await k.call('fillForm', card.id);
  await until(async () => (await value('cardNumber')) === '4242424242424242');
  assert.deepEqual([await value('m'), await value('y')], ['04', '2031']);
});

test('no cards without encryption, no button on a sign-in form, nothing asked twice', async () => {
  await k.go('http://shop.test/pay');
  await k.page(`document.getElementById('num').focus(); 1`);
  await wait(300);
  assert.equal((await k.current()).fields, null);
  await k.go(at('/login'));
  await k.page(`document.getElementById('n').focus(); 1`);
  await wait(300);
  assert.equal((await k.current()).fields, null);
  await k.go(at('/pay'));
  for (const [id, text] of [['num', '4242424242424242'], ['e', '04/31']]) await type(id, text);
  await press();
  await wait(400);
  assert.deepEqual((await k.state()).asks, []);
});

test('the Library shows, edits and deletes them', async () => {
  await k.call('command', 'open.forms');
  await k.ui.getByRole('button', { name: 'Add card' }).click();
  await k.ui.getByLabel('Card number').fill('5555 5555 5555 4440');
  await k.ui.getByLabel('Expiry date').fill('05/32');
  const add = k.ui.locator('form.edit').getByRole('button', { name: 'Add card' });
  await add.click();
  await k.ui.getByText('One of them can’t be right').waitFor();
  await k.ui.getByLabel('Card number').fill('5555 5555 5555 4444');
  await add.click();
  await k.ui.getByText('Mastercard ending in 4444').waitFor();
  await k.ui.getByRole('button', { name: 'Edit Ada Lovelace' }).click();
  await k.ui.getByRole('textbox', { name: 'City' }).fill('Mumbai');
  await k.ui.getByRole('button', { name: 'Save', exact: true }).click();
  await k.ui.getByText('12 Hill Road, 411001, Mumbai').waitFor();
  const gone = k.ui.getByRole('button', { name: 'Delete Mastercard ending in 4444' });
  await gone.click();
  await gone.click();
  await until(async () => (await k.call('forms')).cards.length === 1);
});

test('nothing readable reaches the disk, and nothing broke', async () => {
  await k.main(() => globalThis.yggBrowser.flush());
  const file = fs.readFileSync(path.join(k.profile, 'yggdrasil/passwords.json'), 'utf8');
  for (const secret of ['4242', 'Lovelace', 'Mumbai']) assert.ok(!file.includes(secret), secret);
  assert.deepEqual(k.problems, []);
});
