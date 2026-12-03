// C17 «Прогнозное кэрри» (#66, #72): разбор ответа GET /api/v1/concepts/carry (prototypes/concepts/lib/carry.js) и
// демо-ответ той же формы (lib/mock.js M.forwardCarryDemo). Кэрри + Фондирование + «фондирование без прогноза кэрри»
// = Нетто; итоги включают известное фондирование, пропуски учитываются отдельно; held / curve.
//   node --test tests/js/forward_carry.test.js
'use strict';
const test = require('node:test');
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const DIR = path.join(__dirname, '..', '..', 'prototypes', 'concepts');
const src = f => fs.readFileSync(path.join(DIR, f), 'utf8');

const ctx = { document: { write() { } }, location: { protocol: 'file:' }, console, URLSearchParams };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(src('lib/mock.js'), ctx);
vm.runInContext(src('lib/instr.js'), ctx);
vm.runInContext(src('lib/carry.js'), ctx);
const M = ctx.MOCK, C = ctx.CARRY;
const near = (a, b, msg, eps) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= (eps || 1e-6) * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);
const model = (resp, k) => C.rows(resp, { pos: M.pos, k, books: M.book }).concat(C.cashRows(resp, { k, books: M.book }));

// Ответ GET /api/v1/concepts/carry?horizon=3M на синтетическом наборе test_forward_carry, notes сокращены.
const REAL = {"method": "desk-forward-carry-v1", "runId": 2, "asOf": "2026-10-15", "horizonDate": "2027-01-15", "days": 92, "reportingCcy": "RUB", "ks": "flat", "spread": "held", "spreadCurves": [], "meetings": [{"date": "2026-10-23", "effective": "2026-10-26", "estimated": true, "stepBp": 0.0, "inHorizon": true}, {"date": "2026-12-18", "effective": "2026-12-21", "estimated": true, "stepBp": 0.0, "inHorizon": true}, {"date": "2027-02-12", "effective": "2027-02-15", "estimated": true, "stepBp": 0.0, "inHorizon": false}, {"date": "2027-03-19", "effective": "2027-03-22", "estimated": true, "stepBp": 0.0, "inHorizon": false}, {"date": "2027-04-30", "effective": "2027-05-04", "estimated": true, "stepBp": 0.0, "inHorizon": false}, {"date": "2027-06-11", "effective": "2027-06-15", "estimated": true, "stepBp": 0.0, "inHorizon": false}, {"date": "2027-07-30", "effective": "2027-08-02", "estimated": true, "stepBp": 0.0, "inHorizon": false}, {"date": "2027-09-10", "effective": "2027-09-13", "estimated": true, "stepBp": 0.0, "inHorizon": false}], "keyRatePath": [{"date": "2026-10-15", "keyRatePct": 14.0}], "fundingStatus": "computed", "fundingText": "фондирование посчитано", "positions": [{"positionId": "C1|26238", "bookId": "C1", "entity": "ENT2", "secid": "SU26238RMFS4", "ccy": "RUB", "kind": "OFZ_PD", "quality": "exact", "carry": 20214.63211743014, "coupon": 17900.000000000004, "pull": -2306.7437086339432, "rolldown": 4621.375826064082, "funding": 0.0, "net": 20214.63211743014, "dv01": -317.2534929677719, "cs01": -312.2937028638746, "fxRate": 1.0, "inCcy": {"carry": 20214.63211743014, "coupon": 17900.000000000004, "pull": -2306.7437086339432, "rolldown": 4621.375826064082, "spreadRoll": null, "funding": 0.0, "net": 20214.63211743014}, "fundingState": "not_funded", "fundingSource": "none", "fundingRate": null, "fundingRuleId": null, "fundingNote": "юрлицо фондируется по всему остатку ДС", "spreadRoll": null, "spreadRollBp": null, "spreadCurve": null, "received": null, "carryMethod": "core", "code": null, "detail": null, "notionalRub": null}, {"positionId": "D1|USD", "bookId": "D1", "entity": "ENT1", "secid": null, "ccy": "USD", "kind": "FX", "quality": "market_value", "carry": null, "coupon": null, "pull": null, "rolldown": null, "funding": 0.0, "net": null, "dv01": 0.0, "cs01": 0.0, "fxRate": 83.76, "inCcy": {"carry": null, "coupon": null, "pull": null, "rolldown": null, "spreadRoll": null, "funding": 0.0, "net": null}, "fundingState": "not_funded", "fundingSource": "none", "fundingRate": null, "fundingRuleId": null, "fundingNote": "не облигация: фондируется по правилам книги (остатки ДС), а не по MV", "spreadRoll": null, "spreadRollBp": null, "spreadCurve": null, "received": null, "carryMethod": null, "code": "market_value", "detail": null, "notionalRub": null}, {"positionId": "H1|29008", "bookId": "H1", "entity": "ENT1", "secid": "SU29008RMFS8", "ccy": "RUB", "kind": "OFZ_PK", "quality": "assumed", "carry": 735422.0534714386, "coupon": 783400.0, "pull": -50570.26392938802, "rolldown": 2592.317400826687, "funding": -686030.1369863013, "net": 49391.916485137306, "dv01": -1146.323261998532, "cs01": -4425.274484663078, "fxRate": 1.0, "inCcy": {"carry": 735422.0534714386, "coupon": 783400.0, "pull": -50570.26392938802, "rolldown": 2592.317400826687, "spreadRoll": null, "funding": -686030.1369863013, "net": 49391.916485137306}, "fundingState": "funded", "fundingSource": "adapter", "fundingRate": "14.25% contract", "fundingRuleId": "htm", "fundingNote": null, "spreadRoll": null, "spreadRollBp": null, "spreadCurve": null, "received": null, "carryMethod": "core", "code": null, "detail": null, "notionalRub": null}, {"positionId": "T1|26238", "bookId": "T1", "entity": "ENT1", "secid": "SU26238RMFS4", "ccy": "RUB", "kind": "OFZ_PD", "quality": "exact", "carry": 202146.3211743014, "coupon": 179000.00000000003, "pull": -23067.43708633943, "rolldown": 46213.75826064082, "funding": -194523.28767119625, "net": 7623.033503105165, "dv01": -3172.534929677719, "cs01": -3122.9370286387457, "fxRate": 1.0, "inCcy": {"carry": 202146.3211743014, "coupon": 179000.00000000003, "pull": -23067.43708633943, "rolldown": 46213.75826064082, "spreadRoll": null, "funding": -194523.28767119625, "net": 7623.033503105165}, "fundingState": "funded", "fundingSource": "adapter", "fundingRate": "KEY_RATE + 100 bp", "fundingRuleId": "trading_rub", "fundingNote": null, "spreadRoll": null, "spreadRollBp": null, "spreadCurve": null, "received": null, "carryMethod": "core", "code": null, "detail": null, "notionalRub": null}, {"positionId": "T1|XR1", "bookId": "T1", "entity": "ENT1", "secid": "RU000A109XR1", "ccy": "RUB", "kind": "CORP_FLT", "quality": "assumed", "carry": 117226.7736035152, "coupon": 95296.16768892654, "pull": 20629.114715826276, "rolldown": 1301.4911987623918, "funding": -91184.35068493096, "net": 26042.42291858424, "dv01": 82.314939563787, "cs01": -125.1632672009464, "fxRate": 1.0, "inCcy": {"carry": 117226.7736035152, "coupon": 95296.16768892654, "pull": 20629.114715826276, "rolldown": 1301.4911987623918, "spreadRoll": null, "funding": -91184.35068493096, "net": 26042.42291858424}, "fundingState": "funded", "fundingSource": "adapter", "fundingRate": "KEY_RATE + 100 bp", "fundingRuleId": "trading_rub", "fundingNote": null, "spreadRoll": null, "spreadRollBp": null, "spreadCurve": null, "received": null, "carryMethod": "core", "code": null, "detail": null, "notionalRub": null}], "totals": {"carry": 1075009.7803666852, "coupon": 1075596.1676889264, "pull": -55315.33000853511, "rolldown": 54728.94268629398, "spreadRoll": null, "dv01": -4553.796745080235, "cs01": -7985.668483366644, "funding": -971737.7753424285, "fundingNoCarry": 0.0, "fundingBookLevel": -2127846.575342465, "fundingTotal": -3099584.350684894, "net": -2024574.5703182085, "netKnown": 103272.00502425685, "nPositions": 5, "nCovered": 4, "nNotCovered": 1, "nFunded": 3, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}, "byBook": {"C1": {"carry": 20214.63211743014, "coupon": 17900.000000000004, "pull": -2306.7437086339432, "rolldown": 4621.375826064082, "spreadRoll": null, "dv01": -317.2534929677719, "cs01": -312.2937028638746, "funding": 0.0, "fundingNoCarry": 0.0, "fundingBookLevel": 2079452.0547945208, "fundingTotal": 2079452.0547945208, "net": 2099666.686911951, "netKnown": 20214.63211743014, "nPositions": 1, "nCovered": 1, "nNotCovered": 0, "nFunded": 0, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}, "D1": {"carry": null, "coupon": null, "pull": null, "rolldown": null, "spreadRoll": null, "dv01": 0.0, "cs01": 0.0, "funding": 0.0, "fundingNoCarry": 0.0, "fundingBookLevel": -4207298.630136986, "fundingTotal": -4207298.630136986, "net": null, "netKnown": null, "nPositions": 1, "nCovered": 0, "nNotCovered": 1, "nFunded": 0, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}, "H1": {"carry": 735422.0534714386, "coupon": 783400.0, "pull": -50570.26392938802, "rolldown": 2592.317400826687, "spreadRoll": null, "dv01": -1146.323261998532, "cs01": -4425.274484663078, "funding": -686030.1369863013, "fundingNoCarry": 0.0, "fundingBookLevel": 0.0, "fundingTotal": -686030.1369863013, "net": 49391.916485137306, "netKnown": 49391.916485137306, "nPositions": 1, "nCovered": 1, "nNotCovered": 0, "nFunded": 1, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}, "T1": {"carry": 319373.0947778166, "coupon": 274296.16768892657, "pull": -2438.322370513153, "rolldown": 47515.24945940321, "spreadRoll": null, "dv01": -3090.219990113932, "cs01": -3248.100295839692, "funding": -285707.6383561272, "fundingNoCarry": 0.0, "fundingBookLevel": 0.0, "fundingTotal": -285707.6383561272, "net": 33665.45642168942, "netKnown": 33665.45642168941, "nPositions": 2, "nCovered": 2, "nNotCovered": 0, "nFunded": 2, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}}, "byEntity": {}, "byCcy": {"RUB": {"carry": 1075009.7803666852, "coupon": 1075596.1676889264, "pull": -55315.33000853511, "rolldown": 54728.94268629398, "spreadRoll": null, "dv01": -4553.796745080235, "cs01": -7985.668483366644, "funding": -971737.7753424285, "fundingNoCarry": 0.0, "fundingBookLevel": -2127846.575342465, "fundingTotal": -3099584.350684894, "net": -2024574.5703182085, "netKnown": 103272.00502425685, "nPositions": 4, "nCovered": 4, "nNotCovered": 0, "nFunded": 3, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}, "USD": {"carry": null, "coupon": null, "pull": null, "rolldown": null, "spreadRoll": null, "dv01": 0.0, "cs01": 0.0, "funding": 0.0, "fundingNoCarry": 0.0, "fundingBookLevel": 0.0, "fundingTotal": 0.0, "net": null, "netKnown": null, "nPositions": 1, "nCovered": 0, "nNotCovered": 1, "nFunded": 0, "nFundingMissing": 0, "nCoveredNoFunding": 0, "nNoCarryNoFunding": 0, "missingFundingNotionalRub": null, "nFundingMissingWithNotional": 0}}, "byKind": {}, "fundingBookLevel": [{"book": "D1", "entity": "ENT1", "ccy": "RUB", "kind": "CASH", "amount": -4207298.630136986, "rateExpr": "RUONIA", "ruleId": "derivs_rub", "ruleSource": "adapter", "defaultRate": false}, {"book": "C1", "entity": "ENT2", "ccy": "RUB", "kind": "ENTITY_CASH", "amount": 2079452.0547945208, "rateExpr": "KEY_RATE + 100 bp", "ruleId": "ent2_cash", "ruleSource": "adapter", "defaultRate": false}], "fundingProblems": [], "provisional": ["repo.contract_rate_from_term_days", "repo.security_rate_book_type", "entity_cash_rate_book_type"], "notes": ["кэрри: ядро horizon_portfolio на рынке прогона; спред каждой бумаги откалиброван к цене прогона и держится, кривые стоят (форварды кривой реализуются, roll-down — форма кривой сохраняется)"]};
const REAL297 = REAL;
// поля ответа (backend api/models.py CarryOut, CarryPosition, CarrySums)
const TOP = ['method', 'runId', 'asOf', 'horizonDate', 'days', 'reportingCcy', 'ks', 'spread', 'spreadCurves', 'meetings', 'keyRatePath', 'fundingStatus', 'fundingText',
  'positions', 'totals', 'byBook', 'byEntity', 'byCcy', 'byKind', 'fundingBookLevel', 'fundingProblems', 'provisional', 'notes'];
const POS = ['positionId', 'bookId', 'entity', 'secid', 'ccy', 'kind', 'quality', 'carry', 'coupon', 'pull', 'rolldown', 'received', 'funding', 'net', 'fundingState', 'fundingSource',
  'fundingRate', 'fundingRuleId', 'fundingNote', 'spreadRoll', 'spreadRollBp', 'spreadCurve', 'carryMethod', 'code', 'detail',
  'dv01', 'cs01', 'fxRate', 'inCcy', 'notionalRub'];
const SUMS = ['carry', 'coupon', 'pull', 'rolldown', 'spreadRoll', 'dv01', 'cs01', 'funding', 'fundingNoCarry', 'fundingBookLevel', 'fundingTotal', 'net', 'netKnown',
  'nPositions', 'nCovered', 'nNotCovered', 'nFunded', 'nFundingMissing', 'nCoveredNoFunding', 'nNoCarryNoFunding',
  'missingFundingNotionalRub', 'nFundingMissingWithNotional'];

test('запрос: горизонт, путь КС с шагами по заседаниям, режим спреда', () => {
  assert.strictEqual(C.query({ run: 7, horizon: '6M', ks: 'steps', steps: [25, -50, 0, 0], spread: 'curve' }), 'run=7&horizon=6M&ks=steps&steps=25,-50&spread=curve');
  assert.strictEqual(C.query({ horizon: '2027-01-15', ks: 'flat', steps: [25], spread: 'held' }), 'horizon=2027-01-15&ks=flat&spread=held');
  assert.strictEqual(C.query({ ks: 'steps', steps: [0, 0] }), 'horizon=3M&ks=steps&spread=held');
  assert.strictEqual(C.url({ run: 1 }), '../api/v1/concepts/carry?run=1&horizon=3M&ks=flat&spread=held');
  const ms = C.meetingList([[{ date: '2026-12-18', effective: '2026-12-21' }], [{ date: '2026-10-23', effective: '2026-10-26', estimated: true }, { date: '2026-12-18', effective: '2026-12-21' }]]);
  assert.strictEqual(JSON.stringify(ms.map(m => m.date)), '["2026-10-23","2026-12-18"]');
  assert.strictEqual(JSON.stringify(C.stepsFor(ms, { '2026-12-18': -50 }, '2026-10-15')), '[0,-50]');
});

test('демо-ответ той же формы, что ответ сервера', () => {
  for (const o of [{}, { horizon: '1Y', ks: 'steps', steps: [-50, -50], spread: 'curve' }, { funding: 'not_configured' }]) {
    const d = M.forwardCarryDemo(o);
    assert.deepStrictEqual(Object.keys(d).sort(), TOP.slice().sort());
    d.positions.forEach(p => assert.deepStrictEqual(Object.keys(p).sort(), POS.slice().sort(), p.positionId));
    [d.totals, ...Object.values(d.byBook)].forEach(g => assert.deepStrictEqual(Object.keys(g).sort(), SUMS.slice().sort()));
  }
  // в демо есть всё, что экран должен показать: позиции без прогноза, null-фондирование в одной книге, остатки ДС
  const d = M.forwardCarryDemo({});
  assert.ok(d.positions.some(p => p.carry == null && p.code === 'no_horizon'));
  assert.ok(d.positions.some(p => p.code === 'core_unsupported_product' && p.funding != null), 'валютная бумага без прогноза, но с фондированием');
  const nullBooks = new Set(d.positions.filter(p => p.funding == null).map(p => p.bookId));
  assert.deepStrictEqual([...nullBooks], ['IC-BND']);
  assert.ok(d.fundingBookLevel.length >= 2);
});

test('кэрри сделки, выплаты и причины пропусков в C17', () => {
  const fx = { positionId: 'fx-swap', bookId: 'B', kind: 'FX', quality: 'exact', carryMethod: 'derivative',
    carry: 120, rolldown: 20, received: -500, funding: 0, fundingState: 'not_funded', spreadCurve: null };
  const positions = [fx,
    { ...fx, positionId: 'fx-no-horizon', carryMethod: null, carry: null, received: null, code: 'no_horizon' },
    { positionId: 'bond-no-quantity', bookId: 'B', kind: 'OFZ_PD', code: 'not_a_bond' }];
  const [covered, noHorizon, noQuantity] = C.rows({ fundingStatus: 'computed', positions }, { k: 0.1 });
  assert.strictEqual(C.qualText(covered), 'сделка: кэрри ядра');
  assert.strictEqual(covered.received, -500, 'выплаты в рублях');
  assert.strictEqual(covered.spreadCurve, null);
  assert.strictEqual(covered.net, 12);
  assert.strictEqual(covered.carryDv01, null);
  assert.strictEqual(C.qualText(noHorizon), 'ядро не дало горизонт сделки');
  assert.strictEqual(C.qualText(noQuantity), 'нет бумаги или количества');
  assert.strictEqual(noHorizon.carry, null);
  const group = C.groups([covered, noHorizon], 'kind', true)[0];
  assert.strictEqual(group.key, 'FX');
  assert.strictEqual(group.sums.carry, 12);
  assert.strictEqual(group.sums.net, 12);
  assert.strictEqual(group.sums.nNotCovered, 1);
  const [unconfigured] = C.rows({ fundingStatus: 'not_configured', positions: [{ ...fx, received: 0 }] });
  assert.strictEqual(unconfigured.received, 0);
  assert.strictEqual(unconfigured.fundingState, 'not_funded');
  assert.strictEqual(unconfigured.net, fx.carry);
});

test('Кэрри + Фондирование + фондирование без прогноза = Нетто; без фильтров — итоги сервера', () => {
  const demo = M.forwardCarryDemo({ horizon: '6M' });
  for (const resp of [REAL, demo]) {
    const s = C.sums(model(resp), true);
    near(s.carry + s.fundingCovered + s.fundingRest, s.net, 'сумма на глазах');
    near(s.carry, resp.totals.carry, 'кэрри = totals.carry');
    near(s.funding, resp.totals.fundingTotal, 'фондирование = totals.fundingTotal');
    near(s.net, resp.totals.net, 'нетто = totals.net');
    near(s.fundingCash, resp.totals.fundingBookLevel, 'остатки ДС');
    near(s.fundingNoCarry, resp.totals.fundingNoCarry, 'без прогноза');
    assert.strictEqual(s.nNotCovered, resp.totals.nNotCovered);
  }
});

test('фондирование null: «не настроено», нетто «—», не ноль', () => {
  const d = M.forwardCarryDemo({});
  const rows = model(d);
  const ic = rows.filter(r => r.book === 'IC-BND');
  assert.ok(ic.length && ic.every(r => r.funding === null && r.net === null && r.fundingState === 'not_configured'));
  const all = C.sums(rows, true);
  near(all.net, all.carry + all.funding, 'нетто с известным фондированием');
  assert.ok(all.nFundingMissing === ic.filter(r => r.covered).length && all.nFundingMissing > 0);
  near(all.netKnown, all.carry - all.fundingMissing.reduce((a, r) => a + (r.carry || 0), 0) + all.fundingCovered, 'netKnown — нетто позиций с кэрри и фондированием');
  const other = C.sums(rows.filter(r => r.book !== 'IC-BND'), true);
  assert.notStrictEqual(other.net, null);
  // У книги без правил есть прогноз кэрри, но нет ни одной посчитанной строки фондирования.
  const g = C.groups(rows, 'book', true);
  const missing = g.find(x => x.key === 'IC-BND').sums;
  assert.notStrictEqual(missing.carry, null);
  assert.strictEqual(missing.funding, null); assert.strictEqual(missing.net, null);
  assert.strictEqual(d.byBook['IC-BND'].fundingTotal, null); assert.strictEqual(d.byBook['IC-BND'].net, null);
  assert.ok(g.filter(x => x.key !== 'IC-BND').every(x => x.sums.nCovered ? x.sums.net != null : x.sums.net === null), 'без позиций с прогнозом — null, как у сервера');
  // не настроено целиком: всё фондирование null, остатков ДС нет, нетто null
  const nc = M.forwardCarryDemo({ funding: 'not_configured' });
  const rn = model(nc), sn = C.sums(rn, nc.fundingStatus === 'computed');
  assert.strictEqual(nc.fundingStatus, 'not_configured');
  assert.ok(rn.every(r => r.funding === null && r.net === null && !r.isCash));
  assert.strictEqual(sn.funding, null); assert.strictEqual(sn.net, null); assert.ok(sn.carry > 0 || sn.carry < 0);
  const failed = { ...d, fundingStatus: 'failed' };
  const sf = C.withServer(C.sums(model(failed), false), d.totals, 1);
  for (const key of ['funding', 'fundingNoCarry', 'fundingRest', 'net', 'missingFundingNotional']) assert.strictEqual(sf[key], null, key);
});

test('спред держится / roll по спреду: разница — spreadRoll, он входит в кэрри', () => {
  const held = M.forwardCarryDemo({ spread: 'held' }), curve = M.forwardCarryDemo({ spread: 'curve' });
  const sh = C.sums(model(held), true), sc = C.sums(model(curve), true);
  assert.strictEqual(sh.spreadRoll, null, 'held: roll по спреду не считается');
  assert.ok(sc.spreadRoll != null && Math.abs(sc.spreadRoll) > 0);
  near(sc.carry - sh.carry, sc.spreadRoll, 'кэрри curve − held = roll по спреду');
  near(sc.spreadRoll, curve.totals.spreadRoll, 'итог сервера');
  const p = curve.positions.find(x => x.spreadRoll != null);
  const ph = held.positions.find(x => x.positionId === p.positionId);
  near(p.carry - ph.carry, p.spreadRoll, 'по позиции');
  assert.ok(curve.positions.some(x => x.spreadCurve === 'ofz_held') && curve.positions.some(x => x.spreadCurve === 'floater_held'));
  // фондирование от режима спреда не зависит
  near(sc.funding, sh.funding, 'фондирование то же');
});

test('путь КС: шаги меняют фондирование, не кэрри', () => {
  const flat = M.forwardCarryDemo({ horizon: '1Y' }), st = M.forwardCarryDemo({ horizon: '1Y', ks: 'steps', steps: [-100, -100] });
  assert.ok(st.meetings.length >= 2 && st.meetings[0].stepBp === -100 && st.meetings[1].stepBp === -100);
  assert.ok(st.keyRatePath.length === st.meetings.length + 1);
  const a = C.sums(model(flat), true), b = C.sums(model(st), true);
  near(a.carry, b.carry, 'кэрри');
  assert.ok(b.fundingCovered > a.fundingCovered, 'КС ниже — фондирование дешевле');
});

test('валюта показа, carry/DV01, лидеры и аутсайдеры', () => {
  const d = M.forwardCarryDemo({});
  const rub = model(d), usd = model(d, 1 / M.fx.USD);
  near(C.sums(usd, true).carry, C.sums(rub, true).carry / M.fx.USD, 'в USD');
  const r = rub.find(x => x.covered && x.dv01);
  near(r.carryDv01, r.carry / Math.abs(r.dv01), 'кэрри / |DV01|');
  assert.strictEqual(C.perDv01(100, 0), null);
  const L = C.leaders(rub, 10);
  assert.ok(L.top.length <= 10 && L.bottom.length <= 10 && L.top.length > 0);
  assert.ok(L.top.every((x, i) => x.net > 0 && (!i || L.top[i - 1].net >= x.net)));
  assert.ok(L.bottom.every((x, i) => x.net < 0 && (!i || L.bottom[i - 1].net <= x.net)));
  assert.ok([...L.top, ...L.bottom].every(x => !x.isCash && x.net != null));
});

test('причины «нет прогноза»', () => {
  assert.strictEqual(C.reasonText('core_unsupported_product'), C.REASON.core_unsupported_product);
  assert.match(C.reasonText('core_xyz'), /ядро отклонило: xyz/);
  assert.match(C.reasonText('approx_dur'), /ниже точной/);
  // фильтр строк без позиции — K.rowIn (kit.js), его проверяет tests/js/scope_566.test.js
});

test('флоатеры: знаменатель CS01, итог портфеля — по фиксам, флоатеры отдельно', () => {
  const d = M.forwardCarryDemo({});
  const rows = model(d);
  const flt = rows.filter(r => r.covered && r.floater), fix = rows.filter(r => r.covered && !r.floater);
  assert.ok(flt.length && fix.length);
  flt.forEach(r => {
    assert.strictEqual(r.denom, 'CS01');
    assert.strictEqual(r.p.cpn.type, 'float');
    if (r.cs01) near(r.carryDv01, r.carry / Math.abs(r.cs01), 'флоатер: кэрри / |CS01|');
  });
  fix.forEach(r => { assert.strictEqual(r.denom, 'DV01'); if (r.dv01) near(r.carryDv01, r.carry / Math.abs(r.dv01), 'фикс: кэрри / |DV01|'); });
  // CS01 = 0 или нет — «—» (null)
  const one = cs01 => { const p = Object.assign({}, flt[0].p, { cs01 }); return C.rows({ fundingStatus: 'computed', positions: [flt[0].raw] }, { pos: { [p.id]: p } })[0]; };
  assert.strictEqual(one(0).carryDv01, null);
  assert.strictEqual(one(null).carryDv01, null);
  const s = C.sums(rows, true);
  // позиция без знаменателя (0 или нет) не входит ни в числитель, ни в знаменатель: ОФЗ-ПК с CS01 = 0
  const has = (r, d) => d != null && Math.abs(d) >= 1e-6;
  const fixD = fix.filter(r => has(r, r.dv01)), fltD = flt.filter(r => has(r, r.cs01)), pk = flt.filter(r => r.kind === 'OFZ_PK' && !r.cs01);
  assert.ok(pk.length && pk.every(r => r.carryDv01 === null), 'ОФЗ-ПК: CS01 = 0, в строке «—»');
  near(s.carryDv01, fixD.reduce((a, r) => a + r.carry, 0) / Math.abs(fixD.reduce((a, r) => a + r.dv01, 0)), 'итог по фиксам без флоатеров');
  near(s.carryCs01Flt, fltD.reduce((a, r) => a + r.carry, 0) / Math.abs(fltD.reduce((a, r) => a + r.cs01, 0)), 'флоатеры: кэрри / |CS01| без ОФЗ-ПК');
  const naive = flt.reduce((a, r) => a + r.carry, 0) / Math.abs(fltD.reduce((a, r) => a + r.cs01, 0));
  assert.ok(Math.abs(naive - s.carryCs01Flt) > 1, 'кэрри ОФЗ-ПК в числитель не попадает');
  assert.strictEqual(s.nFlt, fltD.length); assert.strictEqual(s.nFix, fixD.length);
  // строки остатков ДС — без знаменателя
  assert.ok(rows.filter(r => r.isCash).every(r => r.denom === null && r.carryDv01 === null));
});

test('клиентский фильтр по книге совпадает с серверными итогами', () => {
  const d = M.forwardCarryDemo({ horizon: '6M' });
  const k = 1 / M.fx.USD;
  const rows = C.rows(d, { pos: M.pos, k, books: M.book, repr: 'USD' }).concat(C.cashRows(d, { k, books: M.book }));
  for (const { key, rows: bookRows, sums } of C.groups(rows, 'book', true)) {
    const server = C.withServer(C.sums(bookRows, true), d.byBook[key], k);
    for (const field of ['carry', 'funding', 'fundingNoCarry', 'fundingRest', 'net', 'netKnown', 'missingFundingNotional']) {
      if (server[field] == null) assert.strictEqual(sums[field], null, key + ' ' + field);
      else near(sums[field], server[field], key + ' ' + field);
    }
    assert.strictEqual(sums.fundingMissing.length, d.byBook[key].nFundingMissing);
    assert.strictEqual(sums.nFundingMissingWithNotional, server.nFundingMissingWithNotional);
  }
  const usd = C.sums(rows.filter(r => r.ccy === 'USD'), true);
  assert.strictEqual(usd.nCovered, 0); assert.strictEqual(usd.net, null); assert.strictEqual(d.byCcy.USD.net, null);
  assert.ok(C.noFilter({ entity: null, desk: null, books: [], ccy: null, portsOff: [] }) && !C.noFilter({ ccy: 'USD' }) && !C.noFilter({ books: ['OFZ'] }));
});

test('#297: ключи демо = ключи ответа сервера', () => {
  const d = M.forwardCarryDemo({});
  assert.deepStrictEqual(Object.keys(d.positions[0]).sort(), Object.keys(REAL297.positions[0]).sort());
  assert.deepStrictEqual(Object.keys(d.totals).sort(), Object.keys(REAL297.totals).sort());
  assert.deepStrictEqual(Object.keys(d.positions[0].inCcy).sort(), Object.keys(REAL297.positions[0].inCcy).sort());
  assert.deepStrictEqual(Object.keys(d.meetings[0]).sort(), Object.keys(REAL297.meetings[0]).sort());
});

test('#297: поля сервера, тождество нетто, итоги сервера и клиента совпадают', () => {
  const rows = model(REAL297), s = C.sums(rows, true), t = REAL297.totals;
  // dv01 и cs01 — из ответа, не из модели монитора
  const r = rows.find(x => x.id === 'T1|26238');
  near(r.dv01, REAL297.positions.find(x => x.positionId === 'T1|26238').dv01, 'dv01 из ответа');
  // клиентские итоги по правилу сервера = серверные
  near(s.carry, t.carry, 'кэрри'); near(s.fundingCovered, t.funding, 'funding — позиций с прогнозом');
  near(s.fundingNoCarry, t.fundingNoCarry, 'fundingNoCarry'); near(s.fundingCash, t.fundingBookLevel, 'fundingBookLevel');
  near(s.funding, t.fundingTotal, 'fundingTotal'); near(s.net, t.net, 'нетто'); near(s.netKnown, t.netKnown, 'netKnown');
  // тождество: Кэрри + Фонд(с прогнозом) + fundingNoCarry + fundingBookLevel = Нетто
  near(t.carry + t.funding + t.fundingNoCarry + t.fundingBookLevel, t.net, 'тождество сервера');
  const w = C.withServer(C.sums(rows, true), t, 2);
  assert.ok(w.server); near(w.funding, 2 * t.fundingTotal, 'итог сервера в валюте показа'); near(w.fundingRest, 2 * (t.fundingNoCarry + t.fundingBookLevel), 'без прогноза');
  // группы: книга без позиций с прогнозом — net null, как у сервера
  C.groups(rows, 'book', true).forEach(g => { const b = REAL297.byBook[g.key]; if (b.net == null) assert.strictEqual(g.sums.net, null, g.key); else near(g.sums.net, b.net, g.key); near(g.sums.funding, b.fundingTotal, g.key + ' fundingTotal'); });
  // заседания: на год вперёд, inHorizon — до горизонта
  assert.ok(REAL297.meetings.some(m => m.inHorizon === false) && REAL297.meetings.filter(m => m.inHorizon).every(m => m.effective <= REAL297.horizonDate));
});

test('частичное фондирование: известные суммы, номиналы по модулю и неизвестный номинал', () => {
  const positions = [
    { positionId: 'long', bookId: 'A', carry: 50, funding: null, notionalRub: 6e6 },
    { positionId: 'short', bookId: 'A', carry: null, funding: null, notionalRub: -4e6 },
    { positionId: 'unknown', bookId: 'A', carry: -20, funding: null, notionalRub: null },
    { positionId: 'covered', bookId: 'A', carry: 100, funding: -40, notionalRub: 1e6 },
    { positionId: 'uncovered', bookId: 'A', carry: null, funding: -15, notionalRub: 1e6 },
    { positionId: 'other', bookId: 'B', carry: null, funding: null, notionalRub: 2e6 },
  ];
  const d = { fundingStatus: 'computed', positions, fundingBookLevel: [{ book: 'A', amount: 5 }] };
  const k = 0.5;
  const rows = model(d, k).filter(r => r.book === 'A');
  const sums = C.sums(rows, true);
  assert.strictEqual(rows.find(r => r.id === 'short').notionalRub, -4e6);
  assert.strictEqual(rows.find(r => r.id === 'long').net, null);
  assert.strictEqual(sums.nFundingMissing, 2);
  assert.strictEqual(sums.nNoCarryNoFunding, 1);
  assert.strictEqual(sums.fundingMissing.length, 3);
  assert.strictEqual(sums.nFundingMissingWithNotional, 2);
  assert.strictEqual(sums.missingFundingNotional, 5e6);
  assert.strictEqual(sums.fundingNoCarry, -7.5);
  assert.strictEqual(sums.funding, -25);
  assert.strictEqual(sums.net, 40);
  assert.strictEqual(sums.netKnown, 30);
  const server = C.withServer(C.sums(rows, true), {
    carry: 130, funding: -40, fundingNoCarry: -15, fundingBookLevel: 5, fundingTotal: -50, net: 80, netKnown: 60,
    nCovered: 3, nNotCovered: 2, nCoveredNoFunding: 2, nNoCarryNoFunding: 1,
    missingFundingNotionalRub: 10e6, nFundingMissingWithNotional: 2,
  }, k);
  for (const field of ['funding', 'fundingNoCarry', 'net', 'netKnown', 'missingFundingNotional', 'nFundingMissingWithNotional'])
    assert.strictEqual(sums[field], server[field], field);
  const onlyUnknown = C.sums(rows.filter(r => r.id === 'unknown'), true);
  assert.strictEqual(onlyUnknown.missingFundingNotional, null);
  assert.strictEqual(onlyUnknown.funding, null);
  assert.strictEqual(onlyUnknown.net, null);
  assert.strictEqual(onlyUnknown.netKnown, null);
  assert.strictEqual(C.sums(rows.filter(r => r.id === 'short'), true).net, null);
});

test('посчитанный ноль позиции или строка остатков ДС делает итог доступным', () => {
  const missing = { carry: 120, covered: true, funding: null };
  for (const [known, expected] of [
    [{ carry: null, covered: false, funding: 0 }, 0],
    [{ isCash: true, funding: 0 }, 0],
    [{ isCash: true, funding: -5 }, -5],
  ]) {
    const sums = C.sums([missing, known], true);
    assert.strictEqual(sums.funding, expected);
    assert.strictEqual(sums.net, 120 + expected);
    assert.strictEqual(sums.netKnown, null);
  }
});

test('inCcy в своей валюте и пересчёт из рублей при отсутствии суммы в inCcy', () => {
  const pos = { positionId: 'fx', ccy: 'USD', carry: 240_000, funding: -160_000, notionalRub: 800_000,
    inCcy: { carry: 2468, funding: -2375 } };
  const resp = { fundingStatus: 'computed', positions: [pos] };
  const opts = { k: 1 / 80, repr: 'USD' };
  const [own] = C.rows(resp, opts);
  assert.strictEqual(own.carry, 2468); assert.strictEqual(own.funding, -2375);
  pos.inCcy.funding = null;
  const [converted] = C.rows(resp, opts);
  assert.strictEqual(converted.funding, -2000); assert.strictEqual(converted.notionalInRepr, 10_000);
});

test('слагаемые итогов колонок дают известное фондирование и кэрри', () => {
  const colTot = (rows, fn) => rows.reduce((a, r) => a + fn(r), 0);
  const d = M.forwardCarryDemo({});
  const rows = model(d);
  assert.ok(C.sums(rows, true).fundingMissing.length > 0);
  near(colTot(rows, C.colSum.funding), d.totals.fundingTotal, 'фондирование');
  near(colTot(rows, C.colSum.net), d.totals.net, 'нетто');
});
