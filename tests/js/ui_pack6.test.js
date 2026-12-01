// Мониторы (prototypes/concepts): единица «Δ цены» в CSV C03, раскрытые строки C14/C16 переживают смену «(1) / −1»
// (#317); оси с форматом из спецификации меры — через K.tick (K.tickOf: разбор, C04, C08), подпись отрицательного
// столбца C13 у его конца (#321); подписи графика вклада позиций C06 — по правилу водопада (#323); сверка вложенных
// структур прогона с сервером: extra, CURVES, risk, fxDelta (#324); K.spark: пропуск — разрыв линии, без NaN (#326).
//   node tests/js/ui_pack6.test.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { loadRun, unknownKeys, jsCode, SERVER_KEYS } = require('./fixtures/concepts_run');
const Period = require('../../prototypes/concepts/lib/pnl-period.js');
const DIR = path.join(__dirname, '..', '..', 'prototypes', 'concepts');
const P = f => fs.readFileSync(path.join(DIR, f), 'utf8');
let n = 0; const t = (name, f) => { f(); n++; console.log('ok', name); };

function el() {
  return { style: {}, dataset: {}, children: [], innerHTML: '', isConnected: true,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; }, append(...c) { this.children.push(...c); },
    querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, setAttribute() {}, remove() {} };
}
function context(repr) {
  const store = new Map(repr ? [['concepts-repr', repr]] : []);
  const document = { addEventListener() {}, createElement: el, documentElement: el(), body: el(), querySelector() { return null; }, querySelectorAll() { return []; }, getElementById: () => el(),
    createTreeWalker: () => ({ nextNode: () => null }) };
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const ctx = { window: {}, document, URLSearchParams, console, location: { href: 'http://x/concepts/c99.html', pathname: '/concepts/c99.html', search: '', hostname: 'x' }, setTimeout,
    localStorage, getComputedStyle: () => ({ getPropertyValue: () => '#888888' }), MutationObserver: class { observe() {} }, NodeFilter: { SHOW_TEXT: 4 },
    CSS: { escape: s => String(s).replace(/["\\]/g, '\\$&') } };
  ctx.window = ctx;
  vm.createContext(ctx);
  return ctx;
}
function load(repr) {
  const ctx = context(repr);
  vm.runInContext(P('lib/mock.js'), ctx);
  vm.runInContext(P('lib/kit.js'), ctx);
  return { M: ctx.window.MOCK, K: ctx.window.KIT };
}

t('#326: K.spark — пропуск ряда даёт разрыв линии, а не точку NaN; пустой ряд — без линии', () => {
  const { K } = load();
  // d — линия, dd — одиночные точки (второй путь, class="dots")
  const d = s => (/<path fill[^>]* d="([^"]*)"/.exec(s) || [])[1], dd = s => (/<path class="dots"[^>]* d="([^"]*)"/.exec(s) || [])[1];
  const full = K.spark([1, 2, 3, 2], 30, 10, '#000');
  assert.ok(/^M[\d.]+,[\d.]+(L[\d.]+,[\d.]+){3}$/.test(d(full)) && !dd(full), full);
  const gap = K.spark([1, null, 3, 2, NaN, 4, undefined], 60, 10, '#000');
  assert.ok(!/NaN|undefined/.test(gap), gap);
  assert.ok(/^M20\.0,[\d.]+L30\.0,[\d.]+$/.test(d(gap)), 'линия — кусок [3, 2]: ' + gap);
  assert.ok(/^M0\.0,[\d.]+h0M50\.0,[\d.]+h0$/.test(dd(gap)), 'одиночные [1] и [4] — точками, x по месту в ряду: ' + gap);
  const dots = K.spark([1, null, 2, null, 3], 40, 10, '#000');
  assert.ok(!d(dots) && /^M0\.0,[\d.]+h0M20\.0,[\d.]+h0M40\.0,[\d.]+h0$/.test(dd(dots)) && /class="dots"[^>]*stroke-width="2\.6" stroke-linecap="round"/.test(dots), 'одиночная точка между пропусками видна: ' + dots);
  assert.ok(!/NaN/.test(K.spark([null, null, 5, 5], 20, 10, '#000')), 'ровный ряд после пропусков');
  assert.strictEqual(K.spark([null, null, null], 20, 10), '');
  assert.strictEqual(K.spark([null, 7, null], 20, 10), '', 'одна непустая точка — линии нет');
  assert.strictEqual(K.spark([], 20, 10), '');
});

t('#321: K.tickOf — деления оси с масштабом формата меры; не голое число — формат как есть', () => {
  for (const repr of ['RUB', 'USD']) {
    const { K } = load(repr), f = K.f;
    assert.strictEqual(K.tickOf(f.k)(250e3), '250');
    assert.strictEqual(K.tickOf(f.dv)(-1500), '(1.5)');
    assert.strictEqual(K.tickOf(v => f.mn(v, 0))(2e5), '0.2', repr + ': mm, мелкое деление — не «0»');
    assert.strictEqual(K.tickOf(v => f.mns(v, 1))(5e6), '5');
    assert.strictEqual(K.tickOf(v => f.bn(v, 1))(25e8), '2.5');
    assert.strictEqual(K.tickOf(v => f.n(v))(3), '3');
    [v => f.pct(v), f.money, v => '<span>' + f.date(v) + '</span>', () => { throw new Error('x'); }].forEach(fmt => assert.strictEqual(K.tickOf(fmt), fmt));
  }
  // в USD ряд мелких делений различим: 0.1, 0.2, 0.3 mm, а не «0 0 0»
  const { K } = load('USD');
  const ax = K.tickOf(v => K.f.mn(v, 0));
  assert.deepStrictEqual([0, 1e5, 2e5, 3e5].map(ax), ['0', '0.1', '0.2', '0.3']);
  assert.deepStrictEqual([0, 1e3, 2e3].map(K.tickOf(K.f.k)), ['0', '1', '2']);
  const kit = P('lib/kit.js'), c04 = P('c04-pivot.html'), c08 = P('c08-calendar.html');
  // явный масштаб (ревью PR #328): разбор — spec.sc, C04 — meas.sc, C08 — o.sc; K.tickOf — запасной путь
  assert.ok(kit.includes("const sc = spec.sc != null ? spec.sc : spec.fmt ? null : 1e3, axFmt = sc != null ? v => K.tick(v, sc) : K.tickOf(fmt);") &&
    kit.includes("xAxis: { type: 'value', unit: spec.unit, minInterval: spec.int ? 1 : 0, axisLabel: { formatter: axFmt, hideOverlap: true } }"), 'разбор');
  assert.ok(c04.includes("minInterval: A.meas.int ? 1 : 0, axisLabel: { formatter: v => K.tick(v, A.meas.sc), hideOverlap: true }"), 'C04');
  const meas = c04.slice(c04.indexOf('const MEAS = {'), c04.indexOf('FACT.forEach(([k, t]) => MEAS['));
  const lines = meas.split('\n').filter(l => / fmt: /.test(l));
  assert.ok(lines.length >= 14 && lines.every(l => / sc: 1(e[369])?, /.test(l)), 'у каждой меры C04 — sc');
  assert.ok(/count: \{[^\n]*sc: 1, int: true,/.test(meas), 'счётная мера — целые деления');
  assert.ok(/MEAS\['pnl_' \+ k\] = \{[^\n]*fmt: f\.k, sc: 1e3,/.test(c04), 'факторы PnL');
  assert.strictEqual((c04.match(/sc: (A\.)?meas\.sc, int: (A\.)?meas\.int, rows:/g) || []).length, 4, 'разбор из C04 — с масштабом меры');
  // масштаб мер C04 совпадает с тем, что даёт их формат
  const { K: KR } = load('RUB'), fr = KR.f;
  [[fr.dv, 1e3], [v => fr.mn(v, 0), 1e6], [fr.k, 1e3], [v => fr.mn(v, 1), 1e6], [v => fr.n(v), 1]].forEach(([fmt, sc]) => assert.strictEqual(KR.tickOf(fmt)(sc * 7), '7'));
  assert.ok(c08.includes("axisLabel: { formatter: o.sc != null ? v => K.tick(v, o.sc) : K.tickOf(o.fmt) }") && c08.includes("unit: 'mm ' + ccy, axisLabel: { formatter: v => K.tick(v), hideOverlap: true }"), 'C08');
  assert.strictEqual((c08.match(/stackChart\(el, [^\n]*\{ fmt[^\n]*?, sc: 1e[69], unit/g) || []).length, 3, 'C08: у всех stackChart — sc');
  assert.ok(!/axisLabel: \{ formatter: v => (fmt|A\.meas\.fmt|o\.fmt|f\.n)\(v/.test(kit + c04 + c08), 'нет осей через формат меры');
});

t('#321: C13 — подпись отрицательного столбца рейтингов у его конца', () => {
  const s = P('c13-issuers.html');
  assert.ok(s.includes("label: K.barEnd(v, true)"));  // общий помощник (#329)
});

t('#323: C06 — график вклада позиций подписан по правилу водопада, без «+0.0» в USD', () => {
  const s = P('c06-launchpad.html');
  const top = s.slice(s.indexOf("title: 'Топ вклад в PnL дня'"), s.indexOf("waterfall: {"));
  assert.ok(top.includes("formatter: p => K.wfLabel(p.value)") && top.includes("valueFormatter: v => K.wfTip(v) + ' mm ₽'"));
  assert.ok(!top.includes('f.mns('), 'нет f.mns в подписях и подсказке');
  const { K } = load('USD');
  [38e3, -6e3, 0.35e6].forEach(v => assert.ok(!/^[+(]?0\.0\)?$/.test(K.wfLabel(v)), K.wfLabel(v)));
});

t('#317: C03 — у «Δ цены» в CSV единица; C14/C16 — раскрытые строки переживают смену формата', () => {
  const c03 = P('c03-blotter.html');
  assert.ok(c03.includes("chg: { ...K.posCols.priceChg, key: 'chg' }"));
  assert.ok(P('c14-day-status.html').includes("K.keepOpen(view, 'data-f', render)"));
  // C16 (TDM#446): раскрываемых строк нет — перерисовка из последнего ответа
  assert.ok(P('c16-ocp.html').includes("K.on('numfmt', render);") && !P('c16-ocp.html').includes('aria-expanded'));
  // K.keepOpen: что было раскрыто до перерисовки, раскрывается щелчком после
  const { K } = load();
  const rows = (ids, open) => ids.map(id => ({ id, exp: open.includes(id), clicks: 0, getAttribute(a) { return a === 'aria-expanded' ? String(this.exp) : this.id; }, click() { this.clicks++; this.exp = !this.exp; } }));
  let cur = rows(['0', '1', '2'], ['0', '2']);
  const root = {
    querySelectorAll: sel => (assert.strictEqual(sel, 'tr[data-f][aria-expanded="true"]'), cur.filter(r => r.exp)),
    querySelector: sel => cur.find(r => sel === 'tr[data-f="' + r.id + '"]') || null,
  };
  K.keepOpen(root, 'data-f', () => { cur = rows(['0', '1'], []); });  // строки «2» после перерисовки нет
  assert.deepStrictEqual(cur.map(r => [r.id, r.exp, r.clicks]), [['0', true, 1], ['1', false, 0]]);
});

t('Цена D−1 → D: формат, источник, отсутствие оценки и новая позиция', () => {
  const { K, M } = load();
  const p = { price: 99.15, prevPrice: 98.4, priceOrigin: 'model', prevPriceOrigin: 'stale', prevPriceDate: '2026-10-15' };
  assert.strictEqual(K.pricePair(p).text, '98.400 (от 15.10) → 99.150 (+0.75 п.п.)');
  assert.strictEqual(K.pricePair({ ...p, prevPriceOrigin: 'close', priceOrigin: 'stale', priceDate: '2026-10-19' }).text,
    '98.400 → 99.150 (от 19.10) (+0.75 п.п.)');
  assert.strictEqual(K.pricePair({ ...p, priceOrigin: 'stale', priceDate: '2026-10-19' }).text,
    '98.400 (от 15.10) → 99.150 (от 19.10) (+0.75 п.п.)');
  assert.strictEqual(K.pricePair(p).tip, 'устаревшая цена от 15.10.26 → модель 21.10.26');
  assert.match(K.pricePair({ ...p, prevPriceDate: null }).tip, /^устаревшая цена \(дата котировки неизвестна\)/);
  assert.strictEqual(K.pricePair({ ...p, prevPriceDate: null }).text, '98.400 (устаревшая цена) → 99.150 (+0.75 п.п.)');
  assert.match(K.posCols.price.fmt(p.price, p), /title="модель".*99\.150.*модель/);
  assert.match(K.posCols.pricePrev.fmt(p.prevPrice, p), /title="последняя цена от 15\.10".*98\.400.*от 15\.10/);
  assert.match(K.priceCell(98.4, 'waprice'), /title="средневзвешенная">98\.400</);
  assert.match(K.pricePair({ ...p, price: 97.65 }).text, /\(−0\.75 п\.п\.\)$/);
  assert.strictEqual(K.pricePair({ ...p, price: p.prevPrice }).text, '98.400 (от 15.10) → 98.400 (0.00 п.п.)');
  assert.strictEqual(K.posCols.priceChg.csvHead, 'Δ цены, п.п.');
  assert.strictEqual(K.posCols.pricePrev.csvHead, 'Цена D−1, % ном.');
  assert.strictEqual(K.posCols.priceChg.csvFmt(K.priceChg(p)), '0.75');
  assert.strictEqual(K.posCols.pricePrev.csvFmt(p.prevPrice), '98.400');
  const added = { price: p.price, prevPrice: null, newToPrev: true, tradeToday: { buy: { avg: 99.8 } } };
  assert.strictEqual(K.pricePair(added).text, 'новая · покупка 99.800');
  assert.strictEqual(K.posCols.priceChg.val(added), null);
  assert.strictEqual(K.posCols.priceChg.csvFmt(null), '');
  assert.strictEqual(K.pricePair({ ...added, newToPrev: false }).text, '—');
  assert.strictEqual(K.pricePairHtml({ price: null }), '<span class="mut3">—</span>');
  M.prevRun = null;
  assert.match(K.pricePairHtml(added), /title="Нет прогона за D−1 \(20\.10\.26\)">—/);
});

t('C19: prices from period boundaries, opening/closing trades, stale and model marks', () => {
  const { K } = load();
  const start = { price: 98.4, date: '2026-10-01', origin: 'close' };
  const end = { price: 99.15, date: '2026-10-09', origin: 'close' };
  const pair = (a, b) => Period.periodPrice(K, { priceStart: a, priceEnd: b });
  assert.deepStrictEqual(pair(start, end), {
    text: '98.400 → 99.150 (+0.75 п.п.)', detail: '01.10 → 09.10',
    tip: 'закрытие 01.10.26 → закрытие 09.10.26',
  });
  const bought = { ...start, date: '2026-10-02', origin: 'trade', bought: true };
  const sold = { ...end, sold: true, soldPrice: 99.25 };
  assert.strictEqual(pair(bought, sold).detail, 'куплена 02.10 по 98.400 → продана 09.10 по 99.250');
  assert.strictEqual(pair(bought, { ...sold, soldPrice: null }).detail, 'куплена 02.10 по 98.400 → продана 09.10');
  assert.match(pair(bought, sold).tip, /цена сделки 02\.10\.26.*Средняя цена продажи 99\.250 % ном\./);
  assert.strictEqual(pair({ ...bought, price: null }, end).text, '— → 99.150');
  const entered = { price: null, date: '2026-10-02', entered: true };
  assert.strictEqual(pair(entered, { ...end, closed: true }).detail, 'появилась 02.10 → закрыта 09.10');
  const stale = { ...start, origin: 'stale', priceDate: '2026-09-30' };
  const model = { ...end, origin: 'model' };
  assert.strictEqual(pair(stale, model).text, '98.400 (устаревшая от 30.09) → 99.150 (модель) (+0.75 п.п.)');
  assert.match(pair(stale, model).tip, /устаревшая цена от 30\.09\.26 → модель 09\.10\.26/);
  assert.deepStrictEqual(pair(null, null), { text: '—', detail: '', tip: '' });
});

t('real.js передаёт цены и источники обоих прогонов', () => {
  const ctx = context(), D = loadRun(ctx), bond = D.positions.find(p => p.instrType === 'BOND');
  Object.assign(bond, { price: 99.15, priceOrigin: 'stale', priceDate: '2026-11-25' });
  ctx.DESK_EXTRAS = { positions: { [bond.id]: { prevPrice: 98.4, prevPriceOrigin: 'model' } } };
  vm.runInContext(P('lib/real.js'), ctx);
  const p = ctx.MOCK.pos[bond.id];
  assert.deepStrictEqual([p.price, p.priceOrigin, p.priceDate], [99.15, 'stale', '2026-11-25']);
  assert.deepStrictEqual([p.prevPrice, p.prevPriceOrigin, p.prevPriceDate], [98.4, 'model', null]);
});

t('#324: server-keys.json — вложенные уровни extra, curve и шаблоны id; фикстура в них укладывается', () => {
  assert.ok(SERVER_KEYS.extra.includes('legs') && SERVER_KEYS.extra.includes('funding') && SERVER_KEYS.extra.includes('reason'));
  assert.deepStrictEqual(SERVER_KEYS.curve, ['ccy', 'kind', 'name', 'pts']);
  assert.deepStrictEqual(Object.keys(SERVER_KEYS.ids), ['curvePattern', 'curves', 'ccys', 'ccyPattern', 'curveKinds']);  // + #337
  assert.ok(SERVER_KEYS.ids.curves.includes('RUB OFZ') && SERVER_KEYS.ids.ccys.includes('USD'));
  assert.deepStrictEqual(unknownKeys(loadRun(context())), []);
  // контракт EXTRA_KEYS_READ (backend api/concepts_run.py, в файле — extraRead) равен тому, что lib/real.js читает из
  // extra позиции: и ключ, который страница перестала читать, и ключ, которого нет в контракте, роняют тест; ключ,
  // упомянутый только в комментарии real.js, не считается прочитанным (jsCode, #337)
  const real = jsCode(P('lib/real.js')), read = new Set();
  for (const m of real.matchAll(/\b(?:ex|extra|d\.extra)\.([a-z][a-z0-9_]*)/g)) read.add(m[1]);
  assert.ok(read.size > 10);
  assert.deepStrictEqual([...read].sort(), SERVER_KEYS.extraRead);
  assert.deepStrictEqual(SERVER_KEYS.extraRead.filter(k => !SERVER_KEYS.extra.includes(k)), []);
});

t('#324: тест, дописавший неизвестное поле во вложенную структуру прогона, падает на чтении прогона', () => {
  const real = mutate => { const ctx = context(); mutate(loadRun(ctx)); vm.runInContext(P('lib/real.js'), ctx); return ctx.window.MOCK; };
  const withRisk = D => D.positions.find(p => Object.keys(p.risk || {}).length);
  const bad = [
    [D => { D.positions[0].extra = { legs: [], fooBar: 1 }; }, /extra\.fooBar/],
    [D => { D.CURVES['RUB OFZ'].points = []; }, /curve\.points/],
    [D => { D.CURVES.ruonia = D.CURVES['RUB RUONIA']; }, /CURVES\.ruonia/],
    [D => { const p = withRisk(D), c = Object.keys(p.risk)[0]; p.risk[c] = { '1Y': 5 }; }, /risk\./],  // форма факта, не массив по бакетам
    [D => { const p = withRisk(D), c = Object.keys(p.risk)[0]; p.risk[c] = p.risk[c].slice(1); }, /risk\./],
    [D => { withRisk(D).risk.ruonia = D.BUCKETS.map(() => 0); }, /risk\.ruonia/],
    [D => { D.positions[0].fxDelta = { usd: 1 }; }, /fxDelta\.usd/],
    [D => { D.positions[0].fxDelta = { USD: { delta: 1 } }; }, /fxDelta\.USD/],
    // ревью PR #328: опечатка в id кривой, неизвестная валюта, NaN, extra не объект, форма кривой
    [D => { withRisk(D).risk['RUB FOO'] = D.BUCKETS.map(() => 0); }, /risk\.RUB FOO/],
    [D => { withRisk(D).risk['RUB OFZ '] = D.BUCKETS.map(() => 0); }, /risk\.RUB OFZ /],
    [D => { withRisk(D).risk['RUB OFZ'] = D.BUCKETS.map(() => true); }, /risk\.RUB OFZ/],
    [D => { D.positions[0].fxDelta = { XXX: 1 }; }, /fxDelta\.XXX/],
    [D => { D.positions[0].fxDelta = { USD: NaN }; }, /fxDelta\.USD/],
    [D => { D.positions[0].fxDelta = { USD: Infinity }; }, /fxDelta\.USD/],
    [D => { D.positions[0].extra = ['x']; }, /extra\./],
    [D => { D.positions[0].extra = 'x'; }, /extra\./],
    [D => { D.CURVES['RUB OFZ'].pts = {}; }, /CURVES\.RUB OFZ/],
    [D => { D.CURVES['RUB OFZ'].pts = D.CURVES['RUB OFZ'].pts.slice(1); }, /CURVES\.RUB OFZ/],
    [D => { D.CURVES['RUB OFZ'].ccy = 'rub'; }, /CURVES\.RUB OFZ/],
    [D => { D.CURVES['RUB OFZ'].name = null; }, /CURVES\.RUB OFZ/],
    [D => { D.CURVES['RUB OFZ '] = D.CURVES['RUB OFZ']; }, /CURVES\.RUB OFZ /],
  ];
  bad.forEach(([mutate, re]) => assert.throws(() => real(mutate), e => /server-keys\.json/.test(e.message) && re.test(e.message), String(mutate)));
  // то, что сервер отдаёт, разрешено: новая кривая с риском, FX-дельта в валюте из FX прогона, extra из контракта страниц
  assert.ok(real(D => {
    D.CURVES['CNY FWD'] = { name: 'CNY implied', ccy: 'CNY', kind: 'swap', pts: D.BUCKETS.map(() => 5) };
    D.FX.KZT = 0.16;
    Object.assign(withRisk(D), { fxDelta: { USD: 1e6, CNY: -2, KZT: 3 }, extra: { legs: [], reason: 'x', funding: { state: 'x' } } });
    withRisk(D).risk['CNY FWD'] = D.BUCKETS.map((b, i) => i ? 0 : null);
  }).positions.length);
});

console.log(n + ' tests ok');
