'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TEXT: RUN } = require('./fixtures/concepts_run');
const { marketSlice } = require('./fixtures/market_slice');
const pw = (() => { try { return require('playwright'); } catch { return null; } })();
const ROOT = path.resolve(__dirname, '../../prototypes');
const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' };
const ORIGIN = 'http://market.test';
const run = JSON.parse(RUN);
run.source.runId = 42;
delete run.INDICES.SOFR;
const points = v => run.BUCKETS.map((_, i) => v + i * 0.02);
for (const [id, base] of [['USD FX', 5], ['USD UST', 4], ['EUR FX', 3], ['EUR AAA', 2], ['CNY RUSFAR', 6], ['CNY XCCY', 7], ['CNY FX', 8]]) {
  run.CURVES[id] = { ccy: id.slice(0, 3), name: id, kind: 'swap', pts: points(base) };
  run.CURVE_MOVES[id] = points(6);
}
const custom = '2026-10-11', actual = '2026-10-09', hubActual = '2026-10-08';
const old = '2026-09-10';
const requests = [];

function slice(vs) {
  const prior = vs === custom ? actual : vs === '1W' ? '2026-10-06' : vs === '1M' ? '2026-09-11' : vs || run.prevDate;
  const s = marketSlice(run, vs, prior), key = s.cmpSlot;
  s.dates.push({ date: old });
  s.slots.asOf.logic = 'demo-new';
  s.slots[key].logic = 'demo-old';
  s.curves['USD FX'].lastNode = { asOf: '2027-01-15', [key]: '2027-01-15' };
  s.curves['USD FX'].flags = { asOf: ['stale', 'points_source:fx_input_pairs'], [key]: ['points_source:futures_prices'] };
  s.curves['USD FX'].pts[key] = points(4.5); // Different from CURVE_MOVES.
  s.slice.cmp = { fx: [{ ccy: 'USD', rate: 80 }], indices: [{ index_name: 'RUONIA', value: 10 }] };
  s.inputs.asOf = { 'USD FX': { points_source: 'fx_input_pairs', spot: { rate: 82, clock: '15:34' },
    nodes: [{ secid: 'DEMO-1', bid: 83, offer: 84, mid: 83.5, value_date: '2027-01-15', skew_s: 0 }],
    dropped: { 'DEMO-0': 'нет котировки' } } };
  s.inputs.cmp = { 'USD FX': { points_source: 'futures_prices', spot: { status: 'error', reason: 'нет спота' }, futures: ['DEMO-1'] } };
  s.notes = ['разные версии расчёта · demo-new / demo-old'];
  return s;
}
function history(vs) {
  const marketDate = run.asOf, periodOrder = ['1D', '1W', ...(vs ? ['vs'] : [])];
  return { marketDate, periodOrder, periods: { '1D': run.prevDate, '1W': '2026-10-06', ...(vs ? { vs: hubActual } : {}) },
    bonds: { DEMO: { y: [3, 5, 23], p: [0.1, 0.2, 0.3] } },
    indices: { SOFR: { value: 4.2, chgBp: [0, 5, 10] } },
    curves: { usd_ust_par: { measure: 'par_quote', proxy: 'UST par', series: {
      dates: [old, '2026-10-01', run.asOf], '1Y': [45, 50, 55], '5Y': [48, 53, 58],
    } } } };
}

async function setup(browser, pageName, intercept) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await ctx.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url()), resource = u.pathname, vs = u.searchParams.get('vs');
    if (resource === '/concepts-run.js') return route.fulfill({ contentType: TYPES['.js'], body: 'window.CONCEPTS_RUN = ' + JSON.stringify(run) });
    if (resource === '/concepts-data.js') return route.fulfill({ contentType: TYPES['.js'], body: 'window.DESK_EXTRAS = ' + JSON.stringify({
      universeRub: [{ id: 'DEMO', name: 'DEMO', sector: 'Демо', rating: 'AAA', ytm: 11, ytmMoex: 11, value: 100e6, tenor: 3, spread: 50 }],
    }) });
    if (resource.startsWith('/api/v1/history/market')) {
      requests.push([resource, vs, u.searchParams.get('run_id')]);
      if (await intercept?.(route, resource, vs)) return;
      return route.fulfill({ json: resource.endsWith('/slice') ? slice(vs) : history(vs) });
    }
    const api = { '/api/v1/auth/state': { enabled: false }, '/api/v1/instruments/aliases': { aliases: [] },
      '/api/v1/instruments/short-names': { short_names: [] }, '/api/v1/views': { views: [] }, '/api/v1/events': { events: [], last_id: 0 },
      '/api/v1/me/table-columns': { tables: {} }, '/api/v1/me/column-formats': { formats: {} } };
    if (resource === '/api/v1/events/stream') return route.fulfill({ contentType: 'text/event-stream', body: 'event: hello\ndata: {"last_id":0}\n\n' });
    if (resource.startsWith('/api/')) return route.fulfill({ json: api[resource] ?? {}, status: Object.hasOwn(api, resource) ? 200 : 404 });
    const f = path.join(ROOT, resource);
    if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await pg.goto(ORIGIN + '/concepts/' + pageName);
  return { ctx, pg, errors };
}

const data = (pg, id) => pg.locator(id).evaluate(el => echarts.getInstanceByDom(el).getOption().series);
const hasText = (locator, text) => locator.filter({ hasText: text }).waitFor();

test('первая загрузка среза: C09 и C01 показывают сбой HTTP 404 и восстанавливаются по кнопке', { skip: !pw }, async () => {
  const browser = await pw.chromium.launch();
  let releaseHistory = () => {};
  try {
    for (const [page, barSelector, indicatorSelector] of [
      ['c09-market.html', '#cmpBar', '#strip'],
      ['c01-cockpit.html', '.k-mkt-compare', '.k-mkt-indicators'],
    ]) {
      let sliceRequests = 0;
      const historyGate = new Promise(resolve => { releaseHistory = resolve; });
      const { pg, ctx, errors } = await setup(browser, page, async (route, path, vs) => {
        if (path.endsWith('/slice')) {
          if (++sliceRequests !== 1) return false;
          await route.fulfill({ status: 404, json: {} });
          return true;
        }
        if (page.startsWith('c01')) {
          await historyGate;
          await route.fulfill({ json: history(vs) });
          return true;
        }
      });
      if (page.startsWith('c01')) await pg.getByRole('button', { name: 'Маркет-дата', exact: true }).click();
      const bar = pg.locator(barSelector), strip = pg.locator(indicatorSelector), chart = pg.locator('.k-cv-chart');
      const retry = bar.getByRole('button', { name: 'Повторить' });
      await retry.waitFor({ timeout: 5000 });
      assert.match(await strip.innerText(), /Не загрузилось.*404/);
      assert.match(await chart.innerText(), /Не загрузилось.*404/);
      assert.equal(await pg.locator('.k-mkt-strip .k-loading, .k-cv-chart .k-loading').count(), 0);
      releaseHistory();
      await retry.click();
      await strip.locator('.k-kpi').first().waitFor();
      await pg.locator('.k-cv-chart[_echarts_instance_]').waitFor();
      assert.equal(sliceRequests, 2);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { releaseHistory(); await browser.close(); }
});

test('C09: произвольная дата управляет срезом, кривыми и выпусками, динамика отдельна, сбой можно повторить', { skip: !pw }, async () => {
  const browser = await pw.chromium.launch();
  requests.length = 0;
  let customFails = true;
  try {
    const { pg, errors } = await setup(browser, 'c09-market.html', async (route, path, vs) => {
      if (path.endsWith('/slice') && vs === custom && customFails) {
        customFails = false;
        await route.fulfill({ status: 500, json: {} });
        return true;
      }
    });
    await pg.waitForSelector('#curves[_echarts_instance_]');
    const bar = pg.locator('#cmpBar'), input = bar.getByLabel('Дата сравнения');
    const market = pg.locator('#curvePanel');
    assert.equal(await input.getAttribute('min'), old);
    assert.equal(await input.getAttribute('max'), run.asOf);
    await input.fill('2026-10-14');
    await hasText(bar.locator('.k-cmp-status'), 'Выберите дату');
    assert.equal(await input.inputValue(), run.prevDate);
    assert.ok(requests.every(([, vs]) => vs == null));
    await market.getByRole('button', { name: 'USD', exact: true }).click();
    let series = await data(pg, '#curves');
    assert.equal(series.find(s => s.name === 'USD FX · D₀').data[0].value, 4.5);
    assert.ok(series.some(s => s.name === 'USD FX · D' && s.lineStyle.type === 'dashed'));
    await input.fill(custom);
    await bar.getByRole('button', { name: 'Повторить' }).waitFor();
    assert.equal((await data(pg, '#curves')).find(s => s.name === 'USD FX · D₀').data[0].value, 4.5);
    await bar.getByRole('button', { name: 'Повторить' }).click();
    await hasText(bar.locator('.k-cmp-status'), '11.10 → факт. 09.10.2026');
    assert.equal(await input.inputValue(), custom);
    assert.match(await bar.locator('.k-cmp-status').getAttribute('title'), /нет прогона/);
    await hasText(pg.locator('#movTitle'), 'Движения к 08.10.26');
    assert.match(await pg.locator('#movers tbody').innerText(), /\+23/);
    assert.match(await pg.locator('#strip .k-kpi').filter({ hasText: 'SOFR' }).innerText(), /\+10/);
    await market.getByRole('button', { name: 'Динамика', exact: true }).click();
    await hasText(market.locator('.k-cv-meta'), 'котировки хаба (par)');
    series = await data(pg, '#curves');
    assert.equal(series[0].data[0][1], 45);
    assert.equal(series[0].markLine.data[0].xAxis, Date.parse(actual));
    await market.getByText('Входы кривой и узлы', { exact: true }).click();
    await market.getByRole('button', { name: 'Входы расчёта', exact: true }).click();
    await hasText(market.locator('.k-cv-inputs'), 'ошибка спота · нет спота');
    await market.getByText('Отброшенные инструменты (1)').click();
    await market.getByText('DEMO-0', { exact: true }).waitFor();
    await pg.setViewportSize({ width: 390, height: 844 });
    await pg.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.deepEqual(requests.filter(([p, vs]) => !p.endsWith('/slice') && vs === custom).map(r => r[2]), ['42']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('C01: кривые рисков появляются без сети, другие периоды запрашиваются лениво, срез выгружается', { skip: !pw }, async () => {
  const browser = await pw.chromium.launch();
  requests.length = 0;
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  try {
    const { pg, errors } = await setup(browser, 'c01-cockpit.html', async (route, path, vs) => {
      if (path.endsWith('/slice') && vs === '1W') {
        await delayed;
        await route.fulfill({ json: slice(vs) });
        return true;
      }
    });
    const usd = pg.locator('.ccy-block').filter({ has: pg.getByRole('heading', { name: 'USD риск по бакетам' }) });
    await usd.getByRole('button', { name: 'кривые', exact: true }).click();
    await usd.locator('.k-cv-chart[_echarts_instance_]').waitFor();
    assert.equal(requests.length, 0);
    const localSeries = await usd.locator('.k-cv-chart').evaluate(el => echarts.getInstanceByDom(el).getOption().series);
    assert.equal(localSeries.find(s => s.name === 'USD FX · D₀').data[0].value, 4.94);
    assert.ok(localSeries.some(s => s.name === 'USD UST (прокси) · D'));
    await usd.getByRole('heading', { name: 'USD кривая × бакет' }).waitFor();
    await usd.getByRole('button', { name: '1W', exact: true }).click();
    await usd.getByRole('button', { name: '1M', exact: true }).click();
    await hasText(usd.locator('.k-cmp-status'), '11.09.2026');
    const late = pg.waitForResponse(r => r.url().endsWith('vs=1W'));
    release();
    await late;
    await hasText(usd.locator('.k-cmp-status'), '11.09.2026');
    assert.ok(requests.every(([p]) => p.endsWith('/slice')));
    await usd.getByRole('button', { name: 'Открыть в Маркет-дате' }).click();
    await pg.locator('#tabs .on').filter({ hasText: 'Маркет-дата' }).waitFor();
    await hasText(pg.locator('.k-mkt-snapshot .k-cv-meta'), '11.09.2026');
    assert.equal(await pg.locator('.k-cv-ccy .on').innerText(), 'USD');
    const download = pg.waitForEvent('download');
    await pg.locator('.k-mkt-snapshot').getByRole('button', { name: '⤓ CSV' }).click();
    const csv = await download;
    assert.match(csv.suggestedFilename(), /market-snapshot/);
    const exported = fs.readFileSync(await csv.path(), 'utf8');
    assert.match(exported, /USD\/RUB/);
    assert.match(exported, /09\/11\/2026/);
    await pg.getByRole('link', { name: 'C09 · Рынок ↗' }).click();
    assert.match(pg.url(), /c09-market\.html\?run_id=42$/);
    await hasText(pg.locator('#cmpBar .k-cmp-status'), '11.09.2026');
    assert.deepEqual(errors, []);
  } finally { release(); await browser.close(); }
});
