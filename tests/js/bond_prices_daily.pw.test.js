'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pw = (() => { try { return require('playwright'); } catch (e) { return null; } })();
const skip = !pw && 'нет Playwright';
const pageUrl = file => pathToFileURL(path.join(__dirname, '..', '..', 'prototypes', 'concepts', file)).href;

async function onPage(file, check) {
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(pageUrl(file));
    await check(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

test('Карточка позиции показывает одну и ту же пару цен в параметрах и PnL', { skip }, async () => {
  await onPage('c03-blotter.html', async page => {
    await page.evaluate(() => KIT.card(MOCK.positions.find(p => p.priceOrigin === 'stale').id));
    const drawer = page.locator('.k-drawer').last();
    const params = drawer.locator('.k-sec').filter({ hasText: /^Параметры$/ }).locator('xpath=following-sibling::*[1][contains(@class, "k-fields")]');
    const pnl = drawer.locator('.k-sec').filter({ hasText: /^PnL\s/ }).locator('xpath=following-sibling::*[1][contains(@class, "k-fields")]');
    const pair = section => section.locator('.wide').filter({ hasText: 'Цена D−1 → D' }).locator('.v span[title]');
    const value = await pair(params).textContent();
    assert.match(value, /^\d+\.\d{3} \(от 16\.10\) → \d+\.\d{3} \(от 16\.10\) \(0\.00 п\.п\.\)$/);
    assert.equal(await pair(pnl).textContent(), value);
    const tip = await pair(params).getAttribute('title');
    assert.equal(tip, 'устаревшая цена от 16.10.26 → устаревшая цена от 16.10.26');
    assert.equal(await pair(pnl).getAttribute('title'), tip);
    assert.equal(await drawer.locator('.k-tag').filter({ hasText: /^устаревшая цена от 16\.10$/ }).count(), 1);
  });
});

test('C03 показывает цены в нужных наборах, выгружает единицы и не подставляет ноль за D−1', { skip }, async () => {
  await onPage('c03-blotter.html', async page => {
    const presets = page.locator('#sCols');
    const table = page.locator('#tbl table');
    await presets.getByText('Цены и спреды', { exact: true }).click();
    const prev = table.locator('th[data-k="pricePrev"]'), change = table.locator('th[data-k="chg"]');
    assert.equal(await prev.getAttribute('data-csv'), 'Цена D−1, % ном.');
    assert.equal(await change.getAttribute('data-csv'), 'Δ цены, п.п.');
    const csv = await table.evaluate(t => t.__kt.csv());
    assert.match(csv, /"Цена D−1, % ном\."/);
    assert.match(csv, /"Δ цены, п\.п\."/);
    const id = await page.evaluate(() => MOCK.positions.find(p => p.newToPrev).id);
    const row = table.locator('tr[data-id="' + id + '"]');
    const position = await page.evaluate(id => MOCK.pos[id].name, id);
    await page.locator('#q').fill(position);
    await row.waitFor();
    const col = await change.evaluate(th => th.cellIndex);
    assert.equal(await row.locator('td').nth(col).textContent(), '—');
    await row.locator('td').first().click();
    assert.match(await page.locator('#card .cd-fields').textContent(), /Цена D−1 → Dновая · покупка \d+\.\d{3}/);
    await presets.getByText('Всё', { exact: true }).click();
    assert.equal(await prev.count(), 1);
    await presets.getByText('Кэрри и PnL', { exact: true }).click();
    assert.equal(await prev.count(), 0);
    assert.equal(await change.count(), 1);
  });
});

test('C10 показывает источники и движение цены за день и скрывает дневные цены в MTD', { skip }, async () => {
  await onPage('c10-pnl-explain.html', async page => {
    // Эти демо-позиции должны попасть в «Прочее» и в главные вклады независимо от остальных сумм демо.
    await page.evaluate(() => {
      MOCK.positions.find(p => p.priceOrigin === 'stale').pnl.other = 20e6;
      MOCK.positions.find(p => p.priceOrigin === 'model').pnl.other = 19e6;
    });
    const modes = page.locator('.mseg');
    const header = key => page.locator('.tb th[data-k="' + key + '"]');
    await modes.getByText('MTD', { exact: true }).click();
    await modes.getByText('день', { exact: true }).click();
    for (const key of ['pricePrev', 'price', 'priceChg']) assert.equal(await header(key).count(), 1, key);
    assert.equal(await page.locator('.tb td [title="последняя цена от 16.10"]').count(), 2);
    assert.equal(await page.locator('.tb td [title="модель"]').count(), 1);
    const movementTips = page.locator('.fac tr[title^="Цена D−1 → D:"]');
    assert.ok(await movementTips.count() > 0);
    assert.match(await movementTips.first().getAttribute('title'), /\d+\.\d{3}(?: \(от 16\.10\))? → \d+\.\d{3}(?: \(от 16\.10\))? \([+−]?\d+\.\d{2} п\.п\.\)/);
    await modes.getByText('MTD', { exact: true }).click();
    assert.equal(await header('poth').count(), 1);
    for (const key of ['pricePrev', 'price', 'priceChg']) assert.equal(await header(key).count(), 0, key);
    assert.equal(await movementTips.count(), 0);
  });
});
