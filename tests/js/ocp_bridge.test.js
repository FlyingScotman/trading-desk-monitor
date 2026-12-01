'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { model, mock, toUsd } = require('../../prototypes/concepts/lib/ocp-bridge.js');

const D1 = '2026-10-12', D2 = '2026-10-13', D3 = '2026-10-14';
const L = (book, ccy, amount, books = [book]) => ({ entity: 'E1', book, books, ccy, amount, source: 'report' });
const B = (type = 'TRADING') => ({ entity: 'E1', type });
const history = {
  runId: 3, asOf: D3, books: { B1: B(), B2: B(), B3: B() },
  days: [
    { date: D1, runId: 1, fx: { USD: { market: 80, cbr: 100 }, EUR: { market: 96, cbr: 110 }, CHF: { market: 104, cbr: 120 } },
      reportFx: { GBP: 100 }, lines: [L('B1', 'EUR', 100), L('B1', 'CHF', 50), L('B1', 'GBP', 10), L('B2', 'USD', 10),
        L(null, 'USD', 50, ['B1', 'B2']), L('B3', 'USD', 20)] },
    { date: D2, runId: 2, fx: { USD: { market: 90, cbr: 100 }, EUR: { market: 108, cbr: 110 }, CHF: { market: 104, cbr: 120 } },
      reportFx: { GBP: 110 }, books: { B3: B('HTM') },
      lines: [L('B1', 'EUR', 120), L('B1', 'CHF', 40), L('B1', 'GBP', 8), L('B2', 'USD', 15), L(null, 'USD', 55, ['B1', 'B2']),
        L('B3', 'USD', 21)] },
    { date: D3, runId: 3, fx: { USD: { market: 100, cbr: 100 }, EUR: { market: 150, cbr: 120 }, JPY: { market: 1, cbr: 2 } },
      reportFx: { GBP: 125 }, books: { B1: B('HTM'), B3: B('HTM') },
      lines: [L('B1', 'EUR', 130), L('B1', 'CHF', 30), L('B1', 'JPY', 100), L('B1', 'GBP', 5), L('B2', 'USD', 20),
        L(null, 'USD', 65, ['B1', 'B2']), L('B3', 'USD', 23)] },
  ],
};

const scope = (lines, meta, f) => {
  const match = b => (!f.books || f.books.includes(b)) && (!f.type || meta[b]?.type === f.type);
  return { lines: lines.filter(x => x.book ? match(x.book) : x.books.every(match)) };
};
const total = (day, rows, source) => {
  const grouped = {};
  rows.forEach(x => { grouped[x.ccy] = (grouped[x.ccy] || 0) + x.amount; });
  return Object.entries(grouped).reduce((s, [c, x]) => s + (toUsd(x, c, day, source) || 0), 0);
};
const sum = x => Object.values(x).reduce((s, v) => s + v, 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' vs ' + b);

for (const source of ['market', 'cbr']) {
  test('USD telescopes using ' + source + ', including the report rate and coverage changes', () => {
    const doc = mock(history, D1, D3, () => true);
    const out = model(doc, { scope, selection: {}, unit: 'usd', source });
    const usd = out.totals.USD;
    const [a, , b] = history.days;
    const before = total(a, a.lines, source), after = total(b, b.lines, source);
    assert.equal(usd.before, before);
    assert.equal(usd.after, after);
    assert.equal(out.sumsMatch, true);
    near(sum(usd.factors), after - before);
    assert.equal(usd.factors.rate_missing, source === 'market' ? -65 : -60);
    assert.equal(usd.factors.rate_appeared, source === 'market' ? 1 : 2);
    const eur = out.rows.find(x => x.ccy === 'EUR');
    near(eur.factors.fx_effect, source === 'market' ? 30 : 10);
    near(sum(eur.factors) - eur.factors.fx_effect, source === 'market' ? 45 : 36);
    near(out.rows.find(x => x.ccy === 'GBP').after, 6.25);
    near(out.daily.reduce((s, day) => s + day.rows.reduce((v, x) => v + sum(x.factors), 0), 0), after - before);
  });
}

test('book choice uses both dates and requires the whole entity report part', () => {
  const doc = mock(history, D1, D3, () => true);
  const selection = { books: ['B1', 'B3'], type: 'TRADING' };
  const out = model(doc, { scope, selection, unit: 'ccy', source: 'market' });
  assert.equal(out.sumsMatch, true);
  assert.deepEqual(out.rows.map(x => x.book).filter(b => b !== 'B1'), ['B3']);
  assert.equal(out.totals.EUR.before, 100);
  assert.equal(out.totals.EUR.after, 0);
  assert.equal(out.totals.EUR.factors.scope_removed, -120);
  assert.equal(sum(out.totals.EUR.factors), -100);
  assert.deepEqual(out.totals.USD.factors, { scope_removed: -20 });
  const a = history.days[0], b = history.days.at(-1), usd = model(doc, { scope, selection, unit: 'usd', source: 'market' }).totals.USD;
  const before = scope(a.lines, history.books, selection).lines;
  const after = scope(b.lines, { ...history.books, ...b.books }, selection).lines;
  near(sum(usd.factors), total(b, after, 'market') - total(a, before, 'market'));
});

test('book scope can admit a line mid-period and still sum back to both endpoints', () => {
  const doc = mock(history, D1, D3, () => true);
  const out = model(doc, { scope, selection: { books: ['B1', 'B3'], type: 'HTM' }, unit: 'ccy', source: 'market' });
  assert.equal(out.sumsMatch, true);
  assert.equal(out.totals.EUR.factors.scope_added, 130);
  assert.equal(out.totals.USD.factors.scope_added, 21);
  assert.equal(sum(out.totals.USD.factors), 23);
  assert.equal(model(doc, { scope() { assert.fail('would use the header filter'); }, selection: null, unit: 'usd',
    source: 'market' }).totals.USD.after, 0);
});

test('a residual blocks the success mark even when the displayed totals add up', () => {
  const doc = mock(history, D1, D2, () => true);
  const line = doc.lines.find(x => x.book === 'B1' && x.ccy === 'EUR');
  const step = doc.steps[0].lines.find(x => x.key === line.key);
  for (const row of [line, step]) {
    row.factors.base_drift_rest -= 5;
    row.factors.unattributed = 5;
  }
  const show = () => model(doc, { scope, selection: {}, unit: 'usd', source: 'market' });
  assert.equal(show().totals.USD.sumsMatch, true);
  assert.equal(show().sumsMatch, false);
  assert.equal(show().checkStatus, 'mismatch');

  doc.check.sumsMatch = false;
  for (const row of [line, step]) {
    row.sumsMatch = false;
    row.unattributedReason = 'derived_items_absent';
  }
  assert.equal(show().checkStatus, 'partial');
  step.unattributedReason = null;
  assert.equal(show().checkStatus, 'mismatch');
});
