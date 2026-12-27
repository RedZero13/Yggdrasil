import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launch, serve, until, wait } from './harness.js';

// As on a machine without a keychain, where notes need a password from the start.
let net; let k;
const options = () => ({ port: net.port, env: { YGG_KEYCHAIN: 'off' }, settings: { 'shields.https': false } });
before(async () => { net = await serve({ 'read.test/': '<title>Tides</title><p id="p">Spring tides follow the full moon.</p>' }); k = await launch(options()); });
after(async () => { await k?.close(); await net?.close(); });
const button = (name, exact = true) => k.ui.getByRole('button', { name, exact });
const open = async (id) => { await k.call('command', id); await wait(150); };
const all = async (q = '') => (await k.call('notes', q)).items;

test('a password comes first where nothing else can protect them', async () => {
  await open('open.notes');
  await k.ui.getByLabel('New password').fill('short'); await k.ui.getByLabel('Repeat it').fill('short'); await button('Set password').click();
  await k.ui.getByText('Use at least 8 characters.').waitFor();
  await k.ui.getByLabel('New password').fill('tide and time'); await k.ui.getByLabel('Repeat it').fill('tide and tide'); await button('Set password').click();
  await k.ui.getByText('The two don’t match.').waitFor();
  await k.ui.getByLabel('Repeat it').fill('tide and time'); await button('Set password').click();
  await button('New note').waitFor();
});

test('a note saves itself while it’s written, and the cursor stays put', async () => {
  await button('New note').click();
  await k.ui.keyboard.type('Harbour'); await k.ui.keyboard.press('Enter');
  await k.ui.keyboard.type('Ask Ines ', { delay: 5 });
  await until(async () => (await all())[0]?.start === 'Ask Ines', 'saved');
  await wait(400);
  await k.ui.keyboard.type('about the wall');
  await until(async () => (await all())[0]?.start === 'Ask Ines about the wall', 'all of it, in one note');
  assert.equal((await all()).length, 1);
  await k.ui.getByText('Saved', { exact: true }).waitFor();
});

test('leaving at once loses nothing', async () => {
  await k.ui.keyboard.type(' today');
  await open('open.memos');
  await until(async () => /today$/.test((await all())[0].start), 'the last words');
});

test('a memo stays covered until it’s asked for', async () => {
  await button('New memo').click();
  await k.ui.getByLabel('What it is').fill('Front door'); await k.ui.getByLabel('What to remember').fill('4471#');
  await button('Save').click();
  await button('Show Front door').waitFor();
  assert.ok(!(await k.ui.content()).includes('4471'));
  assert.ok(!JSON.stringify(await k.call('notes', '')).includes('4471'));
  await button('Show Front door').click();
  await k.ui.getByText('4471#').waitFor();
  await button('Hide Front door').click();
  await button('Copy Front door').click();
  assert.equal(await k.main(({ clipboard }) => clipboard.readText()), '4471#');
});

test('the journal keeps one entry a day, and other days can be picked by keyboard', async () => {
  await open('open.journal');
  await k.ui.keyboard.type('Fog until ten.');
  await until(async () => (await all()).some((n) => n.kind === 'journal'), 'today');
  const grid = k.ui.locator('.month table');
  await k.ui.getByRole('button', { name: 'Earlier month' }).click();
  await grid.locator('[tabindex="0"]').focus();
  await k.ui.keyboard.press('ArrowRight'); await k.ui.keyboard.press('ArrowDown');
  const day = await k.ui.evaluate(() => document.activeElement.dataset.day);
  assert.match(day, /-09$/);
  await k.ui.keyboard.press('Enter');
  await k.ui.locator('.dayview textarea').fill('An older day.');
  await until(async () => (await all()).filter((n) => n.kind === 'journal').length === 2, 'both days');
  await button('Today').click();
  await until(async () => await k.ui.locator('.dayview textarea').inputValue() === 'Fog until ten.', 'today again');
});

test('a slow answer about one day never replaces the day opened since', async () => {
  const area = k.ui.locator('.dayview textarea');
  await k.main(() => { // The next look at today takes a while.
    const b = globalThis.yggBrowser; const { read } = b.notes; let slow = true;
    b.notes.read = (id) => { const n = read.call(b.notes, id); if (!slow) return n; slow = false; b.notes.read = read; return new Promise((r) => { setTimeout(() => r(n), 700); }); };
    b.broadcast('notes', null);
  });
  await wait(100);
  await k.ui.locator('.list button').last().click();
  await until(async () => await area.inputValue() === 'An older day.', 'the older day');
  await wait(1000);
  assert.equal(await area.inputValue(), 'An older day.');
  await button('Today').click();
  await until(async () => await area.inputValue() === 'Fog until ten.', 'today');
});

test('deleted things can be brought back', async () => {
  await open('open.notes');
  await k.ui.locator('.list button').first().click();
  await button('Delete this note').click();
  await k.ui.getByRole('navigation', { name: 'Notes sections' }).getByRole('button', { name: /^Deleted/ }).click();
  await button('Bring back Harbour').click();
  await until(async () => (await all()).every((n) => !n.gone), 'back');
});

test('words picked on a page go to Notes with where they came from, even while locked', async () => {
  await k.go('http://read.test/');
  await k.call('lockNotes');
  await k.main(() => { const w = globalThis.yggBrowser.lastWindow; return globalThis.yggBrowser.notes.clip(w, { text: 'Spring tides follow the full moon.', title: w.current.title, url: w.current.url }); });
  await k.ui.getByLabel('Notes password').fill('wrong one'); await button('Unlock').click();
  await k.ui.getByText('That password isn’t right.').waitFor();
  await k.ui.getByLabel('Notes password').fill('tide and time'); await button('Unlock').click();
  await until(async () => (await all('spring')).some((n) => n.title === 'Tides'), 'the words');
  assert.match((await k.call('readNote', (await all('spring'))[0].id)).text, /read\.test/);
});

test('locking clears the screen, and the file gives nothing away', async () => {
  await open('open.notes');
  await k.ui.locator('.list button').first().click();
  await k.call('lockNotes');
  await k.ui.getByRole('heading', { name: 'Notes are locked' }).waitFor();
  assert.equal(await k.ui.evaluate(() => [...document.querySelectorAll('.notes textarea, .notes .title')].some((e) => e.value || e.textContent)), false);
  assert.deepEqual((await k.call('notes', '')).items, []);
  assert.equal(await k.call('readNote', 'day-2026-12-26'), null);
  await wait(700);
  const file = path.join(k.profile, 'yggdrasil/notes.json');
  // Whole phrases: three or four letters turn up by chance in what's encrypted. Also under the base64 it's written in.
  const raw = fs.readFileSync(file, 'utf8'); const under = JSON.stringify(raw).match(/[A-Za-z0-9+/=]{16,}/g).map((x) => Buffer.from(x, 'base64').toString('latin1')).join('\n');
  for (const text of [raw, under]) assert.doesNotMatch(text, /Harbour|Ask Ines|4471#|Fog until|Front door/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('they are still there after a restart, behind the same password', async () => {
  const { profile } = k;
  await k.close();
  k = await launch({ ...options(), profile });
  assert.equal((await k.call('notes', '')).state, 'locked');
  assert.equal(await k.call('unlockNotes', 'tide and time'), true);
  const names = (await all()).map((n) => n.title);
  for (const n of ['Harbour', 'Front door', 'Tides']) assert.ok(names.includes(n), n);
  assert.deepEqual(k.problems, []);
});
