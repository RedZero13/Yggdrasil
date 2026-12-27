import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, until } from './harness.js';

let net; let k;
before(async () => { net = await serve({}); k = await launch({ port: net.port, settings: { 'home.modules': [{ id: 'tasks', wide: false }] } }); });
after(async () => { await k?.close(); await net?.close(); });
const press = (name, root = k.ui) => root.getByRole('button', { name, exact: true }).evaluate((b) => b.click());

test('widgets are added from a gallery that says what each is for, and taken away again', async () => {
  await press('Widgets');
  const gallery = k.ui.locator('.tray');
  await gallery.getByText('The month, and what’s due').waitFor();
  assert.equal(await gallery.getByRole('button', { name: 'Add To do' }).count(), 0, 'one that’s already there isn’t offered');
  await press('Add Calendar', gallery);
  await k.ui.locator('[data-panel="calendar"]').waitFor();
  await until(() => k.ui.evaluate(() => document.activeElement?.closest('.tray') !== null), 'the keyboard stays in the gallery');
  await press('Add Collections', gallery);
  await k.ui.locator('[data-panel="collections"]').waitFor();
  await press('Done');
  assert.ok(await gallery.isHidden());
});

test('the calendar marks days with something to do, and says what', async () => {
  const due = new Date(); due.setHours(23, 30, 0, 0);
  await k.main((_e, at) => { const b = globalThis.yggBrowser; b.saved.data.tasks.push({ id: 'x', text: 'Send the draft', done: false, due: at }); b.savedChanged(); }, due.getTime());
  const panel = k.ui.locator('[data-panel="calendar"]');
  const day = panel.getByRole('button', { name: /, 1 to do$/ });
  await day.waitFor(); assert.equal(await panel.locator('[aria-current="date"]').count(), 1);
  assert.equal(await panel.locator('td > *').count(), new Date(due.getFullYear(), due.getMonth() + 1, 0).getDate());
  await day.evaluate((b) => b.click()); await panel.locator('.that-day').getByText('Send the draft').waitFor();
  await press('Next month', panel);
  assert.equal(await panel.locator('[aria-current]').count(), 0); assert.ok(await panel.locator('.that-day').isHidden());
  await press('Today', panel); await day.waitFor();
});

test('a collection is listed with how much is in it', async () => {
  await k.main(() => { const b = globalThis.yggBrowser; (b.saved.data.collections ??= []).push({ id: 'c', name: 'Harbours', at: 1, items: [{ id: 'i', url: 'https://a.example/', title: 'A', at: 1 }] }); b.savedChanged(); });
  await k.ui.locator('[data-panel="collections"]').getByRole('button', { name: 'Harbours' }).waitFor();
  assert.match(await k.ui.locator('[data-panel="collections"]').innerText(), /1 page/);
  assert.deepEqual(k.problems, []);
});
