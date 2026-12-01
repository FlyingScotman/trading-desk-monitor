'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pw = (() => { try { return require('/opt/node22/lib/node_modules/playwright'); } catch { try { return require('playwright'); } catch { return null; } } })();
const { TEXT: RUN } = require('./fixtures/concepts_run');
const { mock } = require('../../prototypes/concepts/lib/ocp-bridge.js');
const ROOT = path.join(__dirname, '..', '..', 'prototypes'), ORIGIN = 'http://desk.test';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };
const D3 = JSON.parse(RUN).asOf;
const before = days => new Date(Date.parse(D3) - days * 86400000).toISOString().slice(0, 10);
const D2 = before(1), D1 = before(4);
const history = {
  runId: 37, asOf: D3, books: {
    DEMOA: { name: 'Книга А · демо', entity: 'Демо', type: 'TRADING' },
    DEMOB: { name: 'Книга Б · демо', entity: 'Демо', type: 'HTM' },
  },
  days: [D1, D2, D3].map((date, i) => ({ date, runId: 35 + i, cutType: 'eod_final', state: 'computed',
    basis: 'report_base_plus_day', fx: { USD: { market: 80, cbr: 100 }, EUR: { market: 96 + 8 * i, cbr: 110 + 5 * i } },
    reportFx: {}, books: {}, lines: [
      { entity: 'Демо', book: 'DEMOA', books: ['DEMOA'], ccy: 'EUR', amount: 1e6 * (i + 1), source: 'report' },
      { entity: 'Демо', book: 'DEMOB', books: ['DEMOB'], ccy: 'USD', amount: 100e6, source: 'report' },
    ] })),
};
const pagePath = '/concepts/c16-ocp.html';

async function open(browser, width = 1400, issue = null) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(10_000);
  const errors = [], calls = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('concepts-filter', JSON.stringify({ books: ['DEMOB'] }));
  });
  await page.route('**/*', route => {
    const { pathname, searchParams, origin } = new URL(route.request().url());
    const json = body => route.fulfill({ json: body });
    if (origin !== ORIGIN) return route.abort();
    if (pathname === '/concepts-run.js') {
      const run = JSON.parse(RUN);
      run.source.runId = history.runId;
      return route.fulfill({ contentType: TYPES['.js'], body: 'window.CONCEPTS_RUN = ' + JSON.stringify(run) + ';' });
    }
    if (pathname === '/concepts-data.js') return route.fulfill({ contentType: TYPES['.js'], body: 'window.DESK_EXTRAS = {};' });
    if (pathname === '/api/v1/auth/state') return json({ enabled: false });
    if (pathname === '/api/v1/history/ocp') return json(history);
    if (pathname.startsWith('/api/v1/history/ocp/bridge')) {
      calls.push({ path: pathname, ...Object.fromEntries(searchParams) });
      const doc = mock(history, searchParams.get('from'), searchParams.get('to'), () => true);
      if (pathname.endsWith('/items')) {
        const f = searchParams.get('factor'), line = doc.lines.find(x => x.key === searchParams.get('line'));
        return json({ items: line.items[f] });
      }
      const line = doc.lines.find(x => x.book === 'DEMOA');
      const items = line.items.trades_fx;
      line.rest.trades_fx = { count: items.length, amount: items.reduce((s, x) => s + x.amount, 0) };
      line.items.trades_fx = [];
      if (issue) {
        const step = doc.steps[0].lines.find(x => x.key === line.key);
        for (const row of [line, step]) {
          row.factors.base_drift_rest -= 10_000;
          row.factors.unattributed = 10_000;
          row.sumsMatch = false;
          row.unattributedReason = issue === 'partial' ? 'derived_items_absent' : null;
        }
        doc.check.sumsMatch = false;
      }
      return json(doc);
    }
    if (pathname.startsWith('/api/')) return route.fulfill({ status: 404, json: {} });
    const asset = path.join(ROOT, decodeURIComponent(pathname));
    if (!asset.startsWith(ROOT) || !fs.existsSync(asset) || fs.statSync(asset).isDirectory()) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: TYPES[path.extname(asset)] || 'application/octet-stream', body: fs.readFileSync(asset) });
  });
  return { page, errors, calls };
}

test('C16 bridge uses selected books, changes dates and expands positions, trades and base drift', {
  skip: !pw, timeout: 60_000,
}, async () => {
  const browser = await pw.chromium.launch();
  try {
    const { page, calls, errors } = await open(browser);
    await page.goto(ORIGIN + pagePath + '?from=' + D1);
    const panel = page.locator('.ocpb');
    await panel.getByText('сходится ✓').waitFor();
    assert.equal(await panel.locator('[data-ocpb-from]').inputValue(), D1);
    assert.ok(calls.some(x => x.from === D1 && x.to === D3 && x.run_id));
    await panel.getByRole('heading', { name: 'Изменение ОВП', exact: true }).waitFor();
    await panel.locator('[data-ocpb-waterfall] canvas').first().waitFor();
    await panel.locator('[data-ocpb-daily]').scrollIntoViewIfNeeded();
    await panel.locator('[data-ocpb-daily] canvas').first().waitFor();
    // Header only selects DEMOB; C16 starts with both, then the C16 type chip selects DEMOA.
    await panel.getByRole('button', { name: 'Книга А · демо', exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Книга Б · демо', exact: true }).waitFor();
    await page.locator('[data-c16="type"]').click();
    await page.locator('.mi', { hasText: 'TRADING' }).first().click();
    assert.equal(await panel.getByRole('button', { name: 'Книга Б · демо', exact: true }).count(), 0);
    await panel.getByRole('button', { name: 'Книга А · демо', exact: true }).click();

    await panel.getByText('Вклад бумаг и позиций', { exact: true }).click();
    const pos = panel.locator('[data-ocpb-detail="position"]');
    assert.match(await pos.innerText(), /Количество.*Чистая цена/s);
    assert.match(await pos.innerText(), /Форварды.*PV/s);
    assert.match(await pos.getByRole('link', { name: 'Облигация · демо' }).first().getAttribute('href'), /c03-blotter.html\?pos=/);

    await panel.getByText('Сделки', { exact: true }).click();
    const trades = panel.locator('[data-ocpb-detail="trade"]');
    await trades.getByRole('button', { name: 'Показать все вклады' }).click();
    const link = trades.getByRole('link', { name: 'DEMO-1' });
    assert.match(await link.getAttribute('href'), /c20-trades.html\?date=.*&book_id=DEMOA/);
    assert.ok(calls.some(x => x.path.endsWith('/items') && x.from === D1 && x.to === D3 && x.factor === 'trades_fx'));

    await panel.getByText('Сдвиг базы отчёта', { exact: true }).click();
    assert.match(await panel.locator('[data-ocpb-detail="transition"]').innerText(), /Оценка на начало шага.*Необъяснённый остаток/s);
    await page.getByRole('button', { name: 'в USD', exact: true }).click();
    await page.getByRole('button', { name: 'курс ЦБ', exact: true }).click();
    await panel.getByText('сходится ✓').waitFor();
    await panel.getByRole('cell', { name: 'Курсовой эффект', exact: true }).waitFor();

    await panel.locator('[data-ocpb-prev]').click();
    await panel.getByText('сходится ✓').waitFor();
    assert.equal(new URL(page.url()).searchParams.has('from'), false);
    assert.equal(await panel.locator('[data-ocpb-from]').inputValue(), D2);
    assert.equal(await panel.locator('[data-ocpb-daily]').count(), 0);
    const saturday = before(3);
    await panel.locator('[data-ocpb-from]').fill(saturday);
    await panel.getByText('сходится ✓').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('from'), D1);
    assert.equal(await panel.locator('[data-ocpb-from]').inputValue(), D1);
    assert.ok(calls.some(x => x.from === saturday && x.to === D3));
    assert.ok(calls.some(x => x.path.endsWith('/bridge') && !x.from && x.to === D3));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('C16 distinguishes missing detail from an unexplained mismatch', { skip: !pw, timeout: 60_000 }, async () => {
  const browser = await pw.chromium.launch();
  try {
    for (const [state, label] of [['partial', 'есть сумма без разбивки'], ['mismatch', 'не сходится']]) {
      const { page, errors } = await open(browser, 1400, state);
      await page.goto(ORIGIN + pagePath + '?from=' + D2);
      const panel = page.locator('.ocpb');
      const check = panel.locator('[data-ocpb-check][data-state="' + state + '"]');
      await check.waitFor();
      assert.equal(await check.innerText(), label);
      assert.equal(await panel.getByText('сходится ✓', { exact: true }).count(), 0);
      await panel.getByRole('cell', { name: 'Сумма без разбивки', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('C16 demo bridge renders at phone width without horizontal page scroll', { skip: !pw, timeout: 60_000 }, async () => {
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, calls } = await open(browser, 390);
    await page.goto(ORIGIN + pagePath + '?demo=1');
    const panel = page.locator('.ocpb');
    await panel.getByText('сходится ✓').waitFor();
    await panel.locator('[data-ocpb-waterfall] canvas').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(calls, []);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
