'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {
  selection, slotKey, compareSlot, splitTail, buildSeries, historySeries, formatInputs, marketRows,
} = require('../../prototypes/concepts/lib/market-curves.js');

const anchor = { date: '2026-12-02', marketDate: '2026-12-01' };
const prior = { date: '2026-11-27', requested: '2026-11-29', why: 'нет прогона', marketDate: '2026-11-27' };
const slots = { asOf: anchor, '1D': { date: '2026-12-01' }, vs: prior, YTD: { date: null, why: 'нет прогона' } };
const buckets = ['1M', '6M', '1Y', '2Y'], pillars = [1 / 12, 0.5, 1, 2];
const zero = (ccy, asOf, vs, lastNode = {}, flags = {}) => ({ ccy, measure: 'zero_annual_from_bd', pts: { asOf, vs }, lastNode, flags });

test('пресет, произвольная дата, отсутствующий прогон и невозможная календарная дата', () => {
  const custom = selection({ preset: 'custom', customDate: '2026-11-29' });
  assert.equal(slotKey(custom), 'vs');
  assert.equal(compareSlot({ slots }, custom), prior);
  assert.equal(compareSlot({ slots }, selection({ preset: 'YTD' })).date, null);
  assert.deepEqual(selection({ preset: 'custom', customDate: '2026-02-29' }), { preset: '1D', customDate: null });
});

test('хвост от рыночной даты, граничный узел, пропуски и полностью экстраполированная кривая', () => {
  const v = [0, 4, 5, 6];
  assert.deepEqual(splitTail(v, pillars, anchor, '2026-12-31'), { main: [0, null, null, null], tail: v, start: 1 });
  assert.deepEqual(splitTail([0, null, 5, 6], pillars, anchor, '2027-06-05'),
    { main: [0, null, null, null], tail: [null, null, 5, 6], start: 2 });
  assert.deepEqual(splitTail(v, pillars, anchor, '2026-12-10'), { main: [null, null, null, null], tail: v, start: 0 });
  assert.deepEqual(splitTail(v, pillars, anchor, '2028-11-30'), { main: v, tail: null, start: -1 });
  assert.deepEqual(splitTail(v, pillars, anchor, '2030-01-01'), { main: v, tail: null, start: -1 });
  assert.deepEqual(splitTail(v, pillars, anchor, null), { main: v, tail: null, start: -1 });
});

test('уровни и сдвиги только по zero, с собственной границей хвоста на каждую дату', () => {
  const slice = { slots, pillars, buckets, curves: {
    'USD FX': zero('USD', [4, 4.1, null, 5.2], [3.8, 4, 4.8, 5], { asOf: '2027-06-05', vs: '2027-12-01' }),
    'USD UST': zero('USD', [0, null, 4, 4.3], null, {}, { asOf: ['proxy'] }),
    'USD ABSENT': zero('USD', null, [1, 2, 3, 4]),
    'USD PAR': { ...zero('USD', [10, 10, 10, 10], [12, 12, 12, 12]), measure: 'par_quote' },
  } };
  const lv = buildSeries(slice, 'USD', 'vs', 'lvl');
  assert.deepEqual(lv.map(s => s.name), ['USD FX · D', 'USD FX · D', 'USD FX · D₀', 'USD FX · D₀', 'USD UST (прокси) · D']);
  assert.deepEqual(lv[1].data.map(x => x?.value ?? null), [null, 4.1, null, 5.2]);
  assert.equal(lv[1].data[1].symbol, 'none');
  assert.deepEqual(lv[1].data[3].tails, ['asOf']);
  assert.equal(lv[2].lineStyle.type, 'dotted');
  assert.equal(lv[4].lineStyle.type, 'dashed');
  const chg = buildSeries(slice, 'USD', 'vs', 'chg');
  assert.equal(chg.length, 1);
  assert.deepEqual(chg[0].data.map(x => x?.value ?? null), [20, 10, null, 20]);
  assert.deepEqual(chg[0].data[3].tails, ['asOf', 'vs']);
  assert.deepEqual(buildSeries(slice, 'USD', 'YTD', 'chg'), []);
});

test('базис считает ОФЗ − RUONIA в каждом срезе и сохраняет нулевой базис', () => {
  const slice = { slots, pillars, buckets, curves: {
    'RUB OFZ': zero('RUB', [8, 7, 9, null], [7, 8, 10, 11]),
    'RUB RUONIA': zero('RUB', [8, 8, 8, 8], [8, 8, 9, null]),
  } };
  assert.deepEqual(buildSeries(slice, 'RUB', 'vs', 'basis').map(s => s.data.map(v => v?.value ?? null)),
    [[0, -100, 100, null], [-100, 0, 100, null]]);
});

test('динамика читает только ряды хаба и сохраняет пропуски в котировках', () => {
  const dates = ['2026-11-27', '2026-12-02'];
  const h = { curves: {
    cny_rusfar_ois: { measure: 'par_quote', series: { dates, '1Y': [5, null], '5Y': [null, null] } },
    cny_ruonia_xccy: { measure: 'zero_annual_from_bd', series: { dates, '1Y': [5, 9] } },
  } };
  const result = historySeries(h, 'CNY', () => '#fff');
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].data, [[Date.parse(dates[0]), 5], [Date.parse(dates[1]), null]]);
});

test('детальные, старые и отсутствующие входы, в том числе ошибка спота и нулевые значения', () => {
  assert.equal(formatInputs(null), null);
  const modern = formatInputs({
    points_source: 'fx_input_pairs', spot: { rate: '81.25', source: 'демо', clock: '15:00:00', value_date: '2026-12-03' },
    spotText: 'старая строка', nodes: [{ secid: 'DEMO', mid: 0, points: 0, skew_s: 0 }],
    quotes: [{ tenor: '1Y', mid: 4.25 }], dropped: { 'DEMO-0': 'нет котировки' },
  });
  assert.equal(modern.spotRate, 81.25);
  assert.equal(modern.clock, '15:00:00');
  assert.deepEqual(modern.spotDetails, ['демо', 'расчёты 03.12.2026']);
  assert.equal(modern.used[0].points, 0);
  assert.equal(modern.quotes[0].mid, 4.25);
  assert.equal(modern.legacy, false);
  assert.deepEqual(modern.dropped, [['DEMO-0', 'нет котировки']]);
  const legacy = formatInputs({
    points_source: 'futures_prices', spot: null, spotText: '81.25 демо', swaps: ['anchor:TOD/TOM'], futures: ['DEMO-1'],
    fx_input_group: { spot_quote_ts: '2026-11-27T14:00:00Z', nodes_used: ['DEMO-2'], nodes_dropped: { 'DEMO-3': 'демо' } },
  });
  assert.equal(legacy.spotLabel, '81.25 демо');
  assert.equal(legacy.clock, '2026-11-27T14:00:00Z');
  assert.equal(legacy.legacy, true);
  assert.deepEqual(legacy.used.map(n => n.label), ['anchor:TOD/TOM', 'DEMO-1', 'DEMO-2']);
  assert.deepEqual(legacy.dropped, [['DEMO-3', 'демо']]);
  assert.equal(formatInputs({ spot: { status: 'error', error: 'нет спота', rate: 0 }, spotText: '80' }).spotLabel, 'ошибка спота · нет спота');
  assert.equal(formatInputs({ spot: { rate: 0 } }).spotRate, 0);
  assert.equal(formatInputs({ spot: null }).spotLabel, null);
});

test('срез различает дату прогона и дату хаба, курсы прогона не смешиваются с курсами ЦБ', () => {
  const slice = { slots, asOf: anchor.date, buckets, pillars, curves: {}, slice: {
    asOf: { fx: [{ ccy: 'USD', rate: 83, rate_source: 'Демо A', rate_cbr: 82 }], indices: [{ index_name: 'RUONIA', value: 10 }] },
    cmp: { fx: [{ ccy: 'USD', rate: 80, rate_source: 'Демо B', rate_cbr: 81 }], indices: [{ index_name: 'RUONIA', value: 9.91 }] },
  } };
  const history = { marketDate: '2026-12-01', periodOrder: ['1D', 'vs'], periods: { vs: '2026-11-26' },
    indices: { RUONIA: { value: 8, chgBp: [0, -20] }, SOFR: { value: 4, chgBp: [0, -5] } },
    fx: { USD: { cbr: 84, chgPct: [0, -0.5] } } };
  const rows = marketRows({ slice, history, choice: selection({ preset: 'custom', customDate: '2026-11-29' }) });
  const row = k => rows.find(r => r.label === k);
  assert.equal(row('RUONIA').difference, 9);
  assert.equal(row('USD/RUB').difference, 3.75);
  assert.equal(row('USD/RUB').status, 'смена источника');
  assert.deepEqual(row('USD/RUB').dates, ['2026-12-02', '2026-11-27']);
  assert.equal(row('USD/RUB (ЦБ)').current, 82);
  assert.deepEqual(row('SOFR').dates, ['2026-12-01', '2026-11-26']);
  assert.equal(row('SOFR').prior, 4.05);
});

for (const [current, base, changed] of [
  ['futures_prices_intraday', 'futures_prices', false],
  [null, 'futures_prices', false],
  ['fx_input_pairs', 'futures_prices', true],
]) {
  test('смена источника в срезе · D ' + current + ' / D₀ ' + base, () => {
    const flags = { asOf: current ? ['points_source:' + current] : [], vs: ['points_source:' + base] };
    const slice = { slots, asOf: anchor.date, buckets, pillars, curves: {
      'USD FX': zero('USD', [4, 4, 4, 4], [3, 3, 3, 3], {}, flags),
    } };
    const choice = selection({ preset: 'custom', customDate: prior.requested });
    const row = marketRows({ slice, choice }).find(r => r.label === 'USD FX 1Y');
    assert.equal(row.status, changed ? 'смена источника' : '—');
    assert.equal(row.source, current || 'Кривая прогона');
  });
}

test('демо повторяет контракт сравнения, сохраняя исходные кривые риска', async () => {
  const vmContext = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../prototypes/concepts/lib/mock.js'), 'utf8'), vmContext);
  const M = vmContext.window.MOCK;
  const p = M.loadSlice();
  assert.equal(M.loadSlice(), p);
  const slice = await p;
  assert.equal(slice.cmpSlot, '1D');
  assert.equal(slice.slots['1D'].date, M.prevDate);
  assert.equal(slice.buckets[0], '1M');
  assert.equal(Object.keys(slice.curves).length, 10);
  assert.equal(slice.inputs.asOf['USD FX'].nodes.length, 4);
  assert.ok(M.curve['USD SOFR'] && !M.curve['USD FX']);
  const day = '2026-10-18';
  const vs = await M.loadSlice(day);
  assert.equal(vs.slots.vs.requested, day);
  assert.equal(vs.slots.vs.date, '2026-10-16');
  assert.ok(vs.slots.vs.why);
  for (const [k, d] of [['1W', '2026-10-14'], ['1M', '2026-09-21'], ['3M', '2026-07-21'], ['YTD', '2025-12-31']]) {
    const x = await M.loadSlice(k);
    assert.equal(x.cmpSlot, k);
    assert.equal(x.slots[k].date, d);
    assert.notEqual(x.curves['RUB KEY'].pts[k][1], slice.curves['RUB KEY'].pts['1D'][1]);
  }
});
