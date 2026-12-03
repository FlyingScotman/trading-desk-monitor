/*
 * window.MOCK из настоящего прогона: window.CONCEPTS_RUN (/concepts-run.js, api/concepts_run.py) и window.DESK_EXTRAS
 * (/concepts-data.js, api/concepts.py). Та же форма, что у демо-набора lib/mock.js, поэтому страницы концептов
 * работают на ней без изменений. Чего в данных нет — честный null (страницы показывают «—»), а не выдуманное число;
 * что именно отсутствует, перечислено в MOCK.notes и видно в шапке (kit.js).
 *
 * Соответствия (держать в согласии с api/concepts.py):
 *  - кривые: RUB RUONIA, RUB KEY — как в прогоне; RUB OFZ страниц — по виду риска ОФЗ (M.ofzView, переключатель в шапке, #32):
 *    «RUONIA + базис» (по умолчанию) — базис ОФЗ − RUONIA (КБД минус RUONIA, б.п.), риск прогона на «RUB OFZ» (КБД) добавлен
 *    к RUONIA, а риск базиса — в прогоне 0.2.6+ par-DV01 ОФЗ на КБД (extra.ofz_basis01, бакеты — risk["RUB OFZ"]), в прогоне
 *    до 0.2.6 — ofzSpr01 (спред ОФЗ к RUONIA) по бакетам срока (extra.spread_buckets); «КБД» — та же кривая КБД как кривая
 *    ставок: её риск — базис, RUONIA — без него. С 0.2.7 (#213, extra.ofz_ruonia01 у строки) риск RUONIA и риск базиса ОФЗ —
 *    два разных риска ядра: строка прогона хранит их в координатах сценариев (risk["RUB OFZ"] — базис, risk["RUB RUONIA"] —
 *    RUONIA минус базис), поэтому в «RUONIA + базис» RUONIA = сумма обеих кривых строки (её риск RUONIA), а в «КБД» у ОФЗ
 *    RUONIA нет совсем (вычитается весь её риск RUONIA, p.ofzRuo01). В прогоне 0.2.6 RUONIA ОФЗ = её базис (приближение). p.ofzSpr01 — собственный спред ОФЗ к КБД (0.2.6+; null — прогон до 0.2.6); основные кривые USD/EUR/CNY — USD FX / EUR FX / CNY RUSFAR (точки — если прогон их публикует,
 *    иначе только риск); прочие кривые риска — своими строками со своей валютой (CNY implied, прокси, CHF…);
 *  - FX-дельта — по валютам (p.fxDeltaBy = fx_delta {ccy}); p.fxDelta — только в валюте позиции; ноги FX-сделки —
 *    p.legs (extra.legs); DV01 и ОВП по валюте — «по ногам» (lib/instr.js: INSTR.dv01In / INSTR.fxIn);
 *  - тип: GOV PD/PK/IN/SOVFX (Минфин: в рублях ОФЗ, в валюте — «Минфин валютные», по эмитенту — R39), SUB FIX/FLT, CORP FIX/FLT, DER OTC/FX, MM REPO (#361), OTH (api/concepts.kind_of); тип инструмента
 *    таблицы «валюта × тип» (ОФЗ-ПД, свопы, фьючерсы… по группе продукта отчёта) — lib/instr.js (api/concepts.instr_kind)
 *    из instrType, assetClass, segment, productGroup (x_product_group отчёта: M.productGroup) и fxDeltaBy позиции;
 *  - срок — до оферты или колла, по которым считается доходность, иначе до погашения;
 *  - у флоатера доходности нет (ytm = null), спред — дисконт-маржа ядра (extra.dm_bp: спред к кривой проекции; в
 *    прогоне до ядра 0.33 — Z-спред); G-спред — ядра (extra.g_spread_bp, определение MOEX), иначе MOEX;
 *  - у рублёвой фикс-бумаги два Z-спреда: p.zKbd (zKbdBp) и p.zRuonia (zRuoniaBp), к какой бы кривой она ни дисконтировалась
 *    (TDM#762); «Спред» (p.zspread) рублёвой фикс-бумаги — Z к RUONIA OIS (TDM#801; нет его — спред к кривой дисконтирования,
 *    p.spreadCurve: КБД у ОФЗ-ПД/АД/ИН и в день без RUONIA OIS), p.spreadLabel подписывает кривую («к RUONIA» / «к КБД» / «DM»); у флоатера Z — прежний Z (spreadBp), он к кривой дисконтирования: в день на КБД это
 *    p.zKbd, иначе p.zRuonia (второе поле пусто, TDM#786);
 *  - CS01 и базис по бакетам срока — ядра (extra.spread_buckets: CS по бакетам пропорционально ставочному риску
 *    дисконтирования); в прогоне до ядра 0.33 — по двум соседним бакетам срока;
 *  - PnL: кэрри = carry + rolldown (купонный доход и roll-down, без фондирования: #168), фондирование = funding (свой
 *    фактор, B1), ставки = rates + convexity, FX = fx, сделки = newTrades, прочее = other + reported; итог = explained
 *    (сумма факторов). p.carryDay / p.fundingDay — то же за день; p.funding (= p.pnl.funding) — фондирование позиции за
 *    период (null — не посчитано: не настроено или проблема), p.fundRate — ставка фондирования на конец периода, %
 *    (extra.funding.lines rate_pct, по телу строк в рублях), p.fundingInfo — extra.funding (состояние, строки, причина);
 *    M.funding — фондирование прогона (D.fundingStatus: состояние, итоги по книгам и юрлицам, проблемы).
 *  - ОВП (TDM#416): M.ocp — публикуемая ОВП прогона (D.OCP: по валютам и по книгам, источник каждой цифры — отчёт ОВП
 *    банка + слагаемые вне отчёта или из позиций, чего не хватает — gaps); null — у прогона её нет (шапка и C06 пишут «ОВП нет»;
 *    сумма FX-дельт позиций ею не подменяется). FX-дельта позиций (p.fxDeltaBy) и PnL FX от неё не зависят.
 *  - свопы и РЕПО, оценённые ядром (#201): p.ratesCore — сделки (extra.swaps / extra.repos), фиксинги (extra.index_fixings),
 *    сверка с отчётом (reported_pv_rub / pv_diff_rub), provisional — quality 'assumed'; null — нет. M.indexFixings — фиксинги
 *    прогона по индексу; M.derivParallel() — /api/v1/runs/{id}/derivatives (ядро и отчёт по позициям), заполняет M.loadDeriv():
 *    state 'loading' — ответа ещё нет, 'computed' / 'not_computed', 'unavailable' (status — код HTTP) — сервер не ответил;
 *    null — у прогона нет номера.
 * Сеть (TDM#629): данные сверх прогона грузятся только асинхронно (fetch), по одному запросу на адрес в пределах
 * страницы (общий кэш обещаний), и страница не ждёт их главным потоком. Читалки M.posHistory / M.marketHistory /
 * M.marketCal / M.derivParallel остаются синхронными, но отдают то, что уже пришло (до этого — запасной вид без данных:
 * история из прогона, null, «загрузка»); чтобы данные пришли, страница просит их загрузчиками, которые возвращают
 * обещание: M.loadHistory(ids, from), M.loadDeep(id), M.loadMarket(), M.loadCal(), M.loadDeriv() (KIT.whenData(...)
 * ждёт их, рисуя каркас и «загрузку»). Сбой запроса — не молчание: M.netErrors и событие concepts-data (kit.js
 * показывает полосу с «Повторить»); «данных нет» (404) — не сбой.
 * История позиции (M.posHistory): цены рынка, номинал, DV01, CS01, базис, MV и DV01 по кривым каждого прогона
 * (M.histSource = 'runs': история риска — настоящая, не «номинал × сегодняшние чувствительности»); M.loadHistory(ids, from)
 * просит только нужные бумаги и период (ids — список, null — все; from — дата, null — год до даты прогона, как
 * у сервера по умолчанию; граница, с которой ряд загружен, запоминается датой).
 * Короткое имя бумаги (TDM#776): p.shortName = своё по ISIN (p.shortOwn, GET /api/v1/instruments/short-names, M.shortNameApi.put /
 * .history) ?? биржевое (p.exchShort, extra.short_name прогона); отдельно от алиаса; колонка «Кор. имя» (K.posCols.short), строка
 * «Короткое имя» в карточке (kit.js, K.shortRow), поиск находит и по нему.
 * Имена бумаг (батч 1, п. 3, R33): алиас по ISIN — GET /api/v1/instruments/aliases (запрос уходит в начале real.js, ответ
 * подставляется по приходу: p.name = алиас ?? биржевое имя (p.exchName), p.alias — алиас или null, поиск — по обоим (p.searchBase
 * + алиас); таблицы меняет на месте K.patchNames, страницы подписываются на 'alias' через K.onAlias; событие 'filter' по приходу
 * алиасов не рассылается). Алиас не входит в строки прогона: тот же алиас — и у
 * старых прогонов. Изменение — M.aliasApi.put (PUT /api/v1/instruments/alias: вход включён — трейдер и администратор с любого
 * компьютера, «просмотр» — только чтение; вход выключен — только компьютер сервера (M.nameRights, TDM#777); иначе 403 и
 * карточка — только чтение), история — M.aliasApi.history; карточка (kit.js, K.aliasEdit) подставляет новое имя во все
 * позиции бумаги.
 * Календарь рынка (M.marketCal) — тоже по запросу, /api/v1/calendar/market: агрегаты по дням, типам и валютам из
 * статики хаба; строки за ячейкой — M.marketCal.flows({...}) тем же запросом с фильтром (обещание).
 * M.loadDeep(id) — вся история бумаги (с 2024-01-03 через API истории хаба: карточка), с Z-спредом MOEX (zspr),
 * дисконт-маржой флоатера по прогонам (dm) и ICPI / IR / BEI линкера, когда они есть.
 * История рынка (M.marketHistory()) — по запросу, один раз: /api/v1/history/market (изменения выпусков
 * за 1Д/1Н/1М/3М/с начала года, индексы и фиксинги, курсы ЦБ, кривые RUONIA OIS / КС-свопов / КБД по датам);
 * null, если её нет. Страницы, которым она не нужна, её не грузят.
 */
(function () {
  'use strict';
  const D = window.CONCEPTS_RUN, X = window.DESK_EXTRAS || {};
  if (!D && window.CONCEPTS_RUN_EMPTY) {  // прогона нет (сервер ставит CONCEPTS_RUN_EMPTY = {reason, message}): пустое состояние, не демо (#319)
    window.CONCEPTS_SOURCE = 'empty';
    // страницам, которым прогон не нужен (<html data-run="optional">: C14 «Статус дня», C15 «Остатки» — свои запросы к
    // серверу), — демо-набор только как форма window.MOCK для kit.js; цифр демо в их шапке нет (kit.js, источник 'empty')
    if (document.documentElement.getAttribute('data-run') === 'optional') document.write('<script src="lib/mock.js"><\/script>');
    else noRun(window.CONCEPTS_RUN_EMPTY);
    return;
  }
  if (!D) { loadFailed(); return; }
  window.CONCEPTS_SOURCE = 'real';
  const M = window.MOCK = {};

  // ---------- даты и мелочи (как в mock.js) ----------
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const parse = s => new Date(s + 'T00:00:00');
  const D0 = parse(D.asOf);
  const yearsTo = s => s ? (parse(s) - D0) / (365.25 * 864e5) : null;
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const addMonths = (s, n) => { const d = parse(s); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(day, last)); return iso(d); };
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(s) { let x = hash(String(s)) || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
  const round = (v, d) => v == null ? null : Math.round(v * Math.pow(10, d)) / Math.pow(10, d);
  const num = v => (v == null || !isFinite(v)) ? null : +v;
  M.util = { iso, parse, yearsTo, addDays, addMonths, rng, hash, round };
  M.source = 'real';
  M.asOf = D.asOf;
  M.prevDate = D.prevDate;
  const src = D.source || {};
  M.run = { id: src.runId, runType: src.runType, slice: src.slice, cutType: src.cutType, publishedAt: src.publishedAt, pnlBasis: src.pnlBasis, marketDate: src.marketDate || null, marketCutType: src.marketCutType || null };
  M.cut = { type: src.cutType || 'eod_final', time: src.cutTs ? src.cutTs.slice(11, 16) : '', ts: src.cutTs || null, label: src.slice || src.cutType || '' };
  M.notes = (X.notes || []).slice();
  // вид риска ОФЗ (#32): 'basis' — «RUONIA + базис» (по умолчанию), 'kbd' — ОФЗ на кривой КБД (kit.js: K.setOfzView)
  M.ofzView = 'basis';
  try { if (localStorage.getItem('concepts-ofz-view') === 'kbd') M.ofzView = 'kbd'; } catch (e) { }
  M.ofzScheme = (D.source || {}).ofzScheme || null;  // 'kbd_par': ОФЗ на КБД в par-бакетах (0.2.6); null — прогон до 0.2.6
  // единица бакетов по кривым прогона (#171; orchestrator.EodContext.curve_units): kit.js K.curveTip; null — прогон до неё
  M.curveUnits = (D.source || {}).curveUnits || null;
  if (M.ofzView === 'kbd' && !M.ofzScheme) M.notes.push('прогон до 0.2.6: ОФЗ в нём на RUONIA, вид «КБД» приближённый (риск КБД = базис ОФЗ к RUONIA)');
  // 'ruonia_basis' (0.2.7, #213): риск RUONIA и базис ОФЗ посчитаны ядром порознь; 'kbd_par' (0.2.6) — RUONIA ОФЗ = её базис
  if (M.ofzView === 'basis' && M.ofzScheme === 'kbd_par') M.notes.push('прогон 0.2.6: риск ОФЗ к RUONIA в нём — тот же риск, что базис (приближение); с 0.2.7 они посчитаны порознь');
  const runQ = 'run_id=' + encodeURIComponent((D.source || {}).runId || '');

  // ---------- сеть (TDM#629): только асинхронно, один запрос на адрес ----------
  // getJson(path) → обещание { status, body, error }, никогда не отклоняется. Один адрес — один запрос на страницу
  // (обещание в NET, пока ответ — сбой, кроме «данных нет» 404: сбой следующий вызов спросит снова). Событие
  // concepts-data на document: { name } — данные пришли (kit.js: алиасы → перерисовка), { name, error } — сбой (kit.js
  // показывает полосу с «Повторить»); сбои копятся в M.netErrors.
  const NET = {};
  M.netErrors = [];
  const emit = detail => { try { document.dispatchEvent(new CustomEvent('concepts-data', { detail })); } catch (e) { } };
  // Страница держит номер прогона, с которым открыта (runQ), и дочитывает остальное по нему. Прогон, который заменил более
  // новый (внутридневной срез, пересчёт) и удалил сервер, отвечает 404 с details.reason 'run_not_found' (TDM#675): это не
  // «нет данных» и не «нет позиции», а «страница устарела». Тот же 404 у старого сервера (без details) остаётся как был.
  const RUN_GONE = 'Расчёт, который показывает страница, заменён новым — обновите страницу';
  M.RUN_GONE = RUN_GONE;
  const isRunGone = M.isRunGone = j => !!(j && j.details && j.details.reason === 'run_not_found');
  const notFoundBody = r => { try { return Promise.resolve(r.json()).then(j => j, () => null); } catch (e) { return Promise.resolve(null); } };
  function getJson(path) {
    if (NET[path]) return NET[path];
    const bad = (status, error, gone) => ({ status, body: null, error, gone: !!gone });
    const base = typeof fetch !== 'function' ? Promise.resolve(bad(0, 'нет fetch'))
      : fetch(path).then(r => {
        if (r.status === 404) return notFoundBody(r).then(j => isRunGone(j) ? bad(404, RUN_GONE, true) : { status: 404, body: null });
        if (r.status !== 200) return bad(r.status, 'ошибка сервера ' + r.status + (r.statusText ? ' ' + r.statusText : ''));
        return r.json().then(body => ({ status: 200, body }), e => bad(200, 'ответ не разобран' + (e && e.message ? ': ' + e.message : '')));
      }, e => bad(0, 'нет связи с сервером' + (e && e.message ? ': ' + e.message : '')));
    // сбой забывается после того, как обещание уже лежит в NET (иначе в ветке без fetch оно оставалось бы там навсегда)
    // ответ пришёл: поколение данных (M.dataGen) растёт — память ячеек таблиц (kit.js K.dataGen) считает всё, что получено раньше, устаревшим
    const p = base.then(x => { if (x.status === 200) M.dataGen = (M.dataGen || 0) + 1; if (x.error && NET[path] === p) delete NET[path]; return x; });
    return (NET[path] = p);
  }
  // сбой запроса — не молчание: в M.netErrors (по одному на «что») и событием
  function failed(what, r) {
    if (!r || !r.error) return;
    const text = r.gone ? RUN_GONE : what + ': ' + r.error;  // прогон заменён: одна и та же строка для всех запросов страницы
    if (!M.netErrors.some(x => x.what === what)) M.netErrors.push({ what, text, status: r.status });
    emit({ name: what, error: text, status: r.status, gone: !!r.gone });
  }
  let riskRequest;
  M.loadRisk = function () {
    if (M.run.id == null) return Promise.resolve(null);
    if (!riskRequest) riskRequest = getJson('../api/v1/runs/' + encodeURIComponent(M.run.id) + '/risk').then(r => {
      if (r.error) {
        if (r.status !== 404) riskRequest = undefined;
        failed('риск прогона', r);
      }
      const j = r.body;
      if (!j || String(j.run_id) !== String(M.run.id) || !Array.isArray(j.factors) || !Array.isArray(j.positions)) return null;
      if (!Array.isArray(j.buckets) || j.buckets.length !== M.buckets.length || !M.buckets.every((b, i) => b === j.buckets[i])) {
        failed('риск прогона', { status: r.status, error: 'бакеты риска не совпадают с бакетами прогона' });
        return null;
      }
      return j;
    });
    return riskRequest;
  };
  (D.riskNotes || []).forEach(n => M.notes.push(n.text + (n.detail ? ' (' + n.detail + ')' : '')));
  if (!D.pnlAvailable && D.pnlReasonText) M.notes.push('PnL: ' + D.pnlReasonText);
  if (!window.DESK_EXTRAS) M.notes.push((window.CONCEPTS_LOAD_ERROR || {}).data ? '/concepts-data.js не загрузился (ошибка сервера или нет связи): история, потоки и рынок пусты' : 'нет данных /concepts-data.js: история, потоки и рынок пусты');
  // фондирование прогона (B1, D.fundingStatus): не настроено / не посчитано — заметка в шапке, не 0
  const FS = D.fundingStatus || { state: 'not_computed', text: 'прогон без расчёта фондирования' };
  M.funding = { state: FS.state, text: FS.text, period: FS.period || null, total: num(FS.total), inPositions: num(FS.inPositions),
    bookLevel: num(FS.bookLevel), byBook: FS.byBook || {}, byEntity: FS.byEntity || {}, problems: FS.problems || [], provisional: FS.provisional || [], defaultRate: FS.defaultRate || null };
  if (FS.state !== 'computed') M.notes.push('Фондирование: ' + (FS.text || FS.state));
  else if (M.funding.problems.length) M.notes.push('Фондирование: проблем ' + M.funding.problems.length + ' (кокпит, вкладка PnL)');
  // публикуемая ОВП прогона (TDM#416, D.OCP, api/concepts_run.ocp_status): отчёт ОВП банка + слагаемые вне отчёта, по
  // книгам без отчёта — из позиций. Шапка (K.fxMini), плитка C06 «ОВП и курсы» и C16 берут её; null — прогон без неё
  // (до v2 блока ОВП, ошибка расчёта): страницы пишут «ОВП нет», сумма FX-дельт позиций ею не подменяется (TDM#566).
  // Чего ей не хватает — заметка в шапке.
  const OC = D.OCP;
  M.ocp = OC && Array.isArray(OC.byBook) ? {
    asOf: OC.asOf || null, state: OC.state, text: OC.text || '', basis: OC.basis,
    // TDM#567: почему ОВП прогона не по текущей методике (сервер, api/ocp_line.method_note); null — по текущей
    methodNote: OC.methodNote || null,
    byCcy: Object.fromEntries(Object.entries(OC.byCcy || {}).map(([c, x]) => [c, { total: num(x.total), rate: num(x.rate), totalRub: num(x.totalRub), bySource: x.bySource || {} }])),
    byBook: OC.byBook.map(x => Object.assign({}, x, { amount: num(x.amount) || 0, reported: num(x.reported), books: x.books || [], components: x.components || [] })),
    notes: OC.notes || [], gaps: OC.gaps || [], sourceNames: OC.sourceNames || {}, componentNames: OC.componentNames || {},
    // книги ОВП без позиций в прогоне (TDM#556): справочник (юрлицо, деск, тип) для K.ocpBook
    books: OC.books && typeof OC.books === 'object' ? OC.books : {},
  } : null;
  if (M.ocp && M.ocp.gaps.length) M.notes.push('ОВП: ' + M.ocp.gaps[0].text + (M.ocp.gaps.length > 1 ? '; ещё ' + (M.ocp.gaps.length - 1) + ' (C16)' : ''));

  // ---------- валюты, курсы, индексы ----------
  const BASE_CCY = ['RUB', 'USD', 'EUR', 'CNY'];
  // валюты позиций и валюты FX-дельты (у кросса USD/CNY вторая валюта — только в fx_delta)
  const posCcy = [...new Set(D.positions.flatMap(p => [p.ccy].concat(Object.keys(p.fxDelta || {}).filter(c => num(p.fxDelta[c])))).filter(c => c && c !== 'RUB'))];
  M.ccys = BASE_CCY.filter(c => c === 'RUB' || posCcy.includes(c) || D.FX[c] != null).concat(posCcy.filter(c => !BASE_CCY.includes(c)));
  M.ccyOrder = Object.fromEntries(M.ccys.map((c, i) => [c, i]));
  M.fx = Object.assign({ RUB: 1 }, D.FX);
  // нет курса валюты (R45): предупреждение — только если в ней есть ненулевые суммы оценённых позиций; валюта одних не
  // оценённых строк (OMR у строки без MV) — в разборе «не оценены» (M.unvalued.fxMissing), строка с нулём — не повод
  const fxNeeded = c => D.positions.some(p => !p.notValued && (p.ccy === c && (num(p.notional) || num(p.mvRub) || num(p.mv)) || num((p.fxDelta || {})[c])));
  M.ccys.forEach(c => { if (M.fx[c] == null) { M.fx[c] = 1; if (fxNeeded(c)) M.notes.push('нет курса ' + c + ': суммы этой валюты не пересчитаны'); } });
  M.fxChgPct = Object.assign({ RUB: 0 }, D.FX_MOVE_PCT);
  // курс, по которому посчитан PnL FX прогона: рыночный (решение владельца 21.10, R26 — MOEX 19:00, иначе 14:00,
  // иначе закрытие CETS, иначе ЦБ; источник по валюте — D.FX_SOURCE), то есть курс шапки; курс ЦБ, действующий на
  // дату (официальный PnL), — рядом (M.fxCbr). Прогон до R26 (FX_SOURCE нет) считал PnL FX по курсу ЦБ.
  M.fxSource = Object.assign({}, D.FX_SOURCE || {});
  M.fxCbr = D.FX_CBR ? { label: 'ЦБ', rate: Object.assign({ RUB: 1 }, D.FX_CBR), chgPct: Object.assign({ RUB: 0 }, D.FX_CBR_MOVE_PCT) } : null;
  const fxLabels = [...new Set(Object.values(M.fxSource).filter(Boolean))];
  if (fxLabels.length) M.fxPnl = { label: fxLabels.join(' / '), rate: Object.assign({}, M.fx), chgPct: Object.assign({}, M.fxChgPct), source: M.fxSource };
  else if (M.fxCbr) M.fxPnl = M.fxCbr;
  M.indices = Object.assign({}, D.INDICES);
  M.buckets = D.BUCKETS.slice();
  M.pillars = D.PILLARS.slice();
  const NB = M.buckets.length;
  const zeros = () => new Array(NB).fill(0);

  // ---------- кривые ----------
  // Кривая риска прогона «USD» / «EUR» / «CNY» (риск по дюрации, точек нет: bonds.ccy_curve) — на кривой страниц
  // USD FX / EUR FX / CNY RUSFAR; если прогон публикует саму эту кривую с точками (или кривую «CNY» с точками), берём
  // её имя и точки. Любая другая кривая риска (CNY implied, прокси UST/ECB, CHF…) — своей строкой со своей валютой
  // (ccy прогона): блоки валют кокпита и лестница берут кривые по curve.ccy, не по списку.
  const CURVE_MAP = Object.assign({ 'RUB OFZ': 'RUB RUONIA', USD: 'USD FX', EUR: 'EUR FX', CNY: 'CNY RUSFAR' }, X.curveMap || {});
  const C = D.CURVES || {}, MV = D.CURVE_MOVES || {};
  const hasPts = c => !!(c && c.pts && c.pts.some(v => num(v) != null));
  // исходная кривая прогона для кривой страниц: она сама или её псевдоним из CURVE_MAP (первая с точками)
  const srcOf = id => [id].concat(Object.keys(CURVE_MAP).filter(k => CURVE_MAP[k] === id && k !== 'RUB OFZ')).find(k => hasPts(C[k])) || id;
  const pts = id => (C[id] && C[id].pts) ? C[id].pts.map(num) : new Array(NB).fill(null);
  // изменение кривой за день, б.п.; кривой нет в CURVE_MOVES (или точки) — null, а не 0 (#322, B1): «вчера» по ней не
  // строится, столбцов «изм. дня» нет. В PnL от ставок (риск × сдвиг) null даёт 0 — вклада нет, как и раньше
  const nulls = () => new Array(NB).fill(null);
  const chg = id => MV[id] ? M.buckets.map((_, k) => num(MV[id][k])) : nulls();
  M.allCurves = Object.entries(C).map(([id, c]) => ({
    id, ccy: c.ccy || id.split(' ')[0], name: c.name || id, kind: c.kind, pts: pts(id), chg: chg(id),
  }));
  const stub = (id, ccy, short) => { const s = srcOf(id), c = C[s];
    return hasPts(c) ? { id, ccy, name: c.name || id, short, kind: 'rate', pts: pts(s), chg: chg(s) }
      : { id, ccy, name: ccy + ' (кривой нет, риск по дюрации)', short, kind: 'rate', pts: nulls(), chg: nulls() }; };
  const kbd = pts('RUB OFZ'), ruo = pts('RUB RUONIA');
  // базис ОФЗ − RUONIA как рыночная кривая (уровень, б.п., и его изменение) — в любом виде риска (M.basisCurve: рынок, утро)
  const basisCurve = { id: 'RUB OFZ', ccy: 'RUB', name: 'Базис ОФЗ − RUONIA', short: 'ОФЗ-базис', kind: 'basis',
    pts: kbd.map((v, i) => v != null && ruo[i] != null ? (v - ruo[i]) * 100 : null), chg: chg('RUB OFZ').map((v, i) => v == null || chg('RUB RUONIA')[i] == null ? null : v - chg('RUB RUONIA')[i]) };
  M.basisCurve = basisCurve;
  M.ofzChg = chg('RUB OFZ');  // Δ КБД, б.п. (K.ofzChg): есть и без сдвига RUONIA
  M.curves = [
    { id: 'RUB RUONIA', ccy: 'RUB', name: (C['RUB RUONIA'] || {}).name || 'RUONIA OIS', short: 'RUONIA', kind: 'rate', pts: ruo, chg: chg('RUB RUONIA') },
    { id: 'RUB KEY', ccy: 'RUB', name: (C['RUB KEY'] || {}).name || 'Ключевая ставка (КС)', short: 'КС', kind: 'rate', pts: pts('RUB KEY'), chg: chg('RUB KEY') },
    M.ofzView === 'kbd' ? { id: 'RUB OFZ', ccy: 'RUB', name: 'ОФЗ (КБД MOEX)', short: 'КБД', kind: 'rate', pts: kbd, chg: chg('RUB OFZ') } : basisCurve,
    ...['USD', 'EUR', 'CNY'].map(ccy => stub(CURVE_MAP[ccy], ccy, ccy)),
  ];
  const curveOf = c => CURVE_MAP[c] || c;
  const isPk = p => p.group === 'GOV' && p.kind === 'PK';  // ОФЗ-ПК: флоатер на RUONIA, её базис — спред к RUONIA
  // КБД-флоатер (#467, bonds.is_kbd_floater): базис ОФЗ есть и купон плавающий (по типу купона, не по виду бумаги)
  const isKbdFloater = (d, ex) => ex.ofz_basis01 != null && d.couponType === 'float';
  // ОФЗ-ИН схемы КБД без оценки ядром (#173; зеркало publish/summary.ofz_in_proxy): ядро линкеры пока не считает (#38),
  // её DV01 на КБД — номинальный прокси по дюрации, а не базис к RUONIA. В базис не входит (p.ofzIn01 — отдельно),
  // риск ставок — где вид держит КБД: в «RUONIA + базис» — в RUONIA, в «КБД» — на кривой КБД
  const isInProxy = (p, ex) => p.group === 'GOV' && p.kind === 'IN' && ex.ofz_basis01 != null && p.quality !== 'exact';
  // кривые риска, которых страницы не знают (валюта вне USD/EUR/CNY и т. п.), — своими строками
  D.positions.forEach(p => Object.keys(p.risk || {}).forEach(c => {
    const id = curveOf(c);
    if (!M.curves.some(x => x.id === id)) {
      const ccy = (C[c] && C[c].ccy) || c.split(' ')[0];
      M.curves.push({ id, ccy, name: (C[c] && C[c].name) || id, short: id, kind: 'rate', pts: pts(c), chg: chg(c) });
      if (!M.ccys.includes(ccy)) { M.ccys.push(ccy); M.ccyOrder[ccy] = M.ccys.length - 1; if (M.fx[ccy] == null) M.fx[ccy] = 1; }
    }
  }));
  M.curve = Object.fromEntries(M.curves.map(c => [c.id, c]));
  M.riskCurveCcy = id => (C[id] || {}).ccy || (M.curve[curveOf(id)] || {}).ccy || id.split(' ')[0];
  M.ofzCurve = kbd;
  if (kbd.every(v => v == null)) M.notes.push('нет КБД в прогоне: кривая ОФЗ и базис пусты');
  function curveAt(id, t) {
    const P = M.pillars, a = id === 'OFZ' ? M.ofzCurve : (M.curve[id] || {}).pts;
    if (!a || t == null) return null;
    if (t <= P[0]) return a[0];
    for (let i = 1; i < P.length; i++) if (t <= P[i]) { if (a[i - 1] == null || a[i] == null) return null; const w = (t - P[i - 1]) / (P[i] - P[i - 1]); return a[i - 1] * (1 - w) + a[i] * w; }
    return a[a.length - 1];
  }
  M.curveAt = curveAt;
  function bucketWeights(t) {
    const P = M.pillars, w = new Array(P.length).fill(0);
    if (t == null || !isFinite(t) || t <= P[0]) { w[0] = 1; return w; }
    for (let i = 1; i < P.length; i++) if (t <= P[i]) { const a = (t - P[i - 1]) / (P[i] - P[i - 1]); w[i - 1] = 1 - a; w[i] = a; return w; }
    w[P.length - 1] = 1; return w;
  }

  // ---------- книги, юрлица, эмитенты ----------
  M.books = Object.entries(D.BOOKS || {}).map(([id, b]) => ({ id, name: b.name || id, entity: b.entity || '—', desk: b.desk || '—', type: b.bookType || '—', trader: b.trader || '—', portfolio: b.portfolio || null }));  // portfolio: HTM у книги типа HTM (api/scope_rule)
  D.positions.forEach(p => { if (p.book && !M.books.some(b => b.id === p.book)) M.books.push({ id: p.book, name: p.book, entity: p.entity || '—', desk: '—', type: '—', trader: '—' }); });
  M.book = Object.fromEntries(M.books.map(b => [b.id, b]));
  M.entities = [...new Set(M.books.map(b => b.entity))].map(e => ({ id: e, name: e }));
  const NO = v => (v == null || v === 'нет данных') ? null : v;
  const issuerNames = [...new Set(D.positions.map(p => p.issuer).filter(Boolean))];
  // короткое имя эмитента для списков и осей (в статике хаба short_name пуст): без организационно-правовой формы и
  // кавычек, не длиннее 30 знаков; полное — в name
  const LEGAL = /^(публичное|непубличное)?\s*(акционерное общество|общество с ограниченной ответственностью)\s*|\s*\((п?ао|ооо)\)|^(пао|ао|ооо|мкпао|нао)\s+|\s+(пао|ао|ооо)$/gi;
  const shortName = (n, gov) => { if (gov) return 'Минфин РФ'; let t = n.replace(LEGAL, '').replace(/[«»"]/g, '').replace(/\s+/g, ' ').trim() || n; return t.length > 30 ? t.slice(0, 29) + '…' : t; };
  M.issuers = issuerNames.map(n => { const i = (D.ISSUERS || {})[n] || {}; return { id: n, name: n, short: shortName(n, i.gov), sector: NO(i.sector) || '—', rating: NO(i.rating) || '—', ratingInfo: i.ratingInfo || null, group: i.group && i.group !== n ? i.group : null, quasi: !!i.quasi, gov: !!i.gov }; });
  M.issuer = Object.fromEntries(M.issuers.map(i => [i.id, i]));

  // ---------- классификация ----------
  M.groupLabel = { GOV: 'Гос', SUB: 'Суб', CORP: 'Корп', DER: 'Деривативы', MM: 'Денежный рынок', OTH: 'Прочее' };
  // сделка, а не бумага (деривативы и FX, РЕПО): размер — номинал, MV облигаций и потоки бумаг её не считают (#361)
  M.deal = p => p.group === 'DER' || p.group === 'MM';
  // корзина сделки в группировках «эмитент» (ревью #371): деривативы — «Деривативы», РЕПО — своя группа MM, не контрагент
  M.dealName = p => p.group === 'MM' ? 'Денежный рынок и фондирование' : 'Деривативы';
  M.kindLabel = { PD: 'ОФЗ-ПД (фикс)', PK: 'ОФЗ-ПК (флоатер)', IN: 'ОФЗ-ИН (линкер)', SOVFX: 'Минфин валютные', FIX: 'Фикс', FLT: 'Флоатер', OTC: 'OTC (по отчёту)', FX: 'Валюта / FX', OTH: 'Прочее', IRS: 'IRS / OIS', KSW: 'Своп на КС', BAS: 'Базис КС/RUONIA', FXF: 'FX форвард', XCCY: 'XCCY', REPO: 'РЕПО' };
  M.kindShort = { PD: 'ПД', PK: 'ПК', IN: 'ИН', SOVFX: 'Минфин вал.', FIX: 'Фикс', FLT: 'Флоат', OTC: 'OTC', FX: 'FX', OTH: 'Пр', IRS: 'IRS', KSW: 'КС-своп', BAS: 'Базис', FXF: 'FX fwd', XCCY: 'XCCY', REPO: 'РЕПО' };
  M.typeRows = [
    { id: 'GOV.PD', group: 'GOV', kind: 'PD', label: 'ОФЗ-ПД' }, { id: 'GOV.PK', group: 'GOV', kind: 'PK', label: 'ОФЗ-ПК (флоатеры)' },
    { id: 'GOV.IN', group: 'GOV', kind: 'IN', label: 'ОФЗ-ИН' }, { id: 'GOV.SOVFX', group: 'GOV', kind: 'SOVFX', label: 'Минфин валютные (евробонды, замещающие)' },
    { id: 'SUB.FIX', group: 'SUB', kind: 'FIX', label: 'Суб. фикс' }, { id: 'SUB.FLT', group: 'SUB', kind: 'FLT', label: 'Суб. флоатеры' },
    { id: 'CORP.FIX', group: 'CORP', kind: 'FIX', label: 'Корп. фикс' }, { id: 'CORP.FLT', group: 'CORP', kind: 'FLT', label: 'Корп. флоатеры' },
    { id: 'DER.IRS', group: 'DER', kind: 'IRS', label: 'IRS / OIS' }, { id: 'DER.XCCY', group: 'DER', kind: 'XCCY', label: 'XCCY' },
    { id: 'DER.OTC', group: 'DER', kind: 'OTC', label: 'OTC-деривативы (по отчёту)' }, { id: 'DER.FX', group: 'DER', kind: 'FX', label: 'Валюта / FX' },
    { id: 'MM.REPO', group: 'MM', kind: 'REPO', label: 'РЕПО' }, { id: 'OTH.OTH', group: 'OTH', kind: 'OTH', label: 'Прочее' },
  ];
  const GOV = { 'ОФЗ-ПД': 'PD', 'ОФЗ-АД': 'PD', 'ОФЗ-ПК': 'PK', 'ОФЗ-ИН': 'IN' };
  // бумаги Минфина России (R39, api/concepts.is_minfin): по эмитенту, не по списку ISIN — флаг эмитента в справочнике
  // прогона (gov: is_sovereign хаба, ИНН 7710168360) или класс хаба, выведенный из того же ИНН (ОФЗ: сегмент «Гос»,
  // ОФЗ-*; валютные бумаги Минфина: sovereign_fx); иностранный суверен (foreign_sovereign) — не Минфин
  const MINFIN_CLASSES = { sovereign_fx: 1 }, NOT_MINFIN = { foreign_sovereign: 1 };
  M.isMinfinPos = p => !NOT_MINFIN[p.assetClass] && (p.segment === 'Гос' || !!GOV[p.assetClass] || !!MINFIN_CLASSES[p.assetClass]
    || !!(p.issuer && ((D.ISSUERS || {})[p.issuer] || {}).gov));
  // группа продукта отчёта (api/concepts.product_group): поля x_* строки отчёта лежат в extra.reported.x (так их хранит
  // прогон и у оценённой, и у не оценённой позиции); плоское extra.reported.x_product_group — тоже принимается
  M.productGroup = rep => !rep || typeof rep !== 'object' ? null : rep.x_product_group || (rep.x && typeof rep.x === 'object' ? rep.x.x_product_group : null) || null;
  // свопы старого tdm (instrType IRS / XCCY / CDS) — деривативы, как в api/concepts (LEGACY_KIND → группа DER), не «Прочее» (#336)
  const LEGACY_DER = { IRS: 'IRS', XCCY: 'XCCY', CDS: 'OTC' };
  // РЕПО — денежный рынок и фондирование (MM), не дериватив (решение владельца, #361; summary.MONEY_MARKET): OTC-строка
  // с группой продукта repo и не оценённое РЕПО (строка отчёта, instrType нет)
  const MONEY_MARKET = { repo: 'REPO' };
  function kindOf(p) {  // api/concepts.kind_of
    const mm = (p.instrType === 'OTC' || (!p.instrType && p.segment)) && MONEY_MARKET[M.productGroup((p.extra || {}).reported)];
    if (mm) return ['MM', mm];
    if (p.instrType === 'FX') return ['DER', 'FX'];
    if (p.instrType === 'OTC') return ['DER', 'OTC'];
    if (LEGACY_DER[p.instrType]) return ['DER', LEGACY_DER[p.instrType]];
    if (p.instrType && p.instrType !== 'BOND') return ['OTH', 'OTH'];
    if (!p.instrType && p.segment === 'Деривативы') return ['DER', 'OTC'];
    if (!p.instrType && (p.segment === 'FX')) return ['DER', 'FX'];
    if (!p.instrType && p.segment === 'Прочее') return ['OTH', 'OTH'];
    const flt = p.couponType === 'float' ? 'FLT' : 'FIX';
    if (M.isMinfinPos(p)) return (p.ccy || 'RUB') !== 'RUB' ? ['GOV', 'SOVFX'] : ['GOV', GOV[p.assetClass] || 'PD'];
    if (p.segment === 'Суб') return ['SUB', flt];
    return ['CORP', flt];
  }

  // ---------- имена бумаг: алиасы по ISIN (R33) ----------
  const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i;
  // Кто может менять имена бумаг (TDM#777; сервер — backend/src/desk/api/auth.py, alias_guard): вход включён — трейдер и
  // администратор с любого компьютера, роль «просмотр» — только чтение; вход выключен — только компьютер сервера. Режим и роль
  // приходят из GET /api/v1/auth/state: его уже спрашивает desk-auth.js (K.top, kit.js), и kit.js отдаёт ответ сюда
  // (M.nameRights.setAuth) — второго запроса нет. Ответа ещё нет или он не пришёл — по адресу страницы, как раньше.
  // Ответ 403 сервера всё равно переводит в только чтение (kit.js). Права общие для алиаса и короткого имени.
  const REASON_LOCAL = 'вход выключен — переименовать можно только на компьютере, где работает сервер деска (адрес 127.0.0.1)';
  const REASON_VIEWER = 'роль «просмотр» не меняет имена бумаг: нужна роль «трейдер» или «администратор»';
  const REASON_DENIED = 'сервер отказал в правке: роль или режим входа изменились — обновите страницу';
  // Пока ответ входа не пришёл (или не пришёл вовсе), на не-loopback адресе нельзя утверждать, что вход выключен: причина нейтральная
  const REASON_PENDING = 'права на правку уточняются — обновите страницу, если не исчезнет';
  const rights = { editable: LOOPBACK.test(location.hostname || ''), reason: LOOPBACK.test(location.hostname || '') ? REASON_DENIED : REASON_PENDING, known: false };
  // отказ сервера (403) до ответа входа: причина — сам отказ, а не «уточняются»; после ответа входа причина уже своя
  // и пока ответа входа нет, последующий setAuth не поднимает право обратно: отказ сервера весомее адреса страницы
  let denied = false;
  const deny = () => { rights.editable = false; if (!rights.known) { denied = true; rights.reason = REASON_DENIED; } };
  M.nameRights = {
    get editable() { return rights.editable; }, set editable(v) { if (v) rights.editable = true; else deny(); },
    get readOnlyReason() { return rights.reason; }, get authKnown() { return rights.known; },  // known: ответ входа применён
    setAuth(st) {
      if (!st || typeof st.enabled !== 'boolean') return rights.editable;  // нет ответа: остаётся по адресу страницы
      if (!st.enabled) { rights.editable = typeof st.loopback === 'boolean' ? st.loopback : LOOPBACK.test(location.hostname || ''); rights.reason = REASON_LOCAL; }
      else if (!st.user) return rights.editable;  // вход включён, пользователя нет: страницу уведёт на вход desk-auth.js
      else if (st.user.role === 'viewer') { rights.editable = false; rights.reason = REASON_VIEWER; }
      else { rights.editable = true; rights.reason = REASON_DENIED; }
      rights.known = true;
      if (denied) rights.editable = false;  // 403 пришёл раньше ответа входа: роль и режим уточнены, но право не возвращается
      return rights.editable;
    },
  };
  // запрос уходит сразу, пока сервер ждёт нас, а подставляются алиасы по приходу (после сборки позиций ниже)
  M.aliases = {};
  const aliasEdits = new Set();
  M.noteAliasEdit = isin => aliasEdits.add(isin);
  const aliasReq = getJson('../api/v1/instruments/aliases');
  async function aliasCall(method, path, body) {
    try {
      const r = await fetch(path, method === 'PUT' ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
      let j = null; try { j = await r.json(); } catch (e) { }
      return { status: r.status, body: j };
    } catch (e) { return { status: 0, body: { message: 'нет связи с сервером' } }; }
  }
  M.aliasApi = Object.defineProperties({
    put: (isin, alias) => aliasCall('PUT', '../api/v1/instruments/alias', { isin, alias }),
    history: isin => aliasCall('GET', '../api/v1/instruments/aliases/' + encodeURIComponent(isin) + '/history')
      .then(r => r.status === 200 && r.body ? r.body.revisions : null),
  }, {
    editable: { get: () => rights.editable, set: v => { if (v) rights.editable = true; else deny(); }, enumerable: true },
    readOnlyReason: { get: () => rights.reason, enumerable: true },
  });
  // Короткое имя бумаги (TDM#776): своё по ISIN (GET /api/v1/instruments/short-names, PUT .../short-name, история) — отдельно от
  // алиаса (полного имени); без своего — биржевое (extra.short_name прогона, MOEX SHORTNAME). Права правки — те же (M.nameRights)
  M.shortNames = {};
  const shortReq = getJson('../api/v1/instruments/short-names');
  M.shortNameApi = Object.defineProperties({
    put: (isin, name) => aliasCall('PUT', '../api/v1/instruments/short-name', { isin, short_name: name }),
    history: isin => aliasCall('GET', '../api/v1/instruments/short-names/' + encodeURIComponent(isin) + '/history')
      .then(r => r.status === 200 && r.body ? r.body.revisions : null),
  }, {
    editable: { get: () => rights.editable, set: v => { if (v) rights.editable = true; else deny(); }, enumerable: true },
    readOnlyReason: { get: () => rights.reason, enumerable: true },
  });
  // перед searchBase в поиске — свои имена бумаги (алиас и короткое), в нижнем регистре; как K.setAlias и K.setShort (kit.js)
  M.searchPrefix = p => (p.alias ? p.alias.toLowerCase() + ' ' : '') + (p.shortOwn ? p.shortOwn.toLowerCase() + ' ' : '');

  // ---------- позиции ----------
  const FREQ = { 12: 'M', 4: 'Q', 2: 'S', 1: 'A' };
  const IDX = { KEY_RATE: 'КС', 'КС': 'КС', RUONIA: 'RUONIA' };
  const pct = v => { const t = String(+(+v).toFixed(3)); const d = (t.split('.')[1] || '').length; return (+v).toFixed(Math.max(2, d)); };
  const XP = X.positions || {};
  const camel = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));
  const accrualDays = M.accrualDays = D.accrualDays || 1;
  // ставка фондирования позиции, % (#168): rate_pct строк extra.funding (publish/funding_run.py: ставка последнего дня),
  // на конец периода, средняя с весом модуля тела строки в рублях (body_ccy × курс ЦБ прогона: строки бывают в разных
  // валютах); нет строк (не фондируется, не посчитано) — null
  const fundRateOf = x => {
    const ls = ((x && x.lines) || []).filter(l => num(l.rate_pct) != null);
    if (!ls.length) return null;
    const wt = l => Math.abs(num(l.body_ccy) || 0) * (M.fx[l.ccy] || 1), w = ls.reduce((s, l) => s + wt(l), 0);
    return w ? ls.reduce((s, l) => s + num(l.rate_pct) * wt(l), 0) / w : ls.reduce((s, l) => s + num(l.rate_pct), 0) / ls.length;
  };
  // свопы и РЕПО, оценённые ядром (#201; backend valuation/derivatives.py, tdm_run.direct_row): extra.swaps / extra.repos —
  // условия и цифры ядра по каждой сделке (RUB), extra.index_fixings — какая история фиксингов прочитана (последний
  // фиксинг, объявленные неопубликованные дни, пропуски внутри истории), extra.reported_pv_rub / pv_diff_rub — сверка с
  // отчётом, extra.quality 'assumed' — условия предварительные (extra.assumptions). Прогон без этих полей — null
  const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const strs = a => Array.isArray(a) ? a.filter(x => x != null).map(String) : [];
  const fixingOf = (id, x) => ({ id, latest: x.latest || null, latestRate: num(x.latest_rate_pct), first: x.first || null, knownAt: x.known_at || null,
    snapshotId: x.snapshot_id || null, unpublished: strs(x.unpublished_business_days), maxUnpublished: num(x.max_unpublished_business_days),
    missing: strs(x.missing_business_days) });
  function tradeOf(kind, s) {
    const pv = num(s.pv_rub), rep = num(s.reported_pv_rub), repo = kind === 'repo';
    return { kind, tradeId: s.trade_id == null ? null : String(s.trade_id), product: repo ? 'repo' : (s.product || null), index: s.index || null,
      side: s.side || null, notional: repo ? num(s.start_amount_rub) : num(s.notional_rub), fixedRate: num(s.fixed_rate_pct), spreadBp: num(s.spread_bp != null ? s.spread_bp : s.foreign_spread_bp), foreignIndex: s.foreign_index || null,
      parRate: repo ? null : num(s.par_rate_pct), start: s.start_date || null, end: (repo ? s.end_date : s.maturity_date) || null,
      pv, reportedPv: rep, diff: pv != null && rep != null ? pv - rep : null, convention: s.convention || null, security: s.security || null,
      discountCurve: s.discount_curve || null, projectionCurve: s.projection_curve || null, fixingId: s.fixing_id || null,
      endAmount: repo ? num(s.end_amount_rub) : null };
  }
  function ratesCoreOf(ex, d) {
    const sw = (Array.isArray(ex.swaps) ? ex.swaps : []).filter(isObj), rp = (Array.isArray(ex.repos) ? ex.repos : []).filter(isObj);
    if (!sw.length && !rp.length) return null;
    const fixings = {};
    if (isObj(ex.index_fixings)) Object.entries(ex.index_fixings).forEach(([id, x]) => { if (isObj(x)) fixings[id] = fixingOf(id, x); });
    const core = isObj(ex.core) ? ex.core : {};
    return { trades: sw.map(s => tradeOf('swap', s)).concat(rp.map(s => tradeOf('repo', s))), fixings, product: core.product || null,
      pv: num(d.mvRub), reportedPv: num(ex.reported_pv_rub), pvDiff: num(ex.pv_diff_rub),
      provisional: ex.quality === 'assumed', assumptions: strs(ex.assumptions) };
  }
  const positions = D.positions.map(d => {
    const [group, kind] = kindOf(d), ex = d.extra || {}, q = ex.quote || {}, xp = XP[d.id] || {};
    const isBond = group !== 'DER' && group !== 'MM' && group !== 'OTH';
    const p = {
      id: d.id, isin: d.isin || null, exchName: d.name || d.id, issuer: d.issuer || null, group, kind, ccy: d.ccy || 'RUB', book: d.book,
      maturity: d.maturity || null, notional: num(d.notional) || 0, notionalRub: num(d.notionalRub) || 0, spreadBp: num(d.spreadBp),
      notValued: !!d.notValued, cpty: d.counterparty || null, portfolio: d.portfolio || null, quality: ex.quality || null,
    };
    // имя — алиас бумаги (R33) или биржевое; d.alias — если сервер когда-нибудь пришлёт его в данных прогона
    p.alias = (p.isin && M.aliases[p.isin] && M.aliases[p.isin].alias) || d.alias || null;
    p.name = p.alias || p.exchName;
    // короткое имя (TDM#776): своё по ISIN ?? биржевое (extra.short_name прогона); у бумаги без ISIN и деривативов обычно нет
    p.exchShort = typeof ex.short_name === 'string' && ex.short_name.trim() ? ex.short_name.trim() : null;
    p.shortOwn = (p.isin && M.shortNames[p.isin] && M.shortNames[p.isin].shortName) || null;
    p.shortName = p.shortOwn || p.exchShort;
    // для типа инструмента таблицы «валюта × тип» (lib/instr.js, api/concepts.instr_kind): поля факта и группа продукта отчёта
    p.instrType = d.instrType || null; p.assetClass = d.assetClass || null; p.segment = d.segment || null;
    p.productGroup = M.productGroup(ex.reported);
    // код валюты в отчёте, если монитор свёл его в другой (Настройки → «Одна валюта под двумя кодами», CNH = CNY, TDM#601)
    p.ccyReported = (ex.reported && ex.reported.ccy_reported) || null;
    p.ocp = !!(d.ocpTransfer || d.assetClass === 'Перенос ОВП');
    p.offReport = !!d.offReport;  // деривативы вне отчёта позиций: оценена по условиям сделки (TDM#468)
    p.accrualOnly = !!d.accrualOnly;  // HTM по начислению: рыночного риска нет по правилу, это не пропуск
    // FX-дельта по валютам (fx_delta {ccy} прогона): у форварда, свопа и кросса валют может быть несколько — не сворачиваем
    p.fxDeltaBy = Object.fromEntries(Object.entries(d.fxDelta || {}).filter(([, v]) => num(v)).map(([c, v]) => [c, +v]));
    // ноги FX-сделки (extra.legs; провизорная форма WP-M4: leg, value_date, buy_ccy, buy_amount, sell_ccy, sell_amount,
    // contract_rate, rate_quote, fwd_rate, points, df, settlement, settlement_ccy, fixing_date, fixing_rate, payment_date)
    p.legs = Array.isArray(ex.legs) && ex.legs.length ? ex.legs.filter(l => l && typeof l === 'object').map(camel) : null;
    const b = M.book[d.book] || {};
    p.bookName = b.name || d.book; p.entity = b.entity || d.entity || '—'; p.desk = b.desk || '—';
    p.issuerName = d.issuer || d.counterparty || (M.deal({ group }) ? M.dealName({ group }) : '—');
    p.issuerFull = d.issuer || (d.counterparty ? 'Контрагент: ' + d.counterparty : p.issuerName);
    p.sector = NO(d.sector) || (M.deal({ group }) ? M.dealName({ group }) : '—'); p.rating = NO(d.rating) || '—';
    // причина неточной оценки (extra прогона): список «не оценены / оценены не ядром» (kit.js, K.posList)
    // неоценённая строка: причина словами (backend coverage.explain, TDM#589): why, todo, short, detail, fix {label, href}
    // TDM#591: стоимость из отчёта в валюте строки, пересчитанная по курсу ЦБ — пометка в карточке
    p.reportedCcy = ex.reported_ccy && typeof ex.reported_ccy === 'object' ? ex.reported_ccy.text || null : null;
    p.whyNot = d.notValued && ex.why && typeof ex.why === 'object' ? ex.why : null;
    // #616: почему у дериватива без оценки ядром нет процентного риска (нет кривой валюты, NDF без условий сделки)
    // #672: кросс-пара без условий сделки, единица номинала не подтверждена — в ОВП не включено (extra.ocp_unconfirmed)
    p.ocpUnconfirmed = ex.ocp_unconfirmed && typeof ex.ocp_unconfirmed === 'object' && ex.ocp_unconfirmed.text ? ex.ocp_unconfirmed : null;
    p.riskMissing = ex.risk_missing && typeof ex.risk_missing === 'object' && ex.risk_missing.text ? ex.risk_missing : null;
    p.estReason = p.whyNot ? p.whyNot.why + (p.whyNot.detail ? ' (' + p.whyNot.detail + ')' : '')
      : ex.reason || ex.not_exact_reason || (Array.isArray(ex.assumptions) ? ex.assumptions.join('; ') : '') || '';
    p.ratingInfo = d.ratingInfo || null; p.ratingAgency = (d.ratingInfo || {}).agency || null;  // рейтинг деска (R25)
    p.issuerGroup = d.issuerGroup && d.issuerGroup !== d.issuer ? d.issuerGroup : null;
    p.latName = ex.lat_name || null; p.issueSize = num(ex.issue_size);
    p.groupLabel = M.groupLabel[group]; p.kindLabel = M.kindLabel[kind];
    // купон
    const F = FREQ[d.couponFreq] || '';
    if (isBond) {
      const type = d.assetClass === 'ОФЗ-ИН' ? 'linker' : d.couponType === 'float' ? 'float' : d.couponType === 'fix' ? 'fix' : (d.couponType || 'unknown');
      p.cpn = { type, rate: num(d.coupon), index: IDX[d.index] || d.index || null, margin: d.margin == null ? null : Math.round(d.margin * 100), freq: F };
      p.couponFmt = type === 'fix' ? (d.coupon != null ? pct(d.coupon) + '% ' + F : '— ' + F)
        : type === 'float' ? (p.cpn.index || 'плав.') + (p.cpn.margin ? (p.cpn.margin > 0 ? '+' : '') + p.cpn.margin : '') + ' ' + F
          : type === 'linker' ? (d.coupon != null ? pct(d.coupon) + '%+CPI ' : 'CPI ') + F
            : type === 'zero' ? 'дисконт' : (d.coupon != null ? pct(d.coupon) + '% ' + F : '—');
      p.curCpn = num(d.coupon);
    } else { p.cpn = null; p.couponFmt = d.notValued ? 'не оценено' + (p.whyNot && p.whyNot.short && p.whyNot.short !== 'не оценено' ? ': ' + p.whyNot.short : '') : (p.kindLabel || ''); p.curCpn = null; p.rate = null; }
    p.couponFmt = p.couponFmt.trim();
    // событие и срок
    const yd = d.yieldDate && (!d.maturity || d.yieldDate < d.maturity) ? d.yieldDate : null;
    p.offer = ex.offer_date || yd || null;
    p.offerKind = p.offer ? (ex.offer_kind || (ex.horizon_kind === 'call' ? 'call' : 'put')) : null;
    // даты события нет (бессрочная без колла, сделка без срока) — событие { date: null, kind: null }: «без даты» и «—»
    // на всех экранах, не дата прогона и не «погашение» (B1, #342)
    p.event = p.offer ? { date: p.offer, kind: p.offerKind } : d.maturity ? { date: d.maturity, kind: 'mat' } : { date: null, kind: null };
    p.yearsToMat = d.tenorY != null ? d.tenorY : yearsTo(d.maturity);
    p.tenor = p.event.date ? Math.max(0.01, yearsTo(p.event.date)) : (p.yearsToMat != null ? p.yearsToMat : 0);
    // цены, доходности, спреды
    p.price = num(d.price); p.prevPrice = num(xp.prevPrice);
    p.priceOrigin = d.priceOrigin || null; p.priceDate = d.priceDate || null;
    p.prevPriceOrigin = xp.prevPriceOrigin || null; p.prevPriceDate = xp.prevPriceDate || null;
    p.bid = num(q.bid); p.ask = num(q.ask); p.volumeDay = num(q.value);
    const flt = p.cpn && p.cpn.type === 'float';
    p.ytm = flt ? null : num(d.ytm); p.ytmProxy = num(d.ytm);
    p.zSpreadZ = num(d.spreadBp); p.gspreadMoex = flt ? null : num(q.gspread_bp);
    p.gspread = flt ? null : (num(ex.g_spread_bp) != null ? num(ex.g_spread_bp) : p.gspreadMoex);
    p.dm = flt ? (num(ex.dm_bp) != null ? num(ex.dm_bp) : p.zSpreadZ) : null;
    p.dmSource = flt ? (num(ex.dm_bp) != null ? 'core' : 'z') : null;  // 'z': DM ядра нет (прогон до ядра 0.33) — показан Z
    p.zspread = flt ? p.dm : p.zSpreadZ;
    // кривая, к которой spreadBp (Z ядра — к кривой дисконтирования бумаги: КБД у ОФЗ-ПД/АД/ИН и в день без RUONIA OIS,
    // RUONIA OIS у остальных); у флоатера это Z-спред с купонами по прогнозу (R32), сравнимый с Z фикс-бумаг; DM — к кривой проекции
    p.spreadCurve = d.spreadCurve || null;
    // вид спреда (колонка «Спред» и «Вид спреда» в CSV, #276, TDM#762): DM ядра у флоатера, иначе Z и кривая, к которой он:
    // «к КБД» / «к RUONIA»; кривая другая или не названа (валюта, прогон без неё) — просто Z
    p.spreadLabel = p.zspread == null ? '' : flt && p.dmSource === 'core' ? 'DM' : p.spreadCurve === 'RUB OFZ' ? 'к КБД' : p.spreadCurve === 'RUB RUONIA' ? 'к RUONIA' : 'Z';
    // как назвать спред в тексте: «DM», «Z к КБД», «Z к RUONIA», «Z»
    p.spreadName = p.spreadLabel === 'DM' || p.spreadLabel === 'Z' || !p.spreadLabel ? p.spreadLabel : 'Z ' + p.spreadLabel;
    // Z-спреды фикс-бумаг к КБД и к RUONIA OIS (zKbdBp, zRuoniaBp прогона, TDM#762): у прогона до них — только основной спред к своей кривой, второй «—».
    // У флоатера один Z — прежний (spreadBp), он к кривой дисконтирования: в день на КБД (нет RUONIA OIS) это «Z к КБД», иначе «Z к RUONIA»;
    // второе поле пусто (бэкенд даёт z_kbd_bp и z_ruonia_bp флоатера None, TDM#786)
    // Прогон, где полей ещё нет (ключа нет, не null): основной спред с известной кривой — это и есть Z к ней; явный null
    // нового прогона (нет кривой, бумага не в рублях) остаётся пустым
    // Бумага не в рублях: рублёвых Z нет (её Z — к кривой её валюты, в «Спред» и в карточке), оба поля пусты — и у фикса, и у флоатера
    const rubZ = p.ccy === 'RUB';
    p.zKbd = !rubZ ? null : flt ? (p.spreadCurve === 'RUB OFZ' ? p.zSpreadZ : null) : d.zKbdBp === undefined ? (p.spreadCurve === 'RUB OFZ' ? p.zSpreadZ : null) : num(d.zKbdBp);
    p.zRuonia = !rubZ ? null : flt ? (p.spreadCurve === 'RUB OFZ' ? null : p.zSpreadZ)
      : d.zRuoniaBp === undefined ? (p.spreadCurve === 'RUB RUONIA' ? p.zSpreadZ : null) : num(d.zRuoniaBp);
    // Основной «Спред» рублёвой фикс-бумаги, ОФЗ в том числе, — Z к RUONIA OIS (TDM#801): колонка «Спред», её подпись «к RUONIA», графики и
    // сводки, где берётся p.zspread. Оценка и риск не меняются: ОФЗ-ПД/АД/ИН по-прежнему дисконтируются на КБД, p.spreadCurve — их кривая
    // дисконтирования (карточка, desk-util), а Z к КБД остаётся в своей колонке. Нет Z к RUONIA (день без кривой RUONIA OIS, прогон до
    // поля) — «Спред» прежний, к кривой дисконтирования, с её подписью. Флоатер и бумага не в рублях — как были (DM и Z своей кривой)
    if (rubZ && !flt && p.zRuonia != null) { p.zspread = p.zRuonia; p.spreadLabel = 'к RUONIA'; p.spreadName = 'Z к RUONIA'; }
    // Запасная кривая (extra.curve_proxy прогона): пометка в таблицах и карточке.
    const cp = ex.curve_proxy;
    p.curveProxy = cp && typeof cp === 'object' ? String(cp.text || 'на прокси-кривой ' + (cp.curve || 'RUB OFZ') + ': кривой RUONIA за дату нет') : null;
    p.curveProxyId = p.curveProxy ? cp.curve || 'RUB OFZ' : null;
    p.mdur = num(d.mdur); p.sprDur = num(d.sprDur);
    p.accrued = num(d.accrued) || 0;
    p.mv = num(d.mvRub); p.mvCcy = num(d.mv);
    p.indexation = null; p.fundRate = fundRateOf(ex.funding);
    // риск по кривым
    p.risk = {}; M.curves.forEach(c => p.risk[c.id] = zeros());
    Object.entries(d.risk || {}).forEach(([c, arr]) => { const id = curveOf(c); arr.forEach((v, k) => p.risk[id][k] += v || 0); });
    // базис ОФЗ (#32): в прогоне 0.2.6+ — par-DV01 ОФЗ на КБД (extra.ofz_basis01, бакеты — его риск на КБД), ofzSpr01 —
    // собственный спред бумаги к КБД; в прогоне до 0.2.6 (и у ОФЗ-ПК) ofzSpr01 — спред к RUONIA, он и есть базис
    const kbdScheme = ex.ofz_basis01 != null, inProxy = isInProxy(p, ex);
    p.ofzRuo01 = num(ex.ofz_ruonia01);  // 0.2.7+ (#213): риск RUONIA ОФЗ, посчитанный отдельно от базиса; null — его нет
    p.basis01 = kbdScheme ? (num(ex.ofz_basis01) || 0) : (num(d.ofzSpr01) || 0);
    p.ofzIn01 = inProxy ? p.basis01 : 0;  // ОФЗ-ИН: номинальный прокси на КБД (#173) — уже в DV01, не базис
    if (inProxy) p.basis01 = 0;
    p.ofzSpr01 = kbdScheme ? (num(d.ofzSpr01) || 0) : (M.ofzScheme ? 0 : null);
    p.cs01 = num(d.cs01) || 0;
    // по бакетам — ядра (spread_buckets: сумма = ofzSpr01 или cs01); без них — по двум соседним бакетам срока
    const sb = ex.spread_buckets, w = bucketWeights(p.tenor);
    const split = tot => sb ? M.buckets.map(b => (num(sb[b]) || 0)) : w.map(x => tot * x);
    p.spreadBucketsSource = sb ? 'core' : 'tenor';
    const kbdb = zeros(); ((d.risk || {})['RUB OFZ'] || []).forEach((v, k) => kbdb[k] += v || 0);  // риск прогона на КБД
    if (kbdScheme && !inProxy) kbdb.forEach((v, k) => p.risk['RUB OFZ'][k] += v);
    else if (p.basis01) split(p.basis01).forEach((x, k) => p.risk['RUB OFZ'][k] += x);
    p.cs01b = p.cs01 ? split(p.cs01) : zeros();
    p.ofzSprb = p.ofzSpr01 ? split(p.ofzSpr01) : zeros();
    // вид «КБД»: базис фикс-ОФЗ — риск кривой КБД, RUONIA — без него (сумма DV01 та же); у ОФЗ-ПК базис — её собственный
    // спред к RUONIA, риска КБД у неё нет: он идёт в спред ОФЗ. Базиса как отдельной меры нет
    if (M.ofzView === 'kbd') {
      if (isPk(p)) { p.ofzSprb = p.risk['RUB OFZ'].slice(); p.ofzSpr01 = (p.ofzSpr01 || 0) + p.basis01; p.risk['RUB OFZ'] = zeros(); }
      else {
        if (inProxy) p.risk['RUB OFZ'] = kbdb;  // ОФЗ-ИН: базиса нет, на КБД — её риск прогона
        // RUONIA ОФЗ: 0.2.7+ — её риск RUONIA (обе кривые строки: RUONIA − базис и базис), иначе — тот же риск КБД
        // КБД-флоатер (#467): дисконт по RUONIA остаётся (RUONIA − базис), на КБД — проекция (базис): сумма DV01 та же, что в «RUONIA + базис»
        const flt = isKbdFloater(d, ex);
        const ruo = zeros(); if (p.ofzRuo01 != null && !flt) ['RUB RUONIA', 'RUB OFZ'].forEach(c => ((d.risk || {})[c] || []).forEach((v, k) => ruo[k] += v || 0));
        p.risk['RUB RUONIA'] = p.risk['RUB RUONIA'].map((v, k) => v - (p.ofzRuo01 != null && !flt ? ruo[k] : p.risk['RUB OFZ'][k]));
      }
      p.basis01 = 0;
    }
    p.dv01ByCurve = {}; let tot = 0;
    M.curves.forEach(c => { const s = p.risk[c.id].reduce((a, v) => a + v, 0); p.dv01ByCurve[c.id] = s; if (c.kind === 'rate') tot += s; });
    p.dv01 = tot;
    // невозможный риск (#170, #460: extra.risk_problem прогона — проблема прогона, причина в журнале): позиция без риска,
    // как не оценённая по риску — его нет ни в одной сумме экранов (DV01 по кривым, CS01, базис), как в сводках прогона и
    // таблице риска API (risk_missing implausible); MV, FX-дельта и PnL остаются. Причина — в карточке и «валюта × тип»
    p.riskProblem = typeof ex.risk_problem === 'string' && ex.risk_problem ? ex.risk_problem : null;
    if (p.riskProblem) {
      M.curves.forEach(c => { p.risk[c.id] = zeros(); p.dv01ByCurve[c.id] = 0; });
      p.dv01 = 0; p.cs01 = 0; p.basis01 = 0; p.ofzIn01 = 0; p.ofzRuo01 = null;
      if (p.ofzSpr01 != null) p.ofzSpr01 = 0;
      p.cs01b = zeros(); p.ofzSprb = zeros();
    }
    p.fxDelta = p.fxDeltaBy[p.ccy] || 0;  // в валюте позиции; все валюты — p.fxDeltaBy (сумма разных валют — не мера)
    // PnL
    const e = d.pnl || {};
    const perDay = v => { const amount = num(v); return amount == null ? null : amount / accrualDays; };
    if (e.available === false || !d.pnl) {
      p.pnl = { carry: null, funding: null, rates: null, spread: null, yield_move: null, fx: null, trading: null, other: null, total: null, available: false, reason: e.reasonText || null };
      p.carryDay = null; p.rollDay = null; p.fundingDay = null;
      p.carryPureDay = null; p.carryCouponDay = null; p.carryPullDay = null;
    } else {
      const z = v => v || 0;
      // Кэрри включает роллдаун. Без обоих компонентов кэрри отсутствует (B1).
      const pure = num(e.carry), roll = num(e.rolldown);
      const carry = pure == null && roll == null ? null : (pure ?? 0) + (roll ?? 0);
      p.pnl = { carry, funding: num(e.funding), rates: z(e.rates) + z(e.convexity), spread: z(e.spread), yield_move: num(e.yieldMove), fx: num(e.fx), fxPartial: !!e.fxPartial, trading: z(e.newTrades),
        other: z(e.other) + z(e.reported), total: z(e.explained), available: true, method: e.methodText || e.method || null, assumption: e.assumption || null };
      p.pnl.yieldInputs = ex.pnl?.yield_inputs || null;
      p.carryPureDay = perDay(pure); p.carryCouponDay = perDay(e.carryCoupon); p.carryPullDay = perDay(e.carryPull);
      p.rollDay = perDay(roll); p.fundingDay = perDay(p.pnl.funding);
      p.carryDay = perDay(carry);
    }
    p.funding = e.available === false || !d.pnl ? null : num(e.funding);  // null: не посчитано (не настроено, проблема)
    p.fundingInfo = ex.funding || null;
    p.ratesCore = ratesCoreOf(ex, d);  // сделки из extra.swaps / extra.repos для C02 (#201)
    p.pnlMtd = num(xp.pnlMtd); p.pnlYtd = num(xp.pnlYtd); p.pnlMtdParts = xp.pnlMtdParts || null;  // MTD по факторам (отчёт PnL за период, #568)
    p.spreadChgBp = num(xp.spreadChgBp);
    p.tradedToday = !!(xp.trade || d.newToday); p.tradeToday = xp.trade || null;
    // номинал позиции в прогоне предыдущего закрытия (TDM#775, колонка «Изм. к вчера»): prevNotional — был, newToPrev — не было, prevNoFact — была, но не оценена (номинала нет);
    // ничего из этого — прогона предыдущей даты нет или позиция не оценена сегодня
    p.prevNotional = num(xp.prevNotional); p.newToPrev = !!xp.newToPrev; p.prevNoFact = !!xp.prevNoFact;
    // Номер из отчёта и номера из условий могут отличаться от id позиции. В прогонах также есть номера отдельных ног.
    const tradeIds = [ex.reported?.deal_id, ...strs(ex.core?.trades), ...(p.legs || []).map(l => l.tradeId),
      ...(p.ratesCore?.trades || []).map(t => t.tradeId)];
    p.searchBase = [p.exchName, p.exchShort, p.isin, p.issuerName, p.issuerFull, p.issuerGroup, p.latName, p.book, p.bookName,
      p.ccy, p.kindLabel, p.groupLabel, p.sector, p.couponFmt, p.portfolio, p.rating, p.ratingAgency, p.id, ...tradeIds].join(' ').toLowerCase();
    p.searchText = M.searchPrefix(p) + p.searchBase;  // как K.setAlias
    return p;
  });
  M.positions = positions;
  M.pos = Object.fromEntries(positions.map(p => [p.id, p]));
  const groupOrder = { GOV: 0, SUB: 1, CORP: 2, DER: 3, OTH: 4 };
  const kindOrder = { PD: 0, PK: 1, IN: 2, SOVFX: 3, FLT: 0, FIX: 1, OTC: 0, FX: 1, OTH: 0 };
  M.defaultOrder = (a, b) => ((M.ccyOrder[a.ccy] ?? 99) - (M.ccyOrder[b.ccy] ?? 99)) || (groupOrder[a.group] - groupOrder[b.group]) ||
    (a.issuerName || '').localeCompare(b.issuerName || '', 'ru') || ((kindOrder[a.kind] || 0) - (kindOrder[b.kind] || 0)) || (a.tenor - b.tenor);
  positions.sort(M.defaultOrder);
  // алиасы по приходу ответа (TDM#629): имя, поиск; страницы перерисует kit.js по событию (p.name читают при каждой отрисовке)
  M.applyAliases = list => {
    let n = 0;
    (list || []).forEach(a => {
      if (!a?.isin || !a.alias || aliasEdits.has(a.isin)) return;
      M.aliases[a.isin] = { alias: a.alias, changedBy: a.changed_by, changedAt: a.changed_at };
      n++;
    });
    if (!n) return false;
    positions.forEach(p => {
      const a = p.isin && M.aliases[p.isin];
      if (a) { p.alias = a.alias; p.name = a.alias; p.searchText = M.searchPrefix(p) + p.searchBase; }
    });
    return true;
  };
  M.aliasesReady = aliasReq.then(r => {
    // Успешная правка в карточке свежее ответа на запрос, отправленный при открытии страницы.
    M.noteAliasEdit = null;
    failed('алиасы бумаг', r);
    if (r.body && M.applyAliases(r.body.aliases)) emit({ name: 'aliases' });
    aliasEdits.clear();
    return r;
  });
  // свои короткие имена по приходу ответа: поле, поиск; таблицы меняет K.patchNames (событие 'shortNames' → kit.js)
  M.applyShortNames = list => {
    let n = 0;
    (list || []).forEach(a => { if (a && a.isin && a.short_name) { M.shortNames[a.isin] = { shortName: a.short_name, changedBy: a.changed_by, changedAt: a.changed_at }; n++; } });
    if (!n) return false;
    positions.forEach(p => {
      const a = p.isin && M.shortNames[p.isin];
      if (a) { p.shortOwn = a.shortName; p.shortName = a.shortName; p.searchText = M.searchPrefix(p) + p.searchBase; }
    });
    return true;
  };
  M.shortNamesReady = shortReq.then(r => { failed('короткие имена бумаг', r); if (r.body && M.applyShortNames(r.body.short_names)) emit({ name: 'shortNames' }); return r; });
  // фиксинги индексов, прочитанные свопами и РЕПО прогона (#201): одна история на прогон, у позиций — та же; пропуски и
  // объявленные неопубликованные дни — объединение по позициям. Пропуск внутри истории — заметка в шапке: позицию,
  // которая его читает, ядро не оценивает, она остаётся по отчёту
  M.indexFixings = {};
  positions.forEach(p => Object.values((p.ratesCore || {}).fixings || {}).forEach(x => {
    const o = M.indexFixings[x.id];
    if (!o) { M.indexFixings[x.id] = Object.assign({}, x, { unpublished: x.unpublished.slice(), missing: x.missing.slice() }); return; }
    if (x.latest && (!o.latest || x.latest > o.latest)) { o.latest = x.latest; o.latestRate = x.latestRate; }
    x.unpublished.forEach(v => { if (!o.unpublished.includes(v)) o.unpublished.push(v); });
    x.missing.forEach(v => { if (!o.missing.includes(v)) o.missing.push(v); });
  }));
  Object.values(M.indexFixings).forEach(x => { x.unpublished.sort(); x.missing.sort();
    if (x.missing.length) M.notes.push('фиксинги ' + x.id + ': пропуски внутри истории (' + x.missing.join(', ') + ') — своп или РЕПО, который их читает, ядро не оценивает (по отчёту)'); });
  // параллельный отчёт по деривативам (#201, TDM#49): GET /api/v1/runs/{id}/derivatives — оценка ядром и из отчёта по
  // позициям, статус, расхождение и допуск. Лениво, один раз; state 'not_computed' — прогон до блока, 'unavailable' —
  // сервер не ответил (status — код HTTP, 0 — нет связи); null — у прогона нет номера (запрашивать нечего)
  // до ответа — state 'loading'; M.loadDeriv() — запрос (один на страницу), обещание ответа
  let parCache;
  const parRunId = (D.source || {}).runId;
  M.derivParallel = function () {
    if (parRunId == null) return null;
    return parCache || { state: 'loading', status: 0, tolerance: null, totals: null, rows: [] };
  };
  M.loadDeriv = function () {
    if (parRunId == null) return Promise.resolve(null);
    return getJson('../api/v1/runs/' + encodeURIComponent(parRunId) + '/derivatives').then(r => {
      parCache = M.parseDerivParallel(r.body) || { state: 'unavailable', status: r.status, gone: !!r.gone, tolerance: null, totals: null, rows: [] };
      if (r.gone) failed('параллельный отчёт ядро / отчёт', r);
      return parCache;
    });
  };
  M.parseDerivParallel = j => {
    if (!isObj(j)) return null;
    const rows = (Array.isArray(j.rows) ? j.rows : []).filter(isObj).map(r => ({ positionId: r.position_id == null ? null : String(r.position_id), book: r.book_id || null,
      product: r.product || null, status: r.status || null, used: r.used || null, computed: num(r.computed_pv_rub), imported: num(r.imported_pv_rub),
      diff: num(r.diff_rub), over: r.over == null ? null : !!r.over, reason: r.reason || null }));
    return { state: j.state || null, tolerance: isObj(j.tolerance) ? j.tolerance : null, totals: isObj(j.totals) ? j.totals : null, rows };
  };
  // не оценённые позиции — по причинам и типам (R45, api/coverage.py): разбор в панели «Чего нет в данных» (kit.js)
  M.unvalued = X.unvalued || null; M.approx = X.approx || null;
  // деривативы вне отчёта позиций (TDM#468, api/coverage.off_report): режим настройки, счётчики, не включённые сделки
  M.offReport = X.offReport || null;
  const OR = M.offReport;
  if (OR && OR.legacy) M.notes.push('Условия свопов и РЕПО без строки позиций: сделок ' + OR.trades + ' — не оценены (прогон сделан до настройки «Деривативы вне отчёта позиций»)');
  else if (OR && OR.mode === 'include') {
    if (OR.trades) M.notes.push('Деривативы вне отчёта позиций включены настройкой: сделок ' + OR.trades + ', включено ' + (OR.included || 0) + ', оценено ' + (OR.valued || 0) + (OR.invalid ? '; условия не разобраны: ' + OR.invalid : '') + ' — отмечены «вне»');
  } else if (OR && OR.excluded) M.notes.push('Деривативы вне отчёта позиций исключены настройкой: сделок ' + OR.excluded + ' — список ниже; включить: Настройки → Допущения расчёта');
  if (OR && OR.suspect) M.notes.push('Возможно, уже в отчёте позиций, не включены: сделок ' + OR.suspect + ' — чтобы не посчитать дважды');
  const UV = M.unvalued;
  if (UV && UV.total) {
    if (UV.open) M.notes.push(UV.open + ' поз. не оценены: показаны без риска и MV — разбор по причинам ниже' + (UV.closed ? '; ещё ' + UV.closed + ' закрытых (нулевой объём) — не в счёте' : '') + (UV.fxMissing.length ? '; нет курса ' + UV.fxMissing.join(', ') + ' — суммы этих строк не в рублях' : ''));
    else M.notes.push(UV.closed + ' закрытых позиций (нулевой объём) в отчёте — не оценены, в счёт не входят');
  } else if (positions.some(p => p.notValued)) M.notes.push(positions.filter(p => p.notValued).length + ' поз. не оценены (нет данных): показаны без риска и MV');
  // невозможный риск (#460): позиции показаны без риска, причина — в карточке позиции и в журнале прогона
  const badRisk = positions.filter(p => p.riskProblem);
  if (badRisk.length) M.notes.push(badRisk.length + ' поз. с невозможным риском (|DV01| не сходится с MV и номиналом): показаны без риска, не в суммах DV01, CS01 и базиса — ' + badRisk.slice(0, 3).map(p => p.id).join(', ') + (badRisk.length > 3 ? ' и ещё ' + (badRisk.length - 3) : '') + '; причина — в карточке позиции и журнале прогона');

  // ---------- история деска ----------
  const H = X.hist || {};
  M.histDates = (X.histDates && X.histDates.length) ? X.histDates.slice() : [M.asOf];
  M.histSource = X.histSource || 'positions';  // 'runs': суммы прогонов по датам
  M.pnlPeriods = X.pnlPeriods || null;
  M.pnlClosed = X.pnlClosed || [];  // позиции, закрытые раньше в периоде: их PnL MTD/YTD не входит в строки позиций (#568)
  // прогон предыдущего закрытия (TDM#775): { runId, date, closed: [{ positionId, book, ccy, name, notional }] } — позиции, которые
  // были в нём и которых нет в прогоне; null — прогона предыдущей даты нет (колонка «Изм. к вчера» пуста)
  M.prevRun = X.prevRun && typeof X.prevRun === 'object' && typeof X.prevRun.date === 'string' && X.prevRun.date.length >= 10 ? { runId: X.prevRun.runId, date: X.prevRun.date,
    closed: (Array.isArray(X.prevRun.closed) ? X.prevRun.closed : []).filter(isObj).map(c => ({ positionId: String(c.positionId), book: c.book || null, ccy: c.ccy || null, portfolio: c.portfolio || null, name: c.name || String(c.positionId), isin: c.isin || null, notional: num(c.notional) })) } : null;
  const n = M.histDates.length;
  const series = (src, keys, today, nullable = []) => { const o = {}; keys.forEach(k => { o[k] = (src && src[k]) ? src[k].map(v => v == null ? null : +v) : new Array(n).fill(nullable.includes(k) ? null : 0); if (!src && today) o[k][n - 1] = today(k); }); return o; };
  const sumBy = (f) => positions.reduce((s, p) => s + (f(p) || 0), 0);
  const sameRunDays = (Date.parse(M.asOf) - Date.parse(M.prevDate)) / 864e5;
  // В старом ответе точно известен только период открытого прогона.
  const histDays = H.accrualDays || M.histDates.map(d => d === M.asOf && sameRunDays > 0 ? sameRunDays : null);
  M.hist = {
    accrualDays: histDays,
    dv01: series(H.dv01, M.curves.map(c => c.id), id => sumBy(p => p.dv01ByCurve[id])),
    cs01: H.cs01 ? H.cs01.slice() : new Array(n).fill(0),
    dv01Book: series(H.dv01Book, M.books.map(b => b.id), id => sumBy(p => p.book === id ? p.dv01 : 0)),
    mvType: series(H.mvType, M.typeRows.map(t => t.id), id => sumBy(p => p.group + '.' + p.kind === id ? (M.deal(p) ? Math.abs(p.notionalRub) : p.mv) : 0)),
    mvCcy: series(H.mvCcy, M.ccys, c => sumBy(p => p.ccy === c && !M.deal(p) ? p.mv : 0)),
    // сегодня без истории: фактор, не посчитанный ни у одной позиции, — null, а не 0 (#327, B1)
    pnl: series(H.pnl, ['carry', 'funding', 'rates', 'spread', 'yield_move', 'fx', 'trading', 'other', 'total', 'netCarry'],
      k => {
        const get = k === 'netCarry' ? p => {
          const { carry, funding } = p.pnl;
          return carry == null || funding == null ? null : carry + funding;
        } : p => p.pnl[k];
        return positions.some(p => get(p) != null) ? sumBy(get) : null;
      }, ['carry', 'funding', 'yield_move', 'netCarry']),
  };
  if (!H.cs01) M.hist.cs01[n - 1] = sumBy(p => p.cs01);
  // позиции с невозможным риском по датам (#170, сводка прогона riskBad): их риска в суммах нет — график отмечает дату
  M.hist.riskBad = H.riskBad || null;
  // базис в истории — сводки прогонов (кривая «RUB OFZ» страниц: ofz_basis01 в прогоне 0.2.6+, ofzSpr01 до него);
  // в виде «КБД» — риск КБД, RUONIA без него
  // basis01 — без номинального прокси ОФЗ-ИН (basisIn01, #173): в «RUONIA + базис» он только в RUONIA, в «КБД» — на КБД
  if (H.basis01) M.hist.dv01['RUB OFZ'] = H.basis01.slice();
  M.hist.ofzSpr01 = H.ofzSpr01 ? H.ofzSpr01.map(v => v == null ? null : +v) : new Array(n).fill(0);
  if (!H.ofzSpr01) M.hist.ofzSpr01[n - 1] = sumBy(p => p.ofzSpr01);
  if (M.ofzView === 'kbd' && H.dv01 && H.basis01) {  // КБД — базис без ОФЗ-ПК (basisPk01: её спред к RUONIA — в спред ОФЗ)
    // из RUONIA — риск RUONIA ОФЗ (ofzRuo01, сводка 5+, #213: посчитанный отдельно, у прогона 0.2.6 — базис) и прокси ОФЗ-ИН
    const pk = H.basisPk01 || [], lin = H.basisIn01 || [], ruo = H.ofzRuo01 || [], O = M.hist.dv01;
    O['RUB OFZ'] = H.basis01.map((v, i) => v == null ? null : v - (pk[i] || 0) + (lin[i] || 0));
    O['RUB RUONIA'] = O['RUB RUONIA'].map((v, i) => v == null ? null : v - (ruo[i] != null ? ruo[i] + (lin[i] || 0) : (O['RUB OFZ'][i] || 0)));
    M.hist.ofzSpr01 = M.hist.ofzSpr01.map((v, i) => v == null ? null : v + (pk[i] || 0));
  }

  // ---------- история позиции (по запросу, асинхронно) ----------
  // Кэш — по позициям: ряд бумаги со своей осью дат (она — у запроса, из которого ряд пришёл: у разных запросов оси
  // разные, ряды разных бумаг по одному номеру точки не сложить — KIT.histAxis / KIT.histOn сводят их по ДАТЕ) и
  // граница from — самая ранняя дата, с которой ряд загружен. Запрос без from сервер считает за HIST_DAYS (365) дней до
  // даты прогона (api/concepts.py HISTORY_DAYS): граница у него — эта дата, а не «вся история». Запрос берёт только то, чего
  // в кэше нет или что загружено с более поздней даты (ids — список или null — все, from — дата или null — по умолчанию);
  // длинный список — частями (адрес не длиннее нескольких КБ), все бумаги сразу — без ids.
  // M.posHistory — синхронно, из кэша; нет ряда (не загружен, у бумаги нет истории) — единственная точка прогона;
  // M.histLoaded(id) — ряд бумаги загружен хотя бы за год (карточка не загруженной просит его, K.card).
  const histCache = {}, histFrom = {}, deepCache = {};
  const HIST_CHUNK = 150, HIST_DAYS = 365, DEF_FROM = addDays(D.asOf, -HIST_DAYS);
  const histUrl = (ids, from) => '../api/v1/history/positions?' + runQ + (ids ? '&ids=' + encodeURIComponent(ids.join(',')) : '') + (from && from !== DEF_FROM ? '&from=' + from : '');
  const needHist = (id, from) => histFrom[id] === undefined || histFrom[id] > from;
  function putHist(j, ids, from, into, fromBy) {
    // ряд, уже загруженный с той же или более ранней даты, не заменяется
    const newer = pid => fromBy[pid] === undefined || fromBy[pid] > from;
    Object.entries(j.series || {}).forEach(([pid, s]) => { if (newer(pid)) { into[pid] = Object.assign({ dates: j.dates, runAt: j.runAt }, s); fromBy[pid] = from; } });
    (ids || []).forEach(pid => { if (newer(pid)) { into[pid] = into[pid] || null; fromBy[pid] = from; } });
  }
  M.histLoaded = id => histFrom[id] !== undefined && histFrom[id] <= DEF_FROM;
  M.loadHistory = function (ids, from) {
    from = from || DEF_FROM;
    const all = M.positions.map(p => p.id), want = (ids || all).filter(id => M.pos[id] && needHist(id, from));
    if (!want.length) return Promise.resolve([]);
    const asAll = !ids && want.length > all.length / 2;  // почти все — одним запросом без ids (тот же адрес, что греет сервер)
    const parts = asAll ? [null] : Array.from({ length: Math.ceil(want.length / HIST_CHUNK) }, (_, i) => want.slice(i * HIST_CHUNK, (i + 1) * HIST_CHUNK));
    return Promise.all(parts.map(part => getJson(histUrl(part, from)).then(r => {
      if (r.body) putHist(r.body, part || all, from, histCache, histFrom); else failed('история позиций', r);
      return r;
    }))).then(rs => rs.filter(r => r.error));
  };
  // вся история одной бумаги (карточка): с 2000-01-01 — то есть с начала истории хаба
  M.loadDeep = function (id) {
    if (id in deepCache) return Promise.resolve(deepCache[id]);
    return getJson(histUrl([id], '2000-01-01')).then(r => {
      const j = r.body;
      if (r.error) failed('история бумаги', r);
      else deepCache[id] = j && j.series && j.series[id] ? Object.assign({ dates: j.dates, runAt: j.runAt }, j.series[id]) : null;
      return deepCache[id] || null;
    });
  };
  M.hasDeep = id => id in deepCache;
  const OPT = ['zspr', 'dm', 'dmPx', 'icpi', 'ir', 'bei', 'cpi', 'ofzSpr', 'ofzRuo', 'dmNote', 'yieldNote', 'valuationPrice'];
  M.posHistory = function (id, opts) {
    if (opts && opts.deep && deepCache[id] && deepCache[id].dates.length) return conv(deepCache[id], { deep: true }, id);
    const p = M.pos[id], s = histCache[id];
    if (!s || !s.dates.length) {
      const c = {}; Object.keys(p.dv01ByCurve).forEach(id => { if (p.dv01ByCurve[id] && (id !== 'RUB OFZ' || M.ofzView === 'kbd')) c[id] = [p.dv01ByCurve[id]]; });  // ОФЗ-ИН: basis01 = 0
      return { dates: [M.asOf], price: [p.price], valuationPrice: [p.price], ytm: [p.ytm], spr: [p.gspread], notional: [p.notional], dv01: [p.dv01], cs01: [p.cs01], basis: [p.basis01], mv: [M.deal(p) ? Math.abs(p.notionalRub) : p.mv], curves: c, bench: [p.ccy === 'RUB' ? curveAt('OFZ', p.tenor) : null], fromRuns: true };
    }
    return conv(s, null, id);
  };

  // ряды истории позиции с сервера (null вместо пустого ряда) — в массивы страницы; DV01, риск и MV в валюте отчёта
  function conv(s, extra, id) {
    const k = (M.toRepr && M.toRepr.RUB) || 1;
    // сервер шлёт null вместо ряда без значений: здесь он снова массив (нули для риска, null для цен)
    const n = s.dates.length, nulls = () => new Array(n).fill(null);
    const sc = a => a ? a.map(v => v == null ? null : v * k) : null;
    const risk = a => a ? sc(a) : (s.notional || []).map(v => v == null ? null : 0);
    const curves = {}; Object.entries(s.curves || {}).forEach(([c, a]) => curves[curveOf(c)] = sc(a));
    const o = Object.assign({ dates: s.dates, price: s.price || nulls(), ytm: s.ytm || nulls(), spr: s.spr || nulls(), notional: s.notional || nulls(),
      dv01: risk(s.dv01), cs01: risk(s.cs01), basis: risk(s.basis), mv: risk(s.mv), curves, bench: s.bench || nulls(), fromRuns: true }, extra || {});
    OPT.forEach(key => { if (s[key]) o[key] = s[key]; });
    if (o.ofzSpr) o.ofzSpr = sc(o.ofzSpr);
    if (o.ofzRuo) o.ofzRuo = sc(o.ofzRuo);
    const p = M.pos[id];  // до #213 объявлялась только в ветке «КБД»: в «RUONIA + базис» история позиции падала
    if (M.ofzView === 'kbd') {  // вид «КБД»: базис фикс-ОФЗ — её риск на КБД, RUONIA — без него; у ОФЗ-ПК — спред ОФЗ
      // из RUONIA — её риск RUONIA (ofzRuo, прогоны 0.2.7+, #213), в прогоне без него — тот же риск, что базис
      const b = o.basis, ru = curves['RUB RUONIA'], r = o.ofzRuo || [];
      if (p && isPk(p)) o.ofzSpr = b.map((v, i) => v == null ? null : v + ((o.ofzSpr || [])[i] || 0));
      else if (b.some(v => v)) { curves['RUB OFZ'] = b.slice(); if (ru) curves['RUB RUONIA'] = ru.map((v, i) => v == null ? null : v - (r[i] != null ? r[i] : (b[i] || 0))); }
      o.basis = b.map(v => v == null ? null : 0);
    } else if (p && p.ofzIn01) o.basis = o.basis.map(v => v == null ? null : 0);  // ОФЗ-ИН: прокси на КБД — не базис (#173)
    // на чём стоит точка (R44): прогон даты (runAt: null — прогона нет, значение перенесено), точки не по ядру (pt), бумаг
    if (s.runAt) o.runAt = s.runAt;
    if (s.pt) o.pt = s.pt;
    if (s.qty) o.qty = s.qty;
    return o;
  }

  // ---------- история рынка (по запросу, один раз) ----------
  // M.marketHistory() — синхронно: null, пока M.loadMarket() не ответил (или данных нет). Кросс-курсы M.crosses — после него.
  const marketPath = '../api/v1/history/market';
  const marketRequests = new Map(), sliceRequests = new Map();
  let market = null;
  function marketRequest(cache, path, vs, read) {
    const key = vs || '';  // runQ is fixed for this page
    if (!cache.has(key)) {
      const url = path + '?' + runQ + (key ? '&vs=' + encodeURIComponent(key) : '');
      const pending = getJson(url);
      const discard = () => {
        cache.delete(key);
        if (NET[url] === pending) delete NET[url];
      };
      const request = pending.then(r => {
        if (r.error || ((path !== marketPath || key) && (r.status !== 200 || !r.body))) discard();
        return read(r);
      }, error => {
        discard();
        throw error;
      });
      cache.set(key, request);
    }
    return cache.get(key);
  }
  function comparisonBody(r) {
    if (r.status !== 200 || !r.body) throw Object.assign(new Error(r.error || 'ошибка сервера ' + r.status), { gone: r.gone });
    return r.body;
  }
  M.loadSlice = vs => marketRequest(sliceRequests, marketPath + '/slice', vs, comparisonBody);
  M.marketHistory = () => market;
  M.loadMarket = function (vs) {
    return marketRequest(marketRequests, marketPath, vs, r => {
      if (vs) return comparisonBody(r);
      failed('история рынка', r);
      market = r.status === 200 ? r.body : null;
      if (market) {
        // индексы, которых нет в прогоне (RUSFAR, RUSFAR CNY, SOFR, €STR, CPI г/г), — из фиксингов хаба
        Object.entries(market.indices || {}).forEach(([k, v]) => { if (M.indices[k] == null && v.value != null) M.indices[k] = v.value; });
        (market.notes || []).forEach(n => M.notes.push(n));
      }
      // кросс-курсы (R25): ряды хаба (контракт 1.3) или кросс курсов ЦБ с сервера; без истории рынка — по курсам прогона
      M.crosses = market && market.crosses && Object.keys(market.crosses).length ? market.crosses : Object.fromEntries(
        [['EUR/USD', 'EUR', 'USD'], ['USD/CNY', 'USD', 'CNY']].filter(([, b, q]) => M.fx[b] && M.fx[q] && M.fx[b] !== 1 && M.fx[q] !== 1)
          .map(([pr, b, q]) => [pr, { value: M.fx[b] / M.fx[q], kind: 'run', label: 'кросс курсов прогона', chgPct: [M.fxChgPct && M.fxChgPct[b] != null && M.fxChgPct[q] != null ? ((1 + M.fxChgPct[b] / 100) / (1 + M.fxChgPct[q] / 100) - 1) * 100 : null] }]));
      return market;
    });
  };

  // ---------- потоки, рынок, ЦБ ----------
  M.cashflows = (X.cashflows || []).filter(c => M.pos[c.pos]).map(c => ({ date: c.date, pos: c.pos, kind: c.kind === 'amort' ? 'mat' : c.kind, amort: c.kind === 'amort', ccy: c.ccy, amount: c.amount, est: c.est, amountRub: c.amount * (M.fx[c.ccy] || 1) }));
  // сектор ОФЗ — «ОФЗ» (у Минфина в статике сектор «суверен»), остальные — по статике хаба; рейтинг деска — по новейшей
  // статике (R25): грейд, «б/р» (рейтингов у выпуска и эмитента нет), без рейтингов в статике — «без рейтинга»
  M.universeRub = (X.universeRub || []).map(b => Object.assign({}, b, { rating: b.rating || 'без рейтинга', sector: b.isOfz ? 'ОФЗ' : (b.sector || '—'), size: b.size || 0, cpn: b.cpn, dur: b.dur || 0, tenor: b.tenor || 0 }));
  M.universeFx = (X.universeFx || []).map(b => Object.assign({}, b, { rating: b.rating || 'без рейтинга', sector: b.sector || '—', outstanding: b.outstanding || 0, cpn: b.cpn || 0, freq: b.freq || '', tenor: b.tenor || 0, coupons: b.coupons || [] }));
  M.marketMovers = X.marketMovers || [];
  M.marketDate = X.marketDate || null;
  M.staticDate = X.staticDate || null;
  const CB = X.cbr || {};
  M.cbr = {
    next: CB.next ? Object.assign({}, CB.next, { consensus: CB.next.consensus || 'нет данных', priced: CB.next.priced || 'нет данных' })
      : { date: null, label: 'нет календаря заседаний ЦБ', consensus: '—', priced: '—' },
    meetings: CB.meetings || [], estimated: CB.estimated || [], past: CB.past || [], keyRate: CB.keyRate == null ? null : CB.keyRate,
    // весь календарь заседаний (#289): [{date, effective, estimated}]; null — сервер до #289
    schedule: Array.isArray(CB.schedule) ? CB.schedule : null,
  };

  // ---------- все потоки позиции (лениво, карточка): /api/v1/positions/flows — график выпуска из статики хаба до
  // погашения × бумаги позиции, оферты внутри; без файла статики в кэше — потоки прогона до погашения (source 'run',
  // прогоны с #166). Промис {flows, reason, error, note}: flows — график; null — графика нет (карточка берёт потоки
  // прогона), reason — почему его нет словами, error — сбой запроса (#288), note — откуда график, если не из статики.
  // «Графика нет» — ожидаемый ответ: сервер отдаёт 200 с пустым flows и кодом reason; 404 — нет позиции или прогона
  // (у прежнего сервера — и нет графика). Запоминается только график: ответ без него и сбой следующее открытие
  // карточки спросит снова (#166) ----------
  const FLOW_REASON = { not_bond: 'не облигация — у позиции нет графика выпуска', not_valued: 'позиция не оценена в прогоне',
    no_static: 'нет статики хаба за дату прогона', no_schedule: 'в статике хаба нет графика этой бумаги', past: 'выплат после даты прогона нет' };
  const flowCache = {};
  M.posFlows = function (id) {  // повторно — из памяти
    if (!flowCache[id]) flowCache[id] = fetch('../api/v1/positions/flows?' + runQ + '&id=' + encodeURIComponent(id)).then(r => {
      if (r.status === 404) return notFoundBody(r).then(j => isRunGone(j) ? { flows: null, error: RUN_GONE, gone: true } : { flows: null, reason: 'сервер не нашёл позицию или её график выпуска' });
      if (!r.ok) return { flows: null, error: 'ошибка сервера ' + r.status + (r.statusText ? ' ' + r.statusText : '') };
      return r.json().then(j => {
        if (!j || !Array.isArray(j.flows) || !j.flows.length) return { flows: null, reason: FLOW_REASON[j && j.reason] || FLOW_REASON.past };
        const k = (M.toRepr && M.toRepr[j.ccy]) || M.fx[j.ccy] || 1;  // в валюту отчёта, как и всё на страницах
        const out = { flows: j.flows.map(([date, kind, amount, est]) => ({ date, pos: id, kind, amort: kind === 'amort', ccy: j.ccy, amount, est, amountRub: amount == null ? null : amount * k })) };
        if (j.source === 'run') out.note = 'график по условиям бумаги в прогоне' + (FLOW_REASON[j.reason] ? ' (' + FLOW_REASON[j.reason] + ')' : '') + ', из оферт — только та, к которой оценена бумага';
        return out;
      });
    }).catch(e => ({ flows: null, error: 'нет связи с сервером' + (e && e.message ? ': ' + e.message : '') }))
      .then(x => { if (!x.flows) delete flowCache[id]; return x; });
    return flowCache[id];
  };

  // ---------- откуда данные позиции (лениво, раздел карточки «Откуда данные», TDM#617): /api/v1/positions/provenance —
  // источники сделки (строка отчёта позиций, условия сделки, сделки дня, ОВП и остатки по книге и валюте), расхождения
  // словами и рыночные данные оценки. Спрашивается только при первом раскрытии раздела; ответ запоминается, сбой — нет
  // (следующее раскрытие спросит снова). Промис {data} или {error}; gone — прогон страницы заменён и удалён (RUN_GONE, TDM#675) ----------
  const provCache = {};
  M.posProvenance = function (id) {
    if (!provCache[id]) provCache[id] = fetch('../api/v1/positions/provenance?' + runQ + '&id=' + encodeURIComponent(id)).then(r => {
      if (r.status === 404) return notFoundBody(r).then(j => isRunGone(j) ? { error: RUN_GONE, gone: true } : { error: 'сервер не нашёл позицию в прогоне' });
      if (!r.ok) return { error: 'ошибка сервера ' + r.status + (r.statusText ? ' ' + r.statusText : '') };
      return r.json().then(j => ({ data: j }));
    }).catch(e => ({ error: 'нет связи с сервером' + (e && e.message ? ': ' + e.message : '') }))
      .then(x => { if (!x.data) delete provCache[id]; return x; });
    return provCache[id];
  };

  // ---------- календарь рынка (по запросу: только страницам, которые его просят) ----------
  // M.marketCal — синхронно: null, пока M.loadCal() не ответил (M.calLoading() — идёт запрос) или календаря нет.
  // marketCal.flows(q) — обещание { count, amount, rows } (в демо — сразу объект: страницы оборачивают в Promise.resolve).
  const RUB_K = () => (M.toRepr && M.toRepr.RUB) || 1;  // рублёвые суммы — в валюте отчёта, как и всё на страницах
  let calCache = null, calP = null, calBusy = false;
  const buildCal = c => {
    const held = new Set(c.held || []), k = RUB_K(), F = c.fields;
    const rows = (key, conv) => (c[key] || []).map(r => { const o = {}; F[key].forEach((f, i) => o[f] = r[i]); if (conv) conv(o); return o; });
    const posBySec = {}; D.positions.forEach(p => { if (p.instrumentId) posBySec[p.instrumentId] = p.id; });
    const named = o => {
      o.isin = o.isin || M.pos[o.pos]?.isin || null;
      window.KIT.aliasRow(o);
    };
    return {
      source: 'real', staticDate: c.staticDate, asOf: c.asOf, horizonEnd: c.horizonEnd, bigRub: c.bigRub * k,
      types: c.types.map(id => ({ id, label: c.typeLabels[id] || id })), ccys: c.ccys || [], coverage: c.coverage || {},
      rub: rows('rub', o => { o.amount *= k; o.bigAmount *= k; o.estAmount *= k; }),
      rubSector: rows('rubSector', o => { o.amount *= k; }),
      rubBig: rows('rubBig', o => { o.amount *= k; o.held = held.has(o.secid); o.pos = posBySec[o.secid] || null; named(o); }),
      fx: rows('fx'), fxIssuers: rows('fxIssuers'),
      fxEvents: rows('fxEvents', o => { o.held = held.has(o.secid); o.pos = posBySec[o.secid] || null; named(o); }),
      notes: ['календарь рынка — по статике хаба на ' + c.staticDate + ': купоны (ещё не объявленные — по последнему, «прогноз»), амортизации, погашения и оферты всех выпусков × объём выпуска MOEX'],
      renameCal() { this.rubBig.forEach(named); this.fxEvents.forEach(named); },
      flows(q) {  // строки за ячейкой: {market, from, to, type, kind, ccy, sector, big, issuer, secid}
        const qs = Object.entries(q || {}).filter(([, v]) => v != null && v !== false && v !== '').map(([a, v]) => a + '=' + encodeURIComponent(v)).join('&');
        return getJson('../api/v1/calendar/market?' + runQ + '&' + qs).then(r => {
          if (!r.body) { failed('строки календаря рынка', r); return { count: 0, amount: 0, rows: [], error: r.error || null }; }
          // ответ один на адрес и может читаться не раз: пересчёт валюты — на копии, а не на общем теле ответа
          const j = Object.assign({}, r.body, { rows: (r.body.rows || []).map(x => Object.assign({}, x)) });
          const kk = q && q.market === 'rub' ? k : 1;
          j.amount = (j.amount || 0) * kk;
          j.rows.forEach(r2 => { r2.amount = r2.amount == null ? null : r2.amount * kk; r2.pos = posBySec[r2.secid] || null; named(r2); });
          return j;
        });
      },
    };
  };
  // состояние календаря словами для страницы: 'loading' — идёт запрос; 'ready' — есть M.marketCal; 'missing' — календаря нет
  // (404 или в ответе missing: статика хаба ещё не разобрана); 'failed' — сбой запроса или ответ не разобран (calError — текст);
  // null — календарь не запрашивали
  let calState = null, calError = null;
  M.calLoading = () => calBusy;
  M.calStatus = () => ({ state: calState, error: calError });
  M.loadCal = function () {
    if (calP) return calP;
    calBusy = true; calState = 'loading'; calError = null;
    return (calP = getJson('../api/v1/calendar/market?' + runQ).then(r => {
      failed('календарь рынка', r);
      if (r.error) { calP = null; calCache = null; calState = 'failed'; calError = r.error; return null; }  // сбой: следующий вызов спросит снова
      const c = r.body;
      try { calCache = !c || c.missing ? null : buildCal(c); } catch (e) { calCache = null; calState = 'failed'; calError = 'ответ не разобран' + (e && e.message ? ': ' + e.message : ''); failed('календарь рынка', { error: calError, status: 200 }); return null; }
      calState = calCache ? 'ready' : 'missing';
      return calCache;
    }).then(x => { calBusy = false; return x; }));
  };
  Object.defineProperty(M, 'marketCal', { configurable: true, get() { return calCache; } });

  // ---------- как в mock.js ----------
  function priceFromYield(cpn, y, T, f) {
    if (T <= 0) return 100;
    const nn = Math.max(1, Math.ceil(T * f - 1e-9)), first = T * f - (nn - 1);
    let pv = 0;
    for (let k = 0; k < nn; k++) pv += (cpn / f) / Math.pow(1 + y / 100 / f, first + k);
    pv += 100 / Math.pow(1 + y / 100 / f, first + nn - 1);
    return pv - (cpn / f) * (1 - first);
  }
  function modDur(cpn, y, T, f) { const h = 0.01; return (priceFromYield(cpn, y - h, T, f) - priceFromYield(cpn, y + h, T, f)) / (2 * h) / priceFromYield(cpn, y, T, f) * 100; }
  M.math = { priceFromYield, modDur };
  // сумма по списку с «не посчитано» (#327, B1; как nullable #168): null не превращается в 0. Ни одно значение не
  // посчитано — null (у пустого списка — 0); посчитана часть — сумма посчитанных. M.sumX — то же с признаком
  // неполноты: { v, n — сколько посчитано, miss — сколько нет }
  M.sumX = (arr, f) => {
    const g = typeof f === 'function' ? f : x => x[f];
    let s = 0, n = 0;
    arr.forEach(x => { const v = g(x); if (v != null && !Number.isNaN(v)) { s += v; n++; } });
    return { v: n || !arr.length ? s : null, n, miss: arr.length - n };
  };
  M.sum = (arr, f) => M.sumX(arr, f).v;
  M.kpis = function (list) {
    list = list || positions;
    const S = f => M.sum(list, f);
    const k = { dv01: S('dv01'), cs01: S('cs01'), basis01: S('basis01'), ofzSpr01: S('ofzSpr01'), mvBonds: S(p => M.deal(p) ? 0 : p.mv), pnl: S(p => p.pnl.total), carryDay: S('carryDay'), fundingDay: S('fundingDay'),
      pnlMtd: S('pnlMtd'), pnlYtd: S('pnlYtd'), byCcy: {}, byCurve: {} };
    // по ногам (lib/instr.js): DV01 — по валюте кривой, FX-дельта — по своей валюте; MV — в валюте позиции
    const I = window.INSTR;
    M.ccys.forEach(c => k.byCcy[c] = { dv01: S(p => I.dv01In(p, c)), mv: S(p => p.ccy === c && !M.deal(p) ? p.mv : 0), fxDelta: S(p => I.fxIn(p, c)) });
    M.curves.forEach(c => k.byCurve[c.id] = S(p => p.dv01ByCurve[c.id]));
    return k;
  };
  /* Полоса вместо монитора (#309, #319): тема пользователя (как initTheme kit.js), поля 16 px на узком экране. Остальная
   * страница скрыта, а её разметка после этого скрипта уходит в скрытый <plaintext> (разбор HTML дальше идёт как
   * текст), поэтому kit.js и код страницы не выполняются и чужих цифр на ней нет (window.stop() не годится: Chrome
   * тогда не доводит загрузку до load). o: { source, cls, color, title, text, retry, latest, extra(esc, btn) }.
   * «Последний прогон» снимает выбор прогона: run_id / as_of в адресе и desk.run.v1 (выбранный прогон не отдаётся
   * или его нет — иначе по нему снова придёт то же). before — разметка перед <plaintext> (lib/live.js). */
  function bar(o, before) {
    try { if (localStorage.getItem('concepts-theme') === 'light') document.documentElement.setAttribute('data-theme', 'light'); } catch (e) { }
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const sel = window.CONCEPTS_SEL || {};
    const url = drop => { const u = new URL(location.href); ['run_id', 'as_of', 'demo'].forEach(k => u.searchParams.delete(k)); if (!drop) u.searchParams.set('demo', '1'); return u.pathname + u.search + u.hash; };
    const box = document.createElement('div');
    box.className = o.cls; box.setAttribute('role', o.source === 'error' ? 'alert' : 'status'); box.dataset.source = o.source;
    box.style.cssText = 'box-sizing:border-box;max-width:640px;margin:48px auto;padding:16px 20px;border:1px solid ' + o.color + ';border-radius:4px;' +
      'background:var(--panel,#fff);color:var(--fg,#1b2129);font:14px/1.5 system-ui,"Segoe UI",sans-serif';
    const wrap = document.createElement('div'); wrap.style.cssText = 'padding:0 16px';  // 16 px по бокам на узком экране
    wrap.appendChild(box);
    const btn = 'display:inline-block;font:inherit;padding:3px 10px;margin:4px 8px 0 0;cursor:pointer';
    box.innerHTML = '<b data-k="title" style="font-size:16px;color:' + o.color + '">' + esc(o.title) + '</b><p data-k="text">' + esc(o.text) + '</p>' +
      '<div data-k="acts">' + (o.retry ? '<button type="button" data-a="retry" style="' + btn + '">Повторить</button>' : '') +
      (o.latest && (sel.run_id || sel.as_of) ? '<a data-a="latest" href="' + esc(url(true)) + '" style="' + btn + '" title="Снять выбор прогона и открыть последний">Последний прогон</a>' : '') +
      (o.extra ? o.extra(esc, btn) : '') +
      '<a data-a="demo" href="' + esc(url(false)) + '" style="' + btn + '">Открыть тестовые данные</a>' +
      '<a data-a="index" href="index.html" style="' + btn + '">◂ мониторы</a></div>';
    const retry = box.querySelector('[data-a=retry]');
    if (retry) retry.onclick = () => location.reload();
    const latest = box.querySelector('[data-a=latest]');
    if (latest) {
      const forget = () => { try { localStorage.removeItem('desk.run.v1'); } catch (err) { } };
      // выбор прогона снять, затем открыть страницу заново: если прогон был выбран только в desk.run.v1, ссылка совпадает
      // с текущим адресом, и с #… в нём браузер не перезагрузил бы страницу, а лишь перешёл к якорю. Ctrl / Cmd / Shift /
      // Alt и не левая кнопка — новая вкладка или окно (#319): это делает браузер; desk.run.v1 снимается и для неё
      latest.onclick = e => {
        forget();
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        if (latest.href === location.href) location.reload(); else location.assign(latest.href);
      };
      latest.addEventListener('auxclick', e => { if (e.button === 1) forget(); });  // средняя кнопка: click не приходит
    }
    Array.from(document.body.children).forEach(n => { if (n.tagName !== 'SCRIPT') n.style.display = 'none'; });
    document.body.appendChild(wrap);
    document.write((before || '') + '<plaintext hidden style="display:none">');  // конец: остальное — текст, не код (см. выше)
    return { box, btn, esc };
  }

  /* #319: прогона нет — window.CONCEPTS_RUN_EMPTY {reason, message} (api/concepts_run.py: empty): no_runs — в базе нет
   * ни одного опубликованного прогона, not_found — нет выбранного (?run_id= / ?as_of= или desk.run.v1). Монитор без
   * прогона — пустое состояние (источник 'empty'), не демо-набор: тестовые цифры приняли бы за настоящие. Полоса той
   * же формы, что «Данные не загрузились» (#309): причина, «Последний прогон» (not_found), «Статус дня» (C14: что пришло
   * и что отклонено — работает и без прогона), «Открыть тестовые данные», «◂ мониторы». Живые обновления остаются
   * (lib/live.js — до <plaintext>): вышел первый прогон — страница сама переходит на него (прогон не выбран) или
   * показывает полосу «Доступен новый прогон» (выбран несуществующий). */
  function noRun(E) {
    const sel = window.CONCEPTS_SEL || {}, found = E.reason === 'not_found';
    const title = !found ? 'Прогонов ещё нет' : sel.run_id ? 'Прогон #' + sel.run_id + ' не найден' : sel.as_of ? 'Прогона за ' + sel.as_of + ' нет' : 'Прогон не найден';
    const text = (!found ? 'Запустите автопилот или загрузите отчёты (Настройки): монитор покажет первый прогон, как только он будет опубликован.'
      : 'Сервер: ' + (E.message || 'прогон не найден') + '. Откройте последний прогон или выберите другой.') +
      ' Цифр на экране нет: тестовые данные вместо прогона не подставляются, чтобы их не приняли за настоящие.';
    const day = 'c14-day-status.html' + (found && sel.as_of ? '?on=' + encodeURIComponent(sel.as_of) : '');
    bar({ source: 'empty', cls: 'k-norun', color: 'var(--warn,#b7791f)', title, text, latest: found,
      extra: (esc, btn) => (found ? '' : '<a data-a="settings" href="../settings.html" style="' + btn + '" title="Автопилот и загрузка отчётов">Настройки</a>') + '<a data-a="day" href="' + esc(day) + '" style="' + btn + '" title="Что пришло за дату, что отклонено и почему">Статус дня</a>' },
      '<script src="lib/live.js"><\/script>');
    console.warn('concepts: ' + title + (E.message ? ' — ' + E.message : ''));
  }

  /* #309: сервер не отдал прогон — /concepts-run.js ответил 401, 5xx, не дошёл (сеть) или пришёл не тем (страница
   * входа прокси и т. п.: ни CONCEPTS_RUN, ни CONCEPTS_RUN_EMPTY). Это не демо: демо-набор — только по выбору (?demo=1,
   * файл). Сразу, синхронно — полоса «Данные не загрузились» (источник 'error') вместо монитора (bar выше). Код ответа
   * тегу скрипта не виден, поэтому потом, асинхронно (fetch с таймаутом AUTH_WAIT_MS), спрашивается /api/v1/auth/state:
   * 401 или «вход включён, пользователя нет» — сессия кончилась: полоса «войдите снова» (источник 'auth') и переход на
   * вход, как desk-auth.js; ошибка или таймаут — полоса остаётся как есть. Выход из полосы: «Повторить», «Последний
   * прогон», «Открыть тестовые данные», «◂ мониторы». */
  function loadFailed() {
    const AUTH_WAIT_MS = 3000;
    window.CONCEPTS_SOURCE = 'error';
    const here = location.pathname + location.search + location.hash, toLogin = '/login.html?next=' + encodeURIComponent(here);
    const sel = window.CONCEPTS_SEL || {}, what = sel.run_id ? 'прогон #' + sel.run_id : sel.as_of ? 'прогон за ' + sel.as_of : 'прогон';
    const { box, btn, esc } = bar({ source: 'error', cls: 'k-loadfail', color: 'var(--neg,#c0392b)', title: 'Данные не загрузились', retry: true, latest: true,
      text: 'Сервер не отдал ' + what + ' (/concepts-run.js): ошибка сервера или нет связи с ним. Цифр на экране нет: тестовые данные вместо прогона не подставляются, чтобы их не приняли за настоящие.' });
    console.warn('concepts: данные не загрузились — ' + what);
    const loginNeeded = () => {
      window.CONCEPTS_SOURCE = 'auth'; box.dataset.source = 'auth';
      box.querySelector('[data-k=title]').textContent = 'Сессия закончилась — войдите снова';
      box.querySelector('[data-k=text]').textContent = 'Сервер не отдал ' + what + ' без входа. Переходим на страницу входа…';
      box.querySelector('[data-k=acts]').innerHTML = '<a href="' + esc(toLogin) + '" style="' + btn + '">Войти</a>';
      location.href = toLogin;
    };
    try {
      const ac = window.AbortController ? new AbortController() : null, timer = setTimeout(() => ac && ac.abort(), AUTH_WAIT_MS);
      fetch('../api/v1/auth/state', { cache: 'no-store', headers: { Accept: 'application/json' }, signal: ac ? ac.signal : undefined })
        .then(r => r.status === 401 ? { enabled: true, user: null } : r.ok ? r.json() : null)
        .then(a => { clearTimeout(timer); if (a && a.enabled && !a.user) loginNeeded(); })
        .catch(() => clearTimeout(timer));  // сбой или таймаут: остаётся «Данные не загрузились»
    } catch (e) { }
  }
})();
