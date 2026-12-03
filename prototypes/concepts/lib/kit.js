/*
 * KIT — общие компоненты концептов (нужны mock.js и ../echarts.min.js).
 * В строках сервера имя бумаги и ISIN идут вместе. KIT.aliasRow / KIT.aliasOf подставляют алиас из M.aliases.
 *
 *  KIT.f.*                — форматирование (тыс ₽/бп, mm, bn, б.п., даты)
 *  KIT.negFmt, KIT.setNegFmt(v) — отрицательные числа: 'acc' — (1,234.5) красным (по умолчанию), 'minus' — −1,234.5
 *  KIT.top({title, tag})  — шапка: дата и тип данных, «следующее обновление» и предупреждение без среза дня (#22),
 *                           фильтр книг и портфелей (общий для всех мониторов), поиск, тема
 *  KIT.dataLabel(run), KIT.headerStatus(status, now) — тип данных прогона и состояние шапки по статусу автопилота
 *  KIT.runAgo(ms), KIT.runBadge(info, now), KIT.runCoverage() — бейдж прогона в шапке (#192): сколько прошло с публикации
 *                           (тикает сам; новый прогон — по ленте событий lib/live.js) и что вошло в прогон;
 *                           KIT.runAge(), KIT.setRunAge(patch) — пороги «⚠ устарел» (#255), меню вида ⚙ в шапке
 *  KIT.list()             — позиции после фильтра шапки; KIT.onFilter(fn) — перерисовка при смене фильтра
 *  KIT.d(spec)            — кликабельная цифра: spec = {title, list|rows, val, fmt, unit, v?}; щелчок раскрывает вклад
 *  KIT.drill(spec)        — открыть разбор вклада (позиции, группировка по эмитенту/книге/валюте/типу/бакету)
 *  KIT.card(id)           — карточка позиции: параметры, графики истории, риск по бакетам, потоки, PnL
 *  KIT.table(el, opts)    — таблица: группы, мультисортировка (Shift+щелчок; группы сортируются тем же столбцом), поиск, итоги с разбором;
 *                           ширина и порядок колонок мышкой с запоминанием (KIT.viewStore), «⤓ CSV» — выгрузка; у таблиц позиций
 *                           (KIT.cols) «Колонки ▾» — скрыть и вернуть колонки, выбор по пользователю на сервере (KIT.colPrefs, TDM#763);
 *                           у числовых колонок там же кнопка «0.0» — формат чисел: знаков после точки и единицы (тыс / mm / bn), один
 *                           на колонку и на все таблицы позиций (KIT.colFmt, KIT.NF, KIT.nfNum, TDM#789)
 *  KIT.tableTools(el, opts) — то же для таблиц, свёрстанных вручную: «⤓ CSV» и ширина колонок с запоминанием (#131)
 *  KIT.tips, KIT.hint     — подсказки к мерам риска (конвенция DV01 RUONIA, Базис01, CS01, Z к RUONIA) и подпись с подсказкой
 *  KIT.chart(el, option)  — echarts с цветами темы; KIT.riskStack(el, opts) — риск по бакетам: стек кривых + итог + кумулятив
 *  KIT.seg(el, items, cur, fn) — переключатель режимов (таблица / график и т. п.)
 *  KIT.palette()          — поиск по всему (Ctrl+K или «/»): позиции, эмитенты, книги, команды страницы
 *  KIT.aliasName(p), KIT.aliasBind(el, p, onSaved) — имя бумаги в карточке: алиас и серое биржевое имя, ✎ — правка на
 *                           месте, ⟲ — история; KIT.setAlias(isin, alias) — подставить алиас во все позиции бумаги (R33)
 *  KIT.whenData(load, fn), KIT.loadingNote(text), KIT.dataError(text) — данные, что приходят после страницы (TDM#629): каркас и
 *                           «Загрузка…» сразу, fn — когда загрузчики lib/real.js (M.loadMarket, M.loadHistory…) ответили; сбой — полоса
 *                           «Не загрузилось … Повторить»; html[data-ready] — страница нарисована
 *  KIT.ratesCorePanel(el), KIT.ratesCoreModel(list) — свопы и РЕПО, оценённые ядром (#201): фиксинги RUONIA / КС, ядро и
 *                           отчёт, риск по кривым RUONIA и КС, «предварительно» (quality assumed); нет данных — словами
 *  KIT.fundingLine(p), KIT.fundingPanel(el) — фондирование (B1): строка карточки позиции и панель кокпита по книгам,
 *                           юрлицам и проблемам; «не настроено» — словами, не 0
 *  KIT.PNL_FACTORS, KIT.PNL_COLORS — факторы PnL в порядке показа: кэрри (купон/доход и roll-down, без фондирования),
 *                           фондирование (отдельно, #168), ставки, спред, FX, сделки, прочее; сумма факторов — итог
 */
(function () {
  'use strict';
  const M = window.MOCK;
  const K = window.KIT = {};
  // группы бумаг в порядке показа: демо знает GOV/CORP/DER/MM, прогон из базы — ещё SUB (субфедеральные) и OTH;
  // MM — денежный рынок и фондирование (РЕПО, #361)
  K.GROUPS = ['GOV', 'SUB', 'CORP', 'DER', 'MM', 'OTH'];
  M.groupLabel = Object.assign({ GOV: 'Гос', SUB: 'Суб', CORP: 'Корп', DER: 'Деривативы', MM: 'Денежный рынок', OTH: 'Прочее' }, M.groupLabel);
  // сделка, а не бумага (деривативы и FX, РЕПО): размер — номинал, в MV облигаций и потоках бумаг её нет (lib/real.js, lib/mock.js)
  M.deal = M.deal || (p => p.group === 'DER' || p.group === 'MM');
  // корзина сделки в группировках по эмитенту: «Деривативы» или «Денежный рынок и фондирование» (РЕПО), не контрагент
  M.dealName = M.dealName || (p => p.group === 'MM' ? 'Денежный рынок и фондирование' : 'Деривативы');
  // Минфин РФ: в демо — эмитент MINFIN, в прогоне — эмитент с флагом gov статики хаба
  M.isMinfin = M.isMinfin || (id => id === 'MINFIN' || !!(M.issuer && M.issuer[id] && M.issuer[id].gov));

  // ---------- валюта отчёта: все суммы деска (MV, риск, PnL, кэрри, потоки) пересчитываются по споту ----------
  K.REPRS = ['RUB', 'USD', 'EUR', 'CNY'];
  K.SYM = { RUB: '₽', USD: '$', EUR: '€', CNY: '¥' };
  K.repr = 'RUB';
  try { const r = localStorage.getItem('concepts-repr'); if (r && M.fx[r]) K.repr = r; } catch (e) { }
  M.repr = K.repr;
  M.toRepr = {}; Object.keys(M.fx).forEach(c => M.toRepr[c] = M.fx[c] / M.fx[K.repr]);
  if (K.repr !== 'RUB') (function convert(k) {
    const sc = (o, keys) => keys.forEach(x => { if (o[x] != null) o[x] *= k; });
    const arr = a => a && a.forEach((v, i) => a[i] = v == null ? v : v * k);  // null (не посчитано) остаётся null
    M.positions.forEach(p => {
      sc(p, ['mv', 'accrued', 'carryDay', 'carryCouponDay', 'carryPullDay', 'carryPureDay', 'rollDay', 'fundingDay', 'dv01', 'basis01', 'ofzSpr01', 'cs01', 'notionalRub', 'pnlMtd', 'pnlYtd', 'funding']);
      arr(p.cs01b); arr(p.ofzSprb); Object.keys(p.risk).forEach(c => arr(p.risk[c])); Object.keys(p.dv01ByCurve).forEach(c => p.dv01ByCurve[c] *= k);
      Object.keys(p.pnl).forEach(x => { if (typeof p.pnl[x] === 'number') p.pnl[x] *= k; });  // null (нет PnL) остаётся null
    });
    // позиции, закрытые раньше в периоде (M.pnlClosed, #568): их суммы MTD / YTD в той же валюте, что pnlMtd / pnlYtd открытых
    (M.pnlClosed || []).forEach(c => { sc(c, ['mtd', 'ytd']); if (c.mtdParts) Object.keys(c.mtdParts).forEach(x => { if (c.mtdParts[x] != null) c.mtdParts[x] *= k; }); });
    const H = M.hist; [H.dv01, H.dv01Book, H.mvType, H.mvCcy, H.pnl].forEach(g => Object.keys(g).forEach(x => arr(g[x]))); arr(H.cs01); arr(H.ofzSpr01);
    M.cashflows.forEach(c => c.amountRub *= k);
    M.universeRub.forEach(b => b.size *= k);
    if (M.funding) {  // фондирование прогона: итоги, книги (и накопленное с последнего списания), юрлица
      const F = M.funding; sc(F, ['total', 'inPositions', 'bookLevel']);
      Object.values(F.byBook || {}).forEach(b => { sc(b, ['total', 'inPositions', 'bookLevel']); if (b.writeOff) sc(b.writeOff, ['since_write_off']); });
      Object.keys(F.byEntity || {}).forEach(e => { F.byEntity[e] *= k; });
    }
  })(1 / M.fx[K.repr]);
  // подпись единицы в валюте отчёта: «тыс ₽/бп» → «тыс $/бп» (для canvas графиков и title; в разметке «₽» и так
  // подменяется ниже)
  K.u = s => s == null ? '' : String(s).replace(/₽/g, K.SYM[K.repr]);
  // что меняет валюта отчёта (#105): показывается в подсказке и в меню переключателя. Соглашение подписей: символ
  // валюты — валюта отчёта, сумма пересчитана; код (RUB, USD…) — своя валюта, не пересчитывается
  K.REPR_NOTE = [
    ['пересчитываются по споту', 'MV, DV01, CS01, базис и спред к КБД, PnL (день, MTD, YTD), кэрри, потоки, фондирование, объёмы и выплаты рублёвого рынка'],
    ['в своей валюте', 'номинал бумаги (mm RUB, mm USD…), ОВП «В вал., mm», оборот рынка (mm RUB), цены, доходности и спреды (%, б.п.), курсы'],
    ['ОВП', 'плитка «ОВП» показывает эквивалент в USD, график «ОВП и курсы» (C06) — в валюте отчёта'],
    ['подписи', 'символ (' + K.SYM[K.repr] + ') — валюта отчёта; код валюты (RUB, USD…) — своя валюта суммы'],
  ];
  K.setRepr = c => { try { localStorage.setItem('concepts-repr', c); } catch (e) { } location.reload(); };
  // вид риска ОФЗ (#32; lib/real.js: M.ofzView): «RUONIA + базис» — по умолчанию, «КБД» — ОФЗ на своей кривой
  K.OFZ_VIEWS = { basis: 'RUONIA + базис', kbd: 'КБД' };
  // базис ОФЗ − RUONIA как рыночная кривая (уровни и изменения в б.п.) — при любом виде риска; в демо — кривая страниц
  K.basisCurve = () => M.basisCurve || M.curve['RUB OFZ'];
  // Δ ОФЗ (КБД) за день, б.п.: из прогона (M.ofzChg), в демо — Δ RUONIA + Δ базиса; нет сдвига — null (#322, B1)
  K.ofzChg = () => M.ofzChg || M.curve['RUB RUONIA'].chg.map((v, i) => v == null || K.basisCurve().chg[i] == null ? null : v + K.basisCurve().chg[i]);
  // кривая «вчера» = сегодня − Δ/div (Δ в б.п., уровни в %: div 100): нет точки или сдвига — null, разрыв (#308, #322)
  K.yest = (pts, chg, div) => pts.map((v, i) => v == null || chg[i] == null ? null : v - chg[i] / (div || 100));
  // сдвигов кривой нет в прогоне (CURVE_MOVES без неё): ни одного посчитанного изменения
  K.noMoves = chg => !chg || chg.every(v => v == null);
  // тип купона позиции ('fix', 'float', 'linker', …) или null: у позиции не облигации и не дериватива купона нет (#325)
  K.cpnType = p => (p && p.cpn && p.cpn.type) || null;
  K.setOfzView = v => { try { localStorage.setItem('concepts-ofz-view', v); } catch (e) { } location.reload(); };
  // подписи «₽» в разметке страниц заменяются символом валюты отчёта
  if (K.repr !== 'RUB') {
    const sym = K.SYM[K.repr], re = /₽/g;
    const fixNode = n => { if (n.nodeValue.indexOf('₽') >= 0) n.nodeValue = n.nodeValue.replace(re, sym); };
    const fix = root => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) fixNode(n); };
    new MutationObserver(ms => ms.forEach(m => { m.addedNodes.forEach(n => n.nodeType === 3 ? fixNode(n) : n.nodeType === 1 && fix(n)); if (m.type === 'characterData') fixNode(m.target); }))
      .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    document.addEventListener('DOMContentLoaded', () => fix(document.body));
  }

  // ---------- форматирование ----------
  // формат чисел: запятая — разделитель тысяч, точка — дробной части (1,234.56)
  // отрицательные (#153) — настройка интерфейса K.negFmt: 'acc' — бухгалтерский формат (1,234.5), красным (по
  // умолчанию), 'minus' — −1,234.5. Хранится в K.viewStore (ключ 'ui:numfmt'), меняется кнопкой в шапке без
  // перезагрузки (K.setNegFmt). CSV — всегда с обычным минусом (K.withNegFmt). Ноль, в том числе отрицательное число,
  // округлённое до нуля, — без знака и без скобок; null / NaN — «—». suf — единица, которая в скобках стоит внутри:
  // (4.44%), (1.2 bn)
  K.NEG_FMTS = [['acc', '(1,234.5)'], ['minus', '−1,234.5']];
  K.negFmt = 'acc';
  const grp = (v, d, suf) => {
    if (v == null || !isFinite(v)) return '—';
    const s = Math.abs(v).toFixed(d || 0).split('.'); s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const t = s.join('.') + (suf || '');
    return v < 0 && /[1-9]/.test(s.join('')) ? (K.negFmt === 'minus' ? '−' + t : '(' + t + ')') : t;
  };
  // в валюте отчёта, отличной от рубля, суммы в тысячах мелкие: показываем с одним знаком после точки
  const KD = K.repr === 'RUB' ? 0 : 1;
  const sgn = (v, d) => (v > 0 ? '+' : '') + grp(v, d);
  // масштаб (тыс, mm, bn) — после проверки на null: null / 1e6 = 0 дал бы «0.0» вместо «—» (#327, B1)
  const sc = (fn, k) => (v, d) => v == null ? '—' : fn(v / k, d);
  const f = K.f = {
    n: grp, s: sgn,
    k: v => sc(grp, 1e3)(v, KD),                  // тыс
    ks: v => sc(sgn, 1e3)(v, KD),
    mn: (v, d) => sc(grp, 1e6)(v, d == null ? 1 : d),
    mns: (v, d) => sc(sgn, 1e6)(v, d == null ? 1 : d),
    bn: (v, d) => sc(grp, 1e9)(v, d == null ? 2 : d),
    bp: v => v == null ? '—' : grp(v, 0),
    bps: v => v == null ? '—' : sgn(v, 0),
    pct: (v, d) => v == null ? '—' : grp(v, d == null ? 2 : d, '%'),
    pcts: (v, d) => v == null ? '—' : (v > 0 ? '+' : '') + grp(v, d == null ? 2 : d, '%'),
    px: v => v == null ? '—' : grp(v, 3),
    money: v => { if (v == null || !isFinite(v)) return '—'; const a = Math.abs(v); return a >= 1e9 ? grp(v / 1e9, 2, ' bn') : a >= 1e6 ? grp(v / 1e6, 1, ' mm') : a >= 1e3 ? grp(v / 1e3, 0, 'k') : grp(v, 0); },
    moneys: v => (v > 0 ? '+' : '') + f.money(v),
    dv: v => sc(grp, 1e3)(v, KD),                 // DV01 в тыс ₽/бп
    dvs: v => sc(sgn, 1e3)(v, KD),
    date: s => s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(2, 4) : '—',
    dshort: s => { if (!s) return '—'; const m = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']; return (+s.slice(8, 10)) + ' ' + m[+s.slice(5, 7) - 1]; },
    yrs: t => t == null ? '—' : t < 1 ? Math.round(t * 12) + 'м' : grp(t, 1) + 'г',
    cls: v => v > 0 ? 'pos' : v < 0 ? 'neg' : '',
  };
  // деление оси графика (#218): v / scale с тем числом знаков после точки, которое есть у самого деления (0.2 → «0.2»,
  // 1 → «1»), но не больше, чем нужно по величине (от 10 — целые, от 1 — один, от 0.1 — два, меньше — три): в валюте отчёта,
  // отличной от рубля, мелкие деления не превращаются в ряд «0», а крайние деления (min/max оси) не тянут хвост знаков
  K.tick = (v, scale) => {
    const x = v / (scale || 1), a = Math.abs(x), cap = a >= 10 ? 0 : a >= 1 ? 1 : a >= 0.1 ? 2 : 3;
    return grp(x, Math.min(cap, (String(+x.toFixed(6)).split('.')[1] || '').length));
  };
  // подпись столбца PnL-водопада, mm (#272): знаков после точки столько, чтобы малый фактор не превращался в «+0.0»
  // (от 1 mm — один, от 0.1 — два, меньше — три). Фактор без подписи, если он и с тремя знаками равен нулю (меньше 500
  // в валюте отчёта) или подпись шире room — ширины столбца в px (K.labelWidth): иначе она слипается с соседней.
  // total — «Итого»: подписан всегда; от 1 mm — один знак, меньше — два (PnL дня в KPI — всегда два). Точное значение —
  // K.wfTip. Не посчитано (null, #327) — без подписи: столбца нет, «—» рисует водопад
  K.wfLabel = (v, room, total) => {
    if (v == null || !isFinite(v)) return '';
    const x = v / 1e6, a = Math.abs(x);
    if (!total && a < 5e-4) return '';
    const t = sgn(x, a >= 0.95 ? 1 : total || a >= 0.095 ? 2 : 3);
    return !total && room && K.labelWidth(t, 11) > room ? '' : t;
  };
  // значение столбца водопада в подсказке, mm: без порога, от 1 mm — два знака, меньше — три
  K.wfTip = v => { if (v == null || !isFinite(v)) return '—'; const x = v / 1e6; return sgn(x, Math.abs(x) >= 0.95 ? 2 : 3); };  // не посчитано — «—» (#327)
  // столбец водопада без значения (#327): «—» на уровне нарастающего итога, вместо прямоугольника
  // признак неполноты суммы (M.sumX, #327): посчитано не у всех позиций — «не посчитано у N из M позиций»
  K.missNote = x => x && x.miss && x.n ? ' <span class="mut3">· не посчитано у ' + x.miss + ' из ' + (x.n + x.miss) + ' поз.</span>' : '';
  // FX — нетто двух частей (FX бумаги и FX её валютного фондирования, TDM#414): у позиции только с одной из них сумма неполна
  K.fxPartialNote = L => { const n = (L || []).filter(p => p.pnl && p.pnl.fxPartial).length; return n ? ' <span class="mut3" title="у этих позиций посчитана только одна из двух частей FX (бумага или её валютное фондирование)">· FX неполный у ' + n + ' поз.</span>' : ''; };
  K.wfNull = (api, i, y, fill) => { const a = api.coord([i, y]); return { type: 'text', style: { x: a[0], y: a[1] - 4, text: '—', fill, fontSize: 11, align: 'center', verticalAlign: 'bottom' } }; };
  // заседание ЦБ одной фразой: консенсус и ожидание кривой, если они есть в данных, иначе ставка и прошлое решение
  K.cbrLine = () => {
    const c = M.cbr || {}, n = c.next || {}, last = (c.past || [])[0];
    const known = v => v && v !== '—' && v !== 'нет данных';
    if (known(n.consensus) || known(n.priced)) return ('консенсус ' + K.esc(n.consensus) + ', в кривой ' + K.esc(n.priced)).replace(/\.$/, '') + '.';  // «б.п.» в конце — без второй точки
    return (c.keyRate != null ? 'ключевая ' + f.pct(c.keyRate) : '') + (last ? ' (' + f.date(last.date) + ': ' + K.esc(last.decisionText || last.decision) + ')' : '') +
      '; консенсуса и ожиданий кривой в данных нет.';
  };
  // курс PnL FX одной фразой (R26): по какому курсу посчитан FX (рыночный MOEX 19:00, иначе 14:00 / CETS / ЦБ — по
  // валюте) и курс ЦБ, действующий на дату, рядом; demo — пусто
  K.fxLine = (ccys) => {
    const P = M.fxPnl, C = M.fxCbr;
    if (!P) return '';
    const cs = (ccys || M.ccys).filter(c => c !== 'RUB' && P.rate[c] != null);
    if (!cs.length) return '';
    return 'PnL FX по курсу ' + cs.map(c => c + ' ' + f.n(P.rate[c], c === 'CNY' ? 4 : 2) + ' ' + f.pcts(P.chgPct[c], 2) +
      (P.source && P.source[c] && P.source[c] !== P.label ? ' (' + K.esc(P.source[c]) + ')' : '') +
      (C && C !== P && C.rate[c] != null ? ' · ЦБ ' + f.n(C.rate[c], c === 'CNY' ? 4 : 2) + ' ' + f.pcts(C.chgPct[c], 2) : '')).join(', ') +
      ' — ' + K.esc(P.label) + (C && C !== P ? '; курс ЦБ (действующий на дату) — для официального PnL' : '');
  };
  // разрез, которого в данных нет (секторов и рейтингов в статике хаба нет): у всех позиций «—» / «без рейтинга»
  K.unknownDim = v => v == null || v === '—' || v === 'нет данных' || v === 'без рейтинга';
  // рейтинги (R25): грейды национальной шкалы по убыванию, корзины деска и их цвета; «б/р» — рейтинга нет у бумаги и
  // эмитента (рейтинги в статике есть), «нет данных» / «—» — рейтингов в данных нет вовсе
  K.RATINGS = ['AAA', 'AA+', 'AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BBB-', 'BB+', 'BB', 'BB-', 'B+', 'B', 'B-', 'CCC+', 'CCC', 'CCC-', 'CC', 'C', 'RD', 'SD', 'D'];
  K.RATING_BUCKETS = [['AAA', '#4c9dff'], ['AA', '#22c3d6'], ['A', '#3fb67a'], ['BBB', '#e3b341'], ['≤BB', '#f0645a'], ['б/р', '#8a96a3']];
  // дефолтные и дистрессные выпуски (#111): доходность MOEX вида «29 574 %» — не уровень рынка. Признак — рейтинг
  // дефолта (RD / SD / D), доходность от 50 % или G-спред шире 2000 б.п. (та же граница дистресса, что у медиан
  // Z-спреда запасной оценки, backend desk/valuation/fallback.py Z_BAND_BP). Такие выпуски помечены, их доходность не
  // показывается числом, в медианы и шкалы таблиц они не входят. b — выпуск рынка (ytm/ytmMoex, spread) или позиция (gspread)
  K.DISTRESS = { ratings: ['RD', 'SD', 'D'], ytmPct: 50, spreadBp: 2000 };
  K.distress = b => {
    if (!b) return null;
    const y = b.ytmMoex != null ? b.ytmMoex : b.ytm, sp = b.spread != null ? b.spread : b.gspread;
    if (K.DISTRESS.ratings.includes(b.rating)) return { kind: 'default', text: 'дефолт', why: 'рейтинг ' + b.rating + ' — дефолт', ytm: y };
    if (y != null && isFinite(y) && y >= K.DISTRESS.ytmPct) return { kind: 'distress', text: 'дистресс', why: 'доходность MOEX ' + K.f.pct(y) + ' (от ' + K.DISTRESS.ytmPct + ' %)', ytm: y };
    if (sp != null && isFinite(sp) && sp > K.DISTRESS.spreadBp) return { kind: 'distress', text: 'дистресс', why: 'G-спред ' + K.f.bp(sp) + ' б.п. (шире ' + K.DISTRESS.spreadBp + ')', ytm: y };
    return null;
  };
  // пометка вместо числа: подсказка говорит, почему и что выпуск не входит в медианы и шкалы
  K.distressTag = d => '<span class="k-tag" style="border-color:var(--warn);color:var(--warn)" title="' + esc(d.why + ': доходность не показатель рынка, выпуск не входит в медианы и шкалы') + '">' + d.text + '</span>';
  K.ratingRank = r => { const i = K.RATINGS.indexOf(r); return i < 0 ? 99 : i; };
  K.ratingBucket = r => K.RATINGS.indexOf(r) < 0 ? 'б/р' : r === 'AAA' ? 'AAA' : /^AA[+-]?$/.test(r) ? 'AA' : /^A[+-]?$/.test(r) ? 'A' : /^BBB/.test(r) ? 'BBB' : '≤BB';
  K.ratingColor = r => (K.RATING_BUCKETS.find(b => b[0] === K.ratingBucket(r)) || K.RATING_BUCKETS[5])[1];
  const RB_BASIS = { issue: 'рейтинг выпуска', issuer: 'рейтинг эмитента', issuer_bonds: 'уровень эмитента по выпускам' };
  // «AA- · АКРА» и подсказка: все агентства (как пишут рейтинг, дата, прогноз), чей рейтинг
  K.ratingText = (r, info) => !r || r === '—' ? '—' : info && info.agency ? r + ' · ' + info.agency : r;
  K.ratingTip = (r, info) => !info ? (r === 'б/р' ? 'нет рейтинга АКРА / Эксперт РА / НКР / НРА у бумаги и эмитента в статике хаба' : '') :
    (info.agencies || []).map(a => a[0] + ' ' + a[1] + (a[3] ? ' от ' + f.date(a[3]) : '') + (a[4] ? ', прогноз ' + a[4] : '')).join('; ') + (info.basis ? ' · ' + (RB_BASIS[info.basis] || info.basis) : '') + ' · лучший по национальной шкале';
  K.dimMissing = (list, key) => list.length > 0 && list.every(p => K.unknownDim(p[key]));
  // панель без данных: «нет данных» и причина вместо пустого графика или нулей
  K.noData = (el, why) => { if (el) el.innerHTML = '<div class="k-empty"><b>нет данных</b>' + (why ? '<br><span class="mut">' + K.esc(why) + '</span>' : '') + '</div>'; };
  // PnL MTD / YTD, посчитанные не за весь период (прогонов нет за часть дней, позиции в базе позже начала): метка «*»
  K.partial = key => {
    const q = M.pnlPeriods && M.pnlPeriods[key];
    if (!q || q.complete) return '';
    const t = 'частично: сумма ' + q.runs + ' прогонов' + (q.from ? ' с ' + f.date(q.from) : '') + ((q.why && q.why.length) ? '; ' + q.why.join('; ') : '');
    return '<sup class="mut3" title="' + K.esc(t) + '" style="cursor:help">*</sup>';
  };
  K.esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const esc = K.esc;
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  K.h = h;

  // ---------- подсказки к мерам риска (R29, R30, #32, #171): в какой конвенции риск RUONIA, КБД, КС и валютных кривых ----------
  // RUONIA OIS ядру
  // передаётся запросом бутстрэпа (orchestrator: EodContext.quote_curves), бакет сдвигает котировки OIS и кривая пересобирается;
  // КБД — спека rub_ofz_kbd_v3 (par-доходности инструментов с годовым купоном 1Y–20Y+); фикс-ОФЗ дисконтируются по КБД.
  // Валютные кривые — по M.curveUnits прогона (orchestrator.EodContext.curve_units; настройка quote_curve_risk, #171).
  K.tips = {
    ruonia: 'Риск RUONIA — в котировках OIS: +1 б.п. к par-котировкам MOEX OIS RUONIA по 11 бакетам 1M…20Y+ с треугольными весами ' +
      '(на любом сроке сумма весов — 1), кривая пересобирается (log-linear по DF, flat-forward за последним узлом), центральная разность; ' +
      'Z-спред бумаги держится. ' +
      'В виде «RUONIA + базис» в RUONIA входит и риск RUONIA у ОФЗ на КБД (с 0.2.7 — свой, посчитанный ядром, #213): сдвиг котировок ' +
      'OIS RUONIA при неизменном базисе двигает КБД вместе с ней. ' +
      'В день без кривой RUONIA бумаги дисконтируются по КБД. До 0.2.6 бамп RUONIA был по непрерывной нулевой ставке (DV01 на ~14 % больше).',
    keyRate: '+1 б.п. к котировкам свопов на ключевую ставку MOEX KEYRATE по срокам. ' +
      'При сдвиге OIS кривая КС калибруется заново на сдвинутой RUONIA.',
    keyRateNet: 'У флоатера около номинала нетто DV01 может быть около +4 % от абсолютного DV01 дисконтирования. ' +
      'У свопов OIS и KRS разный расчёт процентов и график платежей. Подобранные по срокам и суммам свопы KRS и OIS ' +
      'сводят оба риска хеджированной позиции к нулю в первом порядке.',
    basis01: 'Базис01 (ОФЗ − RUONIA), тыс ₽/бп: риск ОФЗ к базису — спреду КБД к RUONIA в годовых нулевых ставках: +1 б.п. ' +
      'к par-доходностям КБД по бакетам 1Y–20Y+ при неизменных котировках OIS RUONIA (1M–6M у КБД слиты в 1Y). Он равен риску ' +
      'ОФЗ на кривой КБД (вид «КБД»). С 0.2.7 (ядро 0.39, #213) риск RUONIA и риск базиса — два разных риска ядра: RUONIA — ' +
      'сдвиг котировок OIS, кривая RUONIA пересобирается и её сдвиг годовой нулевой ставки ложится на КБД, базис держится. ' +
      'За 10Y (последняя котировка OIS) кривая RUONIA продолжена котировками 15Y и 20Y из КБД с базисом 10Y (хвост ZX), ' +
      'поэтому на длинном конце RUONIA ≈ базис. Итоги RUONIA и базиса обычно отличаются на доли процента, по срокам — заметнее. ' +
      'Базис — отдельный фактор, как CS01: к DV01 его не прибавлять (сдвиг RUONIA и базиса вместе — это КБД на 2 б.п.). ' +
      'В прогонах 0.2.6 RUONIA у ОФЗ — тот же риск, что базис (приближение basis_view); так же у ОФЗ на запасной оценке. ' +
      'Собственный спред бумаги к КБД — отдельно, «Спред к КБД01». У ОФЗ-ПК (флоатер на RUONIA) базис — его спред к RUONIA. ' +
      'ОФЗ-ИН в базис не входит: ядро линкеры пока не считает (#38), её DV01 на КБД — номинальный прокси по дюрации, он только ' +
      'в риске ставок (в RUONIA или на КБД, по виду). В прогонах до 0.2.6 базис — +1 б.п. к Z-спреду ОФЗ к RUONIA.',
    ofzSpr01: 'Спред к КБД01, тыс ₽/бп: +1 б.п. к собственному Z-спреду ОФЗ к КБД (годовой, ACT/365F) разом по всем срокам, ' +
      'кривые стоят; по бакетам — пропорционально риску дисконтирования (ядро). Сценарий «спред ОФЗ» двигает его. ' +
      'Есть у ОФЗ на КБД с прогонов 0.2.6; у ОФЗ-ПК весь спред — к RUONIA: в виде «RUONIA + базис» он в базисе, в виде «КБД» — здесь.',
    kbd: 'Кривая ОФЗ (КБД MOEX): риск — +1 б.п. к par-доходности инструмента с годовым купоном на КБД по бакетам 1Y–20Y+ ' +
      '(1M–6M слиты в 1Y: ОФЗ там нет), кривая не перестраивается — локальный оверлей годовых нулевых ставок (ядро 0.37, rub_ofz_kbd_v3). ' +
      'Фикс-ОФЗ (ПД, АД, ИН) дисконтируются по КБД + своему Z-спреду. В виде «RUONIA + базис» он — базис ОФЗ (тот же риск), ' +
      'а риск RUONIA посчитан отдельно (с 0.2.7): поэтому DV01 в двух видах отличается на доли процента. ' +
      'КБД-флоатеры (#33): купоны проецируются по КБД, дисконт — RUONIA + Z. В виде «RUONIA + базис» их базис — риск проекции ' +
      'по КБД при неизменной RUONIA, а риск RUONIA посчитан отдельно: котировки RUONIA двигают и дисконт, и КБД проекции.',
    cs01: 'CS01, тыс ₽/бп: +1 б.п. к кредитному Z-спреду к RUONIA (годовой, ACT/365F) разом по всем срокам, кривая стоит; ' +
      'у фикс-бумаг ≈ DV01 RUONIA (оба — к годовым ставкам). Для CDS: +1 б.п. ко всем котировкам C22 ' +
      'с перестроением кредитной кривой. Продавец защиты теряет, покупатель выигрывает.',
    // кэрри и фондирование — разные строки (#168): кэрри без фондирования, фондирование — рядом, своей строкой
    carry: 'Кэрри: купонный / процентный доход позиции и roll-down (скатывание по кривой) за период, без фондирования. ' +
      'Фондирование — отдельная строка «Фондирование»; кэрри за вычетом фондирования = кэрри + фондирование.',
    netCarry: 'Нетто-кэрри за день = кэрри + фондирование со своим знаком. В нетто входят только позиции с обеими величинами. ' +
      'В разбивке показаны суммы каждого компонента по всем позициям, где он посчитан. Годовая оценка — дневное нетто × 365. ' +
      'Фондирование на уровне книг (остатки ДС и закрытые позиции) в карточку не входит.',
    funding: 'Фондирование: стоимость фондирования позиции за период (тело × ставка фондирования по правилам книги), ' +
      'обычно отрицательная. В кэрри не входит. «—» — не посчитано (не настроено или проблема), а не 0.',
    fundRate: '\nСтавка — на конец периода (последний день), средняя по строкам фондирования с весом тела в рублях; ' +
      'фондирование за день — среднее за период, поэтому «тело × ставка» может с ним не совпасть.',
  };
  // FX — один источник «FX (нетто ОВП)» (решение владельца 28.10.2026, TDM#414): сервер отдаёт pnl.fx = FX бумаги +
  // FX её валютного фондирования (publish/summary.fx_net); части по отдельности страницы не показывают
  K.tips.fx = 'FX (нетто ОВП): переоценка нетто открытой валютной позиции — FX бумаги вместе с FX её валютного ' +
    'фондирования, одной суммой. Две большие встречные суммы по отдельности не показываются.';
  // факторы PnL в порядке показа (#168: фондирование — свой фактор после кэрри); сумма факторов позиции — её итог
  K.tips.yield_move = 'Изменение доходности (без разложения на ставки и спред)';
  K.PNL_FACTORS = [['carry', 'Кэрри'], ['funding', 'Фондирование'], ['rates', 'Ставки'], ['spread', 'Спред'], ['yield_move', 'Доходность (без кривой)'], ['fx', 'FX (нетто ОВП)'], ['trading', 'Сделки'], ['other', 'Прочее']];
  K.PNL_COLORS = { carry: '#3fb67a', funding: '#d9667a', rates: '#4c9dff', spread: '#e3b341', yield_move: '#ff985e', fx: '#b48cff', trading: '#22c3d6', other: '#a0b4c8' };
  K.hasYieldMove = (rows, value = (p, k) => p.pnl[k]) => rows.some(r => {
    const v = value(r, 'yield_move');
    return Number.isFinite(v) && v !== 0;
  });
  K.pnlFactors = (rows, value) => K.hasYieldMove(rows, value) ? K.PNL_FACTORS : K.PNL_FACTORS.filter(([k]) => k !== 'yield_move');
  K.pnlYieldTip = y => y && Number.isFinite(y.y0_pct) && Number.isFinite(y.y1_pct)
    ? 'Доходность для переоценки: ' + f.n(y.y0_pct, 4) + '% → ' + f.n(y.y1_pct, 4) + '% (' + f.s(y.dy_bp, 2) + ' б.п.)' +
      (y.prev_price_date ? ' · цена D−1 от ' + f.date(y.prev_price_date) : '')
    : '';
  const krsQuoteRisk = (M.curveUnits || {})['RUB KEY'] === 'key_rate_quote';
  K.tips.dv01 = 'Нетто DV01 ставок, тыс ₽/бп: сумма бакетов по кривым ставок (RUONIA, КС, валютные), без базиса ОФЗ и CS01.\n' +
    K.tips.ruonia + (krsQuoteRisk ? '\n' + K.tips.keyRate + ' ' + K.tips.keyRateNet : '');
  // Спреды рублёвых бумаг (TDM#762, TDM#801): основной «Спред» рублёвой фикс-бумаги, ОФЗ в том числе, — Z к RUONIA OIS (подпись «к RUONIA»);
  // ОФЗ-ПД/АД/ИН по-прежнему дисконтируются на КБД, и их Z к КБД — своя колонка. Z к КБД и Z к RUONIA каждой фикс-бумаги — свои колонки.
  K.tips.zspread = 'Спред бумаги, б.п., годовой, ACT/365F (R32). Кривая подписана в ячейке. У рублёвой фикс-бумаги, в том числе у ОФЗ-ПД, ' +
    'ОФЗ-АД и ОФЗ-ИН, это Z-спред к RUONIA OIS («к RUONIA»; оценка и риск ОФЗ от этого не меняются: они по-прежнему дисконтируются на КБД). ' +
    'В день, за который кривой RUONIA OIS нет, и в прогоне, где Z к RUONIA ещё не посчитан, — спред к кривой, на которой бумага дисконтируется ' +
    '(КБД, подпись «к КБД»). У флоатера — дисконт-маржа к кривой проекции его купонов («DM»); у бумаги не в рублях — Z к кривой её валюты ' +
    '(подпись «Z»). Сравнивайте спреды с одной подписью. Z к КБД и Z к RUONIA каждой фикс-бумаги — в колонках «Z к КБД» и «Z к RUONIA».';
  K.tips.zkbd = 'Z-спред к КБД, б.п., годовой, ACT/365F (R32): потоки фикс-бумаги, дисконтированные по КБД плюс Z, дают её грязную ' +
    'цену. У ОФЗ-ПД, ОФЗ-АД и ОФЗ-ИН это спред их кривой дисконтирования (близок к нулю по построению), у остальных рублёвых ' +
    'фикс-бумаг — отдельный расчёт на КБД за ту же дату. Колонка «Спред» у них с подписью «к RUONIA» — это колонка «Z к RUONIA». ' +
    'У флоатера один Z — прежний (купоны по прогнозу), к его кривой дисконтирования: в день, когда это КБД, он в этой колонке, иначе здесь пусто. У бумаги на запасной оценке (без потоков) ' +
    'есть только спред к её собственной кривой, второй пуст. В прогоне, где этого поля ещё нет, показан только спред бумаги ' +
    'к её кривой дисконтирования, если она КБД; пока дата не пересчитана, иначе — прочерк.';
  K.tips.zdisc = 'Z-спред к кривой RUONIA OIS, б.п., годовой, ACT/365F (R32). У фикс-бумаги, в том числе ОФЗ-ПД, ОФЗ-АД и ОФЗ-ИН, — ' +
    'обычный Z-спред: потоки бумаги, дисконтированные по RUONIA OIS плюс Z, дают её грязную цену. У рублёвой фикс-бумаги он же стоит ' +
    'в колонке «Спред» с подписью «к RUONIA». У флоатера — купоны по прогнозу своей кривой проекции (КС или RUONIA), дисконт ' +
    'по RUONIA OIS + Z; дисконт-маржа (DM) флоатера — спред к его кривой проекции, у флоатера на RUONIA (ОФЗ-ПК) Z и DM равны. ' +
    'У бумаги на запасной оценке (без потоков) есть только спред к её собственной кривой, второй пуст. Нет кривой RUONIA OIS за ' +
    'дату — прочерк: к другой кривой Z не считается. В прогоне, где этого поля ещё нет, показан только спред бумаги к её кривой, ' +
    'если она RUONIA OIS; пока дата не пересчитана, иначе — прочерк.';
  K.zdiscTip = K.tips.zdisc;
  K.zkbdTip = K.tips.zkbd;
  // каким должен быть DV01 флоатера во времени (R44): подпись под графиком истории карточки
  K.tips.floaterDv01 = 'У флоатера на RUONIA DV01 ≈ −(время до ближайшей фиксации) × MV × 1 б.п. Он пилообразный: ' +
    'к дате фиксации плавно уходит к нулю, после неё прыгает на полный купонный период. При начислении за период DV01 обычно около нуля. ' +
    (krsQuoteRisk ? K.tips.keyRateNet + ' ' : '') +
    'Основной риск флоатера — спредовый: CS01 (базис у ОФЗ-ПК) и DM — по всему сроку до погашения, ' +
    'он больше. Плавное снижение к нулю — подход фиксации купона, ступень — изменение числа бумаг (видно в «на 1 бумагу» и подсказке).';
  // подсказка к кривой риска: RUONIA и КС — конвенция бампа, базис ОФЗ, CS01; прочие — название кривой
  K.curveTip = id => id === 'CS01' ? K.tips.cs01 : id === 'OFZSPR' ? K.tips.ofzSpr01
    : id === 'RUB OFZ' && M.ofzView === 'kbd' ? K.tips.kbd : id === 'RUB OFZ' || (M.curve[id] && M.curve[id].kind === 'basis') ? K.tips.basis01
    : id === 'RUB RUONIA' ? (M.curve[id] ? M.curve[id].name + '.\n' : '') + K.tips.ruonia
    : id === 'RUB KEY' ? (M.curve[id] ? M.curve[id].name + '.\n' : '') +
      (krsQuoteRisk ? K.UNIT_TIPS.key_rate_quote + '\n' + K.tips.keyRateNet
        : K.source === 'real' ? 'В этом прогоне используется прежний расчёт риска КС.' : 'Демонстрационные данные.')
      : (M.curve[id] ? M.curve[id].name + ': ' + (K.UNIT_TIPS[(M.curveUnits || {})[id]] || K.UNIT_TIPS.zero) : '');
  // единица бакета валютной кривой в прогоне (M.curveUnits; прогоны до #171 — нулевые ставки)
  K.UNIT_TIPS = {
    zero: '+1 б.п. к нулевой ставке кривой по бакетам (кривая не пересобирается)',
    key_rate_quote: K.tips.keyRate,
    par_yield_quote: '+1 б.п. к par-доходностям прокси (котировки хаба) по бакетам, кривая пересобирается — риск в котировках ' +
      '(ядро 0.38, настройка quote_curve_risk). Прокси — не OIS-кривая (proxy_curves_for_risk).',
    xccy_quote_fx: 'у FX-сделок — +1 б.п. к par-котировкам XCCY CNY/RUB по бакетам, кривая пересобирается (ядро 0.38, настройка ' +
      'quote_curve_risk); у облигаций в CNY — +1 б.п. к нулевой ставке построенной кривой: котировки XCCY ядро 0.38 берёт только ' +
      'для FX-сделок, поэтому DV01 облигаций и FX-сделок на этой кривой — в разных единицах.',
  };
  // подпись с подсказкой (title): пунктир снизу, курсор «?» (K.tip — другое: плавающая подсказка у мыши)
  K.hint = (label, tip) => tip ? '<span class="k-hint" title="' + esc(tip) + '">' + label + '</span>' : label;
  // поля карточки: [подпись, значение, во всю ширину, подсказка]
  K.fieldsHtml = F => '<div class="k-fields">' + F.map(([l, v, wide, tip]) => '<div' + (wide ? ' class="wide"' : '') + '><div class="l">' + K.hint(l, tip) + '</div><div class="v">' + v + '</div></div>').join('') + '</div>';

  // ---------- цвета ----------
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  K.css = css;
  K.ccyColor = c => css('--' + String(c).toLowerCase()) || css('--accent');
  const CCY_NAMES = { RUB: 'Рубли', USD: 'Доллары', EUR: 'Евро', CNY: 'Юани', CHF: 'Франки', GBP: 'Фунты', HKD: 'Гонконгские доллары', JPY: 'Иены', AED: 'Дирхамы', KZT: 'Тенге', BYN: 'Белорусские рубли', TRY: 'Лиры', INR: 'Рупии' };
  K.ccyName = c => CCY_NAMES[c] || c;
  // rep — код валюты в отчёте, сведённый монитором в c (CNH = CNY, TDM#601): в подсказке, чтобы сверка с отчётом оставалась возможной
  K.ccyTag = (c, rep) => '<span class="k-ccy" style="background:' + esc(K.ccyColor(c)) + '"' + (rep && rep !== c ? ' title="в отчёте — ' + esc(rep) + '"' : '') + '>' + esc(c) + '</span>';
  K.curveColors = { 'RUB RUONIA': '#4c9dff', 'RUB KEY': '#22c3d6', 'RUB OFZ': '#9b7bff', 'USD SOFR': '#3fb67a', 'EUR ESTR': '#d58cff', 'CNY XCCY': '#f0645a', 'CS01': '#e3b341', 'OFZSPR': '#c98a3a' };
  K.PAL = ['#4c9dff', '#3fb67a', '#e3b341', '#f0645a', '#b48cff', '#22c3d6', '#ff8f3f', '#8bc34a', '#ef6fb0', '#7f8cff', '#c9a26b', '#5fd4a8', '#ff6b8b', '#a0b4c8'];
  // кривые прогона, которых нет в списке цветов (CNY implied, прокси, CHF…), — цвет из палитры, детерминированно по имени
  M.curves.forEach(c => { if (!K.curveColors[c.id]) K.curveColors[c.id] = K.PAL[(M.util && M.util.hash ? M.util.hash(c.id) : c.id.length) % K.PAL.length]; });
  const issuerIdx = {}; M.issuers.forEach((x, i) => issuerIdx[x.id] = i);
  K.issuerColor = id => id && issuerIdx[id] != null ? K.PAL[issuerIdx[id] % K.PAL.length] : '#7a8794';
  K.kindColor = { PD: '#4c9dff', PK: '#22c3d6', IN: '#7f8cff', SOVFX: '#b48cff', FIX: '#3fb67a', FLT: '#e3b341', IRS: '#f0645a', KSW: '#ff8f3f', BAS: '#ef6fb0', FXF: '#a0b4c8', XCCY: '#c9a26b', OTC: '#9bbf4a', FX: '#a0b4c8', REPO: '#1f9e89', OTH: '#8a96a3' };
  // фон ячейки тепловой карты: синий — короткий риск/убыток не важно; знак цвета задаётся pos/neg
  K.heat = (v, max, opt) => {
    if (!v || !max) return '';
    const a = Math.min(1, Math.abs(v) / max), alpha = (0.08 + 0.62 * Math.pow(a, 0.7)).toFixed(3);
    const pos = (opt && opt.invert) ? v < 0 : v > 0;
    const c = pos ? '63,182,122' : '240,100,90';
    return 'background:rgba(' + c + ',' + alpha + ')';
  };
  // риск (не «хорошо/плохо»): синий — длинная дюрация (DV01 < 0), янтарный — короткая (DV01 > 0)
  // K.heatRisk и K.heatMono (фон только по величине) — не смысловой цвет (#216): метка K.HEAT_PLAIN в style
  // говорит K.accKeep, что бухгалтерский красный у отрицательного числа на таком фоне остаётся. Чтобы красный читался,
  // фон не плотнее 0.44, а цвет цифры — --neg-heat (kit.css): контраст не ниже 3:1 в обеих темах
  K.HEAT_PLAIN = '--k-heat:plain;';
  K.heatRisk = (v, max) => { if (!v || !max) return ''; const a = Math.min(1, Math.abs(v) / max), al = (0.07 + 0.37 * Math.pow(a, 0.7)).toFixed(3); return K.HEAT_PLAIN + 'background:rgba(' + (v < 0 ? '76,157,255' : '227,160,60') + ',' + al + ')'; };
  K.heatMono = (v, max, rgb) => { if (!v || !max) return ''; const a = Math.min(1, Math.abs(v) / max); return K.HEAT_PLAIN + 'background:rgba(' + (rgb || '76,157,255') + ',' + (0.06 + 0.38 * Math.pow(a, 0.7)).toFixed(3) + ')'; };
  K.bar = (v, max, one) => { if (!max) return ''; const w = Math.min(50, Math.abs(v) / max * 50); return one ? '<div class="k-bar one"><i class="a" style="left:0;width:' + (w * 2) + '%"></i></div>' : '<div class="k-bar"><i class="' + (v >= 0 ? 'p' : 'n') + '" style="' + (v >= 0 ? 'left:50%' : 'right:50%') + ';width:' + w + '%"></i></div>'; };
  // спарклайн ряда: пропуск (null, не число) — разрыв линии (#326), а не точка NaN; одиночная точка между пропусками —
  // точкой (второй путь: h0 с круглым концом, вдвое толще линии); меньше двух непустых точек во всём ряду — пусто
  K.spark = (arr, w, hgt, color) => {
    w = w || 80; hgt = hgt || 22; arr = arr || [];
    const ok = v => v != null && isFinite(v), a = arr.filter(ok); if (a.length < 2) return '';
    const mn = Math.min(...a), mx = Math.max(...a), r = mx - mn || 1;
    let d = '', dots = '', seg = '', run = 0;
    const end = () => { if (run === 1) dots += seg + 'h0'; else d += seg; seg = ''; run = 0; };
    arr.forEach((v, i) => {
      if (!ok(v)) { end(); return; }
      seg += (run ? 'L' : 'M') + (i / (arr.length - 1) * w).toFixed(1) + ',' + (hgt - (v - mn) / r * (hgt - 2) - 1).toFixed(1);
      run++;
    });
    end();
    const c = color || css('--accent');
    return '<svg class="spark" width="' + w + '" height="' + hgt + '">' + (d ? '<path fill="none" stroke="' + c + '" stroke-width="1.3" stroke-linejoin="round" d="' + d + '"/>' : '') +
      (dots ? '<path class="dots" fill="none" stroke="' + c + '" stroke-width="2.6" stroke-linecap="round" d="' + dots + '"/>' : '') + '</svg>';
  };
  // изменение ряда за окно спарклайна (последние n точек): последняя непустая точка минус первая непустая; меньше двух
  // непустых точек — null, а не цена и не ложный ноль (#277: дни без оценки, позиция моложе окна)
  K.sparkChange = (arr, n) => {
    const a = (arr || []).slice(-n).filter(x => x != null && isFinite(x));
    return a.length < 2 ? null : a[a.length - 1] - a[0];
  };
  // раскрытые строки таблицы переживают перерисовку (#317): строки root с атрибутом attr и aria-expanded="true" до
  // redraw() после неё раскрываются снова — щелчком, тем же обработчиком, что у пользователя
  K.keepOpen = (root, attr, redraw) => {
    const open = [...root.querySelectorAll('tr[' + attr + '][aria-expanded="true"]')].map(tr => tr.getAttribute(attr));
    redraw();
    open.forEach(id => { const tr = root.querySelector('tr[' + attr + '="' + CSS.escape(id) + '"]'); if (tr && tr.getAttribute('aria-expanded') !== 'true') tr.click(); });
  };
  // деления оси по формату меры (#321) — запасной путь, когда масштаб не передан явно (spec.sc у K.drill, meas.sc у
  // C04, o.sc у C08, m.sc у C13): fmt — форматтер значения в единицах ряда (f.k, f.dv, v => f.mn(v, 0), f.bn …), ось —
  // K.tick с тем же масштабом, что у fmt. Масштаб — по одной точке fmt(1e9): 1e9 / число в подписи — степень десяти
  // (тыс — 1e3, mm — 1e6, bn — 1e9, без масштаба — 1). ТРЕБОВАНИЕ: fmt линеен — делит на один и тот же масштаб при
  // любой величине (f.k, f.dv, f.mn, f.mns, f.bn, f.n). Форматтер, который выбирает единицу по величине, сюда нельзя:
  // передайте масштаб явно. Подпись не голое число (%, единица внутри, как у f.money, текст) или не степень десяти —
  // деления как есть, через fmt
  K.tickOf = fmt => {
    let s = '';
    try { s = String(fmt(1e9)).replace(/<[^>]*>/g, '').trim(); } catch (e) { return fmt; }
    if (!/^\+?[\d,]+(\.\d+)?$/.test(s)) return fmt;
    const lg = Math.log10(1e9 / parseFloat(s.replace(/[^\d.]/g, '')));
    return isFinite(lg) && lg >= 0 && Math.abs(lg - Math.round(lg)) < 1e-9 ? v => K.tick(v, Math.pow(10, Math.round(lg))) : fmt;
  };
  // подпись столбца у его конца (#329): label элемента data бара. Подпись ряда с position 'right' ('top') ECharts ставит
  // справа (сверху) от прямоугольника, а у отрицательного столбца это сторона нуля — подпись налезает на ось и на
  // соседний положительный столбец. У отрицательного — 'left' (горизонтальный бар) или 'bottom' (вертикальный, vert).
  // Применение: data: L.map(x => ({ value: x.v, label: K.barEnd(x.v) })) при label ряда { show: true, position: 'right' }
  K.barEnd = (v, vert) => ({ position: v < 0 ? (vert ? 'bottom' : 'left') : (vert ? 'top' : 'right') });
  // место под подписи столбцов у их концов (#329): опция графика barFit: true (K.chart) — boundaryGap оси значений
  // считается по ширине (у вертикального бара — высоте) самой длинной подписи, K.labelWidth, и по размеру области
  // столбцов: ширина графика без полей grid и самой длинной подписи категорий (высота — без полей и строки подписей
  // категорий). Подпись отрицательного столбца (K.barEnd) стоит за нулём — слева или снизу, где подписи категорий,
  // поэтому ось расширяется в эту сторону на ширину подписи; подпись положительного — в поле grid (right / top), ось
  // расширяется, только если она шире поля. Запас 30 % — на округление оси ECharts (конец оси уходит до деления, и
  // пикселей на единицу становится меньше). Под подписи — не больше K.BAR_FIT_MAX (40 %) области: столбцы остаются
  // читаемыми и в узкой плитке (C06 при окне 1024). Подпись, которой при этом места снаружи не хватило, встаёт внутрь
  // столбца, у его конца (insideRight / insideLeft, у вертикального — insideTop / insideBottom; #352) — цветом,
  // контрастным к столбцу (K.inkOn), с обводкой цвета столбца, если столбец длиннее подписи на K.BAR_IN_PAD px. Не влезает
  // и внутрь — не рисуется (label show: false у элемента), значение остаётся в подсказке. Если подписям столбцов не
  // хватает места, подписи категорий горизонтального бара обрезаются до K.BAR_CAT_MAX ширины графика (K.fitLabels).
  // Подписи делений горизонтальной оси значений — через равный шаг, ноль подписан всегда (K.tickEvery, #351).
  // Размер графика 0 (скрыт) — четверть размаха под отрицательные, как раньше. K.chart пересчитывает отступ при
  // изменении размера графика
  K.BAR_FIT_MAX = 0.4;
  K.BAR_IN_PAD = 5;  // px: подпись внутри — если столбец длиннее её хотя бы на столько (отступ от конца столбца)
  // концы оси значений, как их округляет ECharts (интервал «красивый»: 1, 2, 3, 5, 10 × 10^n от размаха / splitNumber,
  // концы — кратные интервалу); a0 ≤ 0 ≤ a1. → [начало, конец, интервал]
  K.niceExtent = (a0, a1, split) => {
    const raw = (a1 - a0) / (split || 5);
    if (!(raw > 0)) return [a0, a1];
    const e = Math.floor(Math.log10(raw)), fr = raw / Math.pow(10, e), nf = fr < 1.5 ? 1 : fr < 2.5 ? 2 : fr < 4 ? 3 : fr < 7 ? 5 : 10;
    const step = nf * Math.pow(10, e);
    const r12 = x => Number(x.toPrecision(12));
    return [r12(Math.floor(a0 / step + 1e-9) * step), r12(Math.ceil(a1 / step - 1e-9) * step), r12(step)];
  };
  K.BAR_CAT_MAX = 0.3;  // подписи категорий горизонтального бара сокращаются не уже 30 % ширины графика
  // цвет текста поверх заливки color (#352): белый или чёрный — у какого контраст (WCAG) больше; цвет не
  // разобран (градиент, имя) — null
  K.rgbOf = c => {
    const s = String(c == null ? '' : c).trim();
    let m = /^#([0-9a-f]{3,8})$/i.exec(s);
    if (m) { let h = m[1]; if (h.length <= 4) h = h.split('').map(x => x + x).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
    return m ? [+m[1], +m[2], +m[3]] : null;
  };
  K.luminance = rgb => { const l = rgb.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
  K.contrast = (a, b) => { const x = K.rgbOf(a), y = K.rgbOf(b); if (!x || !y) return null; const p = K.luminance(x), q = K.luminance(y); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };
  K.INK = ['#ffffff', '#000000'];  // чистые белый и чёрный: у любой заливки контраст с одним из них не меньше 4.58
  K.inkOn = c => { if (!K.rgbOf(c)) return null; return K.contrast(K.INK[0], c) >= K.contrast(K.INK[1], c) ? K.INK[0] : K.INK[1]; };
  // подписи делений горизонтальной оси значений (#351). Деления — как у ECharts (K.niceExtent, шаг закрепляется:
  // interval), подписаны деления через одно, два… — кратные шагу подписи: самому мелкому из 1, 2, 3, 4, 5, 10, 20 шагов
  // делений, при котором соседние подписи не ближе K.TICK_GAP px. Ноль кратен любому шагу — подписан всегда, подписи
  // идут равномерно, и прятать ECharts нечего. Если ось заходит по обе стороны нуля, подпись есть на каждой стороне:
  // конец оси с этой стороны отодвигается до ближайшей подписи (не дальше шага подписи), и проверка места идёт уже
  // по такой оси. a0 ≤ 0 ≤ a1 — концы данных с запасом, px — ширина области столбцов, fmt — формат подписи.
  // → {min, max, interval, every} — концы оси, шаг делений и шаг подписей
  K.TICK_GAP = 10;
  K.tickEvery = (a0, a1, px, fmt, size, split) => {
    const ne = K.niceExtent(a0, a1, split), step = ne[2];
    if (!(step > 0) || !(px > 0)) return null;
    const r12 = x => Number(x.toPrecision(12)), lw = v => { try { return K.labelWidth(K.htmlText(fmt(v)), size || 12); } catch (e) { return 0; } };
    let last = null;
    for (const m of [1, 2, 3, 4, 5, 10, 20]) {
      const every = r12(m * step), mn = ne[0] < 0 ? Math.min(ne[0], -every) : ne[0], mx = ne[1] > 0 ? Math.max(ne[1], every) : ne[1];
      const ppu = px / (mx - mn);
      let w = 0; for (let j = Math.ceil(mn / every - 1e-9); j * every <= mx + 1e-9 * every; j++) w = Math.max(w, lw(r12(j * every)));
      const c = { min: r12(mn), max: r12(mx), interval: step, every, room: every * ppu - w - K.TICK_GAP };
      if (c.room >= 0) return c;
      if (!last || c.room > last.room) last = c;  // места нет ни при каком шаге — самый близкий к нужному
    }
    return last;
  };
  // подписи категорий не шире w px (#352): середина — «…», начало и конец имени остаются, чтобы обрезанные подписи
  // разных столбцов не совпадали (у позиций разнятся хвосты: выпуск, срок, buy / sell); совпали — больше хвоста, а
  // если и так совпадают — видна часть, где имена различаются
  K.fitLabels = (L, w, px) => {
    const cut = (t, k, tail) => t.slice(0, k - tail) + '…' + t.slice(t.length - tail);
    const fit = (t, share) => {
      if (K.labelWidth(t, px) <= w) return t;
      // пояснение в скобках в конце («(расчёт в RUB)», «(евробонд)») — наименее важная часть: сначала сокращается оно
      const m = /^(.*\S)\s*\(([^()]*)\)$/.exec(t);
      if (m && K.labelWidth(m[1] + ' (…)', px) <= w) {
        let k = 0; while (k < m[2].length && K.labelWidth(m[1] + ' (' + m[2].slice(0, k + 1) + '…)', px) <= w) k++;
        return m[1] + ' (' + m[2].slice(0, k) + '…)';
      }
      if (m) return fit(m[1], share);  // и без пояснения не влезает — сокращается основная часть, пояснение опускается
      for (let k = t.length - 1; k > 1; k--) { const c = cut(t, k, Math.max(1, Math.round(k * share))); if (K.labelWidth(c, px) <= w) return c; }
      return t.slice(0, 1) + '…';
    };
    const dup = out => { const cnt = new Map(); out.forEach(x => cnt.set(x, (cnt.get(x) || 0) + 1)); return x => cnt.get(x) > 1; };
    let out = L.map(t => fit(t, 0.4));
    for (const share of [0.55, 0.7, 0.85]) {
      const d = dup(out);
      if (!out.some(d)) break;
      out = out.map((x, i) => (d(x) ? fit(L[i], share) : x));
    }
    // всё ещё совпадают (имена разнятся в середине: «Россия-2042 USD (евробонд)» и «Россия-2043 …»): видна часть,
    // где имя отличается от совпавших с ним, — после общего начала и до общего конца, и сколько влезет вокруг неё
    const d = dup(out);
    if (out.some(d)) out = out.map((x, i) => {
      if (!d(x)) return x;
      const t = L[i], others = L.filter((y, j) => j !== i && out[j] === x && y !== t);
      if (!others.length) return x;
      let p = 0, q = 0;
      others.forEach(y => {
        let a = 0; while (a < t.length && a < y.length && t[a] === y[a]) a++;
        let b = 0; while (b < t.length - a && b < y.length - a && t[t.length - 1 - b] === y[y.length - 1 - b]) b++;
        p = Math.max(p, a); q = Math.max(q, b);
      });
      let s0 = Math.min(p, t.length - 1), e0 = Math.max(s0 + 1, t.length - q);
      const lab = (s1, e1) => (s1 > 0 ? '…' : '') + t.slice(s1, e1) + (e1 < t.length ? '…' : '');
      if (K.labelWidth(lab(s0, e0), px) > w) return lab(s0, e0);  // отличие шире места — хоть оно
      for (let grow = true; grow;) {
        grow = false;
        if (s0 > 0 && K.labelWidth(lab(s0 - 1, e0), px) <= w) { s0--; grow = true; }
        if (e0 < t.length && K.labelWidth(lab(s0, e0 + 1), px) <= w) { e0++; grow = true; }
      }
      return lab(s0, e0);
    });
    return out;
  };
  K.barFit = (el, o) => {
    const one = a => (Array.isArray(a) ? (a.length === 1 ? a[0] : null) : a);
    const xa = one(o.xAxis), ya = one(o.yAxis);
    if (!xa || !ya) return o;
    const vert = xa.type === 'category', cat = vert ? xa : ya, val = vert ? ya : xa;
    if (cat.type !== 'category' || val.type !== 'value') return o;
    // запасной вариант (#351): подпись деления, которая всё-таки наезжает на соседнюю, ECharts прячет
    val.axisLabel = Object.assign({ hideOverlap: true }, val.axisLabel);
    const g = Object.assign({ left: 0, right: 0, top: 0, bottom: 0 }, o.grid), n = x => (typeof x === 'number' ? x : 0);
    const catPx = (cat.axisLabel && cat.axisLabel.fontSize) || 12, cfm = cat.axisLabel && typeof cat.axisLabel.formatter === 'function' ? cat.axisLabel.formatter : null;
    const catT = (cat.data || []).map((x, i) => { const v = x && typeof x === 'object' ? x.value : x; return cfm ? K.htmlText(cfm(v, i)) : String(v); });
    const catFull = Math.max(0, ...catT.map(t => K.labelWidth(t, catPx)));
    const wide = n(el.clientWidth) - n(g.left) - n(g.right), capW = Math.max(48, Math.round(wide * K.BAR_CAT_MAX));
    const roomOf = cw => (vert ? n(el.clientHeight) - n(g.top) - n(g.bottom) - catPx * 1.3 - 8 : wide - cw - 8);
    // деления горизонтальной оси (#351): шаг делений закреплён (interval), подписаны кратные шагу подписи (K.tickEvery)
    const vfm = typeof val.axisLabel.formatter === 'function' ? val.axisLabel.formatter : v => (window.echarts && echarts.format ? echarts.format.addCommas(v) : String(v));
    const own = !vert && !(val.min != null || val.max != null || val.interval != null || val.minInterval > 0);  // шаг не задан страницей
    const tickOf = (a0, a1, room) => (own ? K.tickEvery(a0, a1, room, vfm, val.axisLabel.fontSize || 12, val.splitNumber) : null);
    // концы оси, какими они будут на экране: горизонтальный бар — K.tickEvery, вертикальный — округление ECharts
    const extOf = (a0, a1, room) => {
      const t = tickOf(a0, a1, room), ex = t ? [t.min, t.max] : K.niceExtent(a0, a1, val.splitNumber);
      // Явные концы страницы закреплены и в ECharts: подписи должны рассчитываться по той же оси (#357).
      return [typeof val.min === 'number' ? val.min : ex[0], typeof val.max === 'number' ? val.max : ex[1]];
    };
    const ticks = (a0, a1, room) => {
      const t = tickOf(a0, a1, room);
      if (!t) return;
      // концы оси и шаг — явно: запас под подписи не зависит от размаха данных (у одного столбца он нулевой, и
      // boundaryGap ничего бы не дал)
      val.min = t.min; val.max = t.max; val.interval = t.interval; delete val.boundaryGap;
      const on = v => Math.abs(v / t.every - Math.round(v / t.every)) < 1e-6;
      // крайние деления ECharts иначе может не подписать (showMinLabel / showMaxLabel по умолчанию — «как выйдет»)
      val.axisLabel = Object.assign({}, val.axisLabel, { showMinLabel: true, showMaxLabel: true, formatter: (v, i) => (on(v) ? vfm(v, i) : '') });
    };
    const items = [], vals = [], pad = n(vert ? g.top : g.right), pal = o.color || K.PAL || [];
    let si = -1;
    (o.series || []).forEach(s => {
      si++;
      if (s.type !== 'bar') return;
      const lab = s.label || {}, px = lab.fontSize || 12, sc = (s.itemStyle && s.itemStyle.color) || s.color || pal[si % (pal.length || 1)];
      (s.data || []).forEach((d, i) => {
        const v = d != null && typeof d === 'object' ? d.value : d;
        if (v == null || !isFinite(v)) return;
        vals.push(+v);
        if (!lab.show || (d && d.label && d.label.show === false)) return;
        const t = K.htmlText(typeof lab.formatter === 'function' ? lab.formatter({ value: v, data: d }) : v);
        if (!t) return;
        // w — подпись (ширина, у вертикального — высота строки); снаружи — с отступом от столбца (5 px) и 2 px запаса,
        // у отрицательного горизонтального — ещё 4 px до подписей категорий
        const w = vert ? px * 1.3 : K.labelWidth(t, px), size = w + 7 + (!vert && v < 0 ? 4 : 0);
        items.push({ s, i, v: +v, w, size, color: (d && typeof d === 'object' && d.itemStyle && d.itemStyle.color) || sc });
      });
    });
    if (!vals.length) return o;
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = Math.max(...vals) - Math.min(...vals);
    const rank = new Map(items.slice().sort((x, y) => Math.abs(y.v) - Math.abs(x.v)).map((x, j) => [x, Math.pow(2, -Math.min(j, 60))]));
    const side = [items.filter(x => x.v < 0).sort((x, y) => x.v - y.v), items.filter(x => x.v >= 0).sort((x, y) => y.v - x.v)];
    // раскладка подписей при ширине подписей категорий cw: доли области под подписи (с запасом 30 %), из них — запас
    // по краям оси в единицах ряда. Подписи короткого столбца место отчасти уже дают более длинные столбцы той же
    // стороны: запас нужен на ширину подписи без расстояния от конца столбца до края данных (px на единицу — по
    // предыдущему приближению). Подпись, которой места снаружи не хватило, не держит запас: отступ пересчитывается по
    // оставшимся снаружи, пока набор не перестанет меняться
    const plan = cw => {
      const room = roomOf(cw);
      if (!items.length || !(room > 40) || (vert && !(span > 0)) || !(hi > lo)) return { room, bad: true, out: new Set(items), inside: new Set(), score: -1 };
      const layout = outs => {
        let out = outs, f = [0, 0], axis = hi - lo, a0 = lo, a1 = hi;
        for (let it = 0; it <= outs.length; it++) {
          for (let k = 0; k < 4; k++) {
            const ppu = room / axis, nd = [0, 0];
            out.forEach(x => { if (x.v < 0) nd[0] = Math.max(nd[0], x.size * 1.3 - (x.v - lo) * ppu); else nd[1] = Math.max(nd[1], (x.size - pad) * 1.3 - (hi - x.v) * ppu); });
            f = nd.map(x => Math.max(0, x) / room);
            const tot = f[0] + f[1]; if (tot > K.BAR_FIT_MAX) f = f.map(x => x * K.BAR_FIT_MAX / tot);
            axis = (hi - lo) / (1 - f[0] - f[1]); a0 = lo - f[0] * axis; a1 = hi + f[1] * axis;
          }
          // место до края оси — по оси, какой она будет на экране (extOf: концы K.tickEvery или округление ECharts)
          const ex = extOf(a0, a1, room), ea = ex[1] - ex[0];
          const keep = out.filter(x => (x.v < 0 ? x.v - ex[0] : ex[1] - x.v) / ea * room + (x.v < 0 ? 0 : pad) >= x.size);
          if (keep.length === out.length) break;
          out = keep;
        }
        return { room, f, axis, a0, a1, out: new Set(out) };
      };
      // Подпись, которой снаружи нет места, — внутрь столбца, у его конца, если столбец длиннее подписи на
      // K.BAR_IN_PAD px (длина — по оси, какой она будет на экране: extOf); иначе без подписи. Внутрь — самые длинные столбцы каждой стороны (k0 отрицательных, k1
      // положительных): из раскладок выбирается та, где подписаны самые крупные по модулю столбцы (вес подписи убывает
      // с местом по модулю), при равенстве — где меньше подписей внутри
      let best = null;
      plans: for (let k0 = 0; k0 <= Math.min(side[0].length, 12); k0++) for (let k1 = 0; k1 <= Math.min(side[1].length, 12); k1++) {
        const inn = side[0].slice(0, k0).concat(side[1].slice(0, k1)), L = layout(items.filter(x => !inn.includes(x)));
        const ne = extOf(L.a0, L.a1, room), nAxis = ne[1] - ne[0];
        L.inside = new Set(inn.filter(x => K.inkOn(x.color) && Math.abs(x.v) / nAxis * room >= x.w + K.BAR_IN_PAD));
        L.score = items.reduce((t, x) => t + (L.out.has(x) || L.inside.has(x) ? rank.get(x) : 0), 0);
        if (!best || L.score > best.score + 1e-12 || (Math.abs(L.score - best.score) <= 1e-12 && L.inside.size < best.inside.size)) best = L;
        if (k0 === 0 && k1 === 0 && L.out.size === items.length) break plans;  // все снаружи — лучше не будет
      }
      return best;
    };
    // подписи категорий горизонтального бара обрезаются до K.BAR_CAT_MAX ширины (K.fitLabels, «…» в середине; полное
    // имя — в подсказке), только если без обрезки подписям столбцов не хватает места, а с обрезкой подписано больше
    // сокращаются ровно настолько, насколько нужно: самая широкая из ширин (от полной вниз по 10 % до K.BAR_CAT_MAX),
    // при которой подписано столько же, сколько при самой узкой
    let P = plan(catFull);
    if (!vert && wide > 0 && catFull > capW && items.length && (P.bad || P.out.size < items.length)) {
      const Q = plan(capW);
      if (!Q.bad && (P.bad || Q.score > P.score + 1e-12)) {
        let cw = capW, R = Q;
        for (let x = catFull * 0.9; x > capW; x *= 0.9) { const T = plan(x); if (!T.bad && T.score >= Q.score - 1e-12) { cw = x; R = T; break; } }
        P = R;
        const short = K.fitLabels(catT, cw, catPx);
        cat.axisLabel = Object.assign({}, cat.axisLabel, { formatter: (v, i) => (i != null && short[i] != null ? short[i] : v) });
      }
    }
    if (P.bad) {
      if (items.some(x => x.v < 0) && !(P.room > 40)) val.boundaryGap = ['25%', 0];
      else if (P.room > 40) ticks(lo, hi, P.room);
      return o;
    }
    if (P.f[0] > 0 || P.f[1] > 0) val.boundaryGap = P.f.map(x => (x * P.axis / span * 100).toFixed(2) + '%');
    ticks(P.a0, P.a1, P.room);
    // Обводка внутренней подписи не выходит в соседнюю строку категорий (#357); размер шрифта сохраняется.
    const tickHeight = g.containLabel ? (val.axisLabel.fontSize || 12) + (val.axisLabel.margin == null ? 8 : val.axisLabel.margin) : 0;
    const rowHeight = (n(el.clientHeight) - n(g.top) - n(g.bottom) - tickHeight) / Math.max(1, catT.length);
    items.forEach(x => {
      if (P.out.has(x)) return;
      const { s, i, v, color } = x, d = s.data[i];
      const label = P.inside.has(x)
        ? { show: true, position: vert ? (v < 0 ? 'insideBottom' : 'insideTop') : (v < 0 ? 'insideLeft' : 'insideRight'), color: K.inkOn(color), textBorderColor: color, textBorderWidth: vert ? 2 : Math.max(0, Math.min(2, rowHeight - (s.label.fontSize || 12))) }
        : { show: false };
      s.data[i] = d != null && typeof d === 'object' ? Object.assign({}, d, { label: Object.assign({}, d.label, label) }) : { value: d, label };
    });
    return o;
  };

  // ---------- тема ----------
  K.theme = () => document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  (function initTheme() { let t = null; try { t = localStorage.getItem('concepts-theme'); } catch (e) { } if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); })();
  K.toggleTheme = () => {
    const t = K.theme() === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('concepts-theme', t); } catch (e) { }
    K.charts.forEach(c => c.redraw && c.redraw());
    fire('theme');
  };

  // ---------- события ----------
  const subs = {};
  // Поколение данных: растёт при любом событии и при приходе поздних данных (K.patchNames, K.notesChanged, K.whenData; lib/real.js
  // ведёт M.dataGen по каждому ответу сервера). Память ячеек таблиц (K.table, строки C03) помнит поколение, в котором посчитана, и
  // при смене считает заново: ячейки, посчитанные до алиасов, истории или деривативов, из памяти не отдаются (TDM#630).
  K._gen = 0;
  K.dataGen = () => K._gen + ((M && M.dataGen) || 0);
  // по копии списка: подписка K.live, чей элемент удалён, отписывается во время рассылки — без копии forEach
  // пропустил бы следующего подписчика (страница не перерисовалась бы при второй смене фильтра или формата)
  function fire(ev, detail) { K._gen++; (subs[ev] || []).slice().forEach(fn => { try { fn(detail); } catch (e) { console.error(e); } }); }
  K.emit = fire;
  // подписка; возвращает функцию отписки
  K.on = (ev, fn) => { (subs[ev] = subs[ev] || []).push(fn); return () => { const a = subs[ev], i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }; };
  // перерисовка блока, пока его элемент в документе; отписывается, когда элемент удалён
  K.live = (el, ev, fn) => { const off = K.on(ev, () => { if (!el.isConnected) return off(); fn(); }); return off; };
  K.onFilter = fn => K.on('filter', fn);

  const RISK_AXIS_KEY = 'concepts-risk-cum-axis';
  const RISK_CUM_AXES = [['same', 'общая'], ['split', 'отдельная']];
  const readRiskCumAxis = () => { try { return localStorage.getItem(RISK_AXIS_KEY) === 'split' ? 'split' : 'same'; } catch (e) { return 'same'; } };
  K.riskCumAxis = readRiskCumAxis();
  K.setRiskCumAxis = v => {
    if ((v !== 'same' && v !== 'split') || v === K.riskCumAxis) return;
    K.riskCumAxis = v;
    try { localStorage.setItem(RISK_AXIS_KEY, v); } catch (e) { }
    fire('riskaxis');
  };
  window.addEventListener?.('storage', e => {
    if (e.storageArea !== localStorage || (e.key !== RISK_AXIS_KEY && e.key !== null)) return;
    const v = readRiskCumAxis();
    if (v === K.riskCumAxis) return;
    K.riskCumAxis = v;
    fire('riskaxis');
  });

  // ---------- данные, которые приходят после страницы (TDM#629) ----------
  // lib/real.js грузит всё сверх прогона асинхронно и сообщает событием concepts-data на document: { name } — пришло
  // (алиасы бумаг — страницы перерисовываются, как при K.setAlias), { name, error } — сбой запроса (полоса ниже).
  // K.whenData(load, fn): страница сразу показывает каркас и строку «Загрузка данных…», load() возвращает обещание
  // загрузчиков (M.loadMarket(), M.loadHistory(ids, from)…; несколько — Promise.all), fn рисует страницу, когда данные пришли.
  // В демо и из файла ждать нечего: fn сразу. Сбой загрузки не останавливает страницу (рисуется без этих данных, как раньше
  // при пустом ответе), но не молчит: полоса «не загрузилось: … · Повторить». html[data-ready="1"] — страница нарисована.
  // K.loadingNote — строка «загрузка» для части страницы (панель, таблица), которая ждёт свои данные.
  K.loadingNote = (text) => '<div class="k-loading k-note" role="status">' + esc(text || 'Загрузка данных…') + '</div>';
  const pageHost = () => document.querySelector('.k-page') || document.body;
  const readyMark = () => { try { document.documentElement.dataset.ready = '1'; document.documentElement.dataset.readyAt = String(Math.round(performance.now())); } catch (e) { } };
  // Страница устарела (TDM#675): прогон, с которым она открыта, заменён новым и удалён (M.RUN_GONE). Об этом — одна строка на
  // все запросы страницы и действие «Обновить страницу» (перезагрузка), а не «Не загрузилось» у каждого.
  K.reloadLink = () => '<a href="#" data-a="reload-page">Обновить страницу</a>';
  document.addEventListener('click', e => {
    const a = e.target && e.target.closest && e.target.closest('[data-a=reload-page]');
    if (a) { e.preventDefault(); location.reload(); }
  });
  K.dataError = (text, gone) => {
    const host = pageHost();
    if (Array.from(host.querySelectorAll('.k-load-err')).some(x => x.dataset.t === text)) return;
    const b = document.createElement('div');
    b.className = 'k-note k-load-err'; b.dataset.t = text; b.setAttribute('role', 'alert');
    if (gone) { b.dataset.gone = '1'; b.innerHTML = esc(text) + ' · ' + K.reloadLink(); host.insertBefore(b, host.firstChild); return; }
    b.innerHTML = '<b>Не загрузилось:</b> ' + esc(text) + ' · <a href="#" data-a="retry">Повторить</a>';
    b.querySelector('[data-a=retry]').onclick = e => { e.preventDefault(); location.reload(); };
    host.insertBefore(b, host.firstChild);
  };
  K.whenData = (load, fn) => {
    if (K.source !== 'real' || !load) { fn(); readyMark(); return; }
    const host = pageHost(), note = document.createElement('div');
    note.innerHTML = K.loadingNote(); host.insertBefore(note, host.firstChild);
    let done = false;
    const run = () => { if (done) return; done = true; K._gen++; note.remove(); try { K.notesChanged(); fn(); readyMark(); } catch (e) { setTimeout(() => { throw e; }); } };
    let p; try { p = load(); } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then(run, e => { K.dataError(e && e.message ? e.message : 'сбой загрузки'); run(); });
  };
  // ряды истории разных бумаг приходят из разных запросов (деление длинного списка, догрузка при смене фильтра), и ось дат у
  // каждого запроса своя (сервер строит её как объединение дат), поэтому складывать ряды разных бумаг «по номеру точки» нельзя:
  // K.histAxis(список историй) — общая ось (у рядов одного запроса она одна и та же — тогда сама эта ось, без пересчёта,
  // иначе объединение дат по возрастанию); K.histOn(история, ось) — та же история на этой оси, точки сопоставлены по ДАТЕ.
  // Даты, которых в ряде нет: ряды «между прогонами — последний» (номинал, DV01, CS01, базис, MV, кривые, qty) — значение
  // последней своей даты (так считает и сервер), прочие (цены, доходности, спреды) — null; до первой своей даты — null.
  const HIST_CARRY = ['notional', 'dv01', 'cs01', 'basis', 'mv', 'ofzSpr', 'ofzRuo', 'qty'];
  K.histAxis = hs => {
    const ref = hs.length ? hs[0].dates : [];
    if (hs.every(h => h.dates === ref)) return ref;
    return Array.from(new Set(hs.reduce((a, h) => a.concat(h.dates), []))).sort();
  };
  K.histOn = (h, dates) => {
    if (h.dates === dates) return h;
    const own = h.dates, n = own.length, at = new Map(own.map((d, i) => [d, i]));
    const onAxis = (a, carry) => {
      if (!Array.isArray(a) || a.length !== n) return a;
      let last = null;
      return dates.map(d => { const i = at.get(d); if (i === undefined) return carry ? last : null; last = a[i]; return last; });
    };
    const o = {};
    Object.keys(h).forEach(k => {
      const v = h[k];
      if (k === 'dates') o.dates = dates;
      else if (k === 'curves' && v && typeof v === 'object') o.curves = Object.fromEntries(Object.entries(v).map(([c, a]) => [c, onAxis(a, true)]));
      else if (k === 'pt' && v && typeof v === 'object' && !Array.isArray(v)) {  // номер точки → пометки: номера переводятся на новую ось
        const pos = new Map(dates.map((d, i) => [d, i])); o.pt = {};
        Object.keys(v).forEach(i => { const j = pos.get(own[+i]); if (j !== undefined) o.pt[j] = v[i]; });
      } else o[k] = onAxis(v, HIST_CARRY.includes(k));
    });
    return o;
  };
  // сообщения lib/real.js: сбой запроса — полоса; алиасы пришли — 'alias' (страницы с именами подписываются на него, K.onAlias) и
  // точечная замена имён в таблицах (K.nameCell помечает ячейку data-pn). Событие 'filter' по приходу алиасов не рассылается:
  // оно перерисовывает страницы целиком, а тяжёлые (C03, C11, C13: полная перерисовка на 850 позициях — 0,1–0,3 с) от этого замирали бы вторично.
  // Тяжёлая страница не подписывается на K.onAlias целиком: таблицы меняет K.patchNames, нужные графики — точечно. Лёгкие (C04: ~10 мс на 850
  // позициях; C05, C08, C10, C17) подписаны на K.onAlias и перерисовываются целиком, C07 — только подписи карты
  document.addEventListener('concepts-data', e => {
    const d = (e && e.detail) || {};
    if (d.error) return K.dataError(d.error, d.gone);
    if (d.name === 'aliases') K.renameKnown();
    if (d.name === 'aliases' || d.name === 'shortNames') { K.patchNames(); fire('alias'); }
    fire('data');
  });
  K.onAlias = fn => K.on('alias', fn);

  // ---------- фильтр книг (верхний уровень) ----------
  // portsOff — скрытые портфели (колонка Portfolio отчёта, x_portfolio адаптера; '—' — позиции без неё): новые
  // портфели прогона и закрытых раньше в периоде позиций (M.pnlClosed) видны, пока их не сняли; сохранённые, которых нет
  // ни там, ни там, ни на что не влияют
  const filt = { entity: null, desk: null, books: null, ccy: null, portsOff: null };
  try { Object.assign(filt, JSON.parse(localStorage.getItem('concepts-filter') || '{}')); } catch (e) { }
  K.filter = filt;
  K.setFilter = (patch) => { Object.assign(filt, patch); try { localStorage.setItem('concepts-filter', JSON.stringify(filt)); } catch (e) { } fire('filter'); renderFilterChips(); };
  const portOf = p => (p && p.portfolio) || '—';  // то же, что K.scope.portOf (объявлена ниже)
  let filterScope = M;
  // A period report supplies its historical catalogue; ordinary monitors keep the current run's catalogue.
  K.setFilterScope = scope => { filterScope = scope; renderFilterChips(); };
  // портфель закрытой позиции: у книги типа HTM — портфель книги, иначе колонка отчёта, иначе «—» (как SC.rowIn)
  const closedPortOf = (c, scope) => (((scope.book || {})[c.book] || {}).portfolio) || c.portfolio || '—';
  const portList = scope => [...new Set(scope.positions.map(portOf).concat((scope.pnlClosed || []).map(c => closedPortOf(c, scope))))].sort((a, b) => (a === '—') - (b === '—') || a.localeCompare(b, 'ru'));
  const PORTS = portList(M);
  const portsOff = () => (filt.portsOff || []).filter(v => PORTS.includes(v));
  // ---------- правило «книга / позиция под фильтром» (TDM#566): одно на все экраны ----------
  // Книга: юрлицо, деск, (тип книги — только у C16) и выбор книг. Позиция — книга, валюта позиции и портфель. Портфель
  // позиции приходит с сервера готовым (p.portfolio, api/scope_rule.py: книга типа HTM — HTM, иначе колонка Portfolio
  // отчёта, иначе «—»); здесь он не пересчитывается. Валюта: у позиции — её валюта (ccy), у строки ОВП — валюта
  // строки (ногой FX-сделки может быть другая валюта, чем у позиции: K.ocpNote). Строка без позиции (остаток ДС,
  // строка отчёта) берёт портфель книги: у книги типа HTM он HTM (BOOKS[книга].portfolio с сервера), у остальных
  // книг портфеля нет, и фильтр портфелей к такой строке не применяется (подпись на C17). Копий правила в других
  // файлах нет.
  const SC = K.scope = {
    portOf: p => (p && p.portfolio) || '—',
    bookIn: (F, id, b) => { b = b || {}; return (!F.entity || b.entity === F.entity) && (!F.desk || b.desk === F.desk) && (!F.type || b.type === F.type) && (!F.books || !F.books.length || F.books.includes(id)); },
    ccyIn: (F, ccy) => !F.ccy || ccy === F.ccy,
    portIn: (off, port) => !off || !off.length || !off.includes(port || '—'),
    posIn: (F, p, off) => SC.bookIn(F, p.book, p) && SC.ccyIn(F, p.ccy) && SC.portIn(off, SC.portOf(p)),
    // строка без позиции в модели: book, ccy и, если есть, entity / desk / portfolio; справочник книги — прогона
    rowIn: (F, x, off) => { const b = M.book[x.book] || {}; return SC.bookIn(F, x.book, { entity: x.entity || b.entity, desk: x.desk && x.desk !== '—' ? x.desk : b.desk }) && SC.ccyIn(F, x.ccy) && (b.portfolio || x.portfolio ? SC.portIn(off, b.portfolio || x.portfolio) : true); },
  };
  K.list = () => { const off = portsOff(); return M.positions.filter(p => SC.posIn(filt, p, off)); };
  K.rowIn = x => SC.rowIn(filt, x, portsOff());
  K.portsOff = portsOff;  // снятые портфели, которые есть в прогоне или среди закрытых позиций периода
  // Позиции, закрытые раньше в месяце или году (M.pnlClosed, сервер: api/pnl_mtd.closed), под тем же фильтром шапки, что
  // и открытые: книга, юрлицо, деск, валюта, портфель (книга HTM — HTM, SC.rowIn). Каждая — «позиция» только с суммами
  // MTD / YTD (pnlMtd, pnlYtd): итог MTD / YTD шапки и экранов равен «PnL за период» (C19) при том же фильтре, TDM#568.
  // Портфели — те же, что у K.list (portsOff()): список портфелей включает портфели закрытых позиций, поэтому портфель,
  // где все позиции закрыты, виден в чипах фильтра и снимается, как и на C19. Карточки у такой позиции нет (M.pos её не знает). issuer — выбор эмитента экрана C13.
  K.closedList = issuer => (M.pnlClosed || []).filter(c => (issuer == null || c.issuer === issuer) &&
    SC.rowIn(filt, { book: c.book, ccy: c.ccy, entity: c.entity, desk: c.desk, portfolio: c.portfolio || '—' }, portsOff())).map(c => ({
    id: c.positionId, name: c.name || c.positionId, exchName: c.exchName || c.name || c.positionId,
    alias: c.alias || null, isin: c.isin || null,
    searchBase: [c.exchName || c.name, c.isin, c.instrument, c.positionId, c.book, c.issuer].join(' ').toLowerCase(),
    searchText: [c.name, c.exchName, c.isin, c.instrument, c.positionId, c.book, c.issuer].join(' ').toLowerCase(),
    issuer: c.issuer || null, issuerName: c.issuer || '—', book: c.book, bookName: c.bookName || c.book, ccy: c.ccy || '—', portfolio: c.portfolio || '—',
    group: 'closed', groupLabel: 'закрыта в периоде', kind: 'closed', kindLabel: 'закрытые позиции', tenor: 0, mv: 0, notional: 0, closed: true,
    pnlMtd: c.mtd, pnlYtd: c.ytd }));
  // список для итога MTD / YTD: позиции прогона под фильтром и закрытые раньше в периоде (K.closedList)
  K.pnlPeriodList = (L, issuer) => (L || K.list()).concat(K.closedList(issuer));
  let chipsBox = null;
  // каскад: юрлицо → деск → книги; в каждом списке только варианты, совместимые с уже выбранным
  const bookMemberships = (entity = filt.entity, desk = filt.desk) => filterScope.books.filter(b => (!entity || b.entity === entity) && (!desk || b.desk === desk));
  const booksIn = () => [...new Map(bookMemberships().map(b => [b.id, b])).values()];
  const bookCount = (entity, desk) => new Set(bookMemberships(entity, desk).map(b => b.id)).size;
  const portName = v => v === '—' ? 'без портфеля' : v;
  function renderFilterChips() {
    if (!chipsBox) return;
    const M = filterScope, PORTS = portList(M), off = (filt.portsOff || []).filter(v => PORTS.includes(v));
    const nPos = Object.create(null), nPort = Object.create(null), seenPos = new Set(), seenPort = new Set();
    M.positions.forEach(p => {
      if ((filt.entity && p.entity !== filt.entity) || (filt.desk && p.desk !== filt.desk)) return;
      const id = JSON.stringify([p.book, p.id]), port = JSON.stringify([p.book, p.id, portOf(p)]);
      if (!seenPos.has(id)) { nPos[p.book] = (nPos[p.book] || 0) + 1; seenPos.add(id); }
      if (!seenPort.has(port)) { nPort[portOf(p)] = (nPort[portOf(p)] || 0) + 1; seenPort.add(port); }
    });
    const ent = M.entities;
    const desks = [...new Set(M.books.filter(b => !filt.entity || b.entity === filt.entity).map(b => b.desk))];
    const lbl = filt.books && filt.books.length ? (filt.books.length === 1 ? (M.book[filt.books[0]]?.name || filt.books[0]) : filt.books.length + ' книг') : 'все книги · ' + booksIn().length;
    // чип портфелей — когда адаптер их передал (x_portfolio); у прогона без колонки все позиции «без портфеля»
    const showPorts = PORTS.some(v => v !== '—');
    const plbl = !off.length ? 'все портфели' : off.length === 1 ? 'без ' + portName(off[0]) : 'портфели: ' + (PORTS.length - off.length) + ' из ' + PORTS.length;
    chipsBox.innerHTML =
      '<span class="k-chip' + (filt.entity ? ' on' : '') + '" data-f="entity">' + (filt.entity ? esc(ent.find(e => e.id === filt.entity)?.name || filt.entity) : 'все юрлица') + ' ▾</span>' +
      '<span class="k-chip' + (filt.desk ? ' on' : '') + '" data-f="desk">' + (filt.desk ? esc(filt.desk) : 'все дески') + ' ▾</span>' +
      '<span class="k-chip' + (filt.books && filt.books.length ? ' on' : '') + '" data-f="books">' + esc(lbl) + ' ▾</span>' +
      (showPorts ? '<span class="k-chip' + (off.length ? ' on' : '') + '" data-f="ports" title="Портфель — колонка Portfolio отчёта о позициях; книга типа HTM целиком в портфеле HTM, что бы ни было в отчёте">' + esc(plbl) + ' ▾</span>' : '') +
      ((filt.entity || filt.desk || (filt.books && filt.books.length) || filt.ccy || off.length) ? '<span class="k-chip" data-f="reset"><span class="x">✕</span> сбросить</span>' : '');
    chipsBox.querySelectorAll('[data-f]').forEach(ch => ch.onclick = ev => {
      const k = ch.dataset.f;
      if (k === 'reset') return K.setFilter({ entity: null, desk: null, books: null, ccy: null, portsOff: null });
      if (k === 'ports') {  // отмеченные — видны; щелчок снимает или возвращает портфель
        const items = PORTS.map(v => ({ v, t: portName(v), sub: (nPort[v] || 0) + ' поз', multi: true }));
        menu(ch, items, PORTS.filter(v => !off.includes(v)), v => {
          const s = new Set(off); s.has(v) ? s.delete(v) : s.add(v);
          K.setFilter({ portsOff: s.size >= PORTS.length ? [] : [...s] });  // снять все — значит показать все
        }, 'ports');
        return ev.stopPropagation();
      }
      const items = k === 'entity' ? [{ v: null, t: 'все юрлица' }].concat(ent.map(e => ({ v: e.id, t: e.name, sub: bookCount(e.id, null) + ' книг' })))
        : k === 'desk' ? [{ v: null, t: 'все дески' }].concat(desks.map(d => ({ v: d, t: d, sub: bookCount(filt.entity, d) + ' книг' })))
          : booksIn().map(b => {
            const memberships = bookMemberships().filter(x => x.id === b.id);
            const desks = [...new Set(memberships.map(x => x.desk))].join(', ');
            const entities = [...new Set(memberships.map(x => M.entities.find(e => e.id === x.entity).name))].join(', ');
            return { v: b.id, t: b.name, sub: b.id + ' · ' + desks + (filt.entity ? '' : ' · ' + entities) + ' · ' + (nPos[b.id] || 0) + ' поз', multi: true, empty: !nPos[b.id] };
          });
      menu(ch, items, k === 'books' ? (filt.books || []) : filt[k], v => {
        if (k === 'books') { const s = new Set(filt.books || []); s.has(v) ? s.delete(v) : s.add(v); K.setFilter({ books: [...s] }); }
        else {
          // смена юрлица или деска убирает выбранные книги, которые в новый срез не входят
          const patch = { [k]: v };
          if (k === 'entity' && v && filt.desk && !M.books.some(b => b.entity === v && b.desk === filt.desk)) patch.desk = null;
          Object.assign(filt, patch);
          const ok = new Set(booksIn().map(b => b.id)); patch.books = (filt.books || []).filter(b => ok.has(b));
          K.setFilter(patch);
        }
      }, k === 'books' && 'books');
      ev.stopPropagation();
    });
  }
  let openMenu = null;
  // multi — ключ чипа шапки ('books', 'ports'), меню которого переоткрывается после щелчка; у книг — поиск и «все / снять».
  // opt — меню экрана, а не шапки (свой выбор книг C16, TDM#533): reopen() — переоткрыть после щелчка; all(v), none(v) —
  // кнопки «все видимые» и «снять» над видимыми строками (v — их значения); с all — поиск, его строка — в opt.q
  function menu(anchor, items, cur, pick, multi, opt) {
    opt = opt || {};
    if (openMenu) openMenu.remove();
    const m = h('div', 'k-panel'); m.style.cssText = 'position:fixed;z-index:140;min-width:220px;max-height:60vh;overflow:auto;box-shadow:var(--shadow);padding:4px 0';
    const r = anchor.getBoundingClientRect(); m.style.left = Math.min(r.left, innerWidth - 300) + 'px'; m.style.top = (r.bottom + 4) + 'px';
    const search = multi === 'books' || !!opt.all;
    let rowsBox = m, q = multi === 'books' ? (menu._q || '') : opt.all ? (opt.q || '') : '';
    const reopen = () => { m.remove(); openMenu = null; if (opt.reopen) return opt.reopen(); const nb = chipsBox && chipsBox.querySelector('[data-f=' + multi + ']'); if (nb) nb.click(); };
    const vis = () => items.filter(it => !q || (it.t + ' ' + (it.sub || '')).toLowerCase().includes(q));
    if (search) {
      const tb = h('div'); tb.style.cssText = 'display:flex;gap:6px;padding:4px 8px 6px;border-bottom:1px solid var(--line);position:sticky;top:-4px;background:var(--panel)';
      const inp = h('input', 'k-input'); inp.placeholder = 'найти книгу…'; inp.value = q; inp.style.minWidth = '0'; inp.style.flex = '1';
      const all = h('button', 'k-btn', 'все видимые'), none = h('button', 'k-btn', 'снять');
      tb.append(inp, all, none); m.appendChild(tb); rowsBox = h('div'); m.appendChild(rowsBox);
      inp.oninput = () => { q = inp.value.toLowerCase(); if (opt.all) opt.q = q; else menu._q = q; paintRows(); };
      inp.onclick = e => e.stopPropagation();
      all.onclick = e => { e.stopPropagation(); if (opt.all) opt.all(vis().map(it => it.v)); else K.setFilter({ books: [...new Set((filt.books || []).concat(vis().map(it => it.v)))] }); reopen(); };
      none.onclick = e => { e.stopPropagation(); if (opt.none) opt.none(vis().map(it => it.v)); else K.setFilter({ books: null }); reopen(); };
      setTimeout(() => inp.focus(), 0);
    }
    function paintRows() {
    rowsBox.querySelectorAll('.mi').forEach(x => x.remove());
    vis().forEach(it => {
      const on = multi ? cur.includes(it.v) : cur === it.v;
      const row = h('div', '', (multi ? '<span style="width:16px;display:inline-block">' + (on ? '☑' : '☐') + '</span>' : (on ? '• ' : '&nbsp; ')) + esc(it.t) + (it.sub ? ' <span class="mut3" style="font-size:11px">' + esc(it.sub) + '</span>' : ''));
      row.className = 'mi'; row.style.cssText = 'padding:5px 12px;cursor:pointer;white-space:nowrap' + (it.empty ? ';opacity:.5' : ''); row.onmouseenter = () => row.style.background = 'var(--hover)'; row.onmouseleave = () => row.style.background = '';
      row.onclick = e => { e.stopPropagation(); pick(it.v); if (!multi) close(); else reopen(); };
      rowsBox.appendChild(row);
    });
    }
    paintRows();
    document.body.appendChild(m); openMenu = m;
    const close = () => { if (openMenu === m) { m.remove(); openMenu = null; } };
    setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
    return m;
  }
  K.menu = menu;

  // ---------- источник данных: прогон из базы (desk serve) или демо-набор (lib/boot.js, lib/real.js) ----------
  K.source = window.CONCEPTS_SOURCE || 'file';
  // ---------- #22: дата и тип данных, «следующее обновление», предупреждение без среза дня ----------
  // Время — московское (UTC+3 круглый год). Расписание внутридневного шага автопилота — из GET autopilot/status
  // (schedule; здесь — значения по умолчанию, как в desk.autopilot: срезы с 10:00, предварительное закрытие с 19:45,
  // хаб спрашивается раз в 10 минут в :05, :15, …; без среза дня к 10:15 — предупреждение).
  const MSK_MS = 3 * 3600e3, DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const SCHEDULE = { intraday_from: '10:00', prelim_from: '19:45', poll_slot_s: 600, poll_lag_s: 300, warn_after: '10:15' };
  const STALE_MS = 30 * 60e3;  // последний цикл автопилота старше — «автопилот не запускался с …»
  const pad2 = n => String(n).padStart(2, '0'), ddmm = iso => iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) : '';
  const hmMin = x => { const p = String(x).split(':'); return +p[0] * 60 + +p[1]; };
  const minHm = v => pad2(Math.floor(v / 60) % 24) + ':' + pad2(Math.floor(v % 60));
  function msk(t) {  // момент → день и минуты дня по МСК
    const d = new Date(+new Date(t) + MSK_MS);
    return { iso: d.toISOString().slice(0, 10), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60, hm: pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) };
  }
  const CUT_TYPE = { eod_final: 'окончательное закрытие', eod_preliminary: 'предварительное закрытие', intraday: 'внутридневной срез',
    prev_close: 'закрытие прошлого дня' };
  // тип данных прогона: {asOf, cutType, cutTs | time, marketDate, marketCutType, runType} → «23.10 · внутридневной срез 11:30»;
  // рынок старше позиций (портфель дня на закрытии прошлого дня) — «позиции 23.10 · рынок 22.10 · окончательное закрытие»;
  // утренний прогон (cutType prev_close, #21) называет тип своего закрытия (marketCutType: eod_final | eod_preliminary)
  K.dataLabel = function (r) {
    const time = r.cutType === 'intraday' ? (r.cutTs ? msk(r.cutTs).hm : r.time || '') : '';
    const cut = r.cutType === 'prev_close' && CUT_TYPE[r.marketCutType] ? r.marketCutType : r.cutType;
    const type = (CUT_TYPE[cut] || cut || '') + (time ? ' ' + time : '') + (r.runType === 'TEST' || r.runType === 'REPLAY' ? ' · ' + r.runType : '');
    const date = ddmm(r.asOf), market = r.marketDate && r.asOf && r.marketDate < r.asOf ? ddmm(r.marketDate) : null;
    return { date, market, type, text: (market ? 'позиции ' + date + ' · рынок ' + market : date) + ' · ' + type };
  };
  // причина из шага intraday автопилота (steps[].reason, desk.autopilot.INTRADAY_REASONS) — простыми словами
  K.INTRADAY_REASON = {
    off: 'внутридневной расчёт выключен в настройках', before_open: 'автопилот ещё не проверял срез дня',
    not_business_day: 'автопилот считает день нерабочим', no_positions: 'нет позиций в базе',
    no_cut_yet: 'на хабе ещё нет среза', up_to_date: 'прогон дня посчитан — обновите страницу',
    ran: 'прогон дня только что посчитан — обновите страницу',
    failed_before: 'расчёт упал на этом срезе, повтор — когда изменятся данные', run_failed: 'расчёт упал',
    hub_error: 'хаб не ответил', error: 'ошибка автопилота в шаге «внутри дня»'
  };
  // состояние шапки по статусу автопилота s (null — статус не получен) на момент now:
  // { next: «следующее обновление ≈ 11:35» | «автообновление выключено» | null, warn: null | {text, title}, reason }.
  // opt.lastReason — причина прошлого цикла: пока идёт новый, шага intraday в статусе ещё нет.
  K.headerStatus = function (s, now, opt) {
    opt = opt || {};
    const sc = Object.assign({}, SCHEDULE, (s && s.schedule) || {}), m = msk(now);
    const from = hmMin(sc.intraday_from), slot = sc.poll_slot_s / 60, lag = sc.poll_lag_s / 60;
    const steps = (s && s.steps) || [], ist = steps.find(x => x.name === 'intraday');
    const running = !!(s && s.state === 'running');
    const reason = ist ? ist.reason || null : running ? opt.lastReason || null : null;
    const business = m.dow >= 1 && m.dow <= 5 && reason !== 'not_business_day';
    const lr = s && s.latest_run, ofToday = !!(lr && lr.as_of === m.iso);
    const todayCut = ofToday && (lr.cut_type === 'intraday' || lr.cut_type === 'eod_preliminary');
    const prelimDone = ofToday && lr.cut_type === 'eod_preliminary' && m.min >= hmMin(sc.prelim_from);
    const slotAfter = t => lag + (Math.floor((t - lag) / slot) + 1) * slot;  // начало следующего слота опроса хаба
    let next = null;
    if (s && !s.enabled) next = 'автообновление выключено';
    else if (s && reason === 'off') next = 'внутридневное обновление выключено';
    else if (s) {
      let at = !business || prelimDone ? null : slotAfter(Math.max(m.min, from - 1e-6));
      if (at != null && at < 1440) next = minHm(at);
      else {  // следующий рабочий день (пн–пт; праздники знает только сервер)
        const d = new Date(m.iso + 'T00:00:00Z');
        do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
        next = DOW[d.getUTCDay()] + ' ' + ddmm(d.toISOString().slice(0, 10)) + ' ' + minHm(slotAfter(from - 1e-6));
      }
      next = 'следующее обновление ≈ ' + next;
    }
    let warn = null;
    if (business && m.min >= hmMin(sc.warn_after) && !todayCut) {
      let cause;
      const bad = steps.find(x => x.status === 'error'), last = s && s.last_cycle_at;
      if (!s) cause = 'сервер не ответил на запрос статуса автопилота';
      else if (!s.enabled) cause = 'автопилот не работает';
      else if (!running && last && +new Date(now) - +new Date(last) > STALE_MS) { const l = msk(last); cause = 'автопилот не запускался с ' + (l.iso === m.iso ? '' : ddmm(l.iso) + ' ') + l.hm; }
      else if (reason) cause = K.INTRADAY_REASON[reason] || reason;
      else if (ist) cause = ist.detail || 'шаг «внутри дня» не назвал причину';
      else if (bad) cause = bad.name === 'store' ? 'нет связи с базой' : bad.name === 'settings' ? 'ошибка в файле настроек' : 'цикл автопилота упал (' + bad.name + ')';
      else if (steps.some(x => x.name === 'cycle')) cause = 'цикл занят другим процессом';
      else if (running) cause = 'идёт цикл автопилота';
      else cause = steps.length ? 'хаб не настроен (Настройки)' : 'автопилот ещё не закончил ни одного цикла';
      warn = { text: 'нет внутридневного среза за ' + ddmm(m.iso) + ': ' + cause,
        title: 'Рабочий день, после ' + sc.warn_after + ' МСК, а прогона на срезе дня нет. Причина — из шага «внутри дня» автопилота' +
          (ist && ist.detail ? ': ' + ist.detail : '') + (lr ? '. Последний прогон: ' + (lr.label || lr.as_of) : '') + '. Подробности — Настройки → «Автопилот».' };
    }
    return { next, warn, reason };
  };
  function runLabel() {
    return K.dataLabel({ asOf: M.asOf, cutType: M.cut.type, cutTs: M.cut.ts, time: M.cut.time, marketDate: M.run && M.run.marketDate, marketCutType: M.run && M.run.marketCutType, runType: M.run && M.run.runType });
  }
  function srcChip() {
    const s = K.source, L = runLabel();
    const html = L.market ? 'позиции <b>' + esc(L.date) + '</b> · рынок <b>' + esc(L.market) + '</b> · ' + esc(L.type) : '<b>' + esc(L.date) + '</b> · ' + esc(L.type);
    if (s === 'real') return '<span class="k-chip asof" data-a="src" title="Прогон из базы: ' + esc(M.cut.label) + (M.run.pnlBasis ? '; ' + esc(M.run.pnlBasis) : '') + '. Щелчок — выбрать другой">' + html + ' · #' + esc(M.run && M.run.id) + ' ▾</span>';
    // прогона нет (#319): шапка страницы, которой прогон не нужен (C14, C15, lib/real.js) — без даты и бейджа демо-набора
    const E = window.CONCEPTS_RUN_EMPTY || {};
    if (s === 'empty') return '<span class="k-chip" data-a="src" style="border-color:var(--warn);color:var(--warn)" title="' + esc('Сервер: ' + (E.message || 'прогона нет') + '. Экран работает без прогона. Щелчок — выбрать прогон') + '">' +
      (E.reason === 'not_found' ? 'прогон не найден' : 'прогонов нет') + ' ▾</span>';
    const t = s === 'demo' ? 'тестовые данные' : 'демо (файл)';
    return '<span class="k-chip" data-a="src" style="border-color:var(--warn);color:var(--warn)" title="Вымышленный набор lib/mock.js">' + t + (s === 'file' ? '' : ' ▾') + '</span>' +
      '<span class="asof">' + html + '</span>';
  }
  // «следующее обновление» и предупреждение без среза дня: статус автопилота раз в минуту (прогон из базы)
  function freshness(bar) {
    const nx = h('span', 'k-fresh'), wr = h('a', 'k-chip k-warnchip');
    nx.style.display = wr.style.display = 'none'; wr.href = '../settings.html';
    bar.querySelector('[data-a=search]').before(wr, nx);
    let lastReason = null;
    const paint = (s, now) => {
      const st = K.headerStatus(s, now, { lastReason });
      if (st.reason) lastReason = st.reason;
      nx.style.display = st.next ? '' : 'none'; nx.textContent = st.next || '';
      nx.title = 'Когда автопилот спросит хаб о новом срезе (МСК); прогон появится через минуту-две после этого';
      wr.style.display = st.warn ? '' : 'none';
      if (st.warn) { wr.textContent = '⚠ ' + st.warn.text; wr.title = st.warn.title; }
      return st;
    };
    let timer = null;
    const poll = () => { clearTimeout(timer); return fetch('../api/v1/autopilot/status', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
      .then(j => { const st = paint(j, j && j.now ? new Date(j.now) : new Date()); runBadgeStatus(j, st.reason); }, () => paint(null, new Date()))
      .catch(() => { }).then(() => { timer = setTimeout(poll, 60e3); }); };
    runState.refresh = poll;  // #192: новый прогон по ленте — сверить сразу
    poll();
  }
  // ---------- #192: бейдж прогона — сколько прошло с публикации и что в него вошло ----------
  // Публикация — source.publishedAt прогона (window.CONCEPTS_RUN, api/concepts_run.py: run.completed_at); в демо — момент загрузки
  // страницы минус 12 минут. Возраст перерисовывается раз в 30 с и при возврате на вкладку; часы — сервера
  // (сдвиг по now статуса автопилота). Новый прогон: событие 'desk:live' от lib/live.js (run.published), затем
  // сверка с latest_run статуса автопилота (R11: какой прогон «последний»).
  // Подсветка: «есть прогон новее» (latest_run — не прогон на экране) или «устарел» (#255): в рабочем окне (пн–пт,
  // кроме дней, которые автопилот назвал нерабочими — причина not_business_day шага intraday, как в K.headerStatus;
  // fresh_from–fresh_to МСК) с более позднего из двух моментов — публикации прогона и fresh_from сегодня — прошло
  // больше fresh_min минут (вчерашний прогон утром подсвечивается с 11:45, если сегодняшнего ещё нет — как автопилот,
  // #156); в любое время — прогон старше max_days календарных дней. fresh_min и max_days — настройка в меню вида
  // (K.runAge, K.setRunAge; 0 — правило выключено). Закреплённый прогон (?run_id= / ?as_of=) и демо не
  // подсвечиваются: их выбрали сами; «есть новее» для закреплённого — только в подсказке и панели.
  K.RUN_AGE = { fresh_min: 90, fresh_from: '10:15', fresh_to: '20:00', max_days: 3 };
  // настройка порогов — в слое вида (K.viewStore, ключ 'ui:runage', {fresh_min, max_days}); целое 0…предел, иначе — умолчание
  const RUNAGE_KEY = 'ui:runage', RUNAGE_MAX = { fresh_min: 1440, max_days: 365 };
  const runAgeOk = (k, v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= RUNAGE_MAX[k];
  K.runAge = function () {
    const a = Object.assign({}, K.RUN_AGE), s = K.viewStore ? K.viewStore.get(RUNAGE_KEY) : null;
    if (s) Object.keys(RUNAGE_MAX).forEach(k => { if (runAgeOk(k, s[k])) a[k] = s[k]; });
    return a;
  };
  // patch — {fresh_min?, max_days?}: числа или строки поля ввода; неверное значение не сохраняется → false.
  // Меняется только переданный порог; хранится только то, что отличается от умолчания K.RUN_AGE (сменим умолчание —
  // оно дойдёт и до тех, кто открывал меню, но этот порог не трогал)
  K.setRunAge = function (patch) {
    const s = (K.viewStore.get(RUNAGE_KEY)) || {}, v = {};
    Object.keys(RUNAGE_MAX).forEach(k => { if (runAgeOk(k, s[k]) && s[k] !== K.RUN_AGE[k]) v[k] = s[k]; });
    for (const k of Object.keys(patch || {})) {
      if (!(k in RUNAGE_MAX)) continue;
      const x = typeof patch[k] === 'string' && patch[k].trim() !== '' ? Number(patch[k]) : patch[k];
      if (!runAgeOk(k, x)) return false;
      if (x === K.RUN_AGE[k]) delete v[k]; else v[k] = x;
    }
    if (Object.keys(v).length) K.viewStore.set(RUNAGE_KEY, v); else K.viewStore.reset(RUNAGE_KEY);
    fire('runage');
    return true;
  };
  K.runAgo = function (ms) {
    const m = Math.floor(Math.max(0, ms) / 60e3);
    if (m < 1) return 'только что';
    if (m < 60) return m + ' мин';
    const hh = Math.floor(m / 60);
    if (hh < 6) return hh + ' ч' + (m % 60 ? ' ' + (m % 60) + ' мин' : '');
    if (hh < 48) return hh + ' ч';
    return Math.floor(hh / 24) + ' дн.';
  };
  // info: { publishedAt, demo, pinned, newer: {run_id, text} | null, reason: причина шага intraday автопилота };
  // now — момент (по часам сервера) → { short, text (фраза целиком), level: 'ok' | 'stale' | 'newer' | 'unknown', why }
  K.runBadge = function (info, now) {
    const a = K.runAge(), t = info.publishedAt ? +new Date(info.publishedAt) : NaN;
    if (!isFinite(t)) return { short: '—', text: 'Время публикации прогона неизвестно', level: 'unknown', why: null };
    const ms = +new Date(now) - t, short = ms < 60e3 ? 'только что' : K.runAgo(ms) + ' назад';
    const r = { short, text: 'Прогон опубликован ' + short, level: 'ok', why: null };
    if (info.newer && !info.demo) {
      r.level = info.pinned ? 'ok' : 'newer';
      r.why = 'есть прогон новее: ' + (info.newer.text || '#' + info.newer.run_id) + (info.pinned ? ' (этот выбран вручную)' : '');
      return r;
    }
    if (info.pinned || info.demo) return r;
    const m = msk(now), day = m.dow >= 1 && m.dow <= 5 && info.reason !== 'not_business_day' &&
      m.min >= hmMin(a.fresh_from) && m.min < hmMin(a.fresh_to);
    // начало рабочего окна сегодня (fresh_from МСК) — момент; отсчёт от него, если прогон опубликован раньше
    const from = +new Date(m.iso + 'T' + minHm(hmMin(a.fresh_from)) + ':00Z') - MSK_MS, since = +new Date(now) - Math.max(t, from);
    // календарные дни по МСК: опубликован 22.10 в любое время — 25.10 ему 3 дня, «старше 3» — с 26.10
    const days = Math.round((Date.parse(m.iso) - Date.parse(msk(t).iso)) / 864e5);
    if (a.max_days > 0 && days > a.max_days) { r.level = 'stale'; r.why = 'прогон старше ' + a.max_days + ' дн.'; }
    else if (day && a.fresh_min > 0 && since > a.fresh_min * 60e3) {
      r.level = 'stale';
      r.why = t >= from ? 'в рабочие часы прогон старше ' + a.fresh_min + ' мин: новых срезов не публиковалось'
        : 'с ' + a.fresh_from + ' МСК прошло больше ' + a.fresh_min + ' мин, а прогона после ' + a.fresh_from + ' нет';
    }
    return r;
  };
  // что вошло в прогон — из данных прогона на странице (window.MOCK): позиции и их оценка, книги, PnL, фондирование,
  // рынок, замечания; → { short: «48/50 поз.», rows: [{k, v, warn}] }
  K.runCoverage = function () {
    const ps = M.positions || [], nv = ps.filter(p => p.notValued).length, val = ps.length - nv;
    const pnl = ps.filter(p => !p.notValued && p.pnl && p.pnl.available !== false).length;
    const books = new Set(ps.map(p => p.book).filter(Boolean)).size || (M.books || []).length;
    const rows = [];
    rows.push({ k: 'Позиции', v: val + ' из ' + ps.length + ' оценены' + (nv ? ', ' + nv + ' без оценки' : ''), warn: !!nv });
    rows.push({ k: 'Книги', v: String(books) });
    rows.push({ k: 'PnL', v: pnl ? 'у ' + pnl + ' из ' + val + ' оценённых' : 'нет', warn: pnl < val });
    // PnL на допущении (#576): сколько позиций и какая доля итога дня держится на допущении
    const asm = ps.filter(p => !p.notValued && p.pnl && p.pnl.available !== false && p.pnl.assumption), asmSum = asm.reduce((t, p) => t + (p.pnl.total || 0), 0);
    if (asm.length) rows.push({ k: 'PnL на допущении', v: asm.length + ' поз., ' + f.k(asmSum) + ' тыс ₽ (пометка «~» в таблицах)', warn: true });
    if (M.run && M.run.pnlBasis) rows.push({ k: 'База PnL', v: M.run.pnlBasis });
    if (M.funding) rows.push({ k: 'Фондирование', v: M.funding.state === 'computed' ? 'посчитано' + (M.funding.problems && M.funding.problems.length ? ', проблем ' + M.funding.problems.length : '') : (M.funding.text || M.funding.state), warn: M.funding.state !== 'computed' && M.funding.state !== 'demo' });
    rows.push({ k: 'Рынок', v: runLabel().text });
    if (M.notes && M.notes.length) rows.push({ k: 'Чего нет', v: M.notes.length + ' замеч. (ⓘ в шапке)', warn: true });
    return { short: val + '/' + ps.length + ' поз.', rows };
  };
  const DEMO_PUBLISHED = new Date(Date.now() - 12 * 60e3).toISOString();
  const runState = { newer: null, skew: 0, live: null, refresh: null, paint: null, reason: null, done: null };
  // без aria-live: возраст меняется каждые 30 с, скринридер зачитывал бы его (ревью #254)
  function runBadgeChip() {
    return '<span class="k-chip k-runage" data-a="runage" tabindex="0"><span class="ag"></span><span class="cv"></span></span>';
  }
  // «✓ обновлено до #N» — минуту после автоперехода на новый прогон (lib/live.js: sessionStorage desk.live.switched.at)
  function switchedNow() {
    try {
      const id = sessionStorage.getItem('desk.live.switched'), at = +sessionStorage.getItem('desk.live.switched.at');
      if (id == null || !M.run || String(id) !== String(M.run.id) || !(Date.now() - at < 60e3)) return null;
      sessionStorage.removeItem('desk.live.switched.at');
      return at;
    } catch (e) { return null; }
  }
  function runInfo() {
    const sel = window.CONCEPTS_SEL || {}, real = K.source === 'real';
    return { publishedAt: real ? M.run && M.run.publishedAt : DEMO_PUBLISHED, demo: !real, pinned: !!(sel.run_id || sel.as_of), newer: runState.newer, reason: runState.reason };
  }
  const LIVE_TEXT = { sse: 'поток событий (SSE)', poll: 'опрос сервера', 'signed-out': 'стоят: войдите снова' };
  function bindRunBadge(bar) {
    const el = bar.querySelector('[data-a=runage]');
    if (!el) return;
    const cov = K.runCoverage();
    let panel = null;
    if (K.source === 'real') { const at = switchedNow(); if (at) runState.done = at + 60e3; }
    const paint = () => {
      const info = runInfo(), b = K.runBadge(info, Date.now() + runState.skew), done = runState.done && Date.now() < runState.done;
      el.className = 'k-chip k-runage ' + (done && b.level === 'ok' ? 'done' : b.level);
      el.querySelector('.ag').textContent = done && b.level === 'ok' ? '✓ обновлено до #' + M.run.id : (b.level === 'newer' ? '⟳ ' : b.level === 'stale' ? '⚠ ' : '') + b.short;
      el.querySelector('.cv').textContent = cov.short;
      el.title = b.text + (b.why ? '\n' + b.why[0].toUpperCase() + b.why.slice(1) : '') + '\nВошло: ' + cov.rows.map(r => r.k + ' — ' + r.v).join('; ') + '\nЩелчок — подробнее';
      if (panel) fillPanel(info, b);
    };
    const row = (k, v, warn) => '<tr><td class="mut">' + esc(k) + '</td><td style="white-space:normal' + (warn ? ';color:var(--warn)' : '') + '">' + esc(v) + '</td></tr>';
    function fillPanel(info, b) {
      const pub = info.publishedAt ? msk(info.publishedAt) : null;
      panel.innerHTML = '<div class="k-sec" style="margin-top:0">Прогон' + (K.source === 'real' && M.run ? ' #' + esc(M.run.id) : ' · тестовые данные') + '</div>' +
        '<table class="k-tbl k-compact" style="width:100%"><tbody>' +
        row('Опубликован', pub ? pub.hm + ' МСК ' + ddmm(pub.iso) + ' · ' + b.short + (info.demo ? ' (демо)' : '') : 'неизвестно') +
        (b.why ? row(b.level === 'stale' ? 'Внимание' : 'Новее', b.why, b.level !== 'ok') : '') +
        row('Живые обновления', info.demo ? 'нет (демо)' : LIVE_TEXT[runState.live] || 'подключаются', runState.live === 'signed-out') +
        cov.rows.map(x => row(x.k, x.v, x.warn)).join('') + '</tbody></table>';
    }
    function closePanel() {
      if (!panel) return;
      panel.remove(); if (openMenu === panel) openMenu = null; panel = null;
      document.removeEventListener('keydown', onKey, true); document.removeEventListener('click', onDoc, true);
    }
    function onKey(e) {
      if (e.key !== 'Escape') return;
      const live = panel && panel.isConnected;  // панель могло закрыть другое меню шапки
      closePanel();
      if (live) { e.stopPropagation(); el.focus(); }
    }
    function onDoc(e) { if (panel && !panel.contains(e.target) && !el.contains(e.target)) closePanel(); }
    function openPanel() {
      if (openMenu) openMenu.remove();
      const info = runInfo(), b = K.runBadge(info, Date.now() + runState.skew);
      const W = Math.min(380, innerWidth * 0.92), r = el.getBoundingClientRect();
      panel = h('div', 'k-panel k-runpanel');
      panel.style.cssText = 'position:fixed;z-index:140;width:' + W + 'px;max-height:70vh;overflow:auto;box-shadow:var(--shadow);padding:10px 14px;font-size:12.5px';
      panel.style.left = Math.max(8, Math.min(r.left, innerWidth - W - 10)) + 'px'; panel.style.top = (r.bottom + 4) + 'px';
      fillPanel(info, b);
      document.body.appendChild(panel); openMenu = panel;
      document.addEventListener('keydown', onKey, true);
      setTimeout(() => { if (panel) document.addEventListener('click', onDoc, true); }, 0);
    }
    runState.paint = paint;
    paint();
    K.on('runage', paint);  // пороги поменяли в меню вида
    setInterval(paint, 30e3);
    if (runState.done) setTimeout(paint, runState.done - Date.now() + 50);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
    // щелчок (и Enter / пробел с клавиатуры) — открыть панель, повторный — закрыть; Esc и щелчок мимо — закрыть
    el.onclick = e => { e.stopPropagation(); if (panel && panel.isConnected) closePanel(); else { panel = null; openPanel(); } };
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } };
    if (K.source !== 'real') return;
    // лента событий (lib/live.js): новый прогон — отметка сразу, затем сверка со статусом автопилота
    window.addEventListener('desk:live', ev => {
      const d = ev.detail || {};
      if (d.kind === 'mode') { runState.live = d.mode; return; }
      const L = window.DESK_LIVE, ctx = { source: 'real', runId: M.run && M.run.id, asOf: M.asOf };
      const runs = L ? (d.list || []).filter(x => L.newRun(x, ctx)) : [];
      if (!runs.length) return;
      const e = runs[runs.length - 1];
      runState.newer = { run_id: e.run_id, text: e.text };
      paint();
      if (runState.refresh) runState.refresh();
    });
  }
  // меню вида (⚙ рядом с «(1) / −1», #255): формат чисел, ось кумулятива и пороги «⚠ устарел» бейджа прогона
  // (K.setRunAge: поле меняется по Enter и при уходе с поля; неверное значение не сохраняется — в поле возвращается
  // сохранённое, под полями — что не так). Клавиатура: при открытии фокус в панели, Tab и Shift+Tab ходят по кругу
  // внутри неё, Esc закрывает и возвращает фокус на ⚙
  function bindViewMenu(btn) {
    if (!btn) return;
    let panel = null, offRiskAxis = null;
    btn.setAttribute('aria-label', 'Вид'); btn.setAttribute('aria-expanded', 'false');
    const close = () => {
      document.removeEventListener('keydown', onKey, true); document.removeEventListener('click', onDoc, true);
      btn.setAttribute('aria-expanded', 'false');
      if (offRiskAxis) { offRiskAxis(); offRiskAxis = null; }
      if (!panel) return;
      panel.remove(); if (openMenu === panel) openMenu = null; panel = null;
    };
    const focusables = () => [...panel.querySelectorAll('button, input')].filter(x => !x.disabled);
    function onKey(e) {
      if (!panel || !panel.isConnected) { close(); return; }  // панель закрыло другое меню шапки
      if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); return; }
      if (e.key !== 'Tab') return;
      const fs = focusables(), i = fs.indexOf(document.activeElement);
      if (!fs.length) return;
      e.preventDefault();
      fs[i < 0 ? (e.shiftKey ? fs.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + fs.length) % fs.length].focus();
    }
    function onDoc(e) { if (panel && !panel.contains(e.target) && !btn.contains(e.target)) close(); }
    const field = (k, label, unit) => '<label class="k-viewf"><span>' + esc(label) + '</span><input class="k-input" type="number" min="0" max="' +
      RUNAGE_MAX[k] + '" step="1" inputmode="numeric" data-k="' + k + '"> <span class="mut3">' + unit + '</span></label>';
    const UNIT = { fresh_min: 'мин', max_days: 'дн.' };
    function open() {
      if (openMenu) openMenu.remove();
      const W = Math.min(340, innerWidth * 0.92), r = btn.getBoundingClientRect(), a = K.runAge();
      panel = h('div', 'k-panel k-viewmenu');
      panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Вид');
      panel.style.cssText = 'position:fixed;z-index:140;width:' + W + 'px;max-height:70vh;overflow:auto;box-shadow:var(--shadow);padding:10px 14px;font-size:12.5px';
      panel.style.left = Math.max(8, Math.min(r.right - W, innerWidth - W - 10)) + 'px'; panel.style.top = (r.bottom + 4) + 'px';
      panel.innerHTML = '<div class="k-sec" style="margin-top:0">Отрицательные числа</div><div data-x="neg"></div>' +
        '<div class="k-sec">Ось кумулятива</div><div data-x="riskaxis" role="group" aria-label="Ось кумулятива"></div>' +
        '<div class="k-sec">Бейдж прогона: «⚠ устарел»</div>' +
        field('fresh_min', 'Прогон устарел через, мин', 'по умолч. ' + K.RUN_AGE.fresh_min) +
        field('max_days', '…через, дней', 'по умолч. ' + K.RUN_AGE.max_days) +
        '<div class="mut3" style="margin-top:6px;white-space:normal">Минуты — в рабочем окне пн–пт ' + K.RUN_AGE.fresh_from + '–' + K.RUN_AGE.fresh_to +
        ' МСК, от публикации прогона или от ' + K.RUN_AGE.fresh_from + ', если прогон вчерашний. Дни — в любое время. 0 — правило выключено. ' +
        'Закреплённый прогон и демо не подсвечиваются. Хранится в этом браузере.</div>';
      const err = h('div', 'k-viewerr'); err.setAttribute('role', 'status');
      panel.querySelectorAll('.k-viewf')[1].after(err);
      K.seg(panel.querySelector('[data-x=neg]'), K.NEG_FMTS, K.negFmt, v => K.setNegFmt(v));
      const riskAxis = K.seg(panel.querySelector('[data-x=riskaxis]'), RISK_CUM_AXES, K.riskCumAxis, K.setRiskCumAxis);
      const paintRiskAxis = () => riskAxis.querySelectorAll('button').forEach((b, i) => {
        const on = RISK_CUM_AXES[i][0] === K.riskCumAxis;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      });
      paintRiskAxis(); offRiskAxis = K.live(panel, 'riskaxis', paintRiskAxis);
      panel.querySelectorAll('input[data-k]').forEach(inp => {
        const k = inp.dataset.k;
        inp.value = a[k];
        const apply = () => {
          const typed = inp.value, ok = K.setRunAge({ [k]: typed });
          inp.value = K.runAge()[k];  // сохранённое: после неверного ввода — прежнее
          inp.style.borderColor = ok ? '' : 'var(--neg)'; inp.setAttribute('aria-invalid', ok ? 'false' : 'true');
          if (!ok) { err.dataset.k = k; err.textContent = '«' + (typed || 'пусто') + '» не подходит: нужно целое от 0 до ' + RUNAGE_MAX[k] + '. Оставлено ' + inp.value + ' ' + UNIT[k]; }
          else if (err.dataset.k === k) err.textContent = '';  // пояснение — про своё поле
        };
        inp.onchange = apply;
        inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } };
      });
      document.body.appendChild(panel); openMenu = panel; btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('keydown', onKey, true);
      const first = focusables()[0]; if (first) first.focus();
      setTimeout(() => { if (panel) document.addEventListener('click', onDoc, true); }, 0);
    }
    btn.onclick = e => { e.stopPropagation(); if (panel && panel.isConnected) close(); else { close(); open(); } };
  }
  // статус автопилота (freshness): latest_run — какой прогон «последний»; now — часы сервера
  function runBadgeStatus(s, reason) {
    if (!s) return;
    runState.reason = reason || null;
    if (s.now) runState.skew = +new Date(s.now) - Date.now();
    const lr = s.latest_run;
    if (lr !== undefined) runState.newer = lr && M.run && String(lr.run_id) !== String(M.run.id) ? { run_id: lr.run_id, text: (lr.label ? lr.label + ' · ' : '') + '#' + lr.run_id } : null;
    if (runState.paint) runState.paint();
  }
  function go(sel) {  // как desk-nav.js: выбор в адресе и в localStorage (desk.run.v1), общий со страницами прогона
    try { if (Object.keys(sel).length) localStorage.setItem('desk.run.v1', JSON.stringify({ sel, at: Date.now() })); else localStorage.removeItem('desk.run.v1'); } catch (e) { }
    const u = new URL(location.href); ['run_id', 'as_of', 'demo'].forEach(k => u.searchParams.delete(k)); Object.keys(sel).forEach(k => u.searchParams.set(k, sel[k]));
    location.href = u.toString();
  }
  const notesChipHtml = () => '<span class="k-chip" data-a="notes" title="Чего нет в данных прогона" style="border-color:var(--warn)">ⓘ ' + M.notes.length + '</span>';
  // заметки, добавленные после шапки (данные, пришедшие позже страницы: история рынка, TDM#629): число в чипе, чипа не было — появляется
  K.notesChanged = () => {
    K._gen++;
    const bar = document.querySelector('.k-top');
    if (!bar || K.source === 'empty' || !M.notes || !M.notes.length) return;
    const nb = bar.querySelector('[data-a=notes]');
    if (nb) { nb.textContent = 'ⓘ ' + M.notes.length; return; }
    const anchor = bar.querySelector('[data-a=search]');
    if (anchor) { anchor.insertAdjacentHTML('beforebegin', notesChipHtml()); bindSrc(bar); }
  };
  function bindSrc(bar) {
    const ch = bar.querySelector('[data-a=src]'), nb = bar.querySelector('[data-a=notes]');
    if (nb) nb.onclick = e => {
      e.stopPropagation(); if (openMenu) openMenu.remove();
      const m = h('div', 'k-panel'), wide = !!(M.unvalued && M.unvalued.total || M.approx && M.approx.length || M.offReport && M.offReport.list && M.offReport.list.length), W = wide ? 640 : 460;
      m.style.cssText = 'position:fixed;z-index:140;width:min(' + W + 'px,92vw);max-height:70vh;overflow:auto;box-shadow:var(--shadow);padding:10px 14px;font-size:12.5px';
      const r = nb.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(r.left, innerWidth - W - 10)) + 'px'; m.style.top = (r.bottom + 4) + 'px';
      m.innerHTML = '<div class="k-sec" style="margin-top:0">Чего нет в данных</div><ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">' + M.notes.map(t => '<li>' + K.noteHtml(t) + '</li>').join('') + '</ul>' + K.coverageHtml();
      m.querySelectorAll('tr[data-cg]').forEach(tr => tr.onclick = () => { const [sec, i] = tr.dataset.cg.split(':'), g = (sec === 'u' ? M.unvalued.groups : M.approx)[+i]; K.posList(g.why || g.text, g.ids, g.kindLabel + (g.todo ? ' · что сделать: ' + g.todo : '')); });
      document.body.appendChild(m); openMenu = m;
      setTimeout(() => document.addEventListener('click', () => { if (openMenu === m) { m.remove(); openMenu = null; } }, { once: true }), 0);
    };
    if (!ch || K.source === 'file') return;
    ch.onclick = e => {
      e.stopPropagation();
      fetch('../api/v1/runs?status=complete&limit=60').then(r => r.json()).then(j => {
        const items = [{ v: 'latest', t: 'последний прогон' }].concat((j.runs || []).filter(r => r.run_type !== 'TEST').map(r => ({ v: String(r.run_id), t: (r.label || r.business_date) + ' · #' + r.run_id, sub: r.is_default ? 'основной' : r.run_type }))).concat([{ v: 'demo', t: 'тестовые данные (демо)' }]);
        menu(ch, items, K.source === 'real' ? String(M.run.id) : (K.source === 'demo' ? 'demo' : null), v => go(v === 'latest' ? {} : v === 'demo' ? { demo: '1' } : { run_id: v }));
      }).catch(() => menu(ch, [{ v: 'latest', t: 'последний прогон' }, { v: 'demo', t: 'тестовые данные (демо)' }], null, v => go(v === 'latest' ? {} : { demo: '1' })));
    };
  }

  // ---------- «Чего нет в данных»: ссылки и разбор не оценённых позиций (R45, api/coverage.py) ----------
  // «Настройки → «История прогонов»» в тексте заметки — ссылка на страницу досчёта истории
  const BF = 'Настройки → «История прогонов»';
  K.noteHtml = t => esc(t).split(esc(BF)).join('<a href="../settings.html#bf">' + esc(BF) + '</a>');
  // таблицы причин: не оценены (причина × тип: позиций, сумма в ₽ где есть курс, MV отчёта) и оценены не ядром;
  // строка — список позиций (K.posList), из него — карточка
  K.coverageHtml = () => {
    const U = M.unvalued, A = M.approx || [], mm = v => v == null ? '<span class="mut3">—</span>' : f.mn(v, 1);
    let out = '';
    if (U && U.groups && U.groups.length) {
      out += '<div class="k-sec">Не оценены: ' + U.open + ' поз.' + (U.closed ? ' + ' + U.closed + ' закрытых' : '') + ' <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">строка — список позиций</span></div>' +
        '<table class="k-tbl k-compact" style="width:100%"><thead><tr><th>Причина · что сделать</th><th>Тип</th><th class="n">Поз.</th><th class="n" title="номинал / сумма строки в рублях по курсу прогона">Сумма, mm ₽</th><th class="n" title="MV из отчёта, где он есть">MV отч.</th></tr></thead><tbody>' +
        U.groups.map((g, i) => '<tr class="row" data-cg="u:' + i + '" style="cursor:pointer' + (g.closed ? ';opacity:.6' : '') + '"><td><b>' + esc(g.why) + '</b><div class="mut3">' + esc(g.todo) + '</div></td><td class="mut">' + esc(g.kindLabel) + '</td><td class="n">' + g.n + '</td><td class="n">' + mm(g.notionalRub) +
          (g.noRate && g.noRate.length ? ' <span class="mut3" title="нет курса в прогоне: сумма этих строк не в рублях">+ ' + esc(g.noRate.join(', ')) + '</span>' : '') + '</td><td class="n">' + mm(g.mvRub) + '</td></tr>').join('') + '</tbody></table>';
    }
    if (A.length) {
      out += '<div class="k-sec">Оценены не ядром: ' + A.reduce((s, g) => s + g.n, 0) + ' поз. <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">риск — отчёта или по дюрации</span></div>' +
        '<table class="k-tbl k-compact" style="width:100%"><thead><tr><th>Как оценены</th><th>Тип</th><th class="n">Поз.</th><th class="n">MV, mm ₽</th></tr></thead><tbody>' +
        A.map((g, i) => '<tr class="row" data-cg="a:' + i + '" style="cursor:pointer"><td>' + esc(g.text) + '</td><td class="mut">' + esc(g.kindLabel) + '</td><td class="n">' + g.n + '</td><td class="n">' + mm(g.mvRub) + '</td></tr>').join('') + '</tbody></table>';
    }
    out += K.offReportHtml();
    return out;
  };
  // деривативы вне отчёта позиций (TDM#468): исключённые настройкой, «возможно, уже в отчёте» и с неразобранными условиями
  const OR_STATE = { excluded: 'исключена', suspect: 'возможно, уже в отчёте', invalid: 'условия не разобраны' };
  const OR_KIND = { fx_forward: 'форвард', fx_swap: 'FX-своп', irs: 'IRS', ois: 'OIS', ccs: 'CCS', repo: 'РЕПО' };
  K.offKind = k => String(k || '').split('+').map(x => OR_KIND[x] || x).join(' + ');
  K.offReportHtml = () => {
    const O = M.offReport, L = O && O.list || [];
    if (!L.length) return '';
    const td = 'style="padding:3px 4px;white-space:normal;overflow-wrap:anywhere"';
    return '<div class="k-sec">Деривативы вне отчёта позиций: ' + L.length + (O.truncated ? '+' : '') + ' <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">' + (O.mode === 'include' ? 'не включены' : 'включить: Настройки → Допущения расчёта') + '</span></div>' +
      '<table class="k-tbl k-compact" style="width:100%;table-layout:fixed;font-size:12px"><colgroup><col style="width:17%"><col style="width:27%"><col style="width:24%"><col style="width:32%"></colgroup><thead><tr><th style="white-space:normal;padding:3px 4px">Книга</th><th style="white-space:normal;padding:3px 4px">Сделка</th><th style="white-space:normal;padding:3px 4px">Погашение</th><th style="white-space:normal;padding:3px 4px">Состояние</th></tr></thead><tbody>' +
      L.map(t => '<tr><td class="mut" ' + td + '>' + esc(t.book) + '</td><td ' + td + '><span class="mono">' + esc(t.trade_id) + '</span><div class="mut3">' + esc(K.offKind(t.kind)) + '</div></td><td class="mut" ' + td + '>' + esc(t.maturity ? dmy(t.maturity) : '—') + '</td><td class="mut3" ' + td + ' title="' + esc(t.why || '') + '">' + esc(OR_STATE[t.state] || t.state) + '</td></tr>').join('') + '</tbody></table>';
  };
  // список позиций группы: имя, книга, валюта, тип, причина (p.estReason — extra прогона, lib/real.js); строка — карточка позиции
  K.posList = function (title, ids, sub) {
    const o = drawer(); o.title = title;
    const L = ids.map(id => M.pos[id]).filter(Boolean);
    o.el.querySelector('.t').textContent = title;
    o.el.querySelector('.st').textContent = L.length + ' поз.' + (sub ? ' · ' + sub : '');
    o.bd.innerHTML = '<table class="k-tbl"><thead><tr><th>Позиция</th><th>Книга</th><th>Ccy</th><th>Тип</th><th>Причина</th></tr></thead><tbody>' +
      L.map(p => '<tr class="row" data-id="' + esc(p.id) + '"><td>' + esc(p.name) + ' <span class="mut3 mono">' + esc(p.isin || p.id) + '</span></td><td class="mut">' + esc(p.book) + '</td><td>' + (p.ccy ? K.ccyTag(p.ccy) : '') + '</td><td class="mut">' + esc(p.kindLabel || '') + '</td><td class="mut3" style="max-width:360px">' + esc(p.estReason || '') + '</td></tr>').join('') + '</tbody></table>';
    o.bd.querySelectorAll('tr.row').forEach(tr => tr.onclick = () => K.card(tr.dataset.id));
    return o;
  };

  // ход «Истории прогонов» (сервер досчитывает прошлые даты от самой ранней, R23): пока есть даты к расчёту, чип
  // в шапке говорит, сколько дат готово, — история риска, MTD/YTD и изменения позиций прошлых дат появляются по мере расчёта.
  // #23/#163/#447: «догрузка истории N из M дат · K не сходятся · L не загружаются» — K: даты, которые бэкфилл пометил
  // проблемными по их данным (упали, не сходятся после двух прогонов); L: даты, которые не загружаются сами по себе
  // (своя ошибка базы или сети, когда другие даты грузятся, kind unreachable), и даты хаба, которые не грузит шаг sync
  // (ошибка, попытки, следующая попытка). Догрузка остановилась на ошибке сети или базы (j.stalled) — это не свойство
  // дат: коротко «⚠ догрузка стоит: <причина>, повтор в ЧЧ:ММ · N из M дат», в подсказке — с какого времени, ошибка
  // целиком и проблемные даты. Время — МСК. Серый — остались только проблемные даты. j — GET /api/v1/backfill/status;
  // null — индикатора нет. Два прохода (TDM#627, j.pass / j.second): «проход 1 из 2» — стоимость, риск и PnL, «проход 2 из 2» — вторые
  // производные; чип виден, пока идёт любой из них, и пропадает, когда pass == done и вторые производные есть у всех дат.
  const dmy = iso => iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '';
  const BF_WHY = { 'no default run': 'нет прогона', 'positions changed': 'изменились позиции', 'market snapshot changed': 'исправлен рынок',
    'previous snapshot changed': 'изменилось прошлое закрытие', 'private inputs changed': 'изменились условия сделок', 'program updated': 'обновилась программа',
    'ocp policy changed after the run': 'изменилась политика ОВП', 'ocp report changed after the run': 'пришёл отчёт ОВП', 'cash balances changed after the run': 'пришли остатки' };
  // причина застоя, момент по МСК, «не сходятся» / «не загружаются», текст застоя — одни с Настройками (../desk-backfill-text.js,
  // его подключает lib/boot.js раньше kit.js)
  const BT = () => window.DESK_BACKFILL_TEXT;
  K.BF_CAUSE = (BT() || {}).CAUSE || {};
  const bfWhen = iso => BT().when(iso);
  const bfN = (n, one, many) => BT().n(n, one, many);
  const bfList = (head, L) => L.length ? '\n' + head + ' (' + L.length + '):\n' + L.slice(0, 15).join('\n') + (L.length > 15 ? '\n… ещё ' + (L.length - 15) : '') + '\n' : '';
  K.backfillStatus = function (j) {
    if (!j) return null;
    // два прохода (TDM#627): pass first / second / done; ответ без pass — как раньше (P == null)
    const on = j.enabled !== false, P = on ? BT().passes(j) : null, todo = on ? j.todo || 0 : 0, secTodo = P && P.pass === 'second' ? 1 : 0, D = BT().dates(j);
    const conv = D.conv.map(p => dmy(p.date) + ' — ' + (p.error && p.error.indexOf('does not converge') === 0 ? 'не сходится после пересчёта (' + (BF_WHY[p.why] || p.why) + ')'
      : (BF_WHY[p.why] || p.why || 'расчёт упал') + (p.error ? ': ' + p.error : '')) + (p.attempts ? ', попыток: ' + p.attempts : ''));
    const load = D.load.map(p => dmy(p.date) + (p.kind === 'unreachable' ? ' — не загружается: ' + (p.error || 'ошибка') + (p.attempts ? ', попыток: ' + p.attempts : '')
      : ' — с хаба не загружается: ' + (p.error || 'ошибка') + ', попыток: ' + p.attempts + (p.next_attempt ? ', следующая попытка ' + bfWhen(p.next_attempt) : '')));
    const noSecond = P ? P.problems : [], gaveUp = P ? P.failed2 : 0;  // даты, у которых второй проход не смог посчитать вторые производные
    const st = BT().stall(j);  // только пока есть даты к расчёту
    if (!todo && !secTodo && !conv.length && !load.length && !gaveUp) return null;
    const total = j.total != null ? j.total : (j.done || 0) + (j.todo || 0) + (j.failed || 0), grey = !todo && !secTodo;
    const nm = (j.done || 0) + ' из ' + total + ' дат';
    const lists = bfList('Не сходятся', conv) + bfList('Не загружаются', load) + bfList('Вторые производные не посчитались', noSecond) + 'Подробности — Настройки → «История прогонов».';
    if (st) return { text: '⚠ догрузка ' + st.text + ' · ' + nm, title: st.title + '\nГотово ' + nm + '.\n' + lists, grey: false, stall: true };
    const eta = P ? (todo || secTodo ? P.eta || (todo && j.eta_s ? BT().eta(j.eta_s) : null) : null) : (todo && j.eta_s ? BT().eta(j.eta_s) : null);
    const nextDates = (P ? P.next : j.next || []).map(dmy).join(', ');
    const rest = (grey ? 'Остались только проблемные даты.' + (conv.length || gaveUp ? ' ' + (conv.length ? 'Не сходятся' : 'Вторые производные не посчитались') + ' — сервер пересчитает их, когда изменятся данные или программа.' : '') +
        (load.length ? ' Не загружаются — сервер пробует снова сам, по расписанию.' : '') + ' '
      : 'Сервер досчитывает прошлые даты с ' + dmy(j.from) + ', от самой ранней: история риска, PnL с начала месяца и года и позиции прошлых дат появляются по мере расчёта (обновите страницу). ' +
        'Следующие: ' + nextDates + '.' + (eta ? ' Осталось расчёта ≈ ' + eta + ' (по одной дате за раз, между циклами автопилота).' : '') + ' ');
    // пересчёт идёт в два прохода: сначала стоимость, риск и PnL, потом вторые производные, которые читает только оценка сценариев
    const passes = P ? P.first + '.\n' + P.second + '.' + (P.pass === 'second' ? '\nПока их нет, оценка сценариев на этой дате линейная; стоимость, риск и PnL уже посчитаны.' : '') + '\n' : '';
    const title = passes + rest + lists;
    const head = P && !P.done ? P.short : nm;
    const text = '⟳ догрузка истории' + (P && !P.done ? ', ' : ' ') + head + (conv.length ? ' · ' + bfN(conv.length, ' не сходится', ' не сходятся') : '') +
      (load.length ? ' · ' + bfN(load.length, ' не загружается', ' не загружаются') : '') + (gaveUp ? ' · ' + P.noSecond : '');
    return { text, title, grey, stall: false };
  };
  function backfillChip(bar) {
    const ch = h('a', 'k-chip'); ch.href = '../settings.html#bf'; ch.style.cssText = 'display:none;text-decoration:none;border-color:var(--warn)';
    bar.querySelector('[data-a=search]').before(ch);
    const poll = () => fetch('../api/v1/backfill/status', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
      const s = K.backfillStatus(j);
      if (s) {
        ch.style.display = ''; ch.textContent = s.text; ch.title = s.title;
        ch.style.borderColor = s.grey ? 'var(--line)' : 'var(--warn)'; ch.style.color = s.grey ? 'var(--fg-3)' : '';
      } else ch.style.display = 'none';
      if (s) setTimeout(poll, 120e3);
    }).catch(() => { });
    poll();
  }

  // ---------- шапка ----------
  K.top = function (opt) {
    opt = opt || {};
    document.title = opt.title || document.title;
    const bar = h('div', 'k-top');
    // быстрые ссылки (TDM#585, #586): «Сделки дня» (C20) и «Схема данных» (C21) — не только в галерее
    const here = location.pathname.split('/').pop();
    const quick = [['c20-trades.html', 'сделки дня', 'C20 «Сделки дня»: сделки за день, их источник и учёт в позициях'], ['c21-data-flow.html', 'схема данных', 'C21 «Схема данных»: откуда пришли данные, что посчитано, где остановилось и что дальше']]
      .filter(x => x[0] !== here).map(x => '<a class="k-navq" href="' + x[0] + '" title="' + esc(x[2]) + '">' + x[1] + '</a>').join('');
    bar.innerHTML = '<div class="brand"><a href="index.html" title="Все мониторы">◂ мониторы</a>' + quick + '<span>' + esc(opt.title || '') + '</span>' + (opt.tag ? '<span class="tag">' + esc(opt.tag) + '</span>' : '') + '</div>' +
      '<div class="filters" style="display:flex;gap:6px;flex-wrap:wrap"></div><div class="sp"></div>' +
      (opt.extra || '') +
      '<span class="k-chip" data-a="ofzview" title="Как показан риск ОФЗ: «RUONIA + базис» — риск к котировкам OIS RUONIA и риск к базису КБД − RUONIA, два разных риска ядра (с 0.2.7); «КБД» — ОФЗ на своей кривой (par-риск КБД = базис)">ОФЗ: ' + K.OFZ_VIEWS[M.ofzView || 'basis'] + ' ▾</span>' +
      '<span class="k-chip" data-a="repr" title="' + esc('Валюта отчёта.\n' + K.REPR_NOTE.map(x => x[0][0].toUpperCase() + x[0].slice(1) + ': ' + x[1] + '.').join('\n')) + '">в ' + K.repr + ' ' + K.SYM[K.repr] + ' ▾</span>' +
      srcChip() + (K.source === 'empty' ? '' : runBadgeChip()) + (K.source !== 'empty' && M.notes && M.notes.length ? notesChipHtml() : '') +
      '<button class="k-btn" data-a="search">Поиск <span class="k-kbd">Ctrl K</span></button>' +
      '<button class="k-btn" data-a="numfmt"></button>' +
      '<button class="k-btn" data-a="view" title="Вид: формат отрицательных чисел, ось кумулятива, когда прогон считается устаревшим" aria-haspopup="dialog">⚙</button>' +
      '<button class="k-btn" data-a="theme" title="Светлая / тёмная тема">◐</button>';
    document.body.prepend(bar);
    // вход: пользователь, «Выйти», CSRF; режим входа и роль того же ответа — права на правку имён бумаг (M.nameRights, TDM#777)
    const hearAuth = () => { const a = window.DESK_AUTH; if (a && a.ready && M.nameRights) a.ready.then(st => { M.nameRights.setAuth(st); K.refreshNameTools(); }); };
    if (/^https?:$/.test(location.protocol) && !window.DESK_AUTH) document.head.appendChild(Object.assign(document.createElement('script'), { src: '../desk-auth.js', onload: hearAuth }));
    else hearAuth();
    chipsBox = bar.querySelector('.filters'); renderFilterChips();
    // экран не читает фильтр шапки (TDM#566, K.top({ filter: false, filterNote })): чипов нет — только подпись, цифры экрана не зависят от выбора
    if (opt.filter === false) { chipsBox.innerHTML = '<span class="k-note" data-nofilter title="Юрлица, дески, книги и портфели шапки на этом экране не применяются">Фильтр шапки здесь не действует' + (opt.filterNote ? ': ' + esc(opt.filterNote) : '') + '</span>'; chipsBox = null; }
    bar.querySelector('[data-a=search]').onclick = () => K.palette();
    bar.querySelector('[data-a=theme]').onclick = K.toggleTheme;
    const nb = bar.querySelector('[data-a=numfmt]');  // формат отрицательных чисел (#153): щелчок — другой формат
    const paintNeg = () => {
      nb.textContent = K.negFmt === 'acc' ? '(1)' : '−1';
      nb.title = 'Отрицательные числа: ' + (K.negFmt === 'acc' ? '(1,234.5) красным' : '−1,234.5') + '. Щелчок — ' + (K.negFmt === 'acc' ? 'со знаком минус' : 'в скобках (бухгалтерский формат)') + '; в CSV — всегда минус';
    };
    paintNeg(); nb.onclick = () => K.setNegFmt(K.negFmt === 'acc' ? 'minus' : 'acc'); K.on('numfmt', paintNeg);
    bindViewMenu(bar.querySelector('[data-a=view]'));
    bindSrc(bar); bindRunBadge(bar);
    if (K.source === 'real') { freshness(bar); backfillChip(bar); }
    const oc = bar.querySelector('[data-a=ofzview]');
    oc.onclick = e => { e.stopPropagation(); menu(oc, Object.keys(K.OFZ_VIEWS).map(v => ({ v, t: K.OFZ_VIEWS[v], sub: v === 'basis' ? 'по умолчанию' : '' })), M.ofzView || 'basis', v => { if (v !== (M.ofzView || 'basis')) K.setOfzView(v); }); };
    const rc = bar.querySelector('[data-a=repr]');
    rc.onclick = e => { e.stopPropagation(); const m = menu(rc, K.REPRS.map(c => ({ v: c, t: 'в ' + c + ' ' + K.SYM[c], sub: c === 'RUB' ? '' : 'курс ' + f.n(M.fx[c], 2) })), K.repr, v => { if (v !== K.repr) K.setRepr(v); });
      if (m) { const n = h('div', 'k-repr-note'); n.innerHTML = K.REPR_NOTE.map(x => '<div><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</div>').join(''); m.appendChild(n); } };
    // прогона нет (#319, C14 / C15): фильтры книг, вид ОФЗ и валюта отчёта — по демо-набору (книги, курсы), не показываются
    if (K.source === 'empty') ['.filters', '[data-a=ofzview]', '[data-a=repr]'].forEach(s => { bar.querySelector(s).style.display = 'none'; });
    return bar;
  };

  // ---------- кликабельные цифры ----------
  // Реестр reg растёт с каждой цифрой. Записи, чьи цифры нарисованы блоком, который потом перерисовывают (K.table, C03),
  // освобождаются вместе с блоком: блок заводит область (K.dScope), на время своей отрисовки включает её (K.dScopeSet), а при
  // перерисовке освобождает (K.dFree). Освобождённая запись — null: номера остальных не сдвигаются (на них ссылаются
  // data-dr в разметке и c02, который кладёт в K._reg сам). Вне области записи живут, как раньше.
  const reg = []; K._reg = reg;
  let dScope = null;
  K.dScope = () => ({ ids: [] });
  K.dScopeSet = s => { const p = dScope; dScope = s; return p; };
  K.dFree = s => { if (s) { s.ids.forEach(i => { reg[i] = null; }); s.ids.length = 0; } };
  K.d = function (spec, text, cls) {
    // spec.nullable (#168, фондирование): ни одно значение не посчитано (все null) — «—», а не 0
    if (spec.nullable && text == null && (spec.rows ? spec.rows.every(r => r.v == null) : spec.list && spec.list.every(p => (typeof spec.val === 'function' ? spec.val(p) : p[spec.val]) == null)))
      return '<span class="mut3" title="не посчитано">—</span>';
    const id = reg.push(spec) - 1;
    if (dScope) dScope.ids.push(id);
    const v = spec.v != null ? spec.v : spec.rows ? M.sum(spec.rows, 'v') : (spec.list ? M.sum(spec.list, spec.val) : null);
    // сумма по строкам или списку, где ни одно значение не посчитано (M.sum → null, #327, #333), — «—», а не 0
    // (разбор по щелчку остаётся); посчитана часть — сумма посчитанных, как раньше
    if (text == null && v == null && (spec.rows || spec.list || []).length) text = '<span class="mut3" title="не посчитано">—</span>';
    const t = text != null ? text : (spec.fmt || f.dv)(v);
    return '<span class="dr ' + (cls != null ? cls : (spec.color === false ? '' : f.cls(v))) + '" data-dr="' + id + '">' + t + '</span>';
  };
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-dr]');
    if (t) { e.stopPropagation(); e.preventDefault(); if (reg[+t.dataset.dr]) K.drill(reg[+t.dataset.dr]); return; }
    const c = e.target.closest('[data-card]');
    if (c) { e.stopPropagation(); K.card(c.dataset.card); }
  }, true);

  // ---------- выезжающие панели ----------
  const stack = [];
  K.drawer = wide => drawer(wide);  // выезжающая панель страницы (C16, TDM#603): { el, bd, close }
  function drawer(wide) {
    const scrim = h('div', 'k-scrim'), d = h('div', 'k-drawer' + (wide ? ' wide' : ''));
    d.innerHTML = '<div class="hd"><div style="min-width:0;flex:1"><div class="k-crumbs"></div><div class="t"></div><div class="st"></div></div><button class="close" title="Закрыть (Esc)">×</button></div><div class="bd"></div>';
    document.body.append(scrim, d);
    const o = { el: d, scrim, bd: d.querySelector('.bd'), close: () => { const i = stack.indexOf(o); if (i >= 0) stack.splice(i).reverse().forEach(x => { x.el.remove(); x.scrim.remove(); (x.charts || []).forEach(c => c.dispose()); }); } };
    scrim.onclick = o.close; d.querySelector('.close').onclick = o.close;
    if (stack.length) { scrim.style.background = 'transparent'; d.style.right = '0'; }
    stack.push(o);
    const crumbs = d.querySelector('.k-crumbs');
    crumbs.innerHTML = stack.slice(0, -1).map((x, i) => '<a data-i="' + i + '">' + esc(x.title || '') + '</a> ›').join(' ');
    crumbs.querySelectorAll('a').forEach(a => a.onclick = () => { const i = +a.dataset.i; stack.slice(i + 1).forEach(x => x.close()); });
    return o;
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (palEl) return closePal(); if (stack.length) stack[stack.length - 1].close(); }
    if ((e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); K.palette(); }
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); K.palette(); }
  });

  // ---------- разбор вклада ----------
  const DIMS = [
    ['pos', 'позиции', p => p.id, p => p.name],
    ['issuer', 'эмитенты', p => p.issuerName, p => p.issuerName],
    ['book', 'книги', p => p.book, p => p.bookName],
    ['ccy', 'валюты', p => p.ccy, p => p.ccy],
    ['kind', 'типы', p => p.group + '.' + p.kind, p => p.groupLabel + ' · ' + p.kindLabel],
    ['tenor', 'сроки', p => tenorBucket(p.tenor), p => tenorBucket(p.tenor)],
  ];
  const TB = [[0.5, '< 6м'], [1, '6м–1г'], [2, '1–2г'], [3, '2–3г'], [5, '3–5г'], [7, '5–7г'], [10, '7–10г'], [99, '10г+']];
  function tenorBucket(t) { for (const [x, l] of TB) if (t <= x) return l; return '10г+'; }
  K.tenorBucket = tenorBucket;
  K.drill = function (spec) {
    const o = drawer(); o.title = spec.title;
    const fmt = spec.fmt || f.dv;
    // ось графика (#321): spec.sc — масштаб fmt (1e3 — тыс, 1e6 — mm, 1e9 — bn, 1 — без масштаба), как m.sc у C13;
    // без sc и без fmt — DV01 в тыс (f.dv); без sc с fmt — масштаб по самому fmt (K.tickOf, запасной путь); spec.int —
    // счётная мера: деления только целые
    const sc = spec.sc != null ? spec.sc : spec.fmt ? null : 1e3, axFmt = sc != null ? v => K.tick(v, sc) : K.tickOf(fmt);
    // строки: [{p, v}] — из spec.rows или spec.list+val
    const all = spec.rows || spec.list.map(p => ({ p, v: typeof spec.val === 'function' ? spec.val(p) : p[spec.val] }));
    const rows = all.filter(r => r.v && Math.abs(r.v) > 1e-9);
    const closed = rows.filter(r => r.p.closed && r.p.searchBase != null);
    // ни одно значение не посчитано (все null, #333, B1) — итог «—», а не 0
    const tot = all.length && M.sum(all, 'v') == null ? null : rows.reduce((s, r) => s + r.v, 0);
    const fmtTot = v => v == null ? '<span class="mut3" title="не посчитано">—</span>' : fmt(v);
    o.el.querySelector('.t').innerHTML = esc(spec.title) + ' <span class="' + f.cls(tot) + '">' + fmtTot(tot) + '</span> <span class="mut" style="font-size:12px;font-weight:400">' + esc(spec.unit || '') + '</span>';
    o.el.querySelector('.st').textContent = rows.length + (spec.mixedRows ? ' строк' : ' позиций') + ' дают вклад' + (spec.note ? ' · ' + spec.note : '');
    let dim = spec.dim || 'pos', q = '', view = 'table';
    const tools = h('div', '', ''); tools.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px';
    const segBox = h('span'), viewBox = h('span'); const inp = h('input', 'k-input'); inp.placeholder = 'фильтр…';
    tools.append(h('span', 'mut', 'по:'), segBox, inp, h('span', 'sp'), viewBox); tools.children[3].style.flex = '1';
    const body = h('div');
    o.bd.append(tools, body);
    K.seg(segBox, DIMS.map(d => [d[0], d[1]]), dim, v => { dim = v; draw(); });
    K.seg(viewBox, [['table', 'таблица'], ['chart', 'график']], view, v => { view = v; draw(); });
    inp.oninput = () => { q = inp.value.toLowerCase(); draw(); };
    function draw() {
      closed.forEach(({ p }) => {
        K.aliasRow(p);
        p.searchText = (p.alias ? p.alias.toLowerCase() + ' ' : '') + p.searchBase;
      });
      const D = DIMS.find(d => d[0] === dim);
      const g = Object.create(null);
      rows.filter(r => !q || r.p.searchText.includes(q)).forEach(r => { const k = D[2](r.p); (g[k] = g[k] || { k, label: D[3](r.p), v: 0, n: [], p: r.p }).v += r.v; g[k].n.push(r); });
      const list = Object.values(g).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
      const max = Math.max(...list.map(x => Math.abs(x.v)), 1); const absTot = list.reduce((s, x) => s + Math.abs(x.v), 0) || 1;
      if (o.charts) { o.charts.forEach(c => c.dispose()); o.charts = []; }
      if (view === 'chart') {
        body.innerHTML = ''; const el = h('div'); el.style.height = Math.max(240, Math.min(list.length, 30) * 22 + 40) + 'px'; body.appendChild(el);
        const L = list.slice(0, 30).reverse();
        const c = K.chart(el, () => ({
          barFit: true, grid: { left: 10, right: 60, top: 10, bottom: 20, containLabel: true },
          xAxis: { type: 'value', unit: spec.unit, minInterval: spec.int ? 1 : 0, axisLabel: { formatter: axFmt, hideOverlap: true } }, yAxis: { type: 'category', data: L.map(x => x.label) },  // длинные имена сокращает barFit (#352)
          tooltip: { trigger: 'axis', valueFormatter: v => fmt(v) },
          series: [{ type: 'bar', data: L.map(x => ({ value: x.v, itemStyle: { color: dim === 'ccy' ? K.ccyColor(x.k) : dim === 'issuer' ? K.issuerColor(x.p.issuer) : (x.v >= 0 ? css('--pos') : css('--neg')) }, label: K.barEnd(x.v) })), label: { show: true, position: 'right', formatter: p => fmt(p.value), color: css('--fg-2'), fontSize: 11 } }],
        }));
        c.on('click', pp => { const x = L[pp.dataIndex]; if (dim === 'pos') K.card(x.k); else K.drill(Object.assign({}, spec, { title: spec.title + ' · ' + x.label, rows: x.n, dim: 'pos' })); });
        o.charts = [c];
        return;
      }
      let cum = 0;
      // размер: у позиции — номинал в её валюте и MV, у группы — MV её позиций (у деривативов MV — их PV)
      const mvOf = x => x.n.reduce((s, r) => s + (r.p.mv || 0), 0), mvTot = list.reduce((s, x) => s + mvOf(x), 0);
      body.innerHTML = '<table class="k-tbl"><thead><tr><th></th><th>' + (dim === 'pos' ? (spec.mixedRows ? 'Строка' : 'Позиция') : D[1][0].toUpperCase() + D[1].slice(1)) + '</th>' + (dim === 'pos' ? '<th>Книга</th><th>Ccy</th><th class="n" title="в валюте позиции" data-csv="Номинал, mm в вал.">Номинал</th>' : '<th class="n">' + (spec.mixedRows ? 'Строк' : 'Позиций') + '</th>') + '<th class="n">MV, mm ₽</th><th class="n">Вклад</th><th style="width:120px"></th><th class="n">Доля</th><th class="n">Накопл.</th></tr></thead><tbody>' +
        list.map(x => {
          cum += Math.abs(x.v);
          const stripe = dim === 'issuer' || dim === 'pos' ? K.issuerColor(x.p.issuer) : dim === 'ccy' ? K.ccyColor(x.k) : 'transparent';
          return '<tr class="row" data-k="' + esc(x.k) + '"><td class="stripe" style="background:' + stripe + '"></td><td style="max-width:240px;overflow:hidden;text-overflow:ellipsis" title="' + esc(x.label + (dim === 'pos' ? ' · ' + x.p.issuerName : '')) + '">' + (dim === 'pos' ? K.nameCell(x.p, x.label) + ' <span class="mut3">' + esc(x.p.issuerName) + '</span>' : esc(x.label)) + '</td>' +
            (dim === 'pos' ? '<td class="mut">' + esc(x.p.book) + '</td><td>' + K.ccyTag(x.p.ccy) + '</td><td class="n"' + K.csvv(() => f.mn(x.p.notional, 2)) + '>' + f.mn(x.p.notional, 2) + '<span class="mut3">mm ' + esc(x.p.ccy) + '</span></td>' : '<td class="n mut">' + x.n.length + '</td>') +
            '<td class="n">' + (dim === 'pos' && x.p.mv == null ? '—' : f.mn(mvOf(x), 1)) + '</td>' +
            '<td class="n ' + f.cls(x.v) + '">' + fmt(x.v) + '</td><td>' + K.bar(x.v, max) + '</td><td class="n mut">' + Math.round(Math.abs(x.v) / absTot * 100) + '%</td><td class="n mut3">' + Math.round(cum / absTot * 100) + '%</td></tr>';
        }).join('') + '</tbody><tfoot><tr><td></td><td>Итого</td><td colspan="' + (dim === 'pos' ? 3 : 1) + '"></td><td class="n">' + f.mn(mvTot, 1) + '</td><td class="n ' + f.cls(tot) + '">' + fmtTot(tot) + '</td><td colspan="3"></td></tr></tfoot></table>';
      // CSV разбора (#184): то, что на экране, — разрез и фильтр. Колонки без заголовка (цветная полоска слева и
      // столбик вклада) не выгружаются, «Доля» и «Накопл.» — выгружаются. Колонки у разрезов разные — ключ ширины
      // свой у каждого разреза
      K.tableTools(body, { viewKey: 'drill-' + dim, title: spec.title + ' · ' + D[1] + (spec.unit ? ', ' + spec.unit : '') });
      body.querySelectorAll('tr.row').forEach(tr => tr.onclick = () => {
        const x = g[tr.dataset.k];
        if (dim === 'pos') K.card(x.k); else K.drill(Object.assign({}, spec, { title: spec.title + ' · ' + x.label, rows: x.n, dim: 'pos' }));
      });
    }
    if (closed.length) K.live(o.el, 'alias', draw);
    draw();
    return o;
  };

  // ---------- графики ----------
  K.charts = [];
  K.chartBase = () => ({
    backgroundColor: 'transparent', textStyle: { color: css('--fg-2'), fontFamily: 'system-ui, sans-serif', fontSize: 11 },
    color: K.PAL, animationDuration: 300,
  });
  function axisTheme(ax) {
    const a = Array.isArray(ax) ? ax : [ax];
    a.forEach(x => { if (!x) return; x.axisLine = Object.assign({ lineStyle: { color: css('--line-2') } }, x.axisLine); x.splitLine = Object.assign({ lineStyle: { color: css('--line') } }, x.splitLine); x.axisLabel = Object.assign({ color: css('--fg-2') }, x.axisLabel); x.nameTextStyle = Object.assign({ color: css('--fg-3') }, x.nameTextStyle); });
  }
  // единица оси (#105): ось значений с {unit: 'тыс ₽/бп'} получает подпись — у вертикальной над осью, у
  // горизонтальной под подписями делений; место под подпись добавляется к отступу сетки. «₽» — валюта отчёта (K.u):
  // график рисуется на canvas, подмена символа в разметке до него не доходит
  function axisUnits(o) {
    const arr = ax => (Array.isArray(ax) ? ax : [ax]).filter(Boolean);
    let top = 0, bottom = false;
    arr(o.yAxis).forEach((x, i) => {
      if (x.unit && !x.name) { x.name = K.u(x.unit); x.nameLocation = 'end'; if (x.nameGap == null) x.nameGap = 7; x.nameTextStyle = Object.assign({ align: i ? 'right' : 'left', fontSize: 10, color: css('--fg-3') }, x.nameTextStyle); top = Math.max(top, 16 + x.nameGap - 7); }
      delete x.unit;
    });
    arr(o.xAxis).forEach(x => {
      if (x.unit && !x.name && x.type === 'value') { x.name = K.u(x.unit); x.nameLocation = 'middle'; x.nameGap = 24; x.nameTextStyle = Object.assign({ fontSize: 10, color: css('--fg-3') }, x.nameTextStyle); bottom = true; }
      delete x.unit;
    });
    // легенда сверху над подписью оси — в одну строку (прокрутка), иначе перенос легенды наезжает на подпись
    if (top && o.legend && !Array.isArray(o.legend) && o.legend.orient !== 'vertical' && o.legend.bottom == null) o.legend = Object.assign({ type: 'scroll' }, o.legend);
    if (o.grid && !Array.isArray(o.grid)) {
      o.grid = Object.assign({}, o.grid);
      if (top && typeof o.grid.top === 'number') o.grid.top += top;
      if (bottom) o.grid.bottom = (typeof o.grid.bottom === 'number' ? o.grid.bottom : 0) + 18;
    }
  }
  K.axisUnits = axisUnits;
  // График ECharts. Создаётся не сразу, а когда его элемент вот-вот появится на экране (IntersectionObserver, запас 200 px),
  // и по одному в задаче (setTimeout между ними): создание и первая отрисовка графика — 40-150 мс, и пять графиков страницы
  // одним куском блокировали вкладку на полсекунды (TDM#630); графики за пределами экрана и в скрытых вкладках не создаются
  // совсем, пока их не покажут. Возвращаемый объект работает и до создания: on и setOption ждут его, redraw и update
  // берут описание на момент создания, raw создаёт график сразу, ready(fn) ждёт его. Так — только на большой книге (K.isBig:
  // демо и малые прогоны рисуют графики сразу, как раньше) и при IntersectionObserver (в тестах под vm его нет).
  // большая книга: позиций не меньше K.BIG_BOOK — всё, что на ней тяжело (графики, куски страницы), делится на задачи;
  // на малой (демо, фикстуры) всё рисуется сразу, как раньше
  K.BIG_BOOK = 300;
  K.isBig = () => (M.positions || []).length >= K.BIG_BOOK;
  // Куски страницы по очереди, каждый в своей задаче (setTimeout между ними): первый — сразу, остальные — после того, как
  // вкладка отдала кадр и обработала ввод. На малой книге — подряд и сразу. Следующий кусок не начинается, пока страницу не
  // убрали (isConnected у el, если задан). Возвращает обещание конца (на малой книге — уже выполненное).
  K.stages = function (fns, el) {
    if (!K.isBig() || typeof setTimeout !== 'function') { fns.forEach(f => f()); return Promise.resolve(); }
    return new Promise(done => {
      const q = fns.slice(), step = () => {
        const f = q.shift(); if (!f || (el && !el.isConnected)) return done();
        try { f(); } catch (e) { console.error(e); }
        setTimeout(step, 0);
      };
      step();
    });
  };
  const CQ = [];
  let cqRun = false;
  const cqPump = () => {
    if (cqRun || !CQ.length) return;
    cqRun = true;
    setTimeout(() => { cqRun = false; const f = CQ.shift(); try { f(); } catch (e) { console.error(e); } cqPump(); }, 0);
  };
  // сколько графиков у экрана ещё не создано (тесты ждут их: settle в tests/js/fixtures/pw_pages.js)
  K.chartsPending = () => K.charts.filter(w => w.pending && w.pending()).length;
  K.chart = function (el, optFn) {
    if (!window.echarts) { el.innerHTML = '<div class="k-empty">нет echarts</div>'; return { on() { }, dispose() { }, setOption() { }, ready() { } }; }
    let c = null, fit = false, ro = null, io = null, dead = false, queued = false;
    const todo = [], lazy = typeof IntersectionObserver === 'function' && typeof setTimeout === 'function' && K.isBig();
    const build = () => {
      const o = Object.assign(K.chartBase(), typeof optFn === 'function' ? optFn() : optFn);
      axisUnits(o); axisTheme(o.xAxis); axisTheme(o.yAxis);
      if (o.barFit) { delete o.barFit; fit = true; K.barFit(el, o); }  // место под подписи столбцов (#329)
      if (o.tooltip) o.tooltip = Object.assign({ backgroundColor: css('--panel-2'), borderColor: css('--line-2'), textStyle: { color: css('--fg'), fontSize: 12 }, confine: true }, o.tooltip);
      if (o.legend) o.legend = Object.assign({ textStyle: { color: css('--fg-2') }, inactiveColor: css('--fg-3'), itemWidth: 12, itemHeight: 8 }, o.legend);
      return o;
    };
    const make = () => {
      if (c || dead) return;
      if (io) { io.disconnect(); io = null; }
      c = echarts.init(el, null, { renderer: 'canvas' });
      c.setOption(build());
      // ResizeObserver сообщает о размере и сразу после observe — без изменения: тогда ничего не делаем (resize тяжёлого графика — 100+ мс)
      let lw = el.clientWidth, lh = el.clientHeight;
      ro = new ResizeObserver(() => { if (el.clientWidth === lw && el.clientHeight === lh) return; lw = el.clientWidth; lh = el.clientHeight; c.resize(); if (fit && typeof optFn === 'function') c.setOption(build()); }); ro.observe(el);
      todo.splice(0).forEach(fn => fn(c));
    };
    const w = {
      on: (...a) => c ? c.on(...a) : todo.push(x => x.on(...a)),
      setOption: (o, x) => c ? c.setOption(o, x) : todo.push(cc => cc.setOption(o, x)),
      get raw() { make(); return c; },
      ready: fn => c ? fn(c) : todo.push(fn),  // дождаться экземпляра ECharts, не создавая его раньше времени
      redraw: () => { if (c && typeof optFn === 'function') c.setOption(build(), true); },
      dispose: () => { dead = true; if (io) io.disconnect(); if (ro) ro.disconnect(); if (c) c.dispose(); const i = K.charts.indexOf(w); if (i >= 0) K.charts.splice(i, 1); const q = CQ.indexOf(make); if (q >= 0) CQ.splice(q, 1); },
      update: fn => { optFn = fn; if (c) c.setOption(build(), true); },
      force: () => { if (!c && !dead && el.isConnected) make(); },  // создать сейчас, не дожидаясь экрана (печать)
      pending: () => { if (c || dead || !el.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > -200 && r.top < (window.innerHeight || 1000) + 200; },
    };
    K.charts.push(w);
    if (!lazy) make();
    else {
      io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !queued) { queued = true; CQ.push(make); cqPump(); } }, { rootMargin: '200px' });
      io.observe(el);
    }
    return w;
  };

  // Выброс в истории (#170): одна дата на порядки выше соседних не задаёт шкалу графика. Масштаб даты — наибольший
  // |ряд| на ней; значение ряда — выброс, если оно не конечно или больше SPIKE_X × медианы масштаба соседних дат и
  // слева, и справа (по SPIKE_W дат, не меньше 2 с данными с каждой стороны; на краях истории — только неконечное).
  // Ступень (книга выросла) не выброс: с одной стороны соседи такие же, в том числе на последних датах. Выброс в линии —
  // разрыв, дата — пунктирной чертой, значение — в подсказке и примечании. rows — ряды по датам (null — нет точки);
  // flag — { индекс даты: текст } (у прогона позиции с невозможным риском, M.hist.riskBad) — та же черта, без вырезания.
  // → { data, idx, markLine, tip(i), note }
  K.SPIKE_X = 10; K.SPIKE_W = 15;
  K.spikes = function (rows, dates, names, fmt, flag) {
    const n = dates.length, out = rows.map(r => (r || []).slice()), hit = {};
    const scale = dates.map((_, i) => Math.max(0, ...rows.map(r => r && r[i] != null && isFinite(r[i]) ? Math.abs(r[i]) : 0)));
    const has = dates.map((_, i) => rows.some(r => r && r[i] != null));
    const med = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    for (let i = 0; i < n; i++) {
      const L = [], R = [];
      for (let j = Math.max(0, i - K.SPIKE_W); j < i; j++) if (has[j]) L.push(scale[j]);
      for (let j = i + 1; j <= Math.min(n - 1, i + K.SPIKE_W); j++) if (has[j]) R.push(scale[j]);
      // выше соседей и слева, и справа: ступень у края истории (самая свежая дата) не выброс — у неё одна сторона
      const lim = L.length >= 2 && R.length >= 2 ? K.SPIKE_X * Math.max(med(L), med(R)) : Infinity;
      const zero = L.length >= 2 && R.length >= 2 && !(med(L) && med(R));  // соседи нулевые: масштаба нет
      rows.forEach((r, k) => {
        const v = r && r[i];
        if (v == null || (isFinite(v) && (zero || Math.abs(v) <= lim))) return;
        (hit[i] = hit[i] || []).push(names[k] + ' ' + (isFinite(v) ? fmt(v) : String(v)));
        out[k][i] = null;
      });
    }
    const idx = Object.keys(hit).map(Number).sort((a, b) => a - b), fl = flag || {};
    const marks = [...new Set(idx.concat(Object.keys(fl).map(Number)))].sort((a, b) => a - b);
    const tip = i => (hit[i] ? 'выброс, не в шкале: ' + hit[i].join(', ') : '') + (hit[i] && fl[i] ? '; ' : '') + (fl[i] || '');
    const markLine = marks.length ? { symbol: 'none', silent: true, animation: false, label: { show: false }, lineStyle: { type: 'dashed', width: 1, color: css('--warn') || '#e3b341' }, data: marks.map(i => ({ xAxis: dates[i] })) } : undefined;
    const note = (idx.length ? 'выброс не в шкале (больше ' + K.SPIKE_X + '× соседних дат; пунктир): ' + idx.map(i => f.dshort(dates[i]) + ' ' + hit[i].join(', ')).join('; ') : '') +
      (idx.length && Object.keys(fl).length ? ' · ' : '') + (Object.keys(fl).length ? Object.keys(fl).length + ' дат с позициями без риска в сумме (невозможный риск; пунктир)' : '');
    return { data: out, idx, markLine, tip, note };
  };

  K.riskAxes = cumAxisIndex => {
    const formatter = v => K.tick(v, 1e3);
    const axes = [{ type: 'value', unit: 'тыс ₽/бп', axisLabel: { formatter } }];
    if (cumAxisIndex === 1) axes.push({ type: 'value', position: 'right', splitLine: { show: false }, axisLabel: { formatter, color: css('--warn') } });
    return axes;
  };

  // Риск по бакетам: стек по кривым, ромб — итог бакета, линия — кумулятивный риск до срока.
  // opts: {curves:[id], list?, ccy?, labels?:bool, legend?, gridTop?, cumSameAxis?:bool}
  K.riskStack = function (el, opts) {
    opts = opts || {};
    const list = () => opts.list ? opts.list() : K.list();
    const ids = opts.curves;
    const ser = () => {
      const L = list();
      const data = ids.map(id => M.buckets.map((_, k) => id === 'CS01' ? M.sum(L, p => (!opts.ccy || p.ccy === opts.ccy) ? p.cs01b[k] : 0) : M.sum(L, p => p.risk[id][k])));
      // итог и кумулятив — только по процентным кривым; базис ОФЗ и CS01 — отдельными столбцами рядом
      const isRate = id => id !== 'CS01' && M.curve[id].kind === 'rate';
      const tot = M.buckets.map((_, k) => data.reduce((s, d, i) => s + (isRate(ids[i]) ? d[k] : 0), 0));
      let c = 0; const cum = tot.map(v => (c += v));
      return { data, tot, cum, L };
    };
    let cur = ser();
    let side = false, names = [], totals = {};
    const chart = K.chart(el, () => {
      cur = ser();
      const sameAxis = typeof opts.cumSameAxis === 'boolean' ? opts.cumSameAxis : K.riskCumAxis !== 'split';
      const cumAxisIndex = sameAxis ? 0 : 1;
      side = opts.legend === 'side' || (opts.legend !== 'top' && el.clientWidth >= 560);
      names = ids.map(id => id === 'CS01' ? 'CS01' : M.curve[id].short);
      totals = {}; names.forEach((n, i) => totals[n] = cur.data[i].reduce((a, b) => a + b, 0));
      totals['итог бакета'] = cur.tot.reduce((a, b) => a + b, 0);
      return {
        // широкая панель: легенда слева столбиком — название кривой и её сумма; узкая — легенда сверху
        grid: { left: side ? 168 : 8, right: 8, top: opts.gridTop ?? (side ? 12 : 34), bottom: 4, containLabel: true },
        legend: side ? { orient: 'vertical', left: 0, top: 'middle', itemGap: 9, data: names.concat(['итог бакета', 'кумулятив']), formatter: n => { const t = totals[n]; return t == null ? n : '{n|' + n + '}{v|' + f.dv(t) + '}'; }, textStyle: { color: css('--fg-2'), rich: { n: { width: 84, color: css('--fg-2') }, v: { width: 54, align: 'right', fontWeight: 600, color: css('--fg') } } } }
          : { top: 0, left: 0, data: names.concat(['итог бакета', 'кумулятив']) },
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: ps => { const k = ps[0].dataIndex; return '<b>' + M.buckets[k] + '</b><br>' + ps.map(p => p.marker + p.seriesName + ': <b>' + f.dv(p.value) + '</b>').join('<br>') + '<br><span style="opacity:.6">тыс ₽/бп · щелчок — вклад позиций</span>'; } },
        xAxis: { type: 'category', data: M.buckets },
        yAxis: K.riskAxes(cumAxisIndex),
        series: ids.map((id, i) => ({ name: id === 'CS01' ? 'CS01' : M.curve[id].short, type: 'bar', stack: id !== 'CS01' && M.curve[id].kind === 'rate' ? 'r' : 'x' + i, barMaxWidth: 38, data: cur.data[i], itemStyle: { color: K.curveColors[id] } }))
          .concat([{ name: 'итог бакета', type: 'scatter', symbol: 'diamond', symbolSize: 11, data: cur.tot, itemStyle: { color: css('--fg'), borderColor: css('--bg'), borderWidth: 1 }, z: 5, label: { show: opts.labels !== false, position: 'top', formatter: p => Math.abs(p.value) < 500 ? '' : f.dv(p.value), color: css('--fg-2'), fontSize: 10 } },
          { name: 'кумулятив', type: 'line', yAxisIndex: cumAxisIndex, smooth: false, data: cur.cum, symbol: 'circle', symbolSize: 4, lineStyle: { width: 2, type: 'dashed', color: css('--warn') }, itemStyle: { color: css('--warn') }, z: 4 }]),
      };
    });
    chart.on('click', pp => {
      const k = pp.dataIndex, L = cur.L;
      const rids = ids.filter(id => id !== 'CS01' && M.curve[id].kind === 'rate');
      if (pp.seriesName === 'кумулятив') return K.drill({ title: 'Кумулятивный риск до ' + M.buckets[k], unit: 'тыс ₽/бп', rows: L.map(p => ({ p, v: rids.reduce((s, id) => s + p.risk[id].slice(0, k + 1).reduce((a, b) => a + b, 0), 0) })) });
      if (pp.seriesName === 'итог бакета') return K.drill({ title: 'Риск ставок ' + M.buckets[k], unit: 'тыс ₽/бп', rows: L.map(p => ({ p, v: rids.reduce((s, id) => s + p.risk[id][k], 0) })) });
      const id = ids[pp.seriesIndex];
      K.drill({ title: (id === 'CS01' ? 'CS01' : M.curve[id].short) + ' · ' + M.buckets[k], unit: 'тыс ₽/бп', rows: L.map(p => ({ p, v: id === 'CS01' ? ((!opts.ccy || p.ccy === opts.ccy) ? p.cs01b[k] : 0) : p.risk[id][k] })) });
    });
    const offFilter = K.live(el, 'filter', () => chart.redraw());
    const offRiskAxis = K.live(el, 'riskaxis', () => chart.redraw());
    const dispose = chart.dispose;
    chart.dispose = () => { offFilter(); offRiskAxis(); dispose(); };
    return chart;
  };

  // ---------- переключатель ----------
  K.seg = function (el, items, cur, fn) {
    el.innerHTML = ''; const box = h('span', 'k-seg');
    items.forEach(([v, t]) => { const b = h('button', v === cur ? 'on' : '', t); b.onclick = () => { box.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); fn(v); }; box.appendChild(b); });
    el.appendChild(box); return box;
  };

  // ---------- сортировка строк и групп (R31) ----------
  // итог группы или таблицы по столбцу: сумма посчитанных слагаемых sum(r); ни одно не посчитано (все null, #333, B1)
  // или у столбца nullable все значения nul(r) пусты (#168) — null, на экране «—». Слагаемое NaN — «итог не посчитан»
  // тоже даёт null при любых остальных. У nullable может быть несколько проверок, каждая требует хотя бы
  // одного значения в группе. Один расчёт для
  // ячейки итога (K.table, C03) и сортировки групп (K.groupKeys, #347)
  K.groupTotal = (list, sum, nul) => {
    if (nul && (Array.isArray(nul) ? nul : [nul]).some(val => !list.some(r => val(r) != null))) return null;
    let t = 0, n = 0;
    for (const r of list) { const v = sum(r); if (Number.isNaN(v)) return null; if (v != null) { t += v; n++; } }
    return n || !list.length ? t : null;
  };
  const sumPresence = (nullable, val) => nullable === true ? val : nullable;
  // значения: пустые — в конец при любом направлении, строки — по алфавиту, числа — по величине
  const cmpVal = (x, y) => typeof x === 'string' ? x.localeCompare(y, 'ru') : x - y;
  const cmpList = (A, B, sort) => {
    for (let i = 0; i < sort.length; i++) { const x = A[i], y = B[i]; if (x == null && y == null) continue; if (x == null) return 1; if (y == null) return -1; const r = cmpVal(x, y); if (r) return sort[i][1] * r; }
    return 0;
  };
  // sort: [[ключ, ±1]]; col(ключ) → {val(r), sum(r)?} или null (колонки нет)
  // значения строки считаются один раз на сортировку (не на каждое сравнение: у колонок с тяжёлым val это сотни миллисекунд)
  K.rowCmp = (sort, col) => { const C = sort.map(([k]) => col(k)), memo = new Map(); const vs = r => { let v = memo.get(r); if (!v) memo.set(r, v = C.map(c => c ? c.val(r) : null)); return v; }; return (a, b) => cmpList(vs(a), vs(b), sort); };
  // Порядок групп одного уровня (валюта, эмитент…). Без сортировки — порядок уровня (order: рубль первым, Минфин первым…).
  // С сортировкой группы — обычные поля: сортируются по тому же столбцу на каждом уровне. Столбец с итогом (DV01, MV, PnL…)
  // — по сумме группы, остальные — по первой строке группы в этом порядке (то есть столбец самой группы — валюта,
  // эмитент — по её имени, «Погашение» — по ближайшему); при равенстве — порядок уровня.
  // Группа, у которой итог не посчитан («—», K.groupTotal → null), — в конец при любом направлении, как пустые строки (#347).
  K.groupKeys = (keys, rowsOf, sort, col, order) => {
    if (!sort.length) return order ? keys.slice().sort(order) : keys.slice();
    const C = sort.map(([k]) => col(k));
    const agg = new Map(keys.map(k => { const L = rowsOf(k); return [k, C.map(c => !c ? null : c.sum ? K.groupTotal(L, c.sum, sumPresence(c.nullable, c.val)) : (L.length ? c.val(L[0]) : null))]; }));
    return keys.slice().sort((a, b) => cmpList(agg.get(a), agg.get(b), sort) || (order ? order(a, b) : 0));
  };

  // ---------- фильтр по значениям столбца (R37) ----------
  // Столбец с filter (true — по значению val, или функция r → значение) фильтруется, как любой: ⏷ в заголовке —
  // список значений столбца с числом строк (под остальными фильтрами), отмеченные видны. Валюта и эмитент —
  // обычные столбцы таблиц позиций: сортируются и фильтруются, как остальные.
  K.fltVal = (c, r) => { const v = c.filter === true ? (c.val ? c.val(r) : r[c.key]) : c.filter(r); return v == null || v === '' ? '—' : String(v); };
  K.applyFilters = (rows, filters, colOf, skip) => {
    const ks = Object.keys(filters || {}).filter(k => k !== skip && filters[k] && colOf(k) && colOf(k).filter);
    return ks.length ? rows.filter(r => ks.every(k => filters[k].includes(K.fltVal(colOf(k), r)))) : rows;
  };
  K.fltItems = (rows, c) => {
    const n = new Map(); rows.forEach(r => { const v = K.fltVal(c, r); n.set(v, (n.get(v) || 0) + 1); });
    return [...n].map(([v, k]) => ({ v, t: c.fltLabel ? c.fltLabel(v) : v, n: k })).sort((a, b) => c.fltOrder ? c.fltOrder(a.v, b.v) : a.t.localeCompare(b.t, 'ru'));
  };
  K.fltIcon = (c, filters) => c.filter ? '<span class="k-flt' + (filters && filters[c.key] ? ' on' : '') + '" data-flt="' + esc(c.key) + '" title="фильтр по значениям столбца">⏷</span>' : '';
  let fltPop = null;
  K.closeColFilter = () => { if (fltPop) { fltPop.remove(); fltPop = null; } };
  // items: [{v, t, n}]; sel — выбранные значения или null (все); onChange(массив | null)
  K.colFilter = function (anchor, items, sel, onChange) {
    K.closeColFilter(); if (K.closeColMenu) K.closeColMenu();
    const m = h('div', 'k-panel k-flt-pop'); m.style.cssText = 'position:fixed;z-index:140;min-width:200px;max-width:340px;max-height:60vh;overflow:auto;box-shadow:var(--shadow);padding:4px 0';
    const r = anchor.getBoundingClientRect(); m.style.left = Math.max(4, Math.min(r.left, innerWidth - 350)) + 'px'; m.style.top = (r.bottom + 4) + 'px';
    let cur = sel ? new Set(sel) : null, q = '';
    const tb = h('div'); tb.style.cssText = 'display:flex;gap:6px;padding:4px 8px 6px;border-bottom:1px solid var(--line);position:sticky;top:-4px;background:var(--panel)';
    const inp = h('input', 'k-input'); inp.placeholder = 'найти…'; inp.style.cssText = 'min-width:0;flex:1';
    const all = h('button', 'k-btn', 'все'), none = h('button', 'k-btn', 'снять');
    tb.append(inp, all, none); m.appendChild(tb);
    const list = h('div'); m.appendChild(list);
    const emit = () => onChange(cur && cur.size < items.length ? [...cur] : null);
    function paint() {
      list.innerHTML = '';
      items.filter(it => !q || it.t.toLowerCase().includes(q)).forEach(it => {
        const on = !cur || cur.has(it.v);
        const row = h('div', 'mi', '<span style="width:16px;display:inline-block">' + (on ? '☑' : '☐') + '</span>' + esc(it.t) + ' <span class="mut3" style="font-size:11px">' + it.n + '</span>');
        row.style.cssText = 'padding:4px 12px;cursor:pointer;white-space:nowrap';
        row.onclick = e => { e.stopPropagation(); if (!cur) cur = new Set(items.map(x => x.v)); if (cur.has(it.v)) cur.delete(it.v); else cur.add(it.v); paint(); emit(); };
        list.appendChild(row);
      });
    }
    inp.oninput = () => { q = inp.value.toLowerCase(); paint(); };
    inp.onclick = e => e.stopPropagation();
    m.onclick = e => e.stopPropagation();
    all.onclick = () => { cur = null; paint(); emit(); };
    none.onclick = () => { cur = new Set(); paint(); emit(); };
    paint(); document.body.appendChild(m); fltPop = m;
    if (items.length > 8) setTimeout(() => inp.focus(), 0);
    setTimeout(() => document.addEventListener('click', K.closeColFilter, { once: true }), 0);
    return m;
  };

  // ---------- вид таблиц и панелей: get / set / reset по ключу (#102) ----------
  // Отдельный маленький слой, чтобы перевести хранение на сервер по пользователю (#109, /api/v1/views), не трогая
  // таблицы: сейчас — localStorage браузера (живёт по адресу страницы), чтение и запись в try/catch (в приватном окне
  // и без доступа к хранилищу вид просто не запоминается). Значение — JSON-объект; get отдаёт копию или null.
  const C16_BOOKS_KEY = K.C16_BOOKS_KEY = 'c16:books';
  K.viewStore = (() => {
    const P = 'tdm.view.v1:', mem = {};
    // HUD следит за выбором книг C16 и в открытой вкладке, и при изменениях в соседней.
    window.addEventListener?.('storage', e => {
      if (e.storageArea !== localStorage || (e.key !== P + C16_BOOKS_KEY && e.key !== null)) return;
      delete mem[C16_BOOKS_KEY];
      fire(C16_BOOKS_KEY);
    });
    return {
      get(key) {
        let s = mem[key];
        if (s === undefined) { try { s = localStorage.getItem(P + key); } catch (e) { s = null; } }
        try { return s ? JSON.parse(s) : null; } catch (e) { return null; }
      },
      set(key, val) {
        const s = JSON.stringify(val); mem[key] = s;
        try { localStorage.setItem(P + key, s); } catch (e) { }
        if (key === C16_BOOKS_KEY) fire(key);
      },
      reset(key) {
        mem[key] = null;
        try { localStorage.removeItem(P + key); } catch (e) { }
        if (key === C16_BOOKS_KEY) fire(key);
      },
    };
  })();
  // ---------- формат отрицательных чисел (#153) ----------
  // настройка — в том же слое вида (ключ 'ui:numfmt', {neg: 'acc' | 'minus'}); чужое значение — по умолчанию 'acc'
  const NEG_KEY = 'ui:numfmt', negOk = v => K.NEG_FMTS.some(x => x[0] === v);
  { const s = K.viewStore.get(NEG_KEY); if (s && negOk(s.neg)) K.negFmt = s.neg; }
  // сменить формат: запомнить и перерисовать без перезагрузки — блоки страниц перерисовываются по событию 'filter'
  // (K.onFilter, K.live), графики — по K.charts; подписчики 'numfmt' — то, что от фильтра не зависит (кнопка шапки)
  K.setNegFmt = v => {
    if (!negOk(v) || v === K.negFmt) return;
    K.negFmt = v; K.viewStore.set(NEG_KEY, { neg: v });
    fire('numfmt'); fire('filter');
    K.charts.forEach(c => c.redraw && c.redraw());
    if (typeof document.querySelectorAll === 'function') K.accMarkAll(document);
  };
  // выполнить fn с другим форматом отрицательных (CSV — всегда 'minus'); настройка после вызова — прежняя
  K.withNegFmt = (v, fn) => { const old = K.negFmt; K.negFmt = v; try { return fn(); } finally { K.negFmt = old; } };
  // красный цвет и выравнивание в бухгалтерском формате — по тексту цифры, а не в каждом форматтере: форматтеры
  // отдают простой текст (он идёт и в подписи графиков, и в title), а мониторы рисуют таблицы сами. Где «(…)» —
  // это число: числовая ячейка td.n, кликабельная цифра .dr, значение плитки и поля карточки. Текст, который
  // начинается с числа в скобках, — отрицательное (k-accn, красным); числовая ячейка, в которой только
  // неотрицательное число, — k-accp: невидимая «)» после числа, цифры столбца стоят ровно под скобками
  // .k-num — число форматтера внутри текста (пояснение «ставки (1.6)» на C05): так его знак виден и в CSV (K.tableCsv)
  K.ACC_SEL = 'td.n, .dr, .k-kpi .v, .k-fields .v, .k-num';
  K.accClass = text => {
    if (K.negFmt !== 'acc') return '';
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (/^\(\d[\d,]*(?:\.\d+)?[^()]*\)/.test(t)) return 'k-accn';
    if (/^\+?\d[\d,]*(?:\.\d+)?%?$/.test(t)) return 'k-accp';
    return '';
  };
  // смысловой цвет страницы важнее бухгалтерского красного (#103): классы знака и изменения (pos, neg, chg-up,
  // chg-dn — у доходности рост красный, падение зелёное), цвет текста в style и фон тепловой карты по знаку (K.heat)
  // — у самого элемента или у его ячейки; такая цифра остаётся в скобках, но красной не становится. Фон по величине
  // (K.heatMono) и фон риска (K.heatRisk) помечены K.HEAT_PLAIN и смысловым не считаются (#216)
  K.ACC_KEEP = ['pos', 'neg', 'chg-up', 'chg-dn'];
  K.accKeep = e => {
    for (let x = e, i = 0; x && i < 4; x = x.parentElement, i++) {
      if (x.classList && K.ACC_KEEP.some(c => x.classList.contains(c))) return true;
      const st = x.getAttribute && x.getAttribute('style');
      if (st && /(^|;)\s*color\s*:/.test(st)) return true;
      if (st && /(^|;)\s*background\s*:/.test(st) && !HEAT_RE.test(st)) return true;
      if (x.tagName === 'TD' || x.tagName === 'TH') break;
    }
    return false;
  };
  // ячейка тепловой карты по величине / риска (метка K.HEAT_PLAIN у элемента или его ячейки) — красный минус в ней
  // получает класс k-heatneg (kit.css: цвет --neg-heat, #265); метку без фона ставит и строка «Итого» тепловой карты,
  // чтобы красный в колонке был одного оттенка
  const HEAT_RE = /(^|;)\s*--k-heat\s*:\s*plain/;
  K.heatPlainOf = e => {
    for (let x = e, i = 0; x && i < 4; x = x.parentElement, i++) {
      const st = x.getAttribute && x.getAttribute('style');
      if (st && HEAT_RE.test(st)) return true;
      if (x.tagName === 'TD' || x.tagName === 'TH') break;
    }
    return false;
  };
  // метка data-kneg (#222) — «число отформатировано как отрицательное, в скобках»: ставится и там, где красный уступил
  // смысловому цвету (K.accKeep); по ней CSV меняет скобки на минус (K.accMarkedToMinus), раскраска на неё не влияет
  const accMark = e => {
    const c = K.accClass(e.textContent);
    const neg = c === 'k-accn' && !K.accKeep(e);
    e.classList.toggle('k-accn', neg); e.classList.toggle('k-heatneg', neg && K.heatPlainOf(e)); e.classList.toggle('k-accp', c === 'k-accp' && e.tagName === 'TD');
    const d = e.dataset; if (d && (c === 'k-accn') !== ('kneg' in d)) { if (c === 'k-accn') d.kneg = ''; else delete d.kneg; }
  };
  K.accMarkAll = root => { const r = root || document; if (r.matches && r.matches(K.ACC_SEL)) accMark(r); if (r.querySelectorAll) r.querySelectorAll(K.ACC_SEL).forEach(accMark); };
  if (typeof MutationObserver === 'function' && typeof requestAnimationFrame === 'function') {
    // разметку меняют страницы и компоненты: новые узлы и узлы с изменённым текстом размечаются в следующем кадре
    let todo = new Set(), queued = false;
    const flush = () => {
      queued = false; const L = [...todo]; todo = new Set();
      L.forEach(n => { if (n.isConnected) { K.accMarkAll(n); const up = n.parentElement && n.parentElement.closest(K.ACC_SEL); if (up) accMark(up); } });
    };
    new MutationObserver(ms => {
      ms.forEach(m => { const n = m.type === 'characterData' ? m.target.parentElement : m.target; if (n && n.nodeType === 1) todo.add(n); });
      if (!queued && todo.size) { queued = true; requestAnimationFrame(flush); }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  // стабильный ключ таблицы — без списка колонок (добавили колонку — раскладка не теряется, K.viewLayout сводит её с
  // текущим набором): opts.viewKey (его передают все мониторы), иначе страница + ближайший id в разметке
  K.tableKey = (el, opts) => {
    if (opts.viewKey) return 'table:' + opts.viewKey;
    let page = '', anchor = '';
    try { page = (location.pathname || '').split('/').pop(); } catch (e) { }
    try { anchor = el.id || (el.closest && el.closest('[id]') ? el.closest('[id]').id : ''); } catch (e) { }
    return 'table:' + page + '|' + anchor;
  };
  // раскладка из хранилища — чужие данные: только объект; order — строки известных колонок без повторов, w — известные
  // колонки с конечной положительной шириной (32…2000 px); остальное отбрасывается, мусор даёт исходный вид
  K.viewLayout = (v, keys) => {
    const out = {}, known = new Set(keys);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    if (Array.isArray(v.order)) {
      const o = [...new Set(v.order.filter(k => typeof k === 'string' && known.has(k)))];
      if (o.length) out.order = o;
    }
    if (v.w && typeof v.w === 'object' && !Array.isArray(v.w)) {
      const w = {};
      Object.keys(v.w).forEach(k => { const x = v.w[k]; if (known.has(k) && typeof x === 'number' && isFinite(x) && x > 0) w[k] = Math.min(2000, Math.max(32, Math.round(x))); });
      if (Object.keys(w).length) out.w = w;
    }
    return out;
  };

  // ---------- какие колонки таблицы скрыты и какие добавлены (TDM#763, TDM#778) ----------
  // Хранится то, что пользователь СКРЫЛ из состава таблицы, и то, что он ДОБАВИЛ к нему из каталога колонок позиций, а не
  // показанное целиком: колонка, которой не было при сохранении (новая версия монитора), по умолчанию видна, а ключ, которого
  // нет ни в таблице, ни в каталоге, молча пропускается. Ключ — экран + таблица (+ набор колонок экрана, как у C03): K.colKey.
  // Выбор — на сервере, отдельно у каждого пользователя монитора: GET / PUT / DELETE ../api/v1/me/table-columns
  // (backend/src/desk/api/prefs_routes.py, таблица user_table_columns), так что он переживает перезагрузку, перезапуск сервера
  // и обновление программы и идёт за пользователем на другой компьютер. Выбор таблицы — {hidden: [ключи], added: [ключи в порядке
  // добавления]}; added не обязателен (выбор из версии до TDM#778 — только hidden).
  // Копия — в K.viewStore браузера (ключ 'cols:<ключ>', {hidden, added}; added — только если не пуст): страница рисуется сразу,
  // до ответа сервера, и работает, когда сервера нет (демо, файл, сбой запроса: чтение и запись в try/catch). Ответил сервер —
  // его слово главное, пришёл ответ — таблицы перерисовываются (событие 'colprefs'); нет — живёт копия браузера, и меню колонок
  // говорит об этом словами.
  K.colKey = s => String(s == null ? '' : s).replace(/^table:/, '').toLowerCase().replace(/[^a-z0-9._:-]+/g, '_').replace(/^[^a-z0-9]+/, '').slice(0, 128);
  K.colPrefs = (() => {
    const API = '../api/v1/me/table-columns', LK = k => 'cols:' + k, DIRTY = 'cols-dirty';
    const srv = {}, touched = new Set(), chain = {}, ver = {};  // srv — выбор по ключам {hidden, added} (ответ сервера и свои правки); touched — ключи, правленные здесь
    let loaded = false, loadFailed = false, saveFailed = false, asked = false;
    const clean = a => Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string' && x))] : [];
    const pick = o => ({ hidden: clean(o && o.hidden), added: clean(o && o.added) });  // чужие данные (сервер, браузер) — в проверенную форму
    const none = s => !s.hidden.length && !s.added.length;  // нет своего выбора: таблица по умолчанию
    const keep = (key, s) => { const o = { hidden: s.hidden }; if (s.added.length) o.added = s.added; K.viewStore.set(LK(key), o); };
    const served = () => M.source === 'real' && typeof fetch === 'function';
    // «не отправлено»: правка, которую сервер не принял (нет связи, сбой), помнится в браузере, и при следующей загрузке страницы
    // уходит на сервер раньше, чем приходит его ответ; пока она не принята, в копии выбор лежит и для «как было» (пустой список)
    const dirtyKeys = () => { const d = K.viewStore.get(DIRTY); return clean(d && d.keys); };
    const markDirty = (key, on) => { const s = new Set(dirtyKeys()); if (on) s.add(key); else s.delete(key); if (s.size) K.viewStore.set(DIRTY, { keys: [...s] }); else K.viewStore.reset(DIRTY); };
    const send = (key, method, s) => {
      // запросы одной таблицы — по очереди: быстрые щелчки не меняются местами по дороге; результат — принял ли сервер
      const run = () => Promise.resolve().then(() => fetch(API + '/' + encodeURIComponent(key), { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: method === 'PUT' ? JSON.stringify({ hidden: s.hidden, added: s.added }) : undefined }))
        .then(r => { if (!r.ok) throw new Error(String(r.status)); saveFailed = false; return true; }).catch(() => { saveFailed = true; return false; });
      return (chain[key] = (chain[key] || Promise.resolve()).then(run));
    };
    // отправить выбор таблицы; принял сервер и после этого выбор не менялся — «не отправлено» снимается
    const push = (key, s) => {
      const v = ver[key] = (ver[key] || 0) + 1;
      markDirty(key, true);
      return send(key, none(s) ? 'DELETE' : 'PUT', s).then(ok => {
        if (ok && ver[key] === v) { markDirty(key, false); if (none(s)) K.viewStore.reset(LK(key)); }
        return ok;
      });
    };
    const P = {
      // выбор таблицы {hidden, added}: массивы ключей, непроверенные (таблица сводит их со своими колонками и каталогом)
      sel(key) {
        if (!asked && served()) { asked = true; P.load(); }  // первая таблица с выбором колонок просит выбор с сервера; странице без таких таблиц запрос не нужен
        if (loaded || touched.has(key)) return pick(srv[key]);
        return pick(K.viewStore.get(LK(key)));
      },
      get(key) { return P.sel(key).hidden; },    // скрытые колонки таблицы
      added(key) { return P.sel(key).added; },   // добавленные колонки таблицы, в порядке добавления
      // added не передан — добавленные остаются как были (правка только скрытых)
      set(key, hidden, added) {
        const s = { hidden: clean(hidden), added: added === undefined ? P.sel(key).added : clean(added) };
        touched.add(key);
        if (!none(s)) { srv[key] = s; keep(key, s); } else { delete srv[key]; if (served()) K.viewStore.set(LK(key), { hidden: [] }); else K.viewStore.reset(LK(key)); }
        return served() ? push(key, s) : Promise.resolve();
      },
      reset(key) { return P.set(key, [], []); },  // «как было»: у пользователя нет своего выбора, таблица — по умолчанию
      load() {
        asked = true;
        if (!served()) return Promise.resolve(false);
        // правки, не дошедшие до сервера раньше, — первыми: ответ сервера их не перекроет
        const flush = Promise.all(dirtyKeys().map(k => {
          const s = pick(K.viewStore.get(LK(k)));
          touched.add(k); if (!none(s)) srv[k] = s; else delete srv[k];
          return push(k, s);
        }));
        return flush.then(() => fetch(API, { cache: 'no-store', headers: { Accept: 'application/json' } }))
          .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
          .then(j => {
            const t = j && typeof j === 'object' && j.tables && typeof j.tables === 'object' && !Array.isArray(j.tables) ? j.tables : {};
            Object.keys(t).forEach(k => { if (touched.has(k)) return; srv[k] = pick(t[k]); keep(k, srv[k]); });
            Object.keys(srv).forEach(k => { if (!(k in t) && !touched.has(k)) delete srv[k]; });  // у пользователя нет выбора — по умолчанию, сколько бы ни лежало в браузере
            loaded = true; loadFailed = false;
            fire('colprefs');
            return true;
          }).catch(() => { loadFailed = true; return false; });
      },
      // где живёт выбор сейчас: 'server' — сохраняется на сервере; 'browser' — только в этом браузере (демо, файл);
      // 'offline' — сервер не ответил или не принял запись: выбор остался в этом браузере и уйдёт на сервер при следующей загрузке страницы
      where() { return !served() ? 'browser' : loadFailed || saveFailed ? 'offline' : 'server'; },
    };
    return P;
  })();
  // ---------- формат чисел колонки: знаков после точки и единицы (TDM#789) ----------
  // Пользователь сам настраивает вид числовой колонки таблиц позиций: число знаков после точки (0–6) и, у сумм, единицы
  // (как есть / тыс / mm / bn). Формат — у колонки, а не у таблицы: ключ — ключ колонки в каталоге K.posCols (K.NF), и один
  // формат действует во всех таблицах позиций на любом экране, где есть эта колонка (K.table, блоттер C03). «Как было» в «Колонки ▾»
  // (состав колонок таблицы, K.colPrefs) формат не трогает; у каждой колонки свой сброс. Выбор колонки — {decimals, scale}:
  // decimals — 0…6 или null (по умолчанию колонки), scale — 'k' | 'mm' | 'bn' | '1' (как есть) или null (единицы колонки).
  // Хранится на сервере, отдельно у каждого пользователя монитора: GET / PUT / DELETE ../api/v1/me/column-formats
  // (backend/src/desk/api/prefs_routes.py, таблица user_column_formats), копия — в K.viewStore браузера (ключ 'colfmt': {колонка:
  // {decimals, scale}}). Так же, как у K.colPrefs: страница рисуется сразу по копии, ответил сервер — его слово главное и таблицы
  // перерисовываются (событие 'colfmt'); сервера нет (демо, файл) или он не принял запись — формат живёт в этом браузере, и
  // меню колонок говорит об этом словами; не принятая правка уходит на сервер при следующей загрузке страницы.
  K.COLFMT_SCALES = ['1', 'k', 'mm', 'bn'];
  K.colFmt = (() => {
    const API = '../api/v1/me/column-formats', LK = 'colfmt', DIRTY = 'colfmt-dirty', ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
    const chain = {}, ver = {}, touched = new Set();  // chain — очередь запросов колонки; ver — номер правки колонки; touched — колонки, правленные здесь
    let loaded = false, loadFailed = false, saveFailed = false, asked = false, gen = 0;
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    // чужие данные (сервер, браузер) — в проверенную форму; ничего не выбрано — null (по умолчанию)
    const one = o => {
      if (!o || typeof o !== 'object') return null;
      const decimals = Number.isInteger(o.decimals) && o.decimals >= 0 && o.decimals <= 6 ? o.decimals : null;
      const scale = K.COLFMT_SCALES.includes(o.scale) ? o.scale : null;
      return decimals == null && scale == null ? null : { decimals, scale };
    };
    const readAll = o => { const out = {}; if (o && typeof o === 'object' && !Array.isArray(o)) Object.keys(o).forEach(k => { const s = ID.test(k) && one(o[k]); if (s) out[k] = s; }); return out; };
    let cur = readAll(K.viewStore.get(LK));
    const served = () => M.source === 'real' && typeof fetch === 'function';
    const persist = () => { if (Object.keys(cur).length) K.viewStore.set(LK, cur); else K.viewStore.reset(LK); };
    const dirtyIds = () => { const d = K.viewStore.get(DIRTY); return Array.isArray(d && d.ids) ? d.ids.filter(k => typeof k === 'string' && ID.test(k)) : []; };
    const markDirty = (id, on) => { const s = new Set(dirtyIds()); if (on) s.add(id); else s.delete(id); if (s.size) K.viewStore.set(DIRTY, { ids: [...s] }); else K.viewStore.reset(DIRTY); };
    const send = (id, method, s) => {
      // запросы одной колонки — по очереди: быстрые правки не меняются местами по дороге; результат — принял ли сервер
      const run = () => Promise.resolve().then(() => fetch(API + '/' + encodeURIComponent(id), { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: method === 'PUT' ? JSON.stringify({ decimals: s.decimals, scale: s.scale }) : undefined }))
        .then(r => { if (!r.ok) throw new Error(String(r.status)); saveFailed = false; return true; }).catch(() => { saveFailed = true; return false; });
      return (chain[id] = (chain[id] || Promise.resolve()).then(run));
    };
    const push = (id, s) => {
      const v = ver[id] = (ver[id] || 0) + 1;
      markDirty(id, true);
      return send(id, s ? 'PUT' : 'DELETE', s).then(ok => { if (ok && ver[id] === v) markDirty(id, false); return ok; });
    };
    const P = {
      // выбор колонки {decimals, scale} или null; первая колонка с форматом просит выбор с сервера
      get(id) {
        if (!asked && served()) { asked = true; P.load(); }
        return has(cur, id) ? cur[id] : null;
      },
      // число правок: по нему K.nfEff помнит посчитанное
      get gen() { return gen; },
      all() { return JSON.parse(JSON.stringify(cur)); },
      // новый выбор колонки: виден сразу, таблицы перерисовываются; null / оба null — по умолчанию (запись удаляется)
      set(id, o) {
        if (!ID.test(String(id))) return Promise.resolve(false);
        const s = one(o);
        touched.add(id);
        if (s) cur[id] = s; else delete cur[id];
        persist(); gen++; fire('colfmt');
        return served() ? push(id, s) : Promise.resolve(false);
      },
      reset(id) { return P.set(id, null); },
      load() {
        asked = true;
        if (!served()) return Promise.resolve(false);
        // правки, не дошедшие до сервера раньше, — первыми: ответ сервера их не перекроет
        const flush = Promise.all(dirtyIds().map(id => { touched.add(id); return push(id, has(cur, id) ? cur[id] : null); }));
        return flush.then(() => fetch(API, { cache: 'no-store', headers: { Accept: 'application/json' } }))
          .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
          .then(j => {
            const srv = readAll(j && typeof j === 'object' ? j.formats : null), next = {};
            Object.keys(srv).forEach(k => { if (!touched.has(k)) next[k] = srv[k]; });  // у пользователя нет формата — по умолчанию, сколько бы ни лежало в браузере
            Object.keys(cur).forEach(k => { if (touched.has(k)) next[k] = cur[k]; });
            cur = next; persist(); loaded = true; loadFailed = false; gen++;
            fire('colfmt');
            return true;
          }).catch(() => { loadFailed = true; return false; });
      },
      // где живёт формат сейчас: 'server', 'browser' (демо, файл) или 'offline' (сервер не ответил или не принял запись)
      where() { return !served() ? 'browser' : loadFailed || saveFailed ? 'offline' : 'server'; },
    };
    return P;
  })();
  // Описание числа у колонки (K.NF): как оно форматируется по умолчанию, а значит и что пользователь может в нём менять.
  //   scale — делитель по умолчанию (1, 1e3, 1e6, 1e9), d — знаков после точки по умолчанию, sign — «+» у положительных,
  //   suf — суффикс внутри скобок отрицательного ('%'), per — единица без масштаба ('₽/бп', '₽', 'в вал.'): она есть только
  //   у сумм, и только у них можно менять единицы (подпись — слово масштаба + per: «тыс ₽/бп», «mm в вал.»), base — подпись
  //   колонки, к которой единица приписывается через запятую («MV» → «MV, mm ₽», если единица в подписи, а не под ней).
  // Колонка объявляет его в поле nf (K.posCols, блоттер C03, свои колонки C09, C10, C13, C17: nf: K.NF.<ключ>); без nf у колонки нет настройки. Число строит K.nfNum: ячейки,
  // итоги и CSV берут его оттуда, поэтому они совпадают с экраном, а подсветка и сортировка остаются по исходному числу.
  const NF_SCALE = { '1': 1, k: 1e3, mm: 1e6, bn: 1e9 }, NF_WORD = { 1: '', 1e3: 'тыс', 1e6: 'mm', 1e9: 'bn' };
  K.NF = {};
  // знаков по умолчанию для выбранных единиц: сменили единицу, не трогая знаки, — точность та же (в тысячу раз крупнее —
  // на три знака больше, но не больше 6)
  const nfDefD = (nf, scale) => scale === nf.scale ? nf.d : Math.max(0, Math.min(6, nf.d + Math.round(Math.log10(scale / nf.scale))));
  let nfMemo = { gen: -1, m: {} };
  // Действующий формат колонки: делитель, знаки, слово масштаба и подпись единицы с учётом выбора пользователя
  K.nfEff = id => {
    const nf = K.NF[id];
    if (!nf) return null;
    const sel = K.colFmt.get(id) || {};  // первым: ответ сервера может сменить поколение
    if (nfMemo.gen !== K.colFmt.gen) nfMemo = { gen: K.colFmt.gen, m: {} };
    if (nfMemo.m[id]) return nfMemo.m[id];
    const scale = nf.per && sel.scale ? NF_SCALE[sel.scale] : nf.scale, defD = nfDefD(nf, scale);
    const word = NF_WORD[scale], defWord = NF_WORD[nf.scale];
    const unitOf = w => (w ? w + ' ' : '') + nf.per;
    return (nfMemo.m[id] = { id, scale, d: sel.decimals != null ? sel.decimals : defD, defD, sign: !!nf.sign, suf: nf.suf || '', word, defWord, units: !!nf.per,
      unit: nf.per ? unitOf(word) : '', defUnit: nf.per ? unitOf(defWord) : '', custom: !!(sel.decimals != null || (nf.per && sel.scale)) });
  };
  // Число колонки в её формате: null / не число — «—»; plain — без «+» (CSV); sign — «+» у положительных вопреки описанию колонки
  // (true / false): колонка экрана, у которой «+» не такой, как у одноимённой колонки позиций (PnL в C10 — всегда со знаком)
  K.nfNum = (id, v, plain, sign) => {
    const e = K.nfEff(id);
    if (v == null) return '—';
    if (!e) return grp(v, 0);
    const x = v / e.scale;
    return ((sign == null ? e.sign : sign) && !plain && x > 0 ? '+' : '') + grp(x, e.d, e.suf);
  };
  K.nfFn = (id, sign) => v => K.nfNum(id, v, false, sign);
  // Слово масштаба в пометке рядом с числом («mm USD» у номинала): как есть — пусто
  K.nfWord = id => { const e = K.nfEff(id); return e ? e.word : ''; };
  // Колонка в действующем формате: единица, подпись с единицей (base), подсказка (titleFn(единица)) и подпись CSV (csvHead) —
  // по выбору пользователя; fmt колонки не меняется, он зовёт K.nfNum сам. nfChanged — единицы не те, что по умолчанию
  const nfCols = new WeakMap();
  K.nfCol = c => {
    if (!c || !c.nf || !K.NF[c.nf.id]) return c;
    const e = K.nfEff(c.nf.id), hit = nfCols.get(c);
    if (hit && hit.gen === K.colFmt.gen) return hit.o;
    const o = Object.assign({}, c);
    if (e.units) {
      o.unit = e.unit;
      if (c.nf.base) o.label = c.nf.base + ', ' + e.unit;
      if (c.csvHead) o.csvHead = K.htmlText(c.label.replace(/,.*$/, '')) + ', ' + e.unit;
      if (c.titleFn) o.title = c.titleFn(e.unit, e.word);
      o.nfChanged = e.word !== e.defWord;
    }
    nfCols.set(c, { gen: K.colFmt.gen, o });
    return o;
  };
  // Меню колонок: кнопка «Колонки ▾» и выпадающая панель со списком колонок и галочками, «Как было» и «Готово». Меню — на
  // экране один раз, закрывается Esc, щелчком снаружи и сменой размера окна; на телефоне — по ширине экрана (kit.css, .k-colmenu).
  // Под списком — раздел «Добавить» (TDM#778): стандартные колонки, которых в таблице нет; поставили галочку — колонка встаёт в конец
  // таблицы и переходит в основной список с пометкой «добавлена», сняли — возвращается в «Добавить».
  // У числовой колонки с описанием числа (nf, K.NF) в строке — кнопка «0.0»: она раскрывает формат чисел колонки (TDM#789): «Знаки после
  // точки» и, у сумм, «Единицы», «Формат по умолчанию». Формат — у колонки и действует во всех таблицах позиций (K.colFmt); «Как было»
  // его не трогает.
  // o: { cols: () => [{key, label (HTML), unit, fixed, added, nf}] — колонки таблицы, и добавленные тоже; fixed — колонка-идентификатор,
  //      не скрывается; nf — описание числа колонки (есть настройка формата); hidden: () => Set ключей скрытых; toggle(key, hide); reset(); title;
  //      added: () => Set ключей добавленных; avail: () => [{key, label, unit}] — что можно добавить; add(key); remove(key) }
  // Без avail раздела «Добавить» нет, без added подпись кнопки — как до TDM#778.
  // Кнопка получает btn.paint() — подпись («Колонки · скрыто 3, добавлено 2 ▾») после смены состава не из меню.
  let colPop = null, colPopOff = [];
  K.closeColMenu = () => { if (colPop) { colPop.remove(); colPop = null; } colPopOff.forEach(f => f()); colPopOff = []; };
  K.colMenu = o => {
    const btn = h('button', 'k-tbtn k-colbtn'); btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    const nAdded = () => o.added ? o.added().size : 0;
    const paint = btn.paint = () => {
      const n = o.hidden().size, a = nAdded(), part = [n ? 'скрыто ' + n : '', a ? 'добавлено ' + a : ''].filter(Boolean).join(', ');
      btn.textContent = 'Колонки' + (part ? ' · ' + part : '') + ' ▾'; btn.classList.toggle('on', n > 0 || a > 0);
      btn.title = (o.title || 'показать и скрыть колонки таблицы' + (o.avail ? ', добавить стандартные колонки' : '') + '; выбор запоминается для вашего пользователя')
        + (part ? '. Сейчас: ' + part + ' («Как было» в меню вернёт состав по умолчанию)' : '');
    };
    const where = { server: '', browser: 'Выбор хранится только в этом браузере (нет сервера).', offline: 'Сервер не ответил или не принял выбор: он сохранён в этом браузере и уйдёт на сервер при следующей загрузке страницы.' };
    function open() {
      K.closeColFilter(); K.closeColMenu();
      const m = h('div', 'k-panel k-colmenu'); m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Колонки таблицы');
      const hd = h('div', 'k-colmenu-hd'), ttl = h('span', 'k-colmenu-t'), list = h('div', 'k-colmenu-list'), ft = h('div', 'k-colmenu-ft'), note = h('div', 'k-colmenu-note k-note');
      const reset = h('button', 'k-btn', 'Как было'), done = h('button', 'k-btn', 'Готово');
      reset.type = done.type = 'button'; reset.title = 'вернуть состав колонок по умолчанию: показать все скрытые' + (o.avail ? ' и убрать добавленные' : '') + '; формат чисел колонок не меняется';
      const fmtOpen = new Set();  // колонки с раскрытым форматом: список строится заново, раскрытое остаётся
      let cs = o.cols();
      const head = () => {
        const hid = o.hidden(), na = nAdded(), shown = cs.filter(c => c.fixed || !hid.has(c.key)).length;
        ttl.textContent = 'Показано ' + shown + ' из ' + cs.length + (na ? ' · добавлено ' + na : ''); reset.disabled = !hid.size && !na; btn.paint();
        const w = where[K.colPrefs.where()]; note.textContent = w; note.style.display = w ? '' : 'none';
      };
      const stale = () => { if (btn.isConnected) return false; K.closeColMenu(); return true; };  // страница перерисовала таблицу, пока меню было открыто: меню — от старой таблицы
      const label = (c, tail) => { const t = h('span', 'k-colmenu-l'); t.textContent = K.u(K.htmlText(c.label)) + (tail || ''); return t; };
      const unit = (row, c) => { if (c.unit) { const u = h('span', 'u'); u.textContent = K.u(c.unit); row.appendChild(u); } };
      const focusOn = (attr, key) => { const i = [...list.querySelectorAll('input')].find(x => x.dataset[attr] === key); if (i && i.focus) i.focus(); };
      // формат чисел колонки (TDM#789): кнопка в строке раскрывает под ней выбор знаков и единиц; выбор сразу меняет все таблицы
      const fmtWhere = { server: '', browser: 'Формат хранится только в этом браузере (нет сервера).', offline: 'Сервер не принял формат: он сохранён в этом браузере и уйдёт на сервер при следующей загрузке страницы.' };
      function fmtBtn(c) {
        const b = h('button', 'k-colmenu-fmtbtn'), open = fmtOpen.has(c.key), on = !!K.colFmt.get(c.nf.id);
        b.type = 'button'; b.textContent = '0.0'; b.dataset.fmt = c.key; b.classList.toggle('on', on);
        b.setAttribute('aria-expanded', open ? 'true' : 'false');
        b.setAttribute('aria-label', 'Формат чисел колонки ' + K.u(K.htmlText(c.label)) + (on ? ' (изменён)' : ''));
        b.title = 'формат чисел колонки: знаки после точки' + (K.NF[c.nf.id] && K.NF[c.nf.id].per ? ' и единицы' : '') + '; действует во всех таблицах позиций';
        b.onclick = e => {
          e.preventDefault(); e.stopPropagation();
          if (stale()) return;
          if (fmtOpen.has(c.key)) fmtOpen.delete(c.key); else fmtOpen.add(c.key);
          build(); focusFmt(c.key, fmtOpen.has(c.key) ? 'd' : 'btn');
        };
        return b;
      }
      function fmtPanel(c) {
        const id = c.nf.id, e = K.nfEff(id), sel = K.colFmt.get(id) || {};
        const p = h('div', 'k-colmenu-fmt'); p.dataset.fmtFor = c.key;
        const row = (text, el) => { const r = h('label', 'k-colmenu-fmtrow'); r.append(h('span', null, text), el); return r; };
        const opt = (sv, text, selected) => { const x = document.createElement('option'); x.value = sv; x.textContent = text; if (selected) x.selected = true; return x; };
        const save = patch => {
          if (stale()) return;
          const cur = K.colFmt.get(id) || {}, next = Object.assign({ decimals: cur.decimals == null ? null : cur.decimals, scale: cur.scale == null ? null : cur.scale }, patch);
          afterSave(K.colFmt.set(id, next), c.key, patch.scale === undefined ? 'd' : 'u');
        };
        const sd = h('select', 'k-input'); sd.dataset.fmtD = c.key; sd.setAttribute('aria-label', 'Знаков после точки: ' + K.u(K.htmlText(c.label)));
        sd.appendChild(opt('', 'по умолчанию (' + e.defD + ')', sel.decimals == null));
        for (let i = 0; i <= 6; i++) sd.appendChild(opt(String(i), String(i), sel.decimals === i));
        sd.onchange = () => save({ decimals: sd.value === '' ? null : +sd.value });
        p.appendChild(row('Знаков после точки', sd));
        if (e.units) {
          const su = h('select', 'k-input'); su.dataset.fmtU = c.key; su.setAttribute('aria-label', 'Единицы: ' + K.u(K.htmlText(c.label)));
          su.appendChild(opt('', 'по умолчанию (' + (e.defWord || 'как есть') + ')', sel.scale == null));
          [['1', 'как есть'], ['k', 'тыс'], ['mm', 'mm'], ['bn', 'bn']].forEach(x => su.appendChild(opt(x[0], x[1], sel.scale === x[0])));
          su.onchange = () => save({ scale: su.value === '' ? null : su.value });
          p.appendChild(row('Единицы', su));
        }
        const ft2 = h('div', 'k-colmenu-fmtft'), rs = h('button', 'k-btn', 'Формат по умолчанию'); rs.type = 'button'; rs.dataset.fmtReset = c.key;
        rs.disabled = !e.custom; rs.title = 'вернуть знаки и единицы этой колонки, как задано по умолчанию';
        rs.onclick = () => { if (stale()) return; afterSave(K.colFmt.reset(id), c.key, 'btn'); };
        ft2.appendChild(rs); p.appendChild(ft2);
        const nt = h('div', 'k-colmenu-fmtnote k-note', 'Действует во всех таблицах позиций. «Как было» формат не трогает.'); p.appendChild(nt);
        const w = fmtWhere[fmtSeen = K.colFmt.where()];
        if (w) { const wn = h('div', 'k-colmenu-fmtnote k-note'); wn.textContent = w; p.appendChild(wn); }
        return p;
      }
      const focusFmt = (key, what) => { const a = { d: 'fmtD', u: 'fmtU', btn: 'fmt' }[what], i = [...list.querySelectorAll('select, .k-colmenu-fmtbtn')].find(x => x.dataset[a] === key); if (i && i.focus) i.focus(); };
      // формат уже виден во всех таблицах; строка меню и пометка «хранится только в этом браузере» — сразу и ещё раз, когда ответил сервер
      let fmtSeen = '';
      const afterSave = (done, key, what) => { build(); head(); focusFmt(key, what); Promise.resolve(done).then(() => { if (colPop !== m) return; head(); if (K.colFmt.where() !== fmtSeen) { build(); focusFmt(key, what); } }); };
      // список строится заново, когда меняется состав таблицы (добавили, убрали); скрыть и вернуть колонку — галочкой на месте
      function build() {
        const top = list.scrollTop;
        list.textContent = ''; cs = o.cols();
        const hid = o.hidden();
        cs.forEach(c => {
          const row = h('label', 'k-colmenu-row' + (c.fixed ? ' fixed' : '') + (c.added ? ' added' : '')), cb = document.createElement('input');
          cb.type = 'checkbox'; cb.checked = c.fixed || c.added || !hid.has(c.key); cb.disabled = !!c.fixed; cb.dataset.col = c.key;
          if (c.fixed) row.title = 'колонка-идентификатор: всегда на экране';
          if (c.added) row.title = 'добавленная колонка: снимите галочку, и она уйдёт из таблицы в раздел «Добавить»';
          cb.onchange = () => {
            if (stale()) return;
            if (c.added) { const done = o.remove(c.key); build(); head(); focusOn('add', c.key); Promise.resolve(done).then(() => { if (colPop === m) head(); }); return; }
            const done = o.toggle(c.key, !cb.checked); head(); Promise.resolve(done).then(() => { if (colPop === m) head(); });  // повторно — когда ответил сервер
          };
          row.append(cb, label(c, c.fixed ? ' (всегда)' : ''));
          if (c.added) { const tg = h('span', 'k-colmenu-tag', 'добавлена'); row.appendChild(tg); }
          unit(row, c);
          if (c.nf) row.appendChild(fmtBtn(c));
          list.appendChild(row);
          if (c.nf && fmtOpen.has(c.key)) list.appendChild(fmtPanel(c));
        });
        const av = o.avail ? o.avail() : [];
        if (av.length) {
          const sub = h('div', 'k-colmenu-sub', 'Добавить'); sub.title = 'стандартные колонки позиций, которых в этой таблице нет';
          list.appendChild(sub);
          av.forEach(c => {
            const row = h('label', 'k-colmenu-addrow'), cb = document.createElement('input');
            cb.type = 'checkbox'; cb.checked = false; cb.dataset.add = c.key;
            cb.onchange = () => { if (stale()) return; const done = o.add(c.key); build(); head(); focusOn('col', c.key); Promise.resolve(done).then(() => { if (colPop === m) head(); }); };
            row.append(cb, label(c)); unit(row, c); list.appendChild(row);
          });
        }
        list.scrollTop = top;
      }
      reset.onclick = () => { if (stale()) return; const done = o.reset(); build(); head(); Promise.resolve(done).then(() => { if (colPop === m) head(); }); };
      done.onclick = () => K.closeColMenu();
      build();
      hd.appendChild(ttl); ft.append(reset, done); m.append(hd, list, note, ft);
      document.body.appendChild(m); colPop = m;
      // место: под кнопкой, если там хватает высоты, иначе над ней; по ширине — в экран с полями (телефон, 390 px)
      const r = btn.getBoundingClientRect(), vw = document.documentElement.clientWidth || innerWidth, w = Math.min(340, vw - 16);
      const below = innerHeight - r.bottom - 12, above = r.top - 12, down = below >= 260 || below >= above;
      m.style.width = w + 'px'; m.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
      m.style.maxHeight = Math.max(180, Math.min(down ? below : above, innerHeight - 24)) + 'px';
      if (down) m.style.top = (r.bottom + 4) + 'px'; else m.style.bottom = (innerHeight - r.top + 4) + 'px';
      btn.setAttribute('aria-expanded', 'true');
      head();
      const first = list.querySelector('input:not(:disabled)'); if (first && first.focus) first.focus();
      const onKey = e => { if (e.key === 'Escape') { K.closeColMenu(); e.stopImmediatePropagation(); e.preventDefault(); if (btn.focus) btn.focus(); } };
      // «снаружи» — по пути события: он фиксируется при отправке. Кнопка меню, которую список перестроил на месте (формат колонки,
      // TDM#789), к приходу щелчка на документ уже не в нём, но её путь вёл через меню; заголовок таблицы, который щелчок
      // перерисовал, — путь снаружи, и меню закрывается
      const onDoc = e => {
        const p = e.composedPath ? e.composedPath() : [];
        if (p.length ? !p.includes(m) && !p.includes(btn) : !m.contains(e.target) && e.target !== btn) K.closeColMenu();
      };
      const onSize = () => K.closeColMenu();
      document.addEventListener('keydown', onKey, true); window.addEventListener('resize', onSize);
      const t0 = setTimeout(() => document.addEventListener('click', onDoc), 0);
      colPopOff = [() => { document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onSize); clearTimeout(t0); document.removeEventListener('click', onDoc); btn.setAttribute('aria-expanded', 'false'); }];
    }
    btn.onclick = e => { e.stopPropagation(); if (colPop && btn.getAttribute('aria-expanded') === 'true') K.closeColMenu(); else open(); };
    paint();
    return btn;
  };

  // ---------- выгрузка таблиц в CSV (#110, #144) ----------
  // CSV для Excel с американскими региональными настройками (решение владельца, #110): UTF-8 с BOM (иначе
  // кириллица в заголовках — кракозябры), разделитель «,», десятичная точка, числа без разделителей тысяч и
  // с обычным минусом, даты MM/DD/YYYY, кавычки по RFC 4180. Значения — как на экране (в единицах заголовка):
  //   число — числом («−1,234.5» → -1234.5); дата — датой Excel (03/15/2029);
  //   текст в ячейке, который Excel целиком прочитал бы как число, дату, время, логическое значение (K.csvExcelConverts)
  //   или формулу («= + - @» в начале), — строковой формулой ="…" (#144): Excel показывает текст как есть, а формула
  //   не выполнится — она внутри строкового литерала. Литерал в формуле Excel — до 255 знаков: длиннее — как есть,
  //   а начало «= + - @» — с апострофом. Остальной текст — как есть. Заголовки и название таблицы — K.csvLabel.
  K.htmlText = s => String(s == null ? '' : s).replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  K.csvNum = t => {  // «−1,234.5» и «(1,234.5)» → «-1234.5»; «+12» → «12»; «4.44%» → «4.44%»; не число — null
    const a = /^\(([^()]*)\)$/.exec(t), u = a ? a[1] : t;  // бухгалтерский формат (#153): скобки — минус
    const m = /^([+−-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)$/.exec(u);
    if (!m || (a && m[1])) return null;
    return (m[1] === '+' ? '' : m[1] || a ? '-' : '') + m[2].replace(/,/g, '') + (m[3] || '') + m[4];
  };
  // день проверяется по длине месяца с учётом високосных лет (#161): «31.02.29» — не дата, остаётся текстом (и защищён)
  const usDate = (y, mo, d) => {
    const Y = +y, m = +mo, D = +d, leap = (Y % 4 === 0 && Y % 100 !== 0) || Y % 400 === 0;
    if (!(m >= 1 && m <= 12 && D >= 1)) return null;
    return D <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ? mo + '/' + d + '/' + y : null;
  };
  K.csvDate = s => {  // «2029-03-15» (ISO, можно со временем) → «03/15/2029»; не дата — null
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s == null ? '' : String(s));
    return m ? usDate(m[1], m[2], m[3]) : null;
  };
  // даты экрана (K.f.date «15.03.29», а также «15.03.2029») → MM/DD/YYYY. raw — значение ячейки до форматирования:
  // если это ISO-дата, век берётся из неё; иначе двузначный год — 20YY
  K.csvDates = (t, raw) => {
    const iso = K.csvDate(raw);
    if (iso) t = t.split(f.date(String(raw).slice(0, 10))).join(iso);
    return t.replace(/(^|[^\d.,])(\d{2})\.(\d{2})\.(\d{4}|\d{2})(?!\d|\.\d)/g,
      (m, p, d, mo, y) => { const u = usDate(y.length === 2 ? '20' + y : y, mo, d); return u ? p + u : m; });
  };
  const csvQuote = t => /[,"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;  // RFC 4180
  const csvFormula = t => /^[=+\-@\t\r]/.test(t);
  // текст, который Excel с американскими настройками целиком прочитает не как текст (#144): число (знак, скобки,
  // $, разделители тысяч, ведущие нули, экспонента, %), дробь или дата из цифр (3/4, 03-04, 2029-03-15, 5.2.29),
  // дата с месяцем словом (Mar-24, 24 Mar, March 2024), время (12:30, 1 pm), дата со временем, TRUE/FALSE,
  // значение ошибки (#N/A). Текст с цифрами внутри слов («ОФЗ 26238», «пут 03/15/2029», ISIN) Excel не трогает.
  const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
  const XL_NUM = /^[+-]?\(?[+-]?\$?\s*(?:\d[\d,]*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*%?\)?$/i,
    XL_FRAC = /^\d+ \d+\/\d+$/,
    XL_DATE = /^\d{1,4}[\/.-]\d{1,2}(?:[\/.-]\d{1,4})?$|^\d{1,2}[\/-]\d{4}$/,  // и месяц с годом: 12/2029
    XL_MDATE = new RegExp('^(?:\\d{1,4}[\\s/-])?' + MON + '(?:[\\s/,-]+\\d{1,4}){0,2}$', 'i'),
    XL_TIME = /^\d{1,2}(?::\d{1,2}(?::\d{1,2}(?:\.\d+)?)?\s*(?:[ap]m?)?|\s*[ap]m?)$/i,
    XL_ERR = /^#(?:n\/a|div\/0!|value!|ref!|name\?|num!|null!|getting_data|spill!|calc!)$/i;
  K.csvExcelConverts = t => {
    if (/^(?:true|false)$/i.test(t) || XL_ERR.test(t)) return true;
    if (!/\d/.test(t)) return false;
    const i = t.indexOf(' '), dt = i > 0 && XL_TIME.test(t.slice(i + 1)) ? t.slice(0, i) : null;  // «03/15/2029 18:30», «1/2/2024 10:30 AM»
    return XL_NUM.test(t) || XL_FRAC.test(t) || XL_DATE.test(t) || XL_MDATE.test(t) || XL_TIME.test(t) || (dt != null && (XL_DATE.test(dt) || XL_MDATE.test(dt)));
  };
  // заголовок колонки, название таблицы: Excel их не преобразует, нужна только защита от формул — апостроф
  K.csvLabel = t => { t = t == null ? '' : String(t); return csvQuote(csvFormula(t) ? "'" + t : t); };
  K.csvCell = (t, num, raw) => {
    t = (t == null ? '' : String(t)).replace(/^[●■]\s*/, '');  // цветная метка эмитента / кривой — оформление
    t = t.replace(/\u2212/g, '-');  // юникодный минус экрана — обычным и в тексте («−27 Z»), как в числах (#161)
    if (num) { if (t === '—' || t === '·') return ''; const x = K.csvNum(t); if (x != null) return x; }
    t = K.csvDates(t, raw);
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(t)) return t;  // дата целиком — датой Excel
    const formula = csvFormula(t);
    if (formula || K.csvExcelConverts(t)) {
      if (t.length <= 255) return csvQuote('="' + t.replace(/"/g, '""') + '"');
      if (formula) t = "'" + t;
    }
    return csvQuote(t);
  };
  // колонка-дата: в CSV — дата из ISO-значения ячейки (opts.date у колонки K.table, data-date у
  // ячейки ручной таблицы), без дня недели и прочих подписей экрана (#161); не ISO-дата — как обычная ячейка
  K.csvDateCell = (iso, t, num) => K.csvDate(iso) || K.csvCell(t, num, iso);
  // текст CSV: первая строка — номер прогона, дата среза, название таблицы и число строк, пустая строка, заголовок
  // (у таблицы без заголовка — нет), строки; BOM добавляется при скачивании
  K.csvTitle = opts => K.htmlText((typeof opts.title === 'function' ? opts.title() : opts.title) || (typeof document.title === 'string' ? document.title : '') || 'таблица');
  K.csvBuild = (title, head, lines) => {
    const R = K.csvRun(), q = K.csvLabel;
    return ['run_id,' + (/^\d+$/.test(R.run_id) ? R.run_id : q(R.run_id)) + ',as_of,' + (K.csvDate(R.as_of) || q(R.as_of)) + ',таблица,' + q(title) + ',строк,' + lines.length, '']
      .concat(head ? [head.join(',')] : [], lines).join('\r\n') + '\r\n';
  };
  // имя файла — латиницей (кириллицу в имени скачивания браузер может заменить на «download»): opts.fileName, иначе
  // opts.viewKey, иначе страница и якорь таблицы; дальше дата среза и прогон. Дата среза в имени — ISO (YYYY-MM-DD),
  // а не MM/DD/YYYY: «/» в имени файла недопустим, ISO однозначен в любой локали и файлы сортируются по дате
  K.csvFileName = (el, opts) => {
    const R = K.csvRun();
    let page = '', anchor = '';
    try { page = (location.pathname || '').split('/').pop().replace(/\.html?$/, ''); } catch (e) { }
    try { anchor = el.id || (el.closest && el.closest('[id]') ? el.closest('[id]').id : ''); } catch (e) { }
    const base = (opts.fileName || opts.viewKey || [page || 'table', anchor].filter(Boolean).join('_')).replace(/[^A-Za-z0-9_.-]+/g, '_');
    return 'tdm_' + base + '_' + (R.as_of || 'nodate') + '_run-' + (R.run_id || 'none').replace(/[^A-Za-z0-9_-]+/g, '_') + '.csv';
  };
  // прогона нет (#319, C14 / C15 на демо-наборе как форме MOCK): ни номера, ни даты — не демо
  K.csvRun = () => K.source === 'empty' ? { run_id: '', as_of: '' } : ({ run_id: M.run && M.run.id != null ? String(M.run.id) : (K.source === 'real' ? '' : 'demo'), as_of: M.asOf || '' });
  K.download = (name, text, type) => {
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  // ---------- окно строк длинной таблицы (TDM#630) ----------
  // Таблица в две-пять тысяч строк на странице — десятки тысяч узлов: их разбор и раскладка блокируют вкладку на секунды,
  // хотя на экране строк тридцать. K.vwin держит в таблице только строки около видимой области (экран и запас по
  // экрану сверху и снизу), остальное — две пустые строки-распорки нужной высоты, так что полоса прокрутки и положение
  // прокрутки те же, что у полной таблицы. Высоту строки берёт по первым нарисованным (строки таблиц однострочные).
  // Ширину колонок задаёт не окно, а «мерные» строки: у каждой колонки самая широкая ячейка по тексту всей таблицы
  // лежит в окне невидимой строкой (visibility: collapse — в раскладке колонок участвует, высоты не имеет), так что
  // колонки не прыгают при прокрутке. Что теряется: поиск браузера (Ctrl+F) и выделение мышью видят только строки окна
  // (у таблиц есть свой поиск, выгрузка CSV — по всем строкам); печать выводит все строки (beforeprint).
  // Таблицы короче K.VWIN_MIN строк рисуются как раньше, целиком.
  // items: [{k: 'row' | 'grp' | 'hid', html(), cells?()}] в порядке таблицы; 'hid' — строка, которой на экране нет, но она
  // идёт в выгрузку (свёрнутая группа C03), cells() — ячейки строки (для мерных строк). o: {cols — число колонок (colspan
  // распорки), rowH, grpH — первая оценка высоты строки и строки группы, px; hkey — ключ таблицы: откалиброванные высоты
  // запоминаются по нему (K._vh) и берутся новым окном вместо оценки, так что перерисованная таблица не становится на время
  // короче и прокрутка у её конца не теряется; scope — область реестра K.d (K.dScope), в которой строки окна рисуют свои цифры;
  // onStale() — поколение данных сменилось (K.dataGen): память ячеек таблицы устарела; items[i].reset() — то же для строки}.
  // v = K.vwin(items, o): v.html() — содержимое tbody для вставки в таблицу (первое окно), v.attach(table) — после
  // вставки, v.paint(force) — выбрать строки окна заново, v.offsetOf(i) — отступ строки i от верха таблицы, v.destroy().
  // Таблице с окном ставятся aria-rowcount (все строки, шапка и итог) и aria-rowindex у строк окна: у экранного диктора
  // таблица — полная, а не 60 строк.
  K.VWIN_MIN = 400;
  K._vh = {};
  const VW = K._vw = new Set();
  K.vwin = function (items, o) {
    o = o || {};
    const n = items.length, NC = o.cols || 1, sv = (o.hkey && K._vh[o.hkey]) || {}, hs = { row: sv.row || o.rowH || 26, grp: sv.grp || o.grpH || 26, hid: 0 };
    let off = null, table = null, tb = null, a = 0, z = 0, raf = 0, io = null, clip = [], full = false, gone = false, meas = null, fixes = 0, gen = K.dataGen();
    const build = () => { off = new Float64Array(n + 1); for (let i = 0; i < n; i++) off[i + 1] = off[i] + hs[items[i].k]; };
    build();
    // номер строки для aria-rowindex: шапка — первая, строки без места на экране ('hid') не считаются
    const ri = new Int32Array(n); let shown = 0;
    for (let i = 0; i < n; i++) ri[i] = items[i].k === 'hid' ? 0 : (shown += 1) + 1;
    // данные пришли после того, как ячейки посчитаны (алиасы, история…): память ячеек — заново
    const stale = () => {
      const g = K.dataGen(); if (g === gen) return;
      gen = g; items.forEach(it => it.reset && it.reset()); if (o.onStale) o.onStale();
    };
    const inScope = fn => { if (!o.scope) return fn(); const prev = K.dScopeSet(o.scope); try { return fn(); } finally { K.dScopeSet(prev); } };
    const idxAt = y => { let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (off[m] <= y) lo = m; else hi = m - 1; } return lo; };
    const spacer = px => '<tr class="k-vs" aria-hidden="true"><td colspan="' + NC + '" style="height:' + Math.max(0, Math.round(px * 100) / 100) + 'px;padding:0;border:0"></td></tr>';
    const textLen = s => s.indexOf('<') < 0 ? s.length : s.replace(/<[^>]*>/g, '').length;
    // мерные строки: для каждой колонки — строка с самой длинной ячейкой по тексту. Ячейки всех строк не считаем (их тысячи,
    // это сотня миллисекунд): кандидатов отбирают по значению колонки (item.raw()): самые длинные по записи, наибольшее и
    // наименьшее число, по одной строке на каждое из немногих разных значений (у такой колонки значение — ключ сортировки,
    // а на экране подпись другой длины: валюта, тип, рейтинг); текст ячеек считаем только у кандидатов
    const measure = () => {
      if (meas != null) return meas;
      const rows = items.filter(it => it.k === 'row' && it.cells);
      const skip = new Set(o.noMeas || []);
      let pick;
      if (rows.length && rows[0].raw) {
        const L = [], few = [], cand = new Set(), MAXV = 40;
        for (const it of rows) {
          const rw = it.raw();
          for (let j = 0; j < rw.length; j++) {
            const x = rw[j]; if (x == null || x === '' || skip.has(j)) continue;
            const c = L[j] || (L[j] = { top: [], hi: null, lo: null, seen: new Map(), many: false });
            const l = typeof x === 'string' ? x.length : String(x).length;
            if (c.top.length < 3 || l > c.top[c.top.length - 1][0]) { c.top.push([l, it]); c.top.sort((p, q) => q[0] - p[0]); if (c.top.length > 3) c.top.pop(); }
            if (typeof x === 'number') { if (!c.hi || x > c.hi[0]) c.hi = [x, it]; if (!c.lo || x < c.lo[0]) c.lo = [x, it]; }
            if (!c.many) { if (!c.seen.has(x)) { if (c.seen.size >= MAXV) { c.many = true; c.seen = null; } else c.seen.set(x, it); } }
          }
        }
        L.forEach(c => { c.top.forEach(t => cand.add(t[1])); if (c.hi) cand.add(c.hi[1]); if (c.lo) cand.add(c.lo[1]); });
        L.forEach(c => { if (!c.many) c.seen.forEach(it => cand.add(it)); });
        pick = [...cand];
        if (!pick.length) pick = rows.slice(0, 1);
      } else pick = rows;
      const best = [], who = [];
      for (const it of pick) {
        const cs = it.cells();
        for (let j = 0; j < cs.length; j++) { const L2 = textLen(cs[j]); if (best[j] == null || L2 > best[j]) { best[j] = L2; who[j] = it; } }
      }
      return meas = [...new Set(who)].filter(Boolean).map(it => '<tr class="k-vm" aria-hidden="true" style="visibility:collapse">' + it.cells().join('') + '</tr>').join('');
    };
    const rowsHtml = (lo, hi) => inScope(() => { let s = ''; for (let i = lo; i < hi; i++) if (items[i].k !== 'hid') s += items[i].html().replace('<tr', '<tr aria-rowindex="' + ri[i] + '"'); return s; });
    const fill = (lo, hi) => { a = lo; z = hi; stale(); return measure() + spacer(off[lo]) + rowsHtml(lo, hi) + spacer(off[n] - off[hi]); };
    const v = {
      items, get from() { return a; }, get to() { return z; },
      html() { return fill(0, Math.min(n, o.first || 60)); },
      // реальная высота строк окна вместо оценки: по строкам обоих видов (одна и та же строка могла быть не рисована)
      calibrate() {
        if (!tb) return false;
        let ch = false;
        for (const [k, sel] of [['row', 'tr.row'], ['grp', 'tr.grp']]) {
          const L = [...tb.querySelectorAll(sel)].slice(0, 8); if (!L.length) continue;
          const hh = L.reduce((s, tr) => s + tr.getBoundingClientRect().height, 0) / L.length;
          if (hh > 4 && Math.abs(hh - hs[k]) > 0.2) { hs[k] = Math.round(hh * 100) / 100; ch = true; }
        }
        if (ch) { build(); if (o.hkey) K._vh[o.hkey] = { row: hs.row, grp: hs.grp }; }
        return ch;
      },
      rowH(i) { return hs[items[i].k]; },
      offsetOf(i) { return (tb ? tb.offsetTop : 0) + off[Math.max(0, Math.min(n, i))]; },
      // полоса таблицы, видимая на экране (с учётом всех прокручиваемых предков), в px от верха tbody; null — таблицы не видно
      band() {
        const r = tb.getBoundingClientRect(); if (!r.width && !r.height) return null;
        let t = 0, b = window.innerHeight || 1000;
        for (const e of clip) { const q = e.getBoundingClientRect(); if (q.top > t) t = q.top; if (q.bottom < b) b = q.bottom; }
        return [t - r.top, b - r.top];
      },
      paint(force) {
        if (gone || full || !tb) return;
        if (!tb.isConnected) { v.destroy(); return; }
        const bd = v.band(); if (!bd) return;
        if (K.dataGen() !== gen) force = true;  // память ячеек устарела: строки окна — заново
        const H = Math.max(200, bd[1] - bd[0]), buf = Math.max(400, H);
        const need0 = idxAt(Math.max(0, bd[0] - buf * 0.3)), need1 = Math.min(n, idxAt(Math.max(0, bd[1] + buf * 0.3)) + 1);
        if (!force && a <= need0 && z >= need1 && (z - a) > 0) return;
        let lo = idxAt(Math.max(0, bd[0] - buf)), hi = Math.min(n, idxAt(Math.max(0, bd[1] + buf)) + 1);
        hi = Math.min(n, Math.max(hi, lo + 40)); lo = Math.max(0, Math.min(lo, hi - 40));
        tb.innerHTML = fill(lo, hi);
        watch();
        // оценка высоты не сошлась с настоящей — пересчитать распорки и окно (не больше двух раз подряд)
        if (v.calibrate() && fixes++ < 2) v.paint(true); else fixes = 0;
      },
      // все строки без распорок (печать): окно — снова после неё
      setFull(on) {
        if (!tb || gone) return;
        full = on;
        if (on) { stale(); tb.innerHTML = measure() + rowsHtml(0, n); a = 0; z = n; } else v.paint(true);
      },
      // полная таблица (шапка, все строки, включая скрытые, подвал) без вставки в страницу: выгрузка CSV читает строки из неё
      full() {
        const t = document.createElement('table'), body = document.createElement('tbody');
        if (table.tHead) t.appendChild(table.tHead.cloneNode(true));
        stale();
        body.innerHTML = inScope(() => items.map(it => it.html()).join(''));
        t.appendChild(body);
        if (table.tFoot) t.appendChild(table.tFoot.cloneNode(true));
        if (K.accMarkAll) K.accMarkAll(t);
        return t;
      },
      attach(t) {
        table = t; tb = t.tBodies[0]; t.__vfull = v.full; t.__vwin = v;
        t.setAttribute('aria-rowcount', String(shown + 1 + (t.tFoot ? 1 : 0)));
        if (t.tHead && t.tHead.rows[0]) t.tHead.rows[0].setAttribute('aria-rowindex', '1');
        if (t.tFoot && t.tFoot.rows[0]) t.tFoot.rows[0].setAttribute('aria-rowindex', String(shown + 2));
        clip = []; for (let e = t.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) { const ov = getComputedStyle(e).overflowY; if (ov && ov !== 'visible') clip.push(e); }
        t.style.overflowAnchor = 'none';
        VW.add(v);
        if (v.calibrate()) v.paint(true); else v.paint(false);
        watch();
      },
      schedule() { if (!raf && !gone) raf = requestAnimationFrame(() => { raf = 0; v.paint(false); }); },
      // данные ячеек устарели (пришли алиасы): строки окна — заново (память ячеек сбросит paint по смене поколения данных)
      repaint() { if (tb && !full) v.paint(true); },
      destroy() { gone = true; VW.delete(v); if (io) io.disconnect(); io = null; },
    };
    // окно догоняет прокрутку любого предка и страницы; распорки под наблюдением — запасной путь (таблицу показали, прокрутки не было)
    const watch = () => {
      if (typeof IntersectionObserver !== 'function' || !tb) return;
      if (io) io.disconnect();
      io = new IntersectionObserver(() => v.schedule());
      tb.querySelectorAll('tr.k-vs').forEach(x => io.observe(x));
    };
    return v;
  };
  if (typeof document !== 'undefined' && document.addEventListener) {
    const sched = () => VW.forEach(w => w.schedule());
    document.addEventListener('scroll', sched, true);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', sched);
      // печать: все строки таблиц с окном и все графики, которые ещё ждут своей очереди (иначе напечатаются пустые рамки)
      window.addEventListener('beforeprint', () => { VW.forEach(w => w.setFull(true)); K.charts.slice().forEach(w => w.force && w.force()); });
      window.addEventListener('afterprint', () => VW.forEach(w => w.setFull(false)));
    }
  }

  // Прокрутка вокруг перерисовки таблицы с окном строк: K.scrollKeep(el) запоминает прокрутку el, его прокручиваемых предков и
  // страницы и возвращает функцию, которая её восстанавливает (браузер ужимает прокрутку, пока содержимое на миг короче).
  K.scrollKeep = el => {
    const L = [];
    for (let e = el; e; e = e.parentElement) if (e.scrollTop > 0) L.push([e, e.scrollTop]);
    const se = document.scrollingElement;
    if (se && se.scrollTop > 0 && !L.some(x => x[0] === se)) L.push([se, se.scrollTop]);
    return () => L.forEach(([e, y]) => { if (e.scrollTop !== y) e.scrollTop = y; });
  };
  // ---------- таблица ----------
  // единица колонки (#105): opts.columns[].unit, если её нет в подписи (подпись с «,» — «MV, mm ₽» — уже с единицей);
  // в шапке таблицы — второй строкой под подписью, в CSV — в заголовке через запятую
  K.colUnit = c => c && c.unit && !K.htmlText(c.label).includes(',') ? c.unit : '';
  // Раскладка (#102): граница заголовка — ширина, двойной щелчок по ней — по содержимому, перетаскивание заголовка —
  // порядок колонок; запоминается по ключу таблицы (K.tableKey) в K.viewStore, «⟲ вид» — сбросить.
  // opts: {columns:[{key,label,val(r),fmt(v,r),cls,title,sum:true|fn,drill:{title,unit,fmt,val}, w}], rows|rowsFn, groupBy:[{key(r),label(k,rows)}], search:bool,
  //        sort:[[key,dir]] (по умолчанию — строки в группах; щелчок по заголовку сортирует и группы, кроме groupBy[i].fixed), stripe(r)->color, onRow(r), rowCls(r), tools(el), maxHeight, footer:bool,
  //        groupable:[уровни] — группировка по желанию (переключатель «плоская / валюта → эмитент»); по умолчанию таблица плоская (R37),
  //        колонка: date:true — колонка-дата (в CSV дата из ISO-значения, без подписей экрана),
  //        visibleWhen(rows) — показывать колонку по текущей выборке после фильтров,
  //        csvFmt(v, r) — значение для CSV, если экранное fmt добавляет значки и метки (иначе — fmt),
  //        csvExtra: [подписи] — колонки только для CSV сразу за этой (на экране и в раскладке их нет, #276):
  //        csvFmt тогда отдаёт массив [значение колонки, значения дополнительных] («-27 Z» → -27 и Z),
  //        sumNeutral — итог без цвета знака (расхождение, а не прибыль/убыток), footCount(rows) — подпись числа строк «Итого»
  //        (например «7 из 9», когда итоги считаются не по всем строкам),
  //        viewKey — стабильный ключ раскладки латиницей, он же основа имени CSV (без него — страница + id, K.tableKey), title — название в CSV (строка или функция: её зовут при выгрузке, когда в названии единицы колонок, TDM#789), fileName — основа имени файла CSV (латиницей),
  //        colPick — кнопка «Колонки ▾» в шапке таблицы: скрыть и вернуть колонки, выбор запоминается на сервере по пользователю (K.colPrefs, TDM#763);
  //        по умолчанию — у таблиц, чьи колонки собраны K.cols (таблицы позиций на K.posCols), false — без неё; колонка с noHide: true и первая
  //        колонка таблицы не скрываются (идентификатор строки), колонка без подписи (полоска доли) не предлагается и остаётся на экране;
  //        в том же меню — раздел «Добавить» (TDM#778): стандартные колонки каталога, которых в таблице нет. Каталог — колонки K.posCols у
  //        таблиц на K.cols; colCatalog: [колонки] | () => [колонки] — свой каталог (колонки с ключами таблицы в него не попадают), [] — без раздела.
  //        Добавленная колонка — обычная колонка таблицы (сортировка, фильтр, итог, CSV, перенос мышкой), в конце; выбор — вместе со скрытыми;
  //        колонка с nf (описание числа, K.NF: ключ — ключ колонки в K.posCols) получает формат чисел пользователя (TDM#789, K.colFmt): её
  //        fmt строит число через K.nfNum(nf.id, v), а единицы, подпись и подсказка (titleFn) берутся из K.nfCol; при смене формата таблица
  //        перерисовывается сама (событие 'colfmt'), подсветка и сортировка — по исходному числу}
  K.table = function (el, opts) {
    const st = { sort: opts.sort ? opts.sort.slice() : [], q: '', collapsed: {}, groupSort: false, filters: {}, grouped: false };
    // таблицу рисуют заново в том же месте (страница перерисовала блок): записи реестра K.d прошлой — освободить; у прошлой
    // таблицы с окном — прокрутка страницы и предков, чтобы вернуть её после новой
    if (el.__kd) { K.dFree(el.__kd.draw); K.dFree(el.__kd.cells); }
    const oldTbl = el.querySelector && el.querySelector('table'), restoreOuter = oldTbl && oldTbl.__vwin ? K.scrollKeep(el) : null;
    el.innerHTML = '';
    let tools = null, fltChip = null;
    if (opts.search !== false || opts.tools || opts.groupable) {
      tools = h('div', 'k-tbl-tools'); el.appendChild(tools);
      if (opts.search !== false) { const i = h('input', 'k-input'); i.placeholder = 'поиск в таблице…'; i.oninput = () => { st.q = i.value.toLowerCase(); draw(true); }; tools.appendChild(i); }
      if (opts.groupable) {
        const g = h('span'); tools.appendChild(g);
        K.seg(g, [['flat', 'плоская'], ['grp', opts.groupLabel || 'валюта → эмитент']], 'flat', v => { st.grouped = v === 'grp'; st.collapsed = {}; draw(true); });
      }
      tools.appendChild(h('span', 'k-note', 'щелчок по заголовку — сортировка · Shift+щелчок — по нескольким · ⏷ — фильтр по значениям'));
      fltChip = h('span', 'k-chip on'); fltChip.style.display = 'none'; fltChip.onclick = () => { st.filters = {}; draw(true); }; tools.appendChild(fltChip);
      if (opts.tools) { const sp = h('span'); sp.style.flex = '1'; tools.appendChild(sp); opts.tools(tools); }
    }
    const wrap = h('div', 'k-tbl-wrap'); if (opts.maxHeight) wrap.style.maxHeight = opts.maxHeight; el.appendChild(wrap);
    // кнопки вида: в строке инструментов, а у таблиц без неё — узкой строкой под таблицей
    const ctl = h('span', 'k-tbl-ctl');
    if (tools) { if (!opts.tools) { const sp = h('span'); sp.style.flex = '1'; tools.appendChild(sp); } tools.appendChild(ctl); }
    else { const bar = h('div', 'k-tbl-ctlbar'); bar.appendChild(ctl); el.appendChild(bar); }
    const vkey = K.tableKey(el, opts);
    // скрытые колонки (TDM#763): хранится скрытое, а не показанное — новая колонка по умолчанию видна, лишний ключ пропускается
    const pick = opts.colPick !== undefined ? !!opts.colPick : !!(opts.columns && opts.columns.posTable);
    const ckey = K.colKey(vkey), firstKey = (opts.columns.find(c => !c.hidden) || {}).key;
    const fixedCol = c => !!c.noHide || c.key === firstKey;
    // добавленные колонки (TDM#778): из каталога, по ключу колонки; в таблице — после её собственных, в порядке добавления.
    // Каталог считается один раз; колонки с ключами таблицы, без подписи и скрытые (hidden) в него не попадают — им в «Добавить» делать нечего
    let catMap = null;
    const catalog = () => {
      if (catMap) return catMap;
      catMap = new Map();
      const src = !pick ? [] : opts.colCatalog !== undefined ? (typeof opts.colCatalog === 'function' ? opts.colCatalog() : opts.colCatalog) : opts.columns && opts.columns.posTable ? Object.values(K.posCols) : [];
      const have = new Set(opts.columns.map(c => c.key));
      (src || []).forEach(c => { if (c && c.key && !c.hidden && K.htmlText(c.label) && !have.has(c.key) && !catMap.has(c.key)) catMap.set(c.key, Object.assign({}, c)); });
      return catMap;
    };
    const readAdd = () => pick ? K.colPrefs.sel(ckey).added.filter(k => catalog().has(k)) : [];
    let add = readAdd();
    // колонки в формате чисел пользователя (TDM#789): единица, подпись с единицей и подсказка — по его выбору (K.nfCol)
    const allCols = () => (add.length ? opts.columns.concat(add.map(k => catalog().get(k))) : opts.columns).map(K.nfCol);
    const colKeys = () => allCols().map(c => c.key);
    // rawLay — раскладка как лежит в хранилище (до первой правки здесь): добавленные колонки, пришедшие с сервера позже, берут из неё
    // своё место и ширину; после правки — то, что записано
    let rawLay = K.viewStore.get(vkey);
    let lay = K.viewLayout(rawLay, colKeys());  // {order: [key], w: {key: px}} — проверенная форма
    const pickCols = () => pick ? opts.columns.filter(c => !c.hidden && K.htmlText(c.label)) : [];
    const readHid = () => { const ok = new Set(pickCols().filter(c => !fixedCol(c)).map(c => c.key)); return new Set(K.colPrefs.sel(ckey).hidden.filter(k => ok.has(k))); };
    let hid = pick ? readHid() : new Set();
    // новая скрытая колонка не должна оставить невидимых фильтра и сортировки: щелчок по заголовку их больше не снимет
    const dropKeys = n => n.forEach(k => { delete st.filters[k]; st.sort = st.sort.filter(x => x[0] !== k); });
    const dropHidden = n => dropKeys([...n].filter(k => !hid.has(k)));
    const savePick = () => K.colPrefs.set(ckey, [...hid], add);
    const setHidden = (k, hide) => {
      if (hide) { dropHidden([k]); hid.add(k); } else hid.delete(k);
      const saved = savePick();
      draw(true);
      return saved;
    };
    // добавить колонку из каталога: в конец видимых (место в сохранённом порядке прошлого раза забыто); убрать — вместе с её фильтром и сортировкой
    const addCol = k => {
      if (!pick || !catalog().has(k) || add.includes(k)) return Promise.resolve();
      add = add.concat(k);
      if (lay.order && lay.order.includes(k)) { lay.order = lay.order.filter(x => x !== k); if (!lay.order.length) delete lay.order; saveLay(); }
      const saved = savePick();
      draw(true);
      return saved;
    };
    const removeCol = k => {
      if (!add.includes(k)) return Promise.resolve();
      dropKeys([k]); add = add.filter(x => x !== k);
      const saved = savePick();
      draw(true);
      return saved;
    };
    const fixedW = () => !!lay.w && cols().some(c => lay.w[c.key]);
    const resetBtn = h('button', 'k-tbtn', '⟲ вид'); resetBtn.title = 'сбросить ширину и порядок колонок этой таблицы';
    resetBtn.onclick = () => { lay = {}; rawLay = undefined; K.viewStore.reset(vkey); draw(true); };
    const csvBtn = h('button', 'k-tbtn', '⤓ CSV');
    csvBtn.title = 'выгрузить в CSV (Excel): колонки — те, что на экране (скрытые не выгружаются), в текущем порядке, строки — после поиска, фильтров и сортировки; номер прогона и дата среза — в первой строке и в имени файла';
    csvBtn.onclick = () => K.download(csvName(), '\uFEFF' + csv(), 'text/csv;charset=utf-8');
    // «Колонки ▾»: список колонок с галочками, «Как было» — состав по умолчанию (все колонки таблицы)
    const resetCols = () => { hid = new Set(); dropKeys(add); add = []; const saved = K.colPrefs.reset(ckey); draw(true); return saved; };
    const colBtn = pick ? K.colMenu({ hidden: () => hid, toggle: setHidden, reset: resetCols,
      cols: () => pickCols().map(K.nfCol).map(c => ({ key: c.key, label: c.label, unit: K.colUnit(c), fixed: fixedCol(c), nf: c.nf }))
        .concat(add.map(k => K.nfCol(catalog().get(k))).map(c => ({ key: c.key, label: c.label, unit: K.colUnit(c), added: true, nf: c.nf }))),
      added: () => new Set(add), add: addCol, remove: removeCol,
      avail: () => [...catalog().values()].filter(c => !add.includes(c.key)).map(K.nfCol).map(c => ({ key: c.key, label: c.label, unit: K.colUnit(c) })) }) : null;
    colBtn ? ctl.append(colBtn, csvBtn, resetBtn) : ctl.append(csvBtn, resetBtn);
    const paintCtl = () => { resetBtn.style.display = fixedW() || (lay.order && lay.order.length) ? '' : 'none'; if (colBtn) colBtn.paint(); };
    const saveLay = () => { K.viewStore.set(vkey, lay); rawLay = lay; paintCtl(); };
    let noClickTill = 0;  // после перетаскивания щелчок по заголовку — не сортировка
    let shown = [];       // строки на экране: после поиска, фильтров и сортировки (их и выгружает CSV)
    let memo = new WeakMap(), win = null, curGroups = [];  // ячейки строк (HTML) — одни и те же при сортировке и фильтре; окно строк длинной таблицы
    // поколение данных, в котором посчитана память ячеек (K.dataGen), и области реестра K.d: цифры ячеек (живут с памятью) и
    // всё остальное, что рисует перерисовка (итоги, строки групп, подвал; живут до следующей перерисовки)
    let memoGen = K.dataGen(), sCells = K.dScope(), sDraw = K.dScope();
    el.__kd = { cells: sCells, draw: sDraw };
    const resetMemo = () => { memo = new WeakMap(); memoGen = K.dataGen(); K.dFree(sCells); };
    // видимые колонки в сохранённом порядке; новых в сохранённом порядке нет — они в конце, в исходном порядке
    const ordered = C => {
      const o = lay.order;
      if (!o || !o.length) return C;
      const ix = c => { const i = o.indexOf(c.key); return i < 0 ? 1e6 : i; };
      return C.map((c, i) => [c, i]).sort((a, b) => (ix(a[0]) - ix(b[0])) || (a[1] - b[1])).map(x => x[0]);
    };
    const cols = () => ordered(allCols().filter(c => !c.hidden && !hid.has(c.key) && (!c.visibleWhen || c.visibleWhen(shown))));
    // порядок всех колонок, и скрытых пользователем тоже: при переносе мышкой скрытые остаются на своих местах, вернувшаяся колонка встаёт туда же
    const fullOrder = () => ordered(allCols().filter(c => !c.hidden)).map(c => c.key);
    function setVisibleOrder(keys) {
      const vis = new Set(keys), nv = keys.slice();
      let i = 0;
      lay.order = fullOrder().map(x => vis.has(x) ? nv[i++] : x);
      saveLay(); draw(true);
    }
    const val = (c, r) => c.val ? c.val(r) : r[c.key];
    // колонка для сортировки строк и групп: значение и, если у колонки есть итог, слагаемое суммы группы
    const colOf = k => { const c = allCols().find(x => x.key === k); return c ? { val: r => val(c, r), sum: c.sum ? (typeof c.sum === 'function' ? c.sum : r => val(c, r)) : null, nullable: c.nullable, filter: c.filter, key: c.key } : null; };
    function sorted(rows) {
      if (!st.sort.length) return rows;
      return rows.slice().sort(K.rowCmp(st.sort, colOf));
    }
    // keep — перерисовка по действию в самой таблице (сортировка, фильтр, поиск, группы, ширина): данные те же, ячейки строк
    // берутся из памяти; по событию страницы (данные, формат чисел, redraw) ячейки считаются заново
    function draw(keep) {
      if (keep !== true || memoGen !== K.dataGen()) resetMemo();
      K.dFree(sDraw);
      const prev = K.dScopeSet(sDraw), hadWin = !!win, restore = hadWin ? K.scrollKeep(wrap) : null;
      try { drawBody(keep); } finally { K.dScopeSet(prev); }
      if (restore || win) { if (restore) restore(); if (win) win.paint(false); }
    }
    function drawBody(keep) {
      if (win) { win.destroy(); win = null; }
      let rows = opts.rowsFn ? opts.rowsFn() : opts.rows;
      if (st.q) rows = rows.filter(r => (r.searchText || JSON.stringify(r)).toLowerCase().includes(st.q));
      const base = rows;
      rows = sorted(K.applyFilters(rows, st.filters, colOf));
      shown = rows;
      const C = cols();
      const nf = Object.keys(st.filters).filter(k => st.filters[k]).length;
      if (fltChip) { fltChip.style.display = nf ? '' : 'none'; fltChip.innerHTML = '<span class="x">✕</span> фильтры: ' + nf; }
      const head = '<thead><tr>' + (opts.stripe ? '<th class="stripe"></th>' : '') + C.map(c => { const si = st.sort.findIndex(s => s[0] === c.key); return '<th class="sortable ' + (c.num ? 'n' : '') + '" data-k="' + c.key + '" title="' + esc(c.title || '') + '"' + (c.w && !fixedW() ? ' style="width:' + c.w + '"' : '') + '>' + (c.tip ? '<span class="k-hint">' + c.label + '</span>' : c.label) + (si >= 0 ? '<span class="si">' + (st.sort[si][1] > 0 ? '▲' : '▼') + (st.sort.length > 1 ? si + 1 : '') + '</span>' : '') + K.fltIcon(c, st.filters) + (K.colUnit(c) ? '<span class="k-thu">' + esc(K.colUnit(c)) + '</span>' : '') + '<span class="k-rsz" data-rsz="' + esc(c.key) + '" title="ширина: тянуть · двойной щелчок — по содержимому"></span></th>'; }).join('') + '</tr></thead>';
      // заданные ширины: фиксированная раскладка по colgroup, таблица — шириной суммы колонок
      const cg = fixedW() ? '<colgroup>' + (opts.stripe ? '<col style="width:4px">' : '') + C.map(c => '<col data-k="' + esc(c.key) + '" style="width:' + (lay.w[c.key] || 100) + 'px">').join('') + '</colgroup>' : '';
      const tw = fixedW() ? ' k-fixed" style="width:' + C.reduce((s, c) => s + (lay.w[c.key] || 100), opts.stripe ? 4 : 0) + 'px' : '';
      const cell0 = (c, r) => { const v = val(c, r); return '<td class="' + (c.num ? 'n ' : '') + (c.cls ? (typeof c.cls === 'function' ? c.cls(v, r) : c.cls) : '') + '"' + (c.style ? ' style="' + c.style(v, r) + '"' : '') + '>' + (c.fmt ? c.fmt(v, r) : esc(v)) + '</td>'; };
      const cell = (c, r) => {
        let m = memo.get(r); if (!m) memo.set(r, m = {});
        if (m[c.key] != null) return m[c.key];
        const prev = K.dScopeSet(sCells);  // цифры ячейки живут, пока жива память
        try { return (m[c.key] = cell0(c, r)); } finally { K.dScopeSet(prev); }
      };
      const sumCell = (c, list) => {
        if (!c.sum) return '<td></td>';
        const fn = typeof c.sum === 'function' ? c.sum : r => val(c, r);
        // ни одно слагаемое не посчитано (все null, #333, B1; nullable — #168) — итог и итог группы «—», а не 0;
        // посчитана часть — сумма посчитанных. Тот же расчёт сортирует группы (K.groupKeys, #347)
        const tot = K.groupTotal(list, fn, sumPresence(c.nullable, r => val(c, r)));
        if (tot == null) return '<td class="n"><span class="mut3" title="не посчитано">—</span></td>';
        const fm = c.sumFmt || c.fmt || (v => f.n(v));
        if (c.drill !== false && list.length && list[0].searchText) return '<td class="n">' + K.d({ title: (c.drillTitle || c.label.replace(/<[^>]+>/g, '')), unit: c.unit, fmt: v => fm(v, {}), rows: list.map(p => ({ p, v: typeof c.sum === 'function' ? fn(p) : fn(p) || 0 })) }, fm(tot, {})) + '</td>';
        return '<td class="n ' + (c.sumNeutral ? '" style="color:var(--fg)' : f.cls(tot)) + '">' + fm(tot, {}) + '</td>';
      };
      const items = [];
      const groups = curGroups = opts.groupBy || (st.grouped && opts.groupable) || [];
      const nCols = C.length + (opts.stripe ? 1 : 0);
      // подпись группы и «Итого» — в первой колонке без итога (колонку с итогом могли перенести на первое место, #102);
      // span группы — только по колонкам без итога; если итог есть у всех колонок, подпись — в первой
      const li = Math.max(0, C.findIndex(c => !c.sum));
      const spanAt = G => { let n = 1; while (n < (G.span || 1) && li + n < C.length && !C[li + n].sum) n++; return n; };
      function emit(list, level, path) {
        if (level >= groups.length) {
          list.forEach(r => {
            const cells = () => (opts.stripe ? ['<td class="stripe" style="background:' + opts.stripe(r) + '"></td>'] : []).concat(C.map(c => cell(c, r)));
            items.push({ k: 'row', cells, raw: () => (opts.stripe ? [null] : []).concat(C.map(c => val(c, r))), html: () => '<tr class="row ' + (opts.rowCls ? opts.rowCls(r) : '') + '" data-id="' + esc(r.id) + '">' + cells().join('') + '</tr>' });
          });
          return;
        }
        const G = groups[level], buckets = new Map();
        list.forEach(r => { const k = G.key(r); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(r); });
        // группы — обычные поля (R31): после щелчка по заголовку сортируются и они; сортировка страницы по умолчанию
        // (opts.sort) — только строки внутри групп; уровень с fixed (недели календаря) — всегда в своём порядке
        const keys = K.groupKeys([...buckets.keys()], k => buckets.get(k), st.groupSort && !G.fixed ? st.sort : [], colOf, G.order);
        keys.forEach(k => {
          const sub = buckets.get(k), p = path + '/' + k, col = st.collapsed[p] != null ? st.collapsed[p] : !!G.collapsed;
          // HTML строки группы считается один раз (итоги группы — по всем её строкам): окно, листаясь, берёт его из памяти
          let hc = null;
          items.push({ k: 'grp', reset: () => { hc = null; }, html: () => hc != null ? hc : (hc = '<tr class="grp l' + level + '" data-g="' + esc(p) + '">' + (opts.stripe ? '<td class="stripe" style="background:' + (G.color ? G.color(k, sub) : 'transparent') + '"></td>' : '') +
            C.map((c, i) => i === li ? '<td colspan="' + spanAt(G) + '" style="padding-left:' + (8 + level * 14) + 'px"><span class="tw">' + (col ? '▸' : '▾') + '</span>' + (G.label ? G.label(k, sub) : esc(k)) + ' <span class="mut3" style="font-weight:400">' + sub.length + '</span></td>' : (i > li && i < li + spanAt(G) ? '' : sumCell(c, sub))).join('') + '</tr>') });
          if (!col) emit(sub, level + 1, p);
        });
      }
      emit(rows, 0, '');
      const foot = opts.footer === false ? '' : '<tfoot><tr>' + (opts.stripe ? '<td></td>' : '') + C.map((c, i) => i === li ? '<td>Итого <span class="mut3" style="font-weight:400">' + (opts.footCount ? esc(opts.footCount(rows)) : rows.length) + '</span></td>' : sumCell(c, rows)).join('') + '</tr></tfoot>';
      // длинная таблица — окном строк (K.vwin); короткая — вся, как раньше
      let body;
      if (items.length > K.VWIN_MIN) { win = K.vwin(items, { cols: nCols, hkey: vkey, scope: sDraw, onStale: resetMemo }); body = win.html(); }
      else body = items.map(it => it.html()).join('');
      wrap.innerHTML = '<table class="k-tbl' + tw + '">' + cg + head + '<tbody>' + (body || '<tr><td colspan="' + nCols + '" class="k-empty">ничего не найдено</td></tr>') + '</tbody>' + foot + '</table>';
      if (win) win.attach(wrap.querySelector('table'));
      wrap.querySelectorAll('th .k-flt').forEach(ic => ic.onclick = e => {
        e.stopPropagation();
        const c = allCols().find(x => x.key === ic.dataset.flt);
        K.colFilter(ic, K.fltItems(K.applyFilters(base, st.filters, colOf, c.key), c), st.filters[c.key] || null, v => { st.filters[c.key] = v; draw(true); });
      });
      wrap.querySelectorAll('th.sortable').forEach(th => th.onclick = e => {
        if (Date.now() < noClickTill) return;
        const k = th.dataset.k, i = st.sort.findIndex(s => s[0] === k);
        if (e.shiftKey) { if (i >= 0) { if (st.sort[i][1] > 0) st.sort[i][1] = -1; else st.sort.splice(i, 1); } else st.sort.push([k, 1]); }
        else st.sort = i >= 0 && st.sort.length === 1 ? (st.sort[0][1] > 0 ? [[k, -1]] : []) : [[k, 1]];
        st.groupSort = true;
        draw(true);
      });
      bindLayout();
      paintCtl();
    }
    // щелчок по строке и по строке группы — один обработчик на таблицу: строки окна (K.vwin) приходят и уходят при прокрутке
    wrap.addEventListener('click', e => {
      const tr = e.target.closest && e.target.closest('tbody tr');
      if (!tr || e.target.closest('[data-dr]')) return;
      if (tr.classList.contains('grp')) { const p = tr.dataset.g; const G = curGroups[(p.match(/\//g) || []).length - 1]; const cur = st.collapsed[p] != null ? st.collapsed[p] : !!(G && G.collapsed); st.collapsed[p] = !cur; draw(true); }
      else if (tr.classList.contains('row')) { const id = tr.dataset.id; const r = shown.find(x => String(x.id) === id); if (opts.onRow) opts.onRow(r); else if (M.pos[id]) K.card(id); }
    });
    // ---------- раскладка мышкой (#102) ----------
    const heads = () => [...wrap.querySelectorAll('th[data-k]')];
    const tableW = () => cols().reduce((s, c) => s + (lay.w[c.key] || 100), opts.stripe ? 4 : 0);  // только видимые колонки
    // первый ресайз: ширины всех колонок — как сейчас на экране, дальше раскладка фиксированная
    function ensureW() { if (!fixedW()) { lay.w = {}; heads().forEach(th => { lay.w[th.dataset.k] = Math.round(th.getBoundingClientRect().width); }); } }
    function setW(k, w) {
      lay.w[k] = Math.min(2000, Math.max(32, Math.round(w)));  // пределы — как в K.viewLayout
      const col = wrap.querySelector('col[data-k="' + CSS.escape(k) + '"]'), t = wrap.querySelector('table');
      if (col) col.style.width = lay.w[k] + 'px';
      if (t) t.style.width = tableW() + 'px';
    }
    // ширина по содержимому: самая широкая ячейка колонки (заголовок, строки, итог) без обрезки
    function fitW(k) {
      const th = heads().find(x => x.dataset.k === k); if (!th) return;
      const i = th.cellIndex, cells = [th];
      // в таблице с окном — и мерные строки (tr.k-vm): в них самая широкая ячейка колонки по всей таблице, а не только по окну
      wrap.querySelectorAll('tbody tr.row, tbody tr.k-vm, tfoot tr').forEach((tr, n) => { if (n < 2000 && tr.cells[i]) cells.push(tr.cells[i]); });
      const rg = document.createRange();
      let w = 0;
      wrap.querySelectorAll('th .k-rsz').forEach(x => { x.style.display = 'none'; });  // ручка — во всю ячейку, не в счёт
      cells.forEach(c => { rg.selectNodeContents(c); const cs = getComputedStyle(c); w = Math.max(w, rg.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)); });
      ensureW(); lay.w[k] = Math.min(2000, Math.max(32, Math.ceil(w) + 4)); saveLay(); draw(true);
    }
    function drag(e, onMove, onUp) {
      const mv = ev => onMove(ev), up = ev => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); onUp(ev); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    }
    function bindLayout() {
      wrap.querySelectorAll('th .k-rsz').forEach(hd => {
        const k = hd.dataset.rsz;
        hd.onclick = e => e.stopPropagation();
        hd.ondblclick = e => { e.stopPropagation(); fitW(k); };
        hd.onmousedown = e => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation();
          if (!fixedW()) { ensureW(); draw(true); }
          const x0 = e.clientX, w0 = lay.w[k];
          document.body.classList.add('k-col-resizing');
          drag(e, ev => setW(k, w0 + ev.clientX - x0), ev => {
            document.body.classList.remove('k-col-resizing');
            if (ev.clientX !== x0) { noClickTill = Date.now() + 300; saveLay(); }
          });
        };
      });
      // перенос: заголовок тянут больше чем на 6px — колонка встаёт туда, где отпустили (синяя черта — место)
      heads().forEach(th => th.onmousedown = e => {
        if (e.button !== 0 || e.target.closest('.k-rsz, .k-flt')) return;
        const k = th.dataset.k, x0 = e.clientX, ths = heads();
        let ind = null, to = null;
        drag(e, ev => {
          if (!ind && Math.abs(ev.clientX - x0) < 6) return;
          ev.preventDefault();
          if (!ind) { ind = h('div', 'k-col-ind'); document.body.appendChild(ind); th.classList.add('k-drag'); document.body.classList.add('k-col-moving'); }
          to = ths.findIndex(t => { const r = t.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
          if (to < 0) to = ths.length;
          const r = ths[Math.min(to, ths.length - 1)].getBoundingClientRect(), wr = wrap.getBoundingClientRect();
          ind.style.left = ((to < ths.length ? r.left : r.right) - 1) + 'px';
          ind.style.top = wr.top + 'px'; ind.style.height = Math.min(wr.height, innerHeight - wr.top) + 'px';
        }, () => {
          if (!ind) return;
          ind.remove(); th.classList.remove('k-drag'); document.body.classList.remove('k-col-moving');
          noClickTill = Date.now() + 300;
          const keys = ths.map(t => t.dataset.k), from = keys.indexOf(k);
          let at = to > from ? to - 1 : to;
          if (to == null || at === from) return;
          keys.splice(from, 1); keys.splice(at, 0, k);
          setVisibleOrder(keys);
        });
      });
    }
    // ---------- CSV (#110) ----------
    // колонка с date: true — в CSV дата из ISO-значения ячейки, без подписей экрана (день недели и т. п., #161)
    function csv() {
      const C = cols().filter(c => K.htmlText(c.label)), q = K.csvLabel;  // без подписи — оформление (полоска доли)
      // «₽» в подписи — валюта отчёта: в разметке символ подменяет MutationObserver, в CSV — K.u (#105)
      const head = [].concat(...C.map(c => { const l = K.htmlText(c.label), u = K.colUnit(c); return [q(K.u(u ? l + ', ' + u : l))].concat((c.csvExtra || []).map(x => q(K.u(x)))); }));
      // числа — с обычным минусом при любой настройке формата отрицательных (#153); значения колонок csvExtra —
      // числом, если это число, иначе текстом (как дополнительные колонки ручных таблиц, K.tableCsv)
      const line = r => [].concat(...C.map(c => {
        const v = val(c, r), x = K.withNegFmt('minus', () => c.csvFmt ? c.csvFmt(v, r) : c.fmt ? c.fmt(v, r) : v);
        const parts = Array.isArray(x) ? x : [x], t = K.htmlText(parts[0]);
        return [c.date ? K.csvDateCell(v, t, c.num) : K.csvCell(t, c.num, v)].concat((c.csvExtra || []).map((_, j) => K.csvCell(K.htmlText(parts[j + 1] == null ? '' : parts[j + 1]), true)));
      })).join(',');
      return K.csvBuild(K.u(K.csvTitle(opts)), head, shown.map(line));
    }
    const csvName = () => K.csvFileName(el, opts);
    draw();
    if (restoreOuter) { restoreOuter(); if (win) win.paint(false); }
    const api = { redraw: draw, state: st, csv, csvName, setSort: s => { st.sort = s; draw(true); }, setFilter: (k, v) => { st.filters[k] = v; draw(true); }, setGrouped: g => { st.grouped = !!g; draw(true); }, el,
      viewKey: vkey, layout: () => JSON.parse(JSON.stringify(lay)), setLayout: v => { lay = K.viewLayout(v, colKeys()); saveLay(); draw(true); }, resetView: () => resetBtn.onclick(),
      colKey: ckey, hiddenCols: () => [...hid], addedCols: () => [...add], setHidden, addCol, removeCol, resetCols, setVisibleOrder, colMenu: colBtn };
    // таблицу рисуют заново на том же el: подписки прошлой — снять, иначе они копятся и перерисовывают устаревшую таблицу
    if (el.__kevOff) el.__kevOff();
    const evOff = [opts.autoFilter !== false && !opts.rows ? K.live(el, 'filter', draw)
      : K.live(el, 'numfmt', draw),  // формат отрицательных чисел (#153): таблица без перерисовки по фильтру
      K.live(el, 'colfmt', draw)];  // формат чисел колонки (TDM#789): знаки и единицы — во всех таблицах позиций сразу
    el.__kevOff = () => evOff.forEach(off => off());
    // ответ сервера с выбором колонок пришёл позже, чем страница нарисовала таблицу (TDM#763): таблицы рисуются заново, если он другой
    if (el.__kcpOff) el.__kcpOff();
    el.__kcpOff = pick ? K.live(el, 'colprefs', () => {
      const n = readHid(), na = readAdd();
      if (n.size === hid.size && [...n].every(k => hid.has(k)) && na.length === add.length && na.every((k, i) => k === add[i])) return;
      dropHidden(n); dropKeys(add.filter(k => !na.includes(k))); hid = n; add = na;
      lay = K.viewLayout(rawLay, colKeys());  // набор колонок стал другим: место и ширина новых — из хранилища, а не отброшены
      draw(true);
    }) : null;
    return api;
  };

  // ---------- ручные таблицы (#131) ----------
  // Таблицы, свёрстанные строкой HTML (матрицы, плитки, короткие списки), получают то же, что K.table: «⤓ CSV» и ширину
  // колонок мышкой (граница заголовка — тянуть, двойной щелчок — по содержимому) с запоминанием в K.viewStore по
  // viewKey, «⟲ вид» — сбросить. Порядок колонок переставляет только K.table: строки ручных таблиц собраны из HTML.
  // Таблица с data-vk="ключ" (и data-title="название в CSV") получает их сама, как только попадает в страницу
  // (наблюдатель ниже); явно — K.tableTools(таблица или её контейнер, {viewKey (уникальный, латиницей), title, fileName,
  // resize: false — без ширины}) или K.tableToolsAll(контейнер). CSV — из того, что на экране (свёрнутые строки не
  // попадают): числовые ячейки (класс n) — числами, data-date="YYYY-MM-DD" у ячейки — дата без подписей, data-v —
  // ISO-значение для века дат; строка с data-csv-skip (раскрытые подробности) и колонка без заголовка и без текста
  // (полоска, спарклайн) не выгружаются; colspan — пустыми ячейками, у заголовка с colspan подписи колонок можно дать
  // в data-csv="a|b|c". Таблица внутри ячейки другой таблицы — со своей строкой кнопок прямо под ней.
  // Строка кнопок — сразу после таблицы, в том же контейнере (сетка страницы не меняется, при перерисовке контейнера
  // уходит вместе с таблицей); в прокручиваемом контейнере закреплена внизу, а закреплённая строка «Итого» стоит над
  // ней (kit.css, table.k-tooled tfoot). Ширина колонки хранится по её ключу: data-k у заголовка, иначе текст
  // заголовка без единицы и символа валюты — сменился набор колонок (матрица по валютам, сводная) или валюта
  // отчёта — ширина остаётся у своей колонки.
  const rowsOf = sec => sec ? [...sec.rows] : [];
  const cellsOf = tr => {  // ячейки строки с учётом colspan: пропуски — null
    const out = [];
    [...tr.cells].forEach(c => { out.push(c); for (let i = 1; i < (c.colSpan || 1); i++) out.push(null); });
    return out;
  };
  // подпись колонки для CSV: единица второй строкой шапки (span.k-thu, #105) — через запятую, как у K.table;
  // значок фильтра (span.k-flt, «⏷») и метка сортировки (span.si, «▲1») — оформление, в CSV не идут (#258)
  const TH_DECOR = /<span class="(?:k-flt|si)\b[^"]*"[^>]*>[\s\S]*?<\/span>/g;
  K.thText = th => {
    const x = (th.innerHTML || '').replace(TH_DECOR, ''), m = /<span class="k-thu">([\s\S]*?)<\/span>/.exec(x);
    const l = K.htmlText(x.replace(/<span class="k-thu">[\s\S]*?<\/span>/g, '')), u = m ? K.htmlText(m[1]) : '';
    return u && !l.includes(',') ? l + ', ' + u : l;
  };
  // «(1.5)» → «-1.5» в элементе с меткой data-kneg (K.accMark, #222) или k-accn: скобка может стоять и во вложенном
  // теге («<span data-kneg><b>(1.5)</b> mm</span>»); скобки без метки (текст, Bid/Ask «98.399 (0.28)») — как есть
  const KNEG_OPEN = /<[a-z][a-z0-9]*\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\sdata-kneg\b|\sclass="[^"]*\bk-accn\b[^"]*")(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  K.accMarkedToMinus = html => {
    const s = String(html == null ? '' : html), tag = /^<[^>]*>/;
    let out = '', i = 0, m;
    KNEG_OPEN.lastIndex = 0;
    while ((m = KNEG_OPEN.exec(s))) {
      let j = m.index + m[0].length, t;
      while ((t = /^\s+/.exec(s.slice(j)) || /^<[a-z][^>]*>/i.exec(s.slice(j)))) j += t[0].length;  // пробелы и вложенные открывающие теги
      if (s[j] !== '(') continue;
      let k = j + 1;
      while (k < s.length && s[k] !== ')' && s[k] !== '(') k += s[k] === '<' && (t = tag.exec(s.slice(k))) ? t[0].length : 1;
      if (s[k] !== ')' || !/^\d[\d,]*(?:\.\d+)?/.test(K.htmlText(s.slice(j + 1, k)))) continue;
      out += s.slice(i, j) + '-' + s.slice(j + 1, k); i = k + 1; KNEG_OPEN.lastIndex = i;
    }
    return out + s.slice(i);
  };
  K.accToMinus = t => String(t).replace(/^\((\d[\d,]*(?:\.\d+)?[^()]*)\)$/, '-$1').replace(/\((\d[\d,]*(?:\.\d+)?%?)\)/g, '-$1');
  K.tableCsv = (table, opts) => {
    opts = opts || {};
    if (table.__vfull) table = table.__vfull();  // длинная таблица с окном строк (K.vwin): все строки — из полной копии
    const tx = c => c ? K.htmlText(c.innerHTML) : '';
    const hd = rowsOf(table.tHead), hr = hd.length ? hd[hd.length - 1] : null;
    // скрытая строка с data-csv-keep — на экране её нет, в CSV есть (позиции свёрнутой группы блоттера C03, #277)
    const skip = tr => (tr.classList && (tr.classList.contains('k-vs') || tr.classList.contains('k-vm'))) || (!(tr.dataset && tr.dataset.csvKeep) && (tr.hidden || (tr.style && tr.style.display === 'none'))) || (tr.dataset && tr.dataset.csvSkip) || (tr.cells.length === 1 && /(^|\s)k-empty(\s|$)/.test(tr.cells[0].className || ''));
    const body = [...table.tBodies].reduce((a, b) => a.concat(rowsOf(b)), []).concat(rowsOf(table.tFoot)).filter(tr => !skip(tr)).map(cellsOf);
    // подписи CSV у заголовка с data-csv="a|b": по одной на колонку экрана; лишние (больше, чем colspan) — колонки
    // CSV сразу за последней колонкой заголовка (#258: «Номинал, mm в вал.|Вал» — число и валюта по отдельности)
    let head = null;
    const extra = [];  // extra[i] — подписи колонок CSV, которые идут за колонкой экрана i
    if (hr) {
      head = [];
      [...hr.cells].forEach(c => {
        const span = c.colSpan || 1, parts = c.dataset && c.dataset.csv ? c.dataset.csv.split('|') : null;
        for (let i = 0; i < span; i++) head.push(parts ? parts[i] || '' : i ? '' : K.thText(c));
        if (parts && parts.length > span) extra[head.length - 1] = parts.slice(span);
      });
    }
    const n = Math.max(head ? head.length : 0, ...body.map(r => r.length), 0);
    const keep = [];
    for (let i = 0; i < n; i++) if ((head && head[i]) || extra[i] || body.some(r => tx(r[i]))) keep.push(i);
    // ячейка с data-csv="число|валюта" (K.csvv) — значения CSV вместо текста экрана («250mm RUB» → 250 и RUB, #258):
    // первое — в колонку ячейки (у числовой — числом, с data-date — датой), остальные — в дополнительные колонки
    // заголовка (число — числом, остальное — текстом). data-csv-n — первое значение числом и у нечисловой ячейки
    // (спарклайн «Цена 30д» на C03 → изменение цены за 30 дней, #277)
    const cellVals = (c, x) => {
      const d = (c && c.dataset) || {};
      if (d.csv == null) return [one(c)].concat(Array(x).fill(''));
      const parts = String(d.csv).split('|'), num = /(^|\s)n(\s|$)/.test(c.className || '') || d.csvN != null;
      return [d.date ? K.csvDateCell(d.date, parts[0], num) : K.csvCell(parts[0], num, d.v)].concat(Array.from({ length: x }, (_, j) => K.csvCell(parts[j + 1] || '', true)));
    };
    const one = c => {
      if (!c) return '';
      const num = /(^|\s)n(\s|$)/.test(c.className || ''), d = c.dataset || {};
      // таблица нарисована в текущем формате отрицательных (#153), перерисовать её в другом формате нельзя (это HTML
      // страницы): в режиме «(1)» число в скобках в числовой ячейке — отрицательное, как его пишет режим «−1»:
      // «(1.50 bn)» → «-1.50 bn», «94.58 (0.12%)» → «94.58 -0.12%», «(1,500.00)mm RUB» → «-1,500.00mm RUB»,
      // «(2,010)+5бп» → «-2,010+5бп», «124(1)бп» → «124-1бп» (сдвиг кривой под цифрой); CSV одинаков в обоих режимах
      // В текстовой ячейке скобки — минус только там, где их поставил формат отрицательных: в элементе с меткой
      // data-kneg (её ставит K.accMarkAll независимо от цвета, #222); «98.399 (0.28)», «(2029)», «(3 поз.)» — как есть
      const t = K.negFmt !== 'acc' ? tx(c) : num ? K.accToMinus(tx(c)) : K.htmlText(K.accMarkedToMinus(c.innerHTML));
      return d.date ? K.csvDateCell(d.date, t, num) : K.csvCell(t, num, d.v);
    };
    const cols = i => [head[i] || ''].concat(extra[i] || []);
    return K.csvBuild(K.u(K.csvTitle(opts)), head ? [].concat(...keep.map(cols)).map(l => K.csvLabel(K.u(l))) : null,
      body.map(r => [].concat(...keep.map(i => cellVals(r[i], extra[i] ? extra[i].length : 0))).join(',')));
  };
  // атрибут data-csv ячейки ручной таблицы (K.tableCsv, #258): fn() — значение или массив значений CSV; считается в
  // формате «−1» с обычным минусом, так что CSV не зависит от формата отрицательных на экране. Значения соединяются
  // через «|», поэтому «|» внутри значения разорвёт его на две колонки. Первое значение — колонка самой ячейки
  // (data-date ячейки по-прежнему делает его датой), следующие — дополнительные колонки, которые объявляет заголовок
  // (data-csv="a|b" у th: подписей больше, чем colspan). Значений больше, чем колонок у заголовка, — лишние
  // отбрасываются; меньше — пустые ячейки
  K.csvv = fn => ' data-csv="' + esc([].concat(K.withNegFmt('minus', fn)).join('|').replace(/−/g, '-')) + '"';
  K.tableTools = (t, opts) => {
    const table = t && (t.tagName === 'TABLE' ? t : t.querySelector('table'));
    if (!table) return null;
    if (table.__kt) return table.__kt;  // повторный вызов без перерисовки — та же строка кнопок и те же ручки
    const vkey = 'table:' + opts.viewKey;
    const bar = h('div', 'k-tbl-ctlbar k-tbl-ctlbar-m'), ctl = h('span', 'k-tbl-ctl'); bar.dataset.vk = vkey; bar.appendChild(ctl);
    const csv = () => K.tableCsv(table, opts), csvName = () => K.csvFileName(table, opts);
    const csvBtn = h('button', 'k-tbtn', '⤓ CSV');
    csvBtn.title = 'выгрузить в CSV (Excel): таблица как на экране; номер прогона и дата среза — в первой строке и в имени файла';
    csvBtn.onclick = e => { e.stopPropagation(); K.download(csvName(), '﻿' + csv(), 'text/csv;charset=utf-8'); };
    const resetBtn = h('button', 'k-tbtn', '⟲ вид'); resetBtn.title = 'сбросить ширину колонок этой таблицы';
    ctl.append(csvBtn, resetBtn);
    table.after(bar);
    table.classList.add('k-tooled');
    const hd = rowsOf(table.tHead), hr = hd.length ? hd[hd.length - 1] : null;
    const ths = hr ? [...hr.cells] : [];
    // ширина — по колонкам строки заголовка; заголовок в несколько строк или с colspan (матрица с группами) — без ширины
    const canW = opts.resize !== false && ths.length > 0 && hd.length === 1 && ths.every(th => (th.colSpan || 1) === 1);
    const keys = K.colKeys(ths);
    let lay = canW ? K.viewLayout(K.viewStore.get(vkey), keys) : {};
    const paint = () => { resetBtn.style.display = lay.w ? '' : 'none'; };
    const apply = () => {
      const old = table.querySelector('colgroup.k-cg'); if (old) old.remove();
      if (!lay.w) { table.classList.remove('k-fixed'); table.style.width = ''; paint(); return; }
      const cg = h('colgroup', 'k-cg');
      keys.forEach(k => { const c = document.createElement('col'); c.style.width = (lay.w[k] || 100) + 'px'; cg.appendChild(c); });
      table.insertBefore(cg, table.firstChild);
      table.classList.add('k-fixed'); table.style.width = keys.reduce((s, k) => s + (lay.w[k] || 100), 0) + 'px';
      paint();
    };
    const save = () => { K.viewStore.set(vkey, lay); paint(); };
    const reset = () => { lay = {}; K.viewStore.reset(vkey); apply(); };
    resetBtn.onclick = e => { e.stopPropagation(); reset(); };
    const api = table.__kt = { csv, csvName, viewKey: vkey, el: table, bar, layout: () => JSON.parse(JSON.stringify(lay)), resetView: reset,
      setLayout: v => { lay = canW ? K.viewLayout(v, keys) : {}; save(); apply(); } };
    if (!canW) { paint(); return api; }
    table.classList.add('k-rszable');
    let noClickTill = 0;  // после перетаскивания щелчок — не сортировка и не переход
    table.addEventListener('click', e => { if (Date.now() < noClickTill) { e.stopPropagation(); e.preventDefault(); } }, true);
    const ensureW = () => { if (!lay.w) { lay.w = {}; ths.forEach((th, i) => { lay.w[keys[i]] = Math.max(32, Math.round(th.getBoundingClientRect().width)); }); apply(); } };
    const setW = (k, w) => { lay.w[k] = Math.min(2000, Math.max(32, Math.round(w))); apply(); };  // пределы — как в K.viewLayout
    ths.forEach((th, i) => {
      const k = keys[i], hdl = h('span', 'k-rsz'); hdl.title = 'ширина: тянуть · двойной щелчок — по содержимому';
      th.appendChild(hdl);
      hdl.onclick = e => e.stopPropagation();
      hdl.ondblclick = e => {
        e.stopPropagation();
        const rg = document.createRange(), cells = [th];
        [...table.rows].forEach(tr => { const c = cellsOf(tr)[i]; if (c && c !== th && (c.colSpan || 1) === 1) cells.push(c); });
        let w = 0;
        hdl.style.display = 'none';  // ручка — во всю ячейку, не в счёт
        cells.slice(0, 2000).forEach(c => { rg.selectNodeContents(c); const cs = getComputedStyle(c); w = Math.max(w, rg.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)); });
        hdl.style.display = '';
        ensureW(); setW(k, Math.ceil(w) + 4); save();
      };
      hdl.onmousedown = e => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        ensureW();
        const x0 = e.clientX, w0 = lay.w[k];
        document.body.classList.add('k-col-resizing');
        const mv = ev => setW(k, w0 + ev.clientX - x0), up = ev => {
          document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
          document.body.classList.remove('k-col-resizing');
          if (ev.clientX !== x0) noClickTill = Date.now() + 300;
          save();
        };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      };
    });
    apply();
    return api;
  };
  // все ручные таблицы в контейнере, размеченные data-vk="ключ" (и data-title="название в CSV") — после отрисовки
  K.tableToolsAll = root => [...root.querySelectorAll('table[data-vk]')].map(t => K.tableTools(t, { viewKey: t.dataset.vk, title: t.dataset.title }));
  // ключи колонок для ширины: data-k, иначе текст заголовка (повтор — с номером), пустой заголовок — по месту
  const SYM_RE = new RegExp('[' + Object.values(K.SYM).join('').replace(/[$]/g, '\\$') + ']', 'g');
  K.colKeys = ths => {
    const seen = {};
    return ths.map((th, i) => {
      if (th.dataset && th.dataset.k) return th.dataset.k;
      // без единицы второй строки и с «¤» вместо символа валюты: ширина не зависит от валюты отчёта (#105)
      const t = K.htmlText(th.innerHTML.replace(/<span class="k-thu">[\s\S]*?<\/span>/g, '')).replace(SYM_RE, '¤');
      if (!t) return 'c' + i;
      seen[t] = (seen[t] || 0) + 1;
      return 'h:' + t + (seen[t] > 1 ? '#' + seen[t] : '');
    });
  };
  // таблица с data-vk получает кнопки, как только попадает в страницу — даже если отрисовка забыла K.tableToolsAll;
  // таблицу убрали из страницы (смена режима: таблица → график), а строка кнопок осталась — строка уходит с ней
  const tablesIn = (node, sel) => !node || node.nodeType !== 1 ? [] : node.tagName === 'TABLE' ? [node] : node.querySelectorAll ? [...node.querySelectorAll(sel)] : [];
  K.tableToolsAuto = node => tablesIn(node, 'table[data-vk]').forEach(t => { if (!t.__kt && t.dataset && t.dataset.vk) K.tableTools(t, { viewKey: t.dataset.vk, title: t.dataset.title }); });
  K.tableToolsGone = node => tablesIn(node, 'table.k-tooled').forEach(t => { const b = t.__kt && t.__kt.bar; if (b && !t.isConnected && b.isConnected) b.remove(); });
  try {
    new MutationObserver(ms => ms.forEach(m => { m.removedNodes.forEach(K.tableToolsGone); m.addedNodes.forEach(K.tableToolsAuto); }))
      .observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) { }

  // ---------- свопы и РЕПО, оценённые ядром (#201): панель C02 ----------
  // строки панели берутся из extra.swaps / extra.repos (p.ratesCore в lib/real.js); фиксинги прогона — M.indexFixings,
  // M.derivParallel() — параллельный отчёт /api/v1/runs/{id}/derivatives (ядро и отчёт по позициям, допуск, причины;
  // state 'unavailable' — сервер не ответил, 'not_computed' — прогон до блока).
  // Суммы ядра и отчёта — в рублях прогона, на экране — в валюте отчёта (как все суммы страниц); риск — p.dv01ByCurve.
  // Итоги PV — только по строкам с обеими оценками (ядро − отчёт = разница); строки «по отчёту» (ядро не оценило:
  // CCS, открытое РЕПО…) — отдельной подписью, в итоги PV и DV01 панели не входят. Перенос фиксинга в пределах
  // объявленного (неопубликованный последний день RUONIA — штатно каждое утро) — тихая метка «фикс. перенесён», не
  // «предварительно»; «предварительно» — прочие допущения (quality assumed). Разница — нейтральным цветом (это не PnL),
  // выше допуска — warn.
  // K.ratesCoreModel(list) — строки панели; K.ratesCorePanel(el) — фиксинги, итоги, таблица позиций и сделок (K.table).
  K.RC_IDX = { RUONIA: 'RUONIA', KEY_RATE: 'КС', RUSFAR: 'RUSFAR', RUSFARCNY: 'RUSFAR CNY', SOFR: 'SOFR', ESTR: '€STR' };
  const RC_PROD = { irs: 'IRS', ois: 'OIS', repo: 'РЕПО', ccs: 'CCS' };
  K.RC_SIDE = { payer: 'плачу фикс', receiver: 'получаю фикс', repo: 'РЕПО (привлечение)', reverse_repo: 'обратное РЕПО (размещение)' };
  // CCS, у которого плавают обе ноги (foreignIndex, нет фикса): сторона — по валютной ноге; при рублёвом фиксе side по фиксу
  K.rcSide = (side, t) => t && t.product === 'ccs' && t.foreignIndex && t.fixedRate == null && (side === 'payer' || side === 'receiver')
    ? (side === 'payer' ? 'плачу валютную ногу' : 'получаю валютную ногу') : (K.RC_SIDE[side] || side);
  // причины, по которым ядро не оценило строку (backend valuation/derivatives.py NotValued; core_<код> — отказ ядра)
  const RC_REASON = { ccs_unsupported: 'CCS ядром пока не оценивается',
    ccs_foreign_floating_unsupported: 'CCS с плавающей валютной ногой: индекс валютной ноги не поддерживается (оцениваются юани на RUSFAR CNY, доллары на SOFR, евро на €STR)',
    index_unmapped: 'индекс плавающей ноги не сопоставлен с кодом хаба в настройках адаптера (Настройки, экран «Индексы ставок»)',
    ccs_index_averaging_unsupported: 'CCS: ставка плавающей ноги (валютной или RUSFAR) — средняя арифметическая, ядро компаундирует: не оценивается',
    key_rate_curve_too_short: 'CCS на ключевой ставке длиннее кривой ключевой ставки (около 10 лет): не оценивается',
    no_foreign_projection_curve: 'CCS с плавающей валютной ногой: нет кривой прогноза индекса за дату (юани: OIS RUSFAR CNY; доллары и евро: кривая UST / ECB AAA в срезе хаба)',
    ccs_ccy_unsupported: 'CCS не «рубли против валюты»: ядром не оценивается', basis_swap_unsupported: 'базисный своп (две плавающие ноги) ядром пока не оценивается',
    repo_open: 'открытое РЕПО: нет даты окончания (её задаёт владелец)', no_fixings: 'нет фиксингов индекса в прогоне', pv_not_finite: 'ядро дало нечисловую оценку',
    repo_index_unsupported: 'индекс РЕПО не поддерживается', no_key_rate_curve: 'нет кривой КС в прогоне', no_rub_curve: 'нет кривой RUONIA OIS в прогоне',
    swap_dates_mismatch: 'даты начала или окончания ног свопа не совпадают', swap_notional_mismatch: 'номиналы ног свопа не совпадают',
    terms_mixed: 'у строки сделки разных видов', terms_ambiguous: 'условия одной сделки подходят нескольким строкам отчёта (один deal_id): ядро не оценивает ни одну', not_valued: 'ядро не вернуло оценку',
    swap_frequency_unsupported: 'частота выплат не поддерживается', day_count_unsupported: 'база начисления не поддерживается', swap_index_unsupported: 'индекс не поддерживается (IRS: RUONIA и ключевая ставка; рублёвая нога CCS: RUONIA, ключевая ставка, RUSFAR или фикс)',
    swap_ccy_unsupported: 'валюта свопа не RUB', repo_ccy_unsupported: 'валюта РЕПО не RUB', terms_incomplete: 'условия сделки неполные', terms_invalid: 'условия сделки не приняты ядром', settled: 'сделка исполнена',
    no_foreign_curve: 'нет кривой валюты сделки в прогоне', no_fx_spot: 'нет спот-курса валюты в прогоне', no_fx_calendar: 'нет календаря валюты в статике хаба',
    ndf_unsupported: 'NDF с расчётом в валюте не из пары сделки ядром не оценивается', future_terms_incomplete: 'у фьючерса в срезе хаба нет базовой валюты, цены, лота или даты исполнения',
    core_missing_market_data: 'ядру не хватило рыночных данных (кривой, курса или фиксинга за начало периода)', core_undeclared_fixing_gap: 'пропуск в истории фиксингов внутри периода сделки' };
  K.rcReason = c => !c ? '' : RC_REASON[c] || (/^core_/.test(c) ? 'ядро отклонило: ' + c.slice(5) : c);
  const rcProd = s => s ? String(s).split('+').map(x => RC_PROD[x] || x).join(' + ') : '—';
  const RK = () => (M.toRepr && M.toRepr.RUB) || 1;
  const rcMoney = v => v == null || !isFinite(v) ? '<span class="mut3">—</span>' : f.mn(v * RK(), 2);
  const rcDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? f.date(s) : s;
  // допущение «фиксинг ещё не опубликован, перенесён последний» (backend _rates_valuation) — по-русски; null — другое
  const CARRY_RE = /^(\S+) not yet published for ([^:]+): the latest fixing of (\S+) carried(?: \(declared, at most (\d+) business days?\))?/;
  K.rcCarryText = a => {
    const m = CARRY_RE.exec(String(a || ''));
    return m ? 'фиксинг ' + (K.RC_IDX[m[1]] || m[1]) + ' за ' + m[2].split(', ').map(rcDate).join(', ') + ' ещё не опубликован: перенесён последний (' + rcDate(m[3]) + ')' +
      (m[4] ? ', объявлено, не больше ' + m[4] + ' раб. дн.' : '') : null;
  };
  K.rcAssumptionText = a => K.rcCarryText(a) || String(a);
  // метка строки: 'prov' — условия предварительные (допущения кроме переноса фиксинга), 'carry' — только перенос, null — нет
  K.rcFlag = c => !c || !c.provisional ? null : (c.assumptions || []).length && c.assumptions.every(a => CARRY_RE.test(a)) ? 'carry' : 'prov';
  K.rcProv = (flag, a) => {
    if (!flag) return '';
    const list = (a || []).map(K.rcAssumptionText);
    return flag === 'carry'
      ? '<span class="k-tag k-carry" title="' + esc('Фиксинг перенесён штатно (объявленный неопубликованный день), остальные условия — из сделки.' + (list.length ? '\n• ' + list.join('\n• ') : '')) + '">фикс. перенесён</span>'
      : '<span class="k-tag k-prov" title="' + esc('Условия предварительные (оценка ядра с допущениями): цифры не окончательные.' + (list.length ? '\n• ' + list.join('\n• ') : '')) + '">предварительно</span>';
  };
  const FLAG_TEXT = { prov: 'предварительно', carry: 'фикс. перенесён' };
  K.rcFixingsHtml = () => {
    const F = Object.values(M.indexFixings || {});
    if (!F.length) return '<div class="k-rcfix"><span class="mut">Фиксинги индексов: свопы и РЕПО прогона историю фиксингов не читали (нет начавшихся свопов и плавающих РЕПО).</span></div>';
    return F.map(x => {
      const nm = K.RC_IDX[x.id] || x.id, un = x.unpublished || [], ms = x.missing || [];
      const over = un.length && (x.maxUnpublished == null || un.length > x.maxUnpublished);  // сверх объявленного — предупреждение
      return '<div class="k-rcfix ' + (ms.length ? 'bad' : over ? 'warn' : '') + '"><b>' + esc(nm) + '</b>: последний фиксинг ' + f.date(x.latest) + ' — <b>' + f.pct(x.latestRate, 2) + '</b>' +
        (x.knownAt ? ' <span class="mut3">(на срез ' + esc(String(x.knownAt).slice(0, 16).replace('T', ' ')) + ' UTC)</span>' : '') +
        (un.length ? '<br>' + (over ? '<span class="w">⚠ ' : '<span class="mut">') + 'не опубликован за ' + un.map(f.date).join(', ') + ': перенесён фиксинг ' + f.date(x.latest) +
          (over ? ' — больше, чем объявлено' + (x.maxUnpublished != null ? ' (' + x.maxUnpublished + ' раб. дн.)' : '') : ' (штатно: объявлено, не больше ' + x.maxUnpublished + ' раб. дн.)') + '</span>' : '') +
        (ms.length ? '<br><span class="b">⚠ пропуски в истории: ' + ms.map(f.date).join(', ') + ' — своп или РЕПО, который читает эти дни, ядро не оценивает (остаётся по отчёту)</span>' : '') +
        (!un.length && !ms.length ? ' <span class="mut3">· пропусков нет</span>' : '') + '</div>';
    }).join('');
  };
  // строка отчёта без позиции в прогоне: фильтр шапки — по её книге (K.scope.rowIn: юрлицо, деск, книга, «без портфеля»); валюты строки не знаем —
  // при фильтре валюты показываем только рублёвые продукты (IRS, OIS, РЕПО)
  const phantomOk = r => K.rowIn({ book: r.book, ccy: /ccs/.test(r.product || '') ? null : 'RUB' });
  K.ratesCoreModel = list => {
    const L = list || K.list();
    const par = M.derivParallel ? M.derivParallel() : null, parBy = {}, prow = (par && par.rows) || [];
    prow.forEach(r => { if (r.positionId != null) parBy[r.positionId] = r; });
    const core = L.filter(p => p.ratesCore), ids = new Set(L.map(p => p.id));
    const rateProd = r => /(^|\+)(irs|ois|repo|ccs)(\+|$)/.test(r.product || '');
    const byReport = prow.filter(r => r.used === 'imported' && rateProd(r) && (M.pos[r.positionId] ? ids.has(r.positionId) : phantomOk(r)));
    const rows = core.map(p => {
      const c = p.ratesCore, pr = parBy[p.id] || {}, sides = [...new Set(c.trades.map(t => K.rcSide(t.side, t)).filter(Boolean))];
      const diff = c.pv != null && c.reportedPv != null ? (c.pvDiff != null ? c.pvDiff : c.pv - c.reportedPv) : null;
      return { id: p.id, name: p.name, book: p.book, product: c.product || c.trades.map(t => t.product).join('+'), side: sides.join(', ') || '—',
        maturity: p.maturity, pv: c.pv, rep: c.reportedPv, diff, over: pr.over == null ? null : pr.over, ruo: p.dv01ByCurve['RUB RUONIA'] || 0, key: p.dv01ByCurve['RUB KEY'] || 0,
        flag: K.rcFlag(c), assumptions: c.assumptions || [], src: 'ядро', reason: null };
    }).concat(byReport.map(r => { const p = M.pos[r.positionId];
      return { id: r.positionId, name: p ? p.name : r.positionId, book: r.book, product: r.product, side: '—', maturity: p ? p.maturity : null, pv: null, rep: r.imported, diff: null,
        over: null, ruo: p ? p.dv01ByCurve['RUB RUONIA'] || 0 : 0, key: p ? p.dv01ByCurve['RUB KEY'] || 0 : 0, flag: null, assumptions: [], src: 'по отчёту', reason: r.reason }; }));
    rows.forEach(r => { r.marks = [r.over ? 'выше допуска' : null, FLAG_TEXT[r.flag] || null].filter(Boolean).join(', '); });
    const trades = core.flatMap(p => p.ratesCore.trades.map(t => Object.assign({ id: p.id, pos: p.name, flag: K.rcFlag(p.ratesCore), assumptions: p.ratesCore.assumptions || [] }, t)));
    trades.forEach(t => { t.marks = FLAG_TEXT[t.flag] || ''; });
    const both = rows.filter(r => r.diff != null), coreRows = rows.filter(r => r.src === 'ядро'), rep = rows.filter(r => r.src !== 'ядро');
    const S = (list, k) => list.reduce((s, r) => s + (r[k] || 0), 0);
    const totals = { pv: S(both, 'pv'), rep: S(both, 'rep'), diff: S(both, 'diff'), nBoth: both.length, nOver: rows.filter(r => r.over).length,
      nCoreOnly: coreRows.length - both.length, nRep: rep.length, repPv: S(rep, 'rep'), repRuo: S(rep, 'ruo'), repKey: S(rep, 'key'),
      ruo: S(coreRows, 'ruo'), key: S(coreRows, 'key'), nProv: rows.filter(r => r.flag === 'prov').length, nCarry: rows.filter(r => r.flag === 'carry').length };
    return { core, byReport, rows, trades, totals, par, tolerance: (par && par.tolerance) || null };
  };
  // состояние параллельного отчёта словами; '' — посчитан
  const parNote = par => !par ? 'параллельный отчёт ядро / отчёт для прогона не запрашивался: допуска и строк «по отчёту» нет'
    : par.state === 'loading' ? 'параллельный отчёт ядро / отчёт загружается: допуска и строк «по отчёту» пока нет'
    : par.state === 'unavailable' && par.gone ? 'параллельный отчёт ядро / отчёт недоступен: ' + M.RUN_GONE + '; допуска и строк «по отчёту» нет'
    : par.state === 'unavailable' ? 'параллельный отчёт ядро / отчёт недоступен' + (par.status ? ' (HTTP ' + par.status + ')' : '') + ': допуска и строк «по отчёту» нет'
      : par.state === 'not_computed' ? 'параллельный отчёт ядро / отчёт для этого прогона не посчитан (прогон до него): допуска и строк «по отчёту» нет' : '';
  K.ratesCorePanel = (el, list) => {
    const R = K.ratesCoreModel(list), { core, rows, trades, totals: T } = R, tol = R.tolerance, pn = parNote(R.par);
    // параллельный отчёт приходит отдельным запросом (TDM#629): панель рисуется сразу, по ответу — заново
    // (один ответ — одна перерисовка: повторные вызовы, пока он не пришёл, ждут тот же запрос; список — последний из вызовов)
    el._rcList = list;
    if (R.par && R.par.state === 'loading' && M.loadDeriv && !el._rcWait) {
      el._rcWait = true;
      // отклонённый запрос флаг тоже сбрасывает (следующий вызов панели спросит снова), но панель не перерисовывает: иначе она
      // снова увидела бы 'loading' и спрашивала бы без конца
      M.loadDeriv().then(() => { el._rcWait = false; if (el.isConnected) K.ratesCorePanel(el, el._rcList); }, () => { el._rcWait = false; });
    }
    el.innerHTML = '';
    if (!rows.length) {
      K.noData(el, 'в прогоне нет свопов и РЕПО, оценённых ядром (extra.swaps / extra.repos): прогон до оценки свопов ядром или в нём нет условий сделок');
      if (Object.keys(M.indexFixings || {}).length) el.innerHTML = K.rcFixingsHtml() + el.innerHTML;
      return R;
    }
    const held = core;  // риск плиток — только оценённые ядром (строки «по отчёту» — подписью)
    const marks = [T.nProv ? '<span style="color:var(--warn)">предварительно ' + T.nProv + '</span>' : '', T.nCarry ? 'фикс. перенесён ' + T.nCarry : ''].filter(Boolean).join(' · ');
    const repRisk = v => v ? '<br><span class="mut3">без строк по отчёту; в них ещё ' + f.dv(v) + '</span>' : '';
    const top = h('div');
    top.innerHTML = K.rcFixingsHtml() + (pn ? '<div class="k-rcfix warn"><span class="w">⚠ ' + esc(pn) + '</span></div>' : '') + '<div class="k-rcstrip">' +
      K.kpi('Позиций', String(rows.length), 'ядром ' + core.length + (T.nRep ? ' · по отчёту ' + T.nRep : '') + (marks ? '<br>' + marks : '')) +
      K.kpi('Ядро − отчёт', rcMoney(T.diff) + K.kpiUnit('mm ₽'),
        'по ' + T.nBoth + ' поз. с обеими оценками: ядро ' + rcMoney(T.pv) + ' · отчёт ' + rcMoney(T.rep) + ' mm ₽' +
        (T.nOver ? '<br><span style="color:var(--warn)">выше допуска ' + T.nOver + '</span>' : '') +
        (T.nCoreOnly ? '<br>только ядро (отчёта нет): ' + T.nCoreOnly + ' поз.' : '') +
        (T.nRep ? '<br>ещё по отчёту: ' + T.nRep + ' поз., ' + rcMoney(T.repPv) + ' mm ₽' : '') +
        (tol ? '<br>допуск: max(' + f.n(tol.abs_rub * RK(), 0) + ' ₽, ' + f.n(tol.rel * 100, 0) + '% |отчёта|)' + (tol.provisional ? ', предварительный' : '') : ''),
        null, 'Сумма разниц по позициям, где есть и оценка ядра, и PV отчёта; это расхождение оценок, не PnL') +
      K.kpi('DV01 RUONIA', K.d({ title: 'Свопы и РЕПО (ядро) · DV01 RUONIA', unit: 'тыс ₽/бп', list: held, val: p => p.dv01ByCurve['RUB RUONIA'] }, null, '') + K.kpiUnit('тыс ₽/бп'), 'кривая «RUB RUONIA»' + repRisk(T.repRuo)) +
      K.kpi('DV01 КС', K.d({ title: 'Свопы и РЕПО (ядро) · DV01 КС', unit: 'тыс ₽/бп', list: held, val: p => p.dv01ByCurve['RUB KEY'] }, null, '') + K.kpiUnit('тыс ₽/бп'), 'кривая «RUB KEY»' + repRisk(T.repKey)) + '</div>';
    const pos = h('div'), note = h('div', 'k-note', 'Итого: «Ядро», «Отчёт» и «Ядро − отчёт» — по строкам с обеими оценками; DV01 — по строкам, оценённым ядром; строки «по отчёту» в итоги не входят.');
    const sub = h('div', 'k-rcsub', 'Сделки: условия и оценка ядром'), trd = h('div');
    el.append(top, pos, note, sub, trd);
    const bothOnly = k => r => r.pv != null && r.rep != null ? r[k] || 0 : 0;
    const coreOnly = k => r => r.src === 'ядро' ? r[k] || 0 : 0;
    const mcol = (key, label, title, sum) => ({ key, label, num: true, unit: 'mm ₽', sum: sum || true, title, fmt: v => rcMoney(v), cls: v => f.cls(v) });
    const dvcol = (key, label, title) => ({ key, label, num: true, unit: 'тыс ₽/бп', sum: coreOnly(key), title, fmt: v => f.dv(v), cls: v => f.cls(v) });
    // разница — нейтральным цветом и в режиме «(1)» (K.accMark красит скобки по знаку): явный цвет ячейки
    const diffStyle = (v, r) => r && r.over ? 'color:var(--warn);font-weight:600' : 'color:var(--fg)';
    const posCount = rs => { const nb = rs.filter(r => r.diff != null).length, nc = rs.filter(r => r.src === 'ядро').length;
      return nb === rs.length && nc === rs.length ? String(rs.length) : nb === nc ? nb + ' из ' + rs.length : 'PV ' + nb + ', DV01 ' + nc + ' из ' + rs.length; };
    K.table(pos, { viewKey: 'c02-rates-core', title: 'Свопы и РЕПО: оценка ядром и из отчёта', search: false, rows, footCount: posCount,
      columns: [
        { key: 'name', label: 'Позиция', fmt: (v, r) => esc(v) + (r && r.flag ? K.rcProv(r.flag, r.assumptions) : ''), csvFmt: v => esc(v) },
        { key: 'book', label: 'Книга' },
        { key: 'product', label: 'Продукт', fmt: v => esc(rcProd(v)) },
        { key: 'side', label: 'Сторона' },
        { key: 'maturity', label: 'Погашение', date: true, fmt: v => f.date(v) },
        mcol('pv', 'Ядро', 'PV ядра из условий сделки, mm ₽ (в валюте отчёта); итог — по строкам с обеими оценками', bothOnly('pv')),
        mcol('rep', 'Отчёт', 'PV из отчёта (mv_rub строки, иначе сумма pv_rub сделок), mm ₽; итог — по строкам с обеими оценками', bothOnly('rep')),
        { key: 'diff', label: 'Ядро − отчёт', num: true, unit: 'mm ₽', sum: true, sumNeutral: true, title: 'Разница PV ядра и отчёта (расхождение оценок, не PnL); ⚠ — выше допуска параллельного отчёта',
          style: diffStyle, fmt: (v, r) => rcMoney(v) + (r && r.over ? ' <span title="выше допуска">⚠</span>' : ''), csvFmt: v => rcMoney(v) },
        dvcol('ruo', 'DV01 RUONIA', 'Риск по кривой «RUB RUONIA», тыс ₽/бп; итог — по строкам, оценённым ядром'),
        dvcol('key', 'DV01 КС', K.curveTip('RUB KEY')),
        { key: 'src', label: 'Оценка', fmt: (v, r) => r && r.reason ? '<span class="mut" title="' + esc(r.reason) + '">по отчёту: ' + esc(K.rcReason(r.reason)) + '</span>' : esc(v || '') },
        { key: 'marks', label: 'Отметки', title: 'выше допуска; предварительно (условия с допущениями); фикс. перенесён (объявленный неопубликованный день)', fmt: v => v ? '<span class="mut">' + esc(v) + '</span>' : '' },
      ] });
    const trdCount = rs => { const nb = rs.filter(r => r.pv != null && r.reportedPv != null).length; return nb === rs.length ? String(nb) : nb + ' из ' + rs.length; };
    K.table(trd, { viewKey: 'c02-rates-trades', title: 'Свопы и РЕПО: сделки', search: false, rows: trades, footCount: trdCount,
      columns: [
        { key: 'tradeId', label: 'Сделка', fmt: (v, r) => esc(v || '—') + (r && r.flag ? K.rcProv(r.flag, r.assumptions) : ''), csvFmt: v => esc(v || '—') },
        { key: 'pos', label: 'Позиция' },
        { key: 'product', label: 'Продукт', fmt: v => esc(rcProd(v)) },
        { key: 'index', label: 'Индекс', fmt: v => esc(v ? K.RC_IDX[v] || v : 'фикс') },
        { key: 'side', label: 'Сторона', fmt: (v, r) => esc(K.rcSide(v, r) || '—') },
        { key: 'notional', label: 'Номинал', num: true, unit: 'mm ₽', title: 'Номинал свопа; у РЕПО — денежная сумма первой части, mm ₽', fmt: v => rcMoney(v) },
        { key: 'fixedRate', label: 'Фикс', num: true, unit: '%', fmt: v => f.pct(v, 2) },
        { key: 'spreadBp', label: 'Спред', num: true, unit: 'б.п.', fmt: v => f.bp(v) },
        { key: 'parRate', label: 'Par', num: true, unit: '%', title: 'Par-ставка свопа по ядру, %', fmt: v => f.pct(v, 2) },
        { key: 'start', label: 'Начало', date: true, fmt: v => f.date(v) },
        { key: 'end', label: 'Окончание', date: true, fmt: v => f.date(v) },
        mcol('pv', 'Ядро', 'PV сделки по ядру, mm ₽; итог — по сделкам с обеими оценками', r => r.pv != null && r.reportedPv != null ? r.pv : 0),
        { key: 'reportedPv', label: 'Отчёт', num: true, unit: 'mm ₽', sum: r => r.pv != null && r.reportedPv != null ? r.reportedPv : 0, title: 'PV сделки из отчёта (pv_rub условий сделки), mm ₽; итог — по сделкам с обеими оценками', fmt: v => rcMoney(v), cls: v => f.cls(v) },
        { key: 'diff', label: 'Ядро − отчёт', num: true, unit: 'mm ₽', sum: true, sumNeutral: true, title: 'Разница PV ядра и отчёта по сделке, mm ₽ (расхождение оценок, не PnL)', fmt: v => rcMoney(v), style: () => 'color:var(--fg)' },
        { key: 'marks', label: 'Отметки', fmt: v => v ? '<span class="mut">' + esc(v) + '</span>' : '' },
      ] });
    return R;
  };

  // стандартные колонки позиций (концепты берут нужные по ключу)
  // Число каждой настраиваемой колонки (TDM#789, K.nfNum): делитель, знаков по умолчанию и то, что идёт к единице. Ключ — ключ колонки
  // в K.posCols: по нему формат хранится у пользователя. Цены, доходности, спреды и сроки — только знаки (нет per); суммы — ещё и
  // единицы (per). Колонки без описания (даты, текст, оформление) настройки не имеют
  // подсказка риск-колонки с единицей в первой фразе («…, тыс ₽/бп: …»): единица — та, что выбрал пользователь (K.nfCol: titleFn)
  K.tipUnit = (tip, u) => tip.replace('тыс ₽/бп', u);
  const NFD = K.NF, KDF = K.repr === 'RUB' ? 2 : 3;  // знаков у прогнозного кэрри (C17): в валюте отчёта, отличной от рубля, на один больше
  Object.assign(NFD, {
    notional: { scale: 1e6, d: 2, per: 'в вал.' },
    mv: { scale: 1e6, d: 0, per: '₽', base: 'MV' },
    tradeDay: { scale: 1e6, d: 2, sign: true, per: 'в вал.' },
    posDelta: { scale: 1e6, d: 2, sign: true, per: 'в вал.' },
    price: { scale: 1, d: 3 },
    priceChg: { scale: 1, d: 2, sign: true },
    ytm: { scale: 1, d: 2, suf: '%' },
    spread: { scale: 1, d: 0 }, zkbd: { scale: 1, d: 0 }, zdisc: { scale: 1, d: 0 }, gspread: { scale: 1, d: 0 },
    dur: { scale: 1, d: 2 },
    dv01: { scale: 1e3, d: KD, per: '₽/бп' }, cs01: { scale: 1e3, d: KD, per: '₽/бп' }, basis01: { scale: 1e3, d: KD, per: '₽/бп' }, ofzSpr01: { scale: 1e3, d: KD, per: '₽/бп' },
    carry: { scale: 1e3, d: KD, per: '₽' }, funding: { scale: 1e3, d: KD, per: '₽' }, pnl: { scale: 1e3, d: KD, per: '₽' },
    pnlMtd: { scale: 1e6, d: 1, per: '₽' },
    // колонки своих экранов, которых нет в K.posCols (TDM#789): у каждой свой формат, у совпадающих по смыслу — ключ каталога выше
    //   fwdCarry / fwdFunding / fwdNet — прогнозное кэрри, фондирование и нетто до горизонта (C17), mm ₽;
    //   carryDv — «Кэрри/DV01», б.п. (C17); mktSpread — медиана G-спреда рынка и rvDiff — «разница» с ней, со знаком (C09);
    //   unexplShare — доля необъяснённого «прочего» в итоге позиции, % (C10): число — доля, на экране — в процентах (делитель 0.01)
    fwdCarry: { scale: 1e6, d: KDF, per: '₽' }, fwdFunding: { scale: 1e6, d: KDF, per: '₽' }, fwdNet: { scale: 1e6, d: KDF, per: '₽' },
    carryDv: { scale: 1, d: 0 },
    mktSpread: { scale: 1, d: 0 }, rvDiff: { scale: 1, d: 0, sign: true },
    unexplShare: { scale: 0.01, d: 0, suf: '%' },
  });
  Object.keys(NFD).forEach(id => { NFD[id].id = id; });
  K.priceChg = p => p.price == null || p.prevPrice == null ? null : p.price - p.prevPrice;
  K.priceChgText = v => v == null ? '—' : K.nfNum('priceChg', v) + ' п.п.';
  const priceDash = tip => '<span class="mut3"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>—</span>';
  const stalePriceLabel = date => date ? 'от ' + f.date(date).slice(0, 5) : K.tradeMarkOrigin('stale');
  K.priceCell = (v, origin, date) => {
    if (v == null) return priceDash();
    const source = K.tradeMarkOrigin(origin, date);
    const label = { stale: stalePriceLabel(date), model: source, par: 'номинал', report: source }[origin];
    const value = K.nfNum('price', v);
    return source ? '<span title="' + esc(source) + '">' + (label ? '<span class="mut">' + value + '</span> <small class="mut3">' + esc(label) + '</small>' : value) + '</span>' : value;
  };
  const pricePairSource = (origin, quoted, on) => {
    const source = K.tradeMarkOrigin(origin) || 'источник не указан';
    if (origin === 'stale') return source + (quoted ? ' от ' + f.date(quoted) : ' (дата котировки неизвестна)');
    return source + (on ? ' ' + f.date(on) : '');
  };
  const pricePairValue = (v, origin, quoted, showSource) => {
    const label = origin === 'stale' ? (showSource && quoted ? 'устаревшая ' : '') + stalePriceLabel(quoted)
      : showSource && origin === 'model' ? K.tradeMarkOrigin(origin) : '';
    return v == null ? '—' : K.nfNum('price', v) + (label ? ' (' + label + ')' : '');
  };
  K.pricePair = (p, dates) => {
    if (p.price == null && (!dates || p.prevPrice == null)) return { text: '—', tip: '' };
    const change = K.priceChg(p);
    if (change == null && !dates) {
      if (!M.prevRun) return { text: '—', tip: 'Нет прогона за D−1' + (M.prevDate ? ' (' + f.date(M.prevDate) + ')' : '') };
      const trade = p.tradeToday, avg = trade && trade.buy && trade.buy.avg;
      if ((p.newToPrev || (trade && trade.new)) && avg != null) {
        return { text: 'новая · покупка ' + K.nfNum('price', avg), tip: 'Позиция открыта в D. Средняя цена покупок за день, % ном.' };
      }
      const tip = p.newToPrev ? 'Позиции не было в прогоне за D−1' : 'В прогоне за D−1 нет цены позиции';
      return { text: '—', tip };
    }
    const delta = change == null ? '' : ' (' + K.withNegFmt('minus', () => K.priceChgText(change)) + ')';
    const from = dates ? dates.from : M.prevDate, to = dates ? dates.to : M.asOf;
    return {
      text: pricePairValue(p.prevPrice, p.prevPriceOrigin, p.prevPriceDate, dates) + ' → ' +
        pricePairValue(p.price, p.priceOrigin, p.priceDate, dates) + delta,
      tip: (p.prevPrice == null ? 'нет цены на начало' : pricePairSource(p.prevPriceOrigin, p.prevPriceDate, from)) +
        ' → ' + (p.price == null ? 'нет цены на конец' : pricePairSource(p.priceOrigin, p.priceDate, to)),
    };
  };
  K.pricePairHtml = p => {
    const { text, tip } = K.pricePair(p);
    return text === '—' ? priceDash(tip) : '<span title="' + esc(tip) + '">' + esc(text) + '</span>';
  };
  const priceCsv = (id, v) => v == null ? '' : K.nfNum(id, v, true);
  K.offerKindText = k => ({ put: 'пут', call: 'колл' })[k] || k || '';
  // «Сделки за день» позиции (TDM#752): чистое изменение номинала за день по сделкам прогона, со знаком (куплено минус
  // продано), в валюте бумаги; те же сделки и то же нетто, что в блоке карточки (p.tradeToday.net, K.dayTradesBlock). Нет
  // сделок — null и пустая ячейка. Номинал не известен (позиция продана в ноль: у бумаги нет номинала) — нетто в штуках.
  // Подсказка: сколько куплено, продано и сколько сделок. Прогон без разбивки по сторонам (до TDM#726) — только p.tradeToday.qty
  K.tradeNet = p => {
    const t = p && p.tradeToday;
    if (!t) return null;
    const sides = !!(t.buy || t.sell), known = [t.buy, t.sell].some(x => x && x.counted);
    const nb0 = t.net ? t.net.bonds : sides ? (t.buy ? t.buy.bonds : 0) - (t.sell ? t.sell.bonds : 0) : null;
    const bonds = nb0 == null || (sides && !known) ? null : Math.abs(nb0) < 1e-6 ? 0 : nb0;
    const face = sides ? (known && t.net ? t.net.face : null) : t.qty == null ? null : t.qty;
    const total = sides ? (t.buy ? t.buy.n : 0) + (t.sell ? t.sell.n : 0) : t.n || 0, ccy = p.ccy || '';
    const part = x => !x ? 'нет' : (x.counted ? f.n(x.bonds, 0) + ' шт.' + (x.face == null ? '' : ' (' + f.money(x.face) + ' ' + ccy + ')') : 'без количества');
    const tip = sides ? 'Куплено: ' + part(t.buy) + '; продано: ' + part(t.sell) + '. Сделок: ' + total + '. Нетто за день: номинал, куплено минус продано'
      : 'Изменение позиции за день' + (total ? '; сделок: ' + total : '');
    return { face, bonds, total, tip };
  };
  const dayUnit = u => (u ? u.replace(/ в вал\.$/, '').replace(/^в вал\.$/, '') : '');  // «mm в вал.» → «mm» для подсказки
  K.tradeDayCol = () => ({ label: 'Сделки за день', num: true, nf: NFD.tradeDay,
    title: 'Изменение номинала позиции за день по сделкам: куплено минус продано, mm в валюте бумаги. Подробности — в подсказке ячейки и в блоке сделок карточки («Сделки за <дата>»)',
    titleFn: u => 'Изменение номинала позиции за день по сделкам: куплено минус продано, ' + (dayUnit(u) ? dayUnit(u) + ' ' : '') + 'в валюте бумаги. Подробности — в подсказке ячейки и в блоке сделок карточки («Сделки за <дата>»)',
    val: r => { const n = K.tradeNet(r); return n ? n.face : null; },
    // куплено (нетто > 0) — зелёным, продано (< 0) — красным, как DV01 и PnL (f.cls); нет номинала (продано в ноль) — цвет по штукам
    fmt: (v, r) => {
      const n = K.tradeNet(r);
      if (!n) return '';
      const body = v != null ? K.nfNum('tradeDay', v) + '<span class="mut3">' + (K.nfWord('tradeDay') ? K.nfWord('tradeDay') + ' ' : '') + esc(r.ccy || '') + '</span>' : n.bonds != null ? '<span class="mut3">' + f.s(n.bonds, 0) + ' шт.</span>' : '<span class="mut3">—</span>';
      return '<span class="' + f.cls(v != null ? v : n.bonds) + '" title="' + esc(n.tip) + '">' + body + '</span>';
    },
    csvFmt: (v, r) => v != null && K.tradeNet(r) ? K.nfNum('tradeDay', v, true) : '' });   // числовой столбец: нет номинала (продано в ноль) — пусто, штуки только на экране и в подсказке
  // «Изм. к вчера» (TDM#775): номинал позиции в текущем прогоне минус номинал той же позиции в прогоне предыдущей даты (ключ —
  // номер позиции, как у остальных сумм прогонов: сервер, api/concepts.extras: prevNotional, newToPrev), mm в валюте бумаги. В
  // отличие от «Сделок за день» это итог всего, что изменило номинал (сделки, амортизация, индексация линкера, погашение).
  // Позиции нет в прошлом прогоне — новая: весь номинал. Прошлого прогона нет (M.prevRun пуст) — null; номинала нет в одном из прогонов (не оценена) — face null с подсказкой
  K.prevDelta = p => {
    const run = M.prevRun;
    if (!run || !p) return null;
    const d = run.date ? f.date(run.date) : 'прошлой даты';
    if (p.newToPrev) return { face: p.notional, isNew: true, tip: 'Новая позиция: в прогоне за ' + d + ' её не было, изменение — весь номинал' };
    if (p.prevNotional == null) return { face: null, isNew: false, tip: p.notValued ? 'Сегодня позиция не оценена: номинала нет, изменение не известно'
      : p.prevNoFact ? 'В прогоне за ' + d + ' позиция была, но не оценена: номинала нет, изменение не известно' : 'В прогоне за ' + d + ' у позиции нет номинала: изменение не известно' };
    const face = Math.abs(p.notional - p.prevNotional) < 0.01 ? 0 : p.notional - p.prevNotional, ccy = p.ccy || '';
    return { face, isNew: false, tip: 'В прогоне за ' + d + ' номинал был ' + f.mn(p.prevNotional, 2) + ' mm ' + ccy + ', сейчас ' + f.mn(p.notional, 2) +
      '. Изменение — и сделки, и то, что меняет номинал само (амортизация, индексация линкера)' };
  };
  // нет прогона прошлой даты: с датой закрытия, которого нет (prev_date прогона, M.prevDate), если она известна странице; досчёт —
  // на странице настроек, карточка «История прогонов» (prototypes/settings.html)
  K.noPrevRunTip = () => 'нет прогона ' + (M.prevDate && /^\d{4}-\d{2}-\d{2}/.test(M.prevDate) ? 'за ' + f.date(M.prevDate) : 'прошлой даты') + ' (досчитать: Настройки → «Автообновление» → карточка «История прогонов» → «Считать прошлые даты»)';
  const prevTip = w => 'Номинал позиции в текущем прогоне минус её номинал в прогоне предыдущей даты, ' + (w ? w + ' ' : '') + 'в валюте бумаги: сделки, амортизация, индексация. Новая позиция — весь номинал (пометка «новая»). Закрытые с прошлой даты позиции в таблице не видны (на C03 они — в строке над таблицей). Нет прогона прошлой даты — прочерк с подсказкой';
  K.prevDeltaCol = () => ({ label: 'Изм. к вчера', num: true, nf: NFD.posDelta, title: prevTip('mm'), titleFn: u => prevTip(dayUnit(u)),
    val: r => { const n = K.prevDelta(r); return n ? n.face : null; },
    fmt: (v, r) => {
      const n = K.prevDelta(r);
      if (!n) return '<span class="mut3" title="' + esc(K.noPrevRunTip()) + '">—</span>';
      if (n.face == null) return '<span class="mut3" title="' + esc(n.tip) + '">—</span>';
      if (!n.face && !n.isNew) return '<span class="mut3" title="' + esc(n.tip) + '">·</span>';
      return '<span class="' + f.cls(n.face) + '" title="' + esc(n.tip) + '">' + K.nfNum('posDelta', n.face) + '<span class="mut3">' + (K.nfWord('posDelta') ? K.nfWord('posDelta') + ' ' : '') + esc(r.ccy || '') + '</span>' +
        (n.isNew ? ' <span class="k-tag" title="' + esc(n.tip) + '">новая</span>' : '') + '</span>';
    },
    csvFmt: v => v != null ? K.nfNum('posDelta', v, true) : '' });   // числовой столбец: «новая» и единицы — только на экране
  // закрытые с прошлой даты позиции (M.prevRun.closed: были в том прогоне, в этом их нет) под фильтром шапки: строка с числом и
  // номиналами по валютам, подсказка — список. Пусто, когда таких нет или прогона прошлой даты нет
  K.prevClosedLine = () => {
    const run = M.prevRun;
    if (!run || typeof run.date !== 'string' || run.date.length < 10) return '';
    const L = (run.closed || []).filter(c => K.rowIn({ book: c.book, ccy: c.ccy, portfolio: c.portfolio || '—' }));
    if (!L.length) return '';
    const by = {}; L.forEach(c => { by[c.ccy || '—'] = (by[c.ccy || '—'] || 0) + (c.notional || 0); });
    const d = f.date(run.date), dm = run.date.slice(8, 10) + '.' + run.date.slice(5, 7), cc = Object.keys(by).sort((a, b) => ((M.ccyOrder[a] ?? 99) - (M.ccyOrder[b] ?? 99)) || a.localeCompare(b));
    const tip = 'Были в прогоне за ' + d + ', в этом прогоне их нет (закрыты, погашены, убраны из книги): ' + L.slice(0, 12).map(c => {
      const source = K.aliasTip(c);
      return c.name + (source ? ' (' + source + ')' : '') + ' — ' + f.mn(c.notional, 2) + ' mm ' + (c.ccy || '') + (c.book ? ' (' + c.book + ')' : '');
    }).join('; ') +
      (L.length > 12 ? '; ещё ' + (L.length - 12) : '') + '. Под фильтром шапки';
    return '<span class="k-dtl" title="' + esc(tip) + '">Закрыто с ' + esc(dm) + ': <b>' + f.n(L.length, 0) + '</b> поз. <span class="mut3">· ' + cc.map(c => f.mns(-by[c], 1) + ' mm ' + esc(c)).join(' · ') + '</span></span>';
  };
  K.posCols = {
    // валюта и эмитент — обычные столбцы (R37): сортировка и фильтр по значениям, как у остальных
    issuer: { key: 'issuerName', label: 'Эмитент', filter: true, title: 'эмитент (у деривативов — контрагент)', fmt: (v, r) => '<b style="color:' + K.issuerColor(r.issuer) + '">●</b> ' + esc(v) },
    name: { key: 'name', label: 'Бумага', noHide: true, fmt: (v, r) => K.nameCell(r, v) + (r.tradedToday ? ' ' + K.tradesTag(r) : '') + K.offReportTag(r) + K.curveProxyTag(r) },
    isin: { key: 'isin', label: 'ISIN', fmt: v => '<span class="mono mut">' + esc(v || '—') + '</span>' },
    nameShort: { key: 'nameShort', label: 'Имя', val: r => K.shownName(r), title: 'своё короткое имя → своё полное → биржевое короткое → биржевое полное', fmt: (v, r) => K.shownNameCell(r, v) },
    short: { key: 'shortName', label: 'Кор. имя', title: 'короткое имя бумаги: своё (карточка, ✎) или биржевое (MOEX SHORTNAME); если своё — биржевое в подсказке', fmt: (v, r) => K.shortCell(r, v) },
    ccy: { key: 'ccy', label: 'Вал', fmt: (v, r) => K.ccyTag(r.ccy, r.ccyReported), val: r => M.ccyOrder[r.ccy] ?? 99, filter: r => r.ccy, fltOrder: (a, b) => ((M.ccyOrder[a] ?? 99) - (M.ccyOrder[b] ?? 99)) || a.localeCompare(b) },
    kind: { key: 'kind', label: 'Тип', filter: r => M.kindLabel[r.kind] || r.kind, fmt: (v, r) => '<span class="tagc" style="border-color:' + K.kindColor[v] + '55">' + esc(M.kindShort[v]) + '</span>' },
    book: { key: 'book', label: 'Книга', filter: true, fmt: v => '<span class="mut">' + esc(v) + '</span>' },
    coupon: { key: 'couponFmt', label: 'Купон', fmt: v => '<span class="mono">' + esc(v || '—') + '</span>' },
    // даты события нет (#342) — «—», без вида события
    event: { key: 'event', label: 'Событие', val: r => r.event.date, fmt: (v, r) => r.event.date ? '<span class="mut3">' + ({ put: 'пут', call: 'колл', mat: 'погаш' }[r.event.kind]) + '</span> ' + f.date(r.event.date) : '<span class="mut3">—</span>' },
    maturity: { key: 'maturity', label: 'Погашение', fmt: v => f.date(v) },
    // дата оферты — колонкой-датой (в CSV — дата Excel), вид оферты — своей колонкой (#183)
    offer: { key: 'offer', label: 'Оферта', date: true, fmt: v => v ? f.date(v) : '<span class="mut3">—</span>' },
    offerKind: { key: 'offerKind', label: 'Вид оферты', filter: r => K.offerKindText(r.offerKind) || '—', val: r => r.offer ? r.offerKind : null, fmt: v => v ? esc(K.offerKindText(v)) : '<span class="mut3">—</span>' },
    tenor: { key: 'tenor', label: 'Срок', num: true, fmt: v => f.yrs(v), title: 'до оферты, если есть, иначе до погашения' },
    // в CSV — число в mm валюты бумаги («Номинал, mm в вал.», как в легенде единиц и на C11), валюта — в колонке «Вал» (#258)
    notional: { key: 'notional', label: 'Номинал', num: true, unit: 'mm в вал.', nf: NFD.notional, fmt: (v, r) => K.nfNum('notional', v) + '<span class="mut3">' + (K.nfWord('notional') ? K.nfWord('notional') + ' ' : '') + r.ccy + '</span>', csvFmt: v => K.nfNum('notional', v, true), title: 'в валюте бумаги' },
    mv: { key: 'mv', label: 'MV, mm ₽', num: true, nf: NFD.mv, fmt: K.nfFn('mv'), sum: true, unit: 'mm ₽' },
    tradeDay: Object.assign({ key: 'tradeDay', unit: 'mm в вал.' }, K.tradeDayCol()),
    posDelta: Object.assign({ key: 'posDelta', unit: 'mm в вал.' }, K.prevDeltaCol()),
    price: { key: 'price', label: 'Цена', num: true, unit: '% ном.', nf: NFD.price, val: p => p.price,
      csvHead: 'Цена, % ном.', csvFmt: v => priceCsv('price', v), fmt: (v, p) => K.priceCell(v, p.priceOrigin, p.priceDate) },
    pricePrev: { key: 'pricePrev', label: 'Цена D−1', num: true, unit: '% ном.', nf: NFD.price, val: p => p.prevPrice,
      csvHead: 'Цена D−1, % ном.', csvFmt: v => priceCsv('price', v), fmt: (v, p) => v == null ? priceDash(K.pricePair(p).tip) : K.priceCell(v, p.prevPriceOrigin, p.prevPriceDate) },
    priceChg: { key: 'priceChg', label: 'Δ цены', num: true, unit: 'п.п.', nf: NFD.priceChg, val: K.priceChg,
      csvHead: 'Δ цены, п.п.', csvFmt: v => priceCsv('priceChg', v), fmt: (v, p) => {
        const { text, tip } = K.pricePair(p);
        return v == null ? priceDash(tip) : '<span class="' + f.cls(v) + '" title="' + esc(text + ' · ' + tip) + '">' + K.nfNum('priceChg', v) + '</span>';
      } },
    ytm: { key: 'ytm', label: 'Дох.', num: true, nf: NFD.ytm, fmt: K.nfFn('ytm') },
    // в CSV — число, кривая спреда (к КБД / к RUONIA) или DM — своей колонкой «Вид спреда» за ним (#276, TDM#762)
    spread: { key: 'zspread', label: 'Спред', num: true, unit: 'б.п.', nf: NFD.spread, fmt: (v, r) => v == null ? '<span class="mut3">—</span>' : K.nfNum('spread', v) + ' <span class="mut3">' + (r.spreadLabel || '') + '</span>', title: K.tips.zspread, tip: true,
      csvExtra: ['Вид спреда'], csvFmt: (v, r) => v == null ? ['', ''] : [K.nfNum('spread', v), r.spreadLabel || ''] },
    // Z-спреды фикс-бумаг к КБД и к RUONIA OIS (TDM#762): у каждой по своей колонке, к какой бы кривой она ни дисконтировалась;
    // у флоатера один Z — прежний (купоны по прогнозу, R32), он к кривой дисконтирования: в день на КБД он в «Z к КБД», иначе в «Z к RUONIA»
    zkbd: { key: 'zkbd', label: 'Z к КБД', num: true, unit: 'б.п.', nf: NFD.zkbd, val: r => r.zKbd, fmt: v => v == null ? '<span class="mut3">—</span>' : K.nfNum('zkbd', v), title: K.zkbdTip, tip: true },
    zdisc: { key: 'zdisc', label: 'Z к RUONIA', num: true, unit: 'б.п.', nf: NFD.zdisc, val: r => r.zRuonia, fmt: v => v == null ? '<span class="mut3">—</span>' : K.nfNum('zdisc', v), title: K.zdiscTip, tip: true },
    gspread: { key: 'gspread', label: 'G-спред', num: true, unit: 'б.п.', nf: NFD.gspread, fmt: K.nfFn('gspread') },
    dur: { key: 'mdur', label: 'Дюр.', num: true, unit: 'лет', nf: NFD.dur, fmt: K.nfFn('dur') },
    dv01: { key: 'dv01', label: 'DV01', num: true, nf: NFD.dv01, fmt: K.nfFn('dv01'), cls: v => f.cls(v), sum: true, unit: 'тыс ₽/бп', title: K.tips.dv01, titleFn: u => K.tipUnit(K.tips.dv01, u), tip: true },
    cs01: { key: 'cs01', label: 'CS01', num: true, nf: NFD.cs01, fmt: K.nfFn('cs01'), cls: v => f.cls(v), sum: true, unit: 'тыс ₽/бп', title: K.tips.cs01, titleFn: u => K.tipUnit(K.tips.cs01, u), tip: true },
    basis01: { key: 'basis01', label: 'Базис01', num: true, nf: NFD.basis01, fmt: v => v ? K.nfNum('basis01', v) : '<span class="mut3">·</span>', sum: true, unit: 'тыс ₽/бп', title: K.tips.basis01, titleFn: u => K.tipUnit(K.tips.basis01, u), tip: true },
    ofzSpr01: { key: 'ofzSpr01', label: 'Спред к КБД01', num: true, nf: NFD.ofzSpr01, fmt: v => v ? K.nfNum('ofzSpr01', v) : '<span class="mut3">·</span>', sum: true, unit: 'тыс ₽/бп', title: K.tips.ofzSpr01, titleFn: u => K.tipUnit(K.tips.ofzSpr01, u), tip: true },
    carry: { key: 'carryDay', label: 'Кэрри/д', num: true, nf: NFD.carry, fmt: K.nfFn('carry'), cls: v => f.cls(v), sum: true, unit: 'тыс ₽', title: 'тыс ₽ в день. ' + K.tips.carry, titleFn: u => u + ' в день. ' + K.tips.carry, tip: true },
    funding: { key: 'fundingDay', label: 'Фондир./д', num: true, nullable: true, nf: NFD.funding, fmt: v => v == null ? '<span class="mut3">—</span>' : K.nfNum('funding', v), cls: v => f.cls(v), sum: true, unit: 'тыс ₽', title: 'Фондирование, тыс ₽ в день. ' + K.tips.funding, titleFn: u => 'Фондирование, ' + u + ' в день. ' + K.tips.funding, tip: true },
    pnl: { key: 'pnl', label: 'PnL дня', num: true, nf: NFD.pnl, val: r => r.pnl.total, fmt: K.nfFn('pnl'), cls: v => f.cls(v), sum: r => r.pnl.total, unit: 'тыс ₽' },
    pnlMtd: { key: 'pnlMtd', label: 'PnL MTD', title: 'Только позиции текущего прогона. Позиции, закрытые раньше в периоде, есть в итоге MTD / YTD шапки и в «PnL за период» (C19), в таблицу не входят.', num: true, nf: NFD.pnlMtd, fmt: K.nfFn('pnlMtd'), cls: v => f.cls(v), sum: true, unit: 'mm ₽' },
    rating: { key: 'rating', label: 'Рейтинг', filter: true, fmt: v => '<span class="mut">' + esc(v) + '</span>' },
    sector: { key: 'sector', label: 'Сектор', filter: true, fmt: v => '<span class="mut">' + esc(v) + '</span>' },
  };
  // posTable: таблица на K.cols — таблица позиций, у неё по умолчанию кнопка «Колонки ▾» (скрыть и вернуть колонки, TDM#763)
  K.cols = keys => { const a = keys.map(k => typeof k === 'string' ? Object.assign({}, K.posCols[k]) : k); a.posTable = true; return a; };
  // порядок эмитентов в группах: Минфин первым, деривативы последними, остальные по алфавиту
  K.issuerOrder = (a, b) => { const r = x => x === 'Минфин' ? 0 : x === 'Деривативы' || x === 'Денежный рынок и фондирование' ? 2 : 1; return (r(a) - r(b)) || a.localeCompare(b, 'ru'); };
  // группировка «валюта → эмитент» — по желанию (opts.groupable таблиц, R37): по умолчанию таблицы позиций плоские,
  // валюта и эмитент в них — обычные столбцы
  K.defaultGroups = [
    { key: r => r.ccy, label: k => K.ccyTag(k) + ' ' + K.ccyName(k), order: (a, b) => M.ccyOrder[a] - M.ccyOrder[b], color: k => K.ccyColor(k), span: 1 },
    { key: r => M.deal(r) ? M.dealName(r) : r.issuerName, label: (k, rows) => esc(k) + (M.deal(rows[0]) ? ' <span class="mut3" style="font-weight:400">(по контрагентам)</span>' : ''), order: K.issuerOrder, color: (k, rows) => K.issuerColor(rows[0].issuer) },
  ];

  // ---------- FX-дельта, риск по кривым, ноги FX-сделки (карточки C01–C13) ----------
  // валюты ОВП под фильтром: валюты деска, кроме рубля, и любая валюта FX-дельты позиций (вторая валюта кросса)
  K.fxCcys = L => [...new Set(M.ccys.filter(c => c !== 'RUB').concat((L || K.list()).flatMap(p => Object.keys(INSTR.fxBy(p)).filter(c => c !== 'RUB' && INSTR.fxIn(p, c)))))];
  // FX-дельта позиции по валютам (fx_delta {ccy}): «−55.0 mm USD · +391.6 mm CNY»
  K.fxDeltaHtml = p => {
    const e = Object.entries(INSTR.fxBy(p)).filter(([, v]) => v).sort((a, b) => ((M.ccyOrder[a[0]] ?? 99) - (M.ccyOrder[b[0]] ?? 99)));
    return e.length ? e.map(([c, v]) => '<span class="' + f.cls(v) + '">' + f.mns(v, 1) + '</span> <small>mm ' + esc(c) + '</small>').join(' · ') : '—';
  };
  // DV01 по кривым — у каждой позиции с риском ставок (R32; раньше — только когда кривых несколько или кривая другой
  // валюты): поле [подпись, значение, во всю ширину, подсказка]
  K.curveRiskFields = p => {
    const ids = M.curves.filter(c => c.kind === 'rate' && Math.abs(p.dv01ByCurve[c.id] || 0) >= 1).map(c => c.id);
    if (!ids.length) return [];
    const by = INSTR.dv01By(p), ccys = Object.keys(by), cv = M.curve;
    const rows = [['DV01 по кривым', ids.map(id => '<span style="color:' + K.curveColors[id] + '">■</span> ' + esc(cv[id].short) + (cv[id].short.includes(cv[id].ccy) ? '' : ' <small>' + esc(cv[id].ccy) + '</small>') + ' ' + f.dv(p.dv01ByCurve[id])).join(' · ') + ' <small>тыс ₽/бп</small>', true, K.tips.dv01]];
    // по валютам — когда у валюты несколько кривых (иначе то же, что по кривым)
    if (ccys.length < ids.length) rows.push(['DV01 по валютам кривых', ccys.map(c => esc(c) + ' ' + f.dv(by[c])).join(' · ') + ' <small>тыс ₽/бп · по ногам</small>', true]);
    return rows;
  };
  // риск позиции по кривым и срокам (R32): кривые ставок, Σ ставок (если кривых несколько), базис ОФЗ, CS01; столбцы —
  // итог и бакеты, где у позиции есть риск; подпись строки — подсказка, в какой конвенции бамп
  K.curveRiskTable = p => {
    const rate = M.curves.filter(c => c.kind === 'rate' && p.risk[c.id] && p.risk[c.id].some(v => Math.abs(v) >= 1));
    const basis = M.curves.filter(c => c.kind !== 'rate' && p.risk[c.id] && p.risk[c.id].some(v => Math.abs(v) >= 1));
    const rows = rate.map(c => ({ id: c.id, label: c.short, vals: p.risk[c.id] }));
    if (rate.length > 1) rows.push({ id: 'Σ', label: 'Σ ставки', vals: M.buckets.map((_, k) => rate.reduce((s, c) => s + p.risk[c.id][k], 0)), tot: true });
    basis.forEach(c => rows.push({ id: c.id, label: c.short, vals: p.risk[c.id] }));
    if (p.cs01b && p.cs01b.some(v => Math.abs(v) >= 1)) rows.push({ id: 'CS01', label: 'CS01', vals: p.cs01b });
    if (p.ofzSprb && p.ofzSprb.some(v => Math.abs(v) >= 1)) rows.push({ id: 'OFZSPR', label: 'спред к КБД', vals: p.ofzSprb });
    if (!rows.length) return '<div class="k-empty">нет риска ставок и спреда</div>';
    const ks = M.buckets.map((_, k) => k).filter(k => rows.some(r => Math.abs(r.vals[k]) >= 1));
    const cell = v => '<td class="n ' + (Math.abs(v) >= 1 ? f.cls(v) : '') + '">' + (Math.abs(v) >= 1 ? f.dv(v) : '<span class="mut3">·</span>') + '</td>';
    return '<div class="k-tbl-wrap k-fit"><table class="k-tbl k-compact k-crisk"><thead><tr><th>Кривая</th><th class="n">Итого</th>' + ks.map(k => '<th class="n">' + M.buckets[k] + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr' + (r.tot ? ' class="grp"' : '') + '><td>' + (r.tot ? '' : '<b style="color:' + K.curveColors[r.id] + '">■</b> ') + K.hint(esc(r.label), r.tot ? K.tips.dv01 : K.curveTip(r.id)) + '</td><td class="n"><b>' + f.dv(r.vals.reduce((a, b) => a + b, 0)) + '</b></td>' + ks.map(k => cell(r.vals[k])).join('') + '</tr>').join('') +
      '</tbody></table></div>';
  };
  // спред бумаги в карточке (R32, TDM#762): рублёвая фикс-бумага — два Z-спреда, к КБД и к RUONIA (у ОФЗ-ПД/АД/ИН своя кривая
  // дисконтирования — КБД, и её спред — один из двух, второй считается отдельно); бумага не в рублях — Z к своей кривой;
  // флоатер — дисконт-маржа к кривой проекции и два Z, те же поля, что в колонках: p.zKbd и p.zRuonia (его Z к кривой
  // дисконтирования, spreadBp, стоит в одном из них, второй «—»; extra.dm_bp — DM); поля [подпись, значение, -, подсказка]
  K.spreadFields = p => {
    const dash = '<span class="mut3">—</span>', bp = v => v == null ? dash : f.bp(v) + ' <small>б.п.</small>';
    const to = p.spreadCurve === 'RUB OFZ' ? 'КБД' : p.spreadCurve === 'RUB RUONIA' || p.ccy === 'RUB' ? 'RUONIA' : 'кривой ' + p.ccy;
    if (!p.cpn || p.cpn.type !== 'float') {
      if (p.ccy === 'RUB') return [['Z-спред к КБД', bp(p.zKbd), false, K.tips.zkbd], ['Z-спред к RUONIA', bp(p.zRuonia), false, K.tips.zdisc]];
      return [['Z-спред к ' + to, bp(p.zSpreadZ != null ? p.zSpreadZ : p.zspread), false, K.tips.zspread]];
    }
    // у рублёвого флоатера обе строки есть всегда (TDM#786), значения — те же поля, что в колонках: Z к кривой дисконтирования —
    // под её именем, второй — «—»; без DM ядра (dmSource 'z') DM не повторяет число Z
    const out = [['Дисконт-маржа', p.dmSource === 'z' ? dash + ' <small>(DM ядра нет)</small>' : f.bp(p.dm) + ' <small>б.п. · к кривой проекции</small>', false, 'Дисконт-маржа (DM) — спред к кривой проекции купонов флоатера (КС или RUONIA), годовой, ACT/365F']];
    if (p.ccy === 'RUB') {
      const z = v => v == null ? dash : f.bp(v) + ' <small>б.п. · как у фиксов</small>';
      out.push(['Z-спред к КБД', z(p.zKbd), false, K.tips.zkbd], ['Z-спред к RUONIA', z(p.zRuonia), false, K.tips.zdisc]);
    } else if (p.zSpreadZ != null) out.push(['Z-спред к ' + to, f.bp(p.zSpreadZ) + ' <small>б.п. · как у фиксов</small>', false, K.tips.zspread]);
    return out;
  };
  // DM флоатера в истории (R35): DM ядра — только в дни прогонов (с появления позиции), оценка по цене MOEX (dmPx,
  // пунктир) — за всю историю цены; без dmPx — как раньше (DM прогонов, иначе спред). cut — срез рядов, colors — цвета
  K.dmSeries = (H, cut, colors) => {
    const c = cut || (a => a), col = i => colors && colors[i] ? { color: colors[i] } : {};
    if (!H.dmPx) return [Object.assign({ name: 'DM, б.п.', data: c(H.dm || H.spr), connectNulls: true }, col(0))];
    return [Object.assign({ name: 'DM ядра (прогоны), б.п.', data: c(H.dm || H.dmPx.map(() => null)), connectNulls: true }, col(0)),
      Object.assign({ name: 'DM по цене (оценка), б.п.', data: c(H.dmPx), connectNulls: true, lineStyle: { type: 'dashed', width: 1.2 } }, col(1))];
  };
  // ноги FX-сделки (p.legs: extra.legs прогона или демо): даты, суммы, курс сделки и форварда, пойнты, расчёт, фиксинг
  K.legsHtml = p => {
    const L = p.legs || [], any = k => L.some(l => l[k] != null && l[k] !== '');
    const LEG = { single: '—', near: 'ближняя', far: 'дальняя' }, SET = { deliverable: 'поставка', cash: 'расчётный (NDF)' };
    const amt = (c, v) => v == null ? '—' : f.mn(v, 2) + ' <small>mm ' + esc(c || '') + '</small>', amtCsv = v => v == null ? '' : f.mn(v, 2);
    const rate = v => v == null ? '—' : f.n(v, 4), rateCsv = v => v == null ? '' : f.n(v, 4);
    const fwd = l => l.fwdRate != null ? l.fwdRate : l.forwardRate;
    const cols = [['Нога', l => esc(LEG[l.leg] || l.leg || '—')], ['Валютирование', l => l.valueDate ? f.date(l.valueDate) : '—', l => l.valueDate],
      // в CSV сумма — числом в mm валюты («Покупка, mm в вал.»), валюта — своей колонкой за ней; курс — числом,
      // котировка (CNY/RUB) — своей колонкой; у расчёта и фиксинга подписи — тоже своими колонками (#258)
      ['Покупка', l => amt(l.buyCcy, l.buyAmount), null, ['Покупка, mm в вал.', 'Вал покупки'], l => [amtCsv(l.buyAmount), l.buyCcy || '']],
      ['Продажа', l => amt(l.sellCcy, l.sellAmount), null, ['Продажа, mm в вал.', 'Вал продажи'], l => [amtCsv(l.sellAmount), l.sellCcy || '']],
      ['Курс сделки', l => rate(l.contractRate) + (l.rateQuote ? ' <small>' + esc(l.rateQuote) + '</small>' : ''), null, ['Курс сделки', 'Котировка'], l => [rateCsv(l.contractRate), l.rateQuote || '']]]
      .concat(L.some(l => fwd(l) != null) ? [['Форвард', l => rate(fwd(l))]] : [])
      .concat(any('points') ? [['Пойнты', l => l.points == null ? '—' : f.s(l.points, 4)]] : [])
      // #616: валюта расчёта NDF не указана в условиях сделки — принята валюта по умолчанию (адаптер: x_settle_ccy_assumed,
      // его настройка; монитор без неё — RUB)
      .concat(any('settlement') ? [['Расчёт', l => esc(SET[l.settlement] || l.settlement || '—') + (l.settlementCcy ? ' <small>в ' + esc(l.settlementCcy) + '</small>' : '') +
        (l.settlementCcyAssumed ? '<br><small class="settle-assumed" style="color:var(--warn)">валюта расчёта не указана в условиях — принята ' + esc(l.settlementCcy || 'RUB') + '</small>' : ''), null,
        ['Расчёт', 'Вал расчёта'], l => [SET[l.settlement] || l.settlement || '', l.settlementCcy || '']]] : [])
      .concat(any('fixingDate') ? [['Фиксинг', l => l.fixingDate ? f.date(l.fixingDate) + (l.fixingSource ? ' <small>' + esc(l.fixingSource) + '</small>' : '') + (l.fixingRate != null ? ' <small>' + rate(l.fixingRate) + '</small>' : '') : '—', l => l.fixingDate,
        ['Фиксинг', 'Источник фиксинга', 'Курс фиксинга'], l => [l.fixingDate ? f.date(l.fixingDate) : '', l.fixingSource || '', rateCsv(l.fixingRate)]]] : [])
      .concat(any('paymentDate') ? [['Выплата', l => l.paymentDate ? f.date(l.paymentDate) : '—', l => l.paymentDate]] : []);
    return '<div class="k-tbl-wrap"><table class="k-tbl k-compact k-legs"><thead><tr>' + cols.map(c => '<th' + (c[0] === 'Нога' || c[0] === 'Расчёт' ? '' : ' class="n"') + (c[3] ? ' data-csv="' + esc(c[3].join('|')) + '"' : '') + '>' + c[0] + '</th>').join('') + '</tr></thead><tbody>' +
      L.map(l => '<tr>' + cols.map(c => '<td' + (c[0] === 'Нога' || c[0] === 'Расчёт' ? '' : ' class="n"') + (c[2] && c[2](l) ? ' data-date="' + esc(c[2](l)) + '"' : '') + (c[4] ? K.csvv(() => c[4](l)) : '') + '>' + c[1](l) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  };

  // ---------- карточка позиции ----------
  // ---------- фондирование (B1): строка карточки позиции и панель кокпита ----------
  // M.funding — фондирование прогона (real.js: D.fundingStatus; mock.js: демо); p.fundingInfo — extra.funding позиции.
  // Не настроено / не посчитано — так и пишется, а не 0.
  K.fundingStateText = { computed: 'посчитано', not_configured: 'не настроено', invalid_config: 'ошибка настроек', failed: 'ошибка расчёта', not_computed: 'не считалось', demo: 'демо' };
  const fromRub = v => v == null ? null : v / (M.fx[K.repr] || 1);
  // откуда ставка строки (#237): правило адаптера → правило настроек → рыночная ставка по умолчанию
  K.fundingRuleSource = { adapter: 'правило адаптера', settings: 'правило настроек', settings_override: 'правило настроек (главнее адаптера)', default: 'рыночная ставка по умолчанию', contract: 'ставка договора' };
  const ruleText = l => l && l.rule_source && l.rule_source !== 'default' ? ' · <small class="mut">' + esc(K.fundingRuleSource[l.rule_source] || l.rule_source) + (l.rule_id ? ' ' + esc(l.rule_id) : '') + '</small>'
    : l && l.rule_source === 'default' ? ' <small style="color:var(--warn)" title="не трансфертная ставка: правил фондирования для позиции нет (настройки → Фондирование)">⚑</small>' : '';
  // фондирование позиции за день (#168): отдельно от кэрри; null — не посчитано («—», а не 0)
  K.fundingDayHtml = p => p.fundingDay == null ? '<span class="mut3">—</span>' : '<span class="' + f.cls(p.fundingDay) + '">' + f.k(p.fundingDay) + '</span>';
  K.fundingLine = function (p) {
    const F = M.funding || {}, x = p.fundingInfo;
    if (!x && !F.state) return '';
    const st = x ? x.state : F.state;
    let t;
    if (st === 'funded') {
      const l = (x.lines || [])[0] || {};
      t = '<b class="' + f.cls(x.amount_rub) + '">' + f.ks(fromRub(x.amount_rub)) + '</b> тыс ₽ · ' + esc(l.rate_expr || '') + ruleText(l) + (l.days ? ' · ' + l.days + ' дн.' : '') + ' · ' + (x.in_pnl ? 'в PnL позиции строкой «Фондирование» (не в кэрри)' : 'строкой книги (у позиции нет PnL)');
    } else if (st === 'deferred' || st === 'not_funded') t = '0 · ' + esc(x.reason || '');
    else if (st === 'problem') t = '<span style="color:var(--warn)">не посчитано: ' + esc(x.reason || '') + '</span>';
    else if (st === 'demo') t = 'демо: в PnL строкой «Фондирование» по ставке ' + (p.fundRate != null ? f.pct(p.fundRate) : '—');
    else t = '<span style="color:var(--warn)">' + esc(K.fundingStateText[st] || st) + (F.text ? ' — ' + esc(F.text) : '') + '</span>';
    return '<div class="k-note" style="margin-top:6px">Фондирование за период: ' + t + '</div>';
  };
  K.fundingPanel = function (el) {
    if (!el._fundLive) { el._fundLive = true; K.live(el, 'filter', () => K.fundingPanel(el)); }  // один раз на панель
    const F0 = M.funding || { state: 'not_computed', text: 'нет данных о фондировании' };
    // фондирование по книгам — по правилу шапки (K.scope.bookIn: юрлицо, деск, книги); портфели и валюта к нему не
    // применяются (фондирование делится по книгам, не по позициям) — это сказано подписью (TDM#566)
    const byBook0 = Object.entries(F0.byBook || {}), bookSel = !!(filt.entity || filt.desk || (filt.books && filt.books.length));
    const inScope = ([b]) => SC.bookIn(filt, b, M.book[b]);
    const sel = bookSel ? byBook0.filter(inScope) : byBook0, sum = k => sel.reduce((a, [, v]) => a + (v[k] || 0), 0);
    const F = !bookSel || F0.state !== 'computed' && F0.state !== 'demo' ? F0 : Object.assign({}, F0, {
      total: sum('total'), inPositions: sum('inPositions'), bookLevel: sum('bookLevel'),
      byBook: Object.fromEntries(sel),
      byEntity: sel.reduce((o, [b, v]) => { const e = (M.book[b] || {}).entity || '—'; o[e] = (o[e] || 0) + (v.total || 0); return o; }, {}),
      problems: (F0.problems || []).filter(x => !x.book || SC.bookIn(filt, x.book, M.book[x.book])) });
    const scopeNote = (bookSel ? '<div class="k-note" style="padding:6px 10px" data-fund-scope>Под фильтром шапки: только выбранные книги, итог — по ним' : '<div class="k-note" style="padding:6px 10px" data-fund-scope>Все книги') +
      ((filt.ccy || portsOff().length) ? '; фильтр ' + [filt.ccy && 'валюты', portsOff().length && 'портфелей'].filter(Boolean).join(' и ') + ' к фондированию по книгам не применяется' : '') + '</div>';
    const head = '<div class="k-note" style="padding:8px 10px">' + (F.state === 'computed' || F.state === 'demo'
      ? (F.period ? 'период ' + f.dshort(F.period.start) + ' → ' + f.dshort(F.period.end) + ' (' + F.period.days + ' дн.) · ' : '') + 'итог <b class="' + f.cls(F.total) + '">' + f.mns(F.total, 2) + '</b> mm ₽, в PnL позиций ' + f.mns(F.inPositions, 2) + ', строками книг ' + f.mns(F.bookLevel, 2) + (F.provisional && F.provisional.length ? ' · по умолчанию (не решено): ' + esc(F.provisional.join(', ')) : '')
      : '<span style="color:var(--warn)">Фондирование ' + esc(K.fundingStateText[F.state] || F.state) + (F.text ? ': ' + esc(F.text) : '') + '</span> — в PnL его нет, а не 0') + '</div>';
    const DR = F.defaultRate, drc = DR ? Object.entries(DR.by_ccy || {}).filter(([, v]) => v.expr) : [];
    const dflt = DR ? '<div class="k-note" style="padding:0 10px 8px">Рыночная ставка по умолчанию (не трансфертная; где нет правил адаптера и настроек): ' + (drc.length ? drc.map(([c, v]) => esc(c) + ' — ' + esc(String(v.expr).replace(' (' + (DR.label || '') + ')', ''))).join(', ') : 'выключена') + (DR.lines ? ' · строк по ней ' + DR.lines + (DR.positions ? ', позиций ' + DR.positions : '') : '') + ' · <a href="../settings.html#funding">настройки</a></div>' : '';
    const books = Object.entries(F.byBook || {}).sort((a, b) => (a[1].total || 0) - (b[1].total || 0));
    const wo = w => !w ? '—' : w.periodicity == null ? '<span style="color:var(--warn)">не задано</span>' : esc(w.periodicity) + (w.last ? ' · ' + f.dshort(w.last) + ': ' + f.mns(w.since_write_off, 2) : '');
    const tbl = books.length ? '<div class="k-tbl-wrap"><table class="k-tbl k-compact"><thead><tr><th>Книга</th><th>Юрлицо</th><th>База</th><th class="n">Итого, mm ₽</th><th class="n">в PnL позиций</th><th class="n">строками книги</th><th>Списание · с него</th><th class="n">Проблем</th></tr></thead><tbody>' +
      books.map(([b, v]) => '<tr><td>' + esc((M.book[b] || {}).name || b) + '</td><td class="mut">' + esc((M.book[b] || {}).entity || '—') + '</td><td class="mut">' + esc(v.base || '—') + '</td><td class="n ' + f.cls(v.total) + '">' + f.mns(v.total, 2) + '</td><td class="n">' + f.mns(v.inPositions, 2) + '</td><td class="n">' + f.mns(v.bookLevel, 2) + '</td><td class="mut">' + wo(v.writeOff) + '</td><td class="n">' + (v.problems || '') + '</td></tr>').join('') + '</tbody></table></div>' : '';
    const ents = Object.entries(F.byEntity || {});
    const ent = ents.length > 1 ? '<div class="k-note" style="padding:6px 10px">по юрлицам: ' + ents.map(([e, v]) => esc(e) + ' ' + f.mns(v, 2)).join(' · ') + '</div>' : '';
    const pr = F.problems || [];
    const probs = pr.length ? '<div class="k-sec" style="margin:10px 10px 4px">Проблемы фондирования · ' + pr.length + '</div><ul class="k-note" style="margin:0 0 8px;padding-left:28px">' + pr.slice(0, 30).map(x => '<li>' + esc(x.kind + ' ' + x.ref + ': ' + x.reason) + '</li>').join('') + (pr.length > 30 ? '<li>ещё ' + (pr.length - 30) + '</li>' : '') + '</ul>' : '';
    el.innerHTML = scopeNote + head + dflt + tbl + ent + probs;
    K.tableTools(el, { viewKey: 'funding-books', title: 'Фондирование по книгам, mm ₽' });
  };

  // ---------- история позиции по прогонам: на чём стоит точка (R44; api/concepts.positions_history) ----------
  // H.runAt[i] — прогон даты (null: прогона нет), H.pt[i] — [вид, текст] точки не по ядру, H.qty — бумаг по прогонам
  const PT_LABEL = { old: 'прошлая версия программы', unit: 'другая единица риска', method: 'другой метод оценки', unvalued: 'не оценена', gap: 'нет прогона за дату', minor: 'замечание', before: 'до истории прогонов' };
  // r.unit (#171): риск валютных кривых прогона в другой единице, чем у показанного (настройка quote_curve_risk) — для DV01
  // позиции с риском на валютной кривой точка как у прошлой версии (пунктир); у рублёвой позиции единица та же
  const foreignRisk = H => Object.keys(H.curves || {}).some(c => !/^RUB /.test(c));
  K.histPoint = (H, i, mode) => {
    const RA = H.runAt; if (!RA) return null;
    if (H._first == null) H._first = RA.findIndex(Boolean);
    const r = RA[i], pt = H.pt && H.pt[i];
    if (!r) return i < H._first || H._first < 0 ? { k: 'before', t: 'прогонов до этой даты нет' } : { k: 'gap', t: 'прогона за дату нет — значения риска за неё нет (не переносим с прошлого прогона)' };
    const notes = [];
    // тип среза — словарём шапки (CUT_TYPE, #174); marketCutType утреннего прогона positions_history не отдаёт
    if (r.cut) notes.push(r.cut === 'eod_preliminary' ? 'предварительное закрытие (финального среза за дату нет)' : CUT_TYPE[r.cut] || 'срез ' + r.cut);
    if (pt && pt[0] !== 'minor') return { k: pt[0], t: pt[1] + (r.old ? '; прогон версии ' + r.old : '') };
    if (pt && pt[1]) notes.push(pt[1]);
    if (r.old) return { k: 'old', t: 'посчитано версией ' + r.old + ' — пересчитается историей прогонов' + (notes.length ? '; ' + notes.join('; ') : '') };
    if (r.unit && (mode == null || mode === 'dv01') && foreignRisk(H)) return { k: 'unit', t: r.unit + ' — DV01 через эту дату сравнивать с поправкой' + (notes.length ? '; ' + notes.join('; ') : '') };
    return notes.length ? { k: 'minor', t: notes.join('; ') } : null;
  };
  // ряды DV01 / номинала / DM позиции: { series, tooltip, note }. opt.perBond — DV01 на 1 бумагу (₽/бп): видно, что
  // изменилось — размер позиции или риск на бумагу
  K.runSeries = function (H, mode, opt) {
    opt = opt || {};
    const xs = H.dates, RA = H.runAt, per = mode === 'dv01' && opt.perBond && H.qty;
    const raw = (mode === 'dm' ? H.dm : mode === 'dv01' ? H.dv01 : H.notional) || [];
    const name = mode === 'dm' ? 'DM, б.п.' : mode === 'notional' ? 'Номинал, mm ' + (opt.ccy || 'в валюте бумаги') : per ? 'DV01, ₽/бп на 1 бумагу' : 'DV01, тыс ₽/бп';
    const val = i => { const v = raw[i]; if (v == null) return RA && RA[i] && mode !== 'dm' ? 0 : null; if (per) { const q = H.qty[i]; return q ? v / q : null; } return mode === 'dv01' ? v / 1e3 : mode === 'notional' ? v / 1e6 : v; };
    const P = xs.map((_, i) => K.histPoint(H, i, mode)), V = xs.map((_, i) => val(i));
    const main = V.map((v, i) => !P[i] || P[i].k === 'minor' ? v : null), old = V.map((v, i) => P[i] && P[i].k === 'old' ? v : null);
    const unit = V.map((v, i) => P[i] && P[i].k === 'unit' ? v : null);
    const iso = a => a.map((v, i) => v != null && a[i - 1] == null && a[i + 1] == null ? [i, v] : null).filter(Boolean);  // одиночная точка линией не видна
    const pts = k => V.map((v, i) => P[i] && P[i].k === k && v != null ? [i, v] : null).filter(Boolean);
    const step = mode === 'dm' ? false : 'end', warn = css('--warn') || '#e3b341', c0 = opt.color || css('--accent');
    const series = [{ type: 'line', name, data: main, step, connectNulls: mode === 'dm', showSymbol: false, lineStyle: { width: 1.6 }, color: c0 }]
      .concat(iso(main).length ? [{ type: 'scatter', name, data: iso(main), symbolSize: 4, color: c0 }] : [])
      .concat(old.some(v => v != null) ? [{ type: 'line', name: 'прошлая версия расчёта', data: old, step, connectNulls: mode === 'dm', showSymbol: false, lineStyle: { width: 1.2, type: 'dashed' }, color: css('--fg-3') }] : [])
      .concat(iso(old).length ? [{ type: 'scatter', name: 'прошлая версия расчёта', data: iso(old), symbolSize: 4, color: css('--fg-3') }] : [])
      .concat(unit.some(v => v != null) ? [{ type: 'line', name: 'другая единица риска', data: unit, step, showSymbol: false, lineStyle: { width: 1.2, type: 'dashed' }, color: warn }] : [])
      .concat(iso(unit).length ? [{ type: 'scatter', name: 'другая единица риска', data: iso(unit), symbolSize: 4, color: warn }] : [])
      .concat(pts('method').length ? [{ type: 'scatter', name: 'другой метод оценки', data: pts('method'), symbol: 'diamond', symbolSize: 7, color: warn }] : []);
    // замечания (допущение ядра, позиции книги из прошлого отчёта, предварительное закрытие) — в подсказке, без маркера
    const at = Object.fromEntries(xs.map((d, i) => [d, i]));
    const fmt = v => v == null ? '—' : mode === 'dm' ? f.n(v, 1) : per ? f.n(v, 3) : f.n(v, mode === 'dv01' ? 3 : 2);
    const tooltip = { trigger: 'axis', formatter: ps => {
      const i = at[(ps[0] || {}).axisValue]; if (i == null) return '';
      const q = H.qty && H.qty[i], q0 = H.qty && i > 0 ? H.qty[i - 1] : null, pt = P[i];
      return '<b>' + esc(f.date(xs[i])) + '</b><br>' + esc(name) + ': <b>' + fmt(pt && (pt.k === 'gap' || pt.k === 'unvalued' || pt.k === 'before') ? null : V[i]) + '</b>' +
        (q != null ? '<br><span style="opacity:.75">бумаг: ' + f.n(q) + (q0 != null && Math.abs(q - q0) > 1e-6 ? ' · ' + f.s(q - q0) + ' к ' + esc(f.date(xs[i - 1])) : '') + '</span>' : '') +
        (pt && pt.k !== 'before' ? '<br><span style="color:' + warn + '">' + esc(PT_LABEL[pt.k]) + ': ' + esc(pt.t) + '</span>' : '');
    } };
    // покрытие ряда: с первой точки, где позиция есть
    const from = V.findIndex((v, i) => (v != null && v !== 0) || (P[i] && P[i].k === 'unvalued'));
    const cnt = { clean: 0, old: 0, unit: 0, method: 0, unvalued: 0, gap: 0 };
    if (from >= 0) for (let i = from; i < xs.length; i++) { const k = P[i] ? P[i].k : 'clean'; if (k === 'minor') cnt.clean++; else if (k === 'gap') { if (raw[i] != null) cnt.gap++; } else if (k in cnt) cnt[k]++; }
    const note = !RA ? '' : 'Точки ряда: ' + cnt.clean + ' — ядро на прогоне своей даты' + (cnt.old ? ' · ' + cnt.old + ' — прошлой версией программы (пунктир)' : '') +
      (cnt.unit ? ' · ' + cnt.unit + ' — с риском валютных кривых в другой единице (пунктир; настройка quote_curve_risk)' : '') +
      (cnt.method ? ' · ' + cnt.method + ' — другим методом (◆, причина в подсказке)' : '') + (cnt.unvalued ? ' · ' + cnt.unvalued + ' — позиция не оценена (разрыв)' : '') +
      (cnt.gap ? ' · ' + cnt.gap + ' — прогона за дату нет (разрыв)' : '') + (cnt.old || cnt.gap ? '. Досчитать: ' + K.noteHtml(BF) : '') +
      (mode === 'dv01' && H.qty ? '. Тренд риска на бумагу и размер позиции различает «на 1 бумагу»; число бумаг и его изменение — в подсказке' : '');
    return { series, tooltip, note };
  };

  // таблицы карточки позиции (#184): ноги сделки, риск по кривым и срокам, потоки — «⤓ CSV» и ширина колонок, как у
  // ручных таблиц мониторов (K.tableTools). Ключ раскладки — по виду таблицы (ширина общая для всех позиций, в полной
  // карточке и в карточке C03), имя файла — с ISIN позиции (иначе с её номером), название в CSV — с именем позиции
  K.CARD_TABLES = [['table.k-legs', 'card-legs', 'Ноги сделки'], ['table.k-crisk', 'card-curve-risk', 'Риск по кривым и срокам, тыс ₽/бп'], ['table.k-cflows', 'card-flows', 'Потоки']];
  K.cardTableTools = (root, p) => K.CARD_TABLES.forEach(([sel, key, title]) => {
    const t = root && root.querySelector && root.querySelector(sel);
    if (t) K.tableTools(t, { viewKey: key, title: title + ': ' + K.htmlText(p.name), fileName: key + '_' + (p.isin || p.id) });
  });
  // ссылка на прогнозное кэрри позиции (C17, #66): тот же прогон (run_id / as_of / demo из адреса). Как в desk-nav.js
  // (#30): выбор в адресе, совпавший с сохранённым в desk.run.v1 выбором старше 12 ч, дальше не переносится — ссылка
  // ведёт на последний прогон; адрес считается в момент перехода (вкладка могла простоять открытой до истечения срока)
  K.carryLink = id => {
    const PARAMS = ['run_id', 'as_of', 'demo'], q = new URLSearchParams(), u = new URLSearchParams(location.search);
    let s = null; try { s = JSON.parse(localStorage.getItem('desk.run.v1') || 'null'); } catch (e) { }
    const expired = s && s.sel && Date.now() - s.at >= 12 * 3600e3 && PARAMS.every(k => (u.get(k) || undefined) === s.sel[k]);
    if (!expired) PARAMS.forEach(k => { if (u.get(k)) q.set(k, u.get(k)); });
    q.set('pos', id); return 'c17-forward-carry.html?' + q.toString();
  };
  ['click', 'auxclick'].forEach(ev => document.addEventListener(ev, e => {
    const a = e.target && e.target.closest && e.target.closest('a[data-carry-pos]');
    if (a) a.href = K.carryLink(a.getAttribute('data-carry-pos'));
  }, true));
  // again — панель этой карточки, которую рисуем заново, когда пришла вся история бумаги (TDM#629)
  K.card = function (id, again) {
    const p = M.pos[id]; if (!p) return;
    const o = again || drawer(true); o.title = p.name;
    const keepScroll = again ? o.bd.scrollTop : 0;
    if (again) { (o.charts || []).forEach(c => c.dispose()); o.bd.innerHTML = ''; }
    o.charts = [];
    const te = o.el.querySelector('.t');
    te.innerHTML = '<span style="color:' + K.issuerColor(p.issuer) + '">●</span> ' + K.aliasName(p) + ' ' + K.ccyTag(p.ccy);
    K.aliasBind(te, p, () => { o.title = p.name; });
    o.el.querySelector('.st').innerHTML = esc(p.issuerFull) + (p.isin ? ' · <span class="mono">' + esc(p.isin) + '</span>' : '') + ' · ' + esc(p.book) + ' — ' + esc(p.bookName) + ' · ' + esc(p.groupLabel) + ' / ' + esc(p.kindLabel) + K.shortRow(p);
    K.shortBind(o.el.querySelector('.st .k-shortrow'), p);  // «Короткое имя»: ✎ — своё по ISIN, имя меняется на всех экранах (TDM#776)
    const isBond = !!p.cpn;
    const ev = { put: 'пут-оферта', call: 'колл-опцион', mat: 'погашение' }[p.event.kind] || 'даты нет';  // #342: без даты — не «погашение»
    const fields = (isBond ? [
      ['Номинал', f.mn(p.notional, 0) + ' <small>mm ' + p.ccy + '</small>'], ['MV', f.mn(p.mv, 1) + ' <small>mm ₽</small>'],
      ['Цена (bid/ask), % ном.', K.priceCell(p.price, p.priceOrigin, p.priceDate) + ' <small>' + K.nfNum('price', p.bid) + ' / ' + K.nfNum('price', p.ask) + '</small>'],
      ['Цена D−1 → D', K.pricePairHtml(p), true],
      p.cpn.type === 'float' ? ['Доходность', '<span class="mut3">—</span> <small>флоатер: смотрим DM</small>'] : ['Доходность', f.pct(p.ytm) + ' <small>к ' + (p.event.kind === 'put' || p.event.kind === 'call' ? 'оферте' : 'погаш.') + '</small>'], ...K.spreadFields(p),
      ['Мод. дюрация', p.mdur == null ? '—' : f.n(p.mdur, 2)],
      ['Купон', '<span class="mono">' + esc(p.couponFmt) + '</span>'], ['Текущий купон', f.pct(p.curCpn) + (p.cpn.type === 'float' ? ' <small>прогноз</small>' : '')],
      ['Ближайшее событие', p.event.date ? f.date(p.event.date) + ' <small>' + ev + ', ' + f.yrs(p.tenor) + '</small>' : '<span class="mut3">—</span> <small>' + ev + '</small>'], ['Погашение', f.date(p.maturity) + ' <small>' + f.yrs(p.yearsToMat) + '</small>'],
      ['DV01 ставки', K.d({ title: 'DV01 ' + p.name, unit: 'тыс ₽/бп', rows: [{ p, v: p.dv01 }] }, f.dv(p.dv01), '') + ' <small>тыс ₽/бп</small>', false, K.tips.dv01], ['CS01', f.dv(p.cs01) + ' <small>тыс ₽/бп</small>', false, K.tips.cs01],
      ['Базис ОФЗ01', p.basis01 ? f.dv(p.basis01) + ' <small>тыс ₽/бп</small>' : '—', false, K.tips.basis01],
      ['Спред к КБД01', p.ofzSpr01 ? f.dv(p.ofzSpr01) + ' <small>тыс ₽/бп</small>' : '—', false, K.tips.ofzSpr01], ['Кэрри / день', '<span class="' + f.cls(p.carryDay) + '">' + f.k(p.carryDay) + '</span> <small>тыс ₽ · <a href="' + K.carryLink(p.id) + '" data-carry-pos="' + esc(String(p.id)) + '" title="C17: кэрри, фондирование и нетто позиции до горизонта">прогноз →</a></small>', false, K.tips.carry],
      ['Фондирование / день', K.fundingDayHtml(p) + ' <small>тыс ₽ · ставка ' + f.pct(p.fundRate) + '</small>', false, K.tips.funding + K.tips.fundRate],
      ['НКД', f.mn(p.accrued, 2) + ' <small>mm ₽</small>'], ['Рейтинг / сектор', '<span title="' + esc(K.ratingTip(p.rating, p.ratingInfo)) + '">' + esc(K.ratingText(p.rating, p.ratingInfo)) + '</span> <small>' + esc(p.sector) + '</small>'],
    ] : [
      ['Номинал', f.mn(p.notional, 0) + ' <small>mm ' + p.ccy + '</small>'], ['MTM', f.mn(p.mv, 1) + ' <small>mm ₽</small>'],
      ['Ставка / курс', esc(p.couponFmt)], ['Срок', f.date(p.maturity) + ' <small>' + f.yrs(p.tenor) + '</small>'],
      ['DV01', f.dv(p.dv01) + ' <small>тыс ₽/бп</small>', false, K.tips.dv01], ['FX дельта', K.fxDeltaHtml(p), Object.values(INSTR.fxBy(p)).filter(v => v).length > 1],
      ['Кэрри / день', '<span class="' + f.cls(p.carryDay) + '">' + f.k(p.carryDay) + '</span> <small>тыс ₽</small>', false, K.tips.carry],
      ['Фондирование / день', K.fundingDayHtml(p) + ' <small>тыс ₽</small>', false, K.tips.funding], ['Контрагент', esc(p.cpty || '—')],
    ]).concat(K.curveRiskFields(p));  // у облигаций тоже (R32)
    // история приходит отдельным запросом: у облигации вся (M.loadDeep), у остальных (своп, РЕПО, FX, CDS) — за год
    // (M.loadHistory; синхронный M.posHistory отдаёт только то, что уже загружено, TDM#629). Карточка рисуется сразу с тем, что
    // есть, по ответу — заново с полной историей (если панель ещё открыта); сбой — полоса «не загрузилось» (kit.js,
    // concepts-data), карточка остаётся как есть
    const needDeep = isBond && M.loadDeep && M.hasDeep && !M.hasDeep(p.id);
    const needHist = !isBond && M.loadHistory && M.histLoaded && !M.histLoaded(p.id);
    if (!again && (needDeep || needHist)) {
      o.bd.insertAdjacentHTML('beforebegin', '<div class="k-note k-deep-wait" style="padding:6px 16px">История ' + (isBond ? 'бумаги' : 'позиции') + ' загружается…</div>');
      const wait = o.bd.previousElementSibling;
      (needDeep ? M.loadDeep(p.id).then(d => !!d) : M.loadHistory([p.id], null).then(errs => !errs.length))
        .then(ok => { if (wait) wait.remove(); if (ok && o.el.isConnected) K.card(p.id, o); }, () => { if (wait) wait.remove(); });
    }
    if (isBond && p.kind === 'IN' && M.posHistory) {  // линкер: последние ICPI / IR / BEI MOEX (контракт 1.2), если есть
      const LH = M.posHistory(p.id, { deep: true }), last = a => { for (let i = (a || []).length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
      if (LH.icpi || LH.bei) fields.push(['ICPI (MOEX)', last(LH.icpi) == null ? '—' : f.n(last(LH.icpi), 4)], ['IR / BEI (MOEX)', f.pct(last(LH.ir)) + ' <small>/ ' + f.pct(last(LH.bei)) + '</small>']);
      // ИПЦ г/г рядом с ICPI (R25): ЦБ (контракт 1.3), иначе по ИПЦ м/м Росстата — последний известный на дату
      const cpiNow = last(LH.cpi) != null ? last(LH.cpi) : M.indices['CPI г/г'];
      if (cpiNow != null) fields.push(['ИПЦ г/г', f.pct(cpiNow) + ' <small>' + (LH.bei && last(LH.bei) != null ? 'BEI − ИПЦ ' + f.bps((last(LH.bei) - cpiNow) * 100) + ' б.п.' : 'последний известный') + '</small>']);
    }
    const pn = p.pnl;
    const yieldFields = K.pnlFactors([p]).filter(([k]) => k === 'yield_move').map(([k, label]) =>
      [label, pn[k], K.tips[k] + ' · ' + K.pnlYieldTip(pn.yieldInputs)]);
    const priceTag = p.priceOrigin === 'stale' ? 'устаревшая цена' + (p.priceDate ? ' от ' + f.date(p.priceDate).slice(0, 5) : '') : null;
    o.bd.innerHTML = '<div class="k-tags">' + [p.desk, (M.entities.find(e => e.id === p.entity) || {}).name, p.rating !== '—' ? 'рейтинг ' + K.ratingText(p.rating, p.ratingInfo) : null, p.tradedToday ? 'сделки сегодня' : null, p.offReport ? 'вне отчёта позиций' : null, p.reportedCcy || null, priceTag || (p.quality && p.quality !== 'exact' ? 'оценка: ' + p.quality : null)].filter(t => t && t !== '—').map(t => '<span class="k-tag">' + esc(t) + '</span>').join('') + '</div>' +
      (p.notValued && p.estReason ? '<div class="k-note" style="overflow-wrap:anywhere;margin:8px 0"><b>Причина отсутствия оценки:</b> ' + esc(p.estReason) +
        // TDM#589: что сделать и где это исправить — тот же текст, что в «Чего нет в данных»
        (p.whyNot && p.whyNot.todo ? '<br><b>Что сделать:</b> ' + esc(p.whyNot.todo) : '') +
        (p.whyNot && p.whyNot.fix && p.whyNot.fix.href ? ' · <a href="' + esc(p.whyNot.fix.href) + '">' + esc(p.whyNot.fix.label) + ' →</a>' : '') + '</div>' : '') +
      (p.riskProblem ? '<div class="k-note risk-problem" style="overflow-wrap:anywhere;margin:8px 0;color:var(--warn)"><b>Риск не в суммах (невозможный риск):</b> ' + esc(p.riskProblem) + '</div>' : '') +
      // #616: почему у дериватива без оценки ядром нет процентного риска (нет кривой валюты, NDF без условий сделки)
      (p.riskMissing && !p.notValued && !Object.values(p.dv01ByCurve || {}).some(v => v) ? '<div class="k-note risk-missing" style="overflow-wrap:anywhere;margin:8px 0;color:var(--warn)"><b>Процентного риска нет:</b> ' + esc(p.riskMissing.text) + '</div>' : '') +
      // #672: кросс-пара без условий сделки, валюта строки не первая валюта пары: в ОВП не включено
      (p.ocpUnconfirmed ? '<div class="k-note ocp-unconfirmed" style="overflow-wrap:anywhere;margin:8px 0;color:var(--warn)"><b>Не в ОВП:</b> ' + esc(p.ocpUnconfirmed.text) + '</div>' : '') +
      K.curveProxyNote(p) + '<div class="prov"></div>' +
      '<div class="k-sec">Параметры</div>' + K.fieldsHtml(fields) +
      (p.legs && p.legs.length ? '<div class="k-sec">Ноги сделки <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">' + p.legs.length + '</span></div>' + K.legsHtml(p) : '') +
      K.dayTradesBlock(p) +  // «Сделки за день» (TDM#726): куплено, продано, средние цены, нетто; нет сделок — блока нет
      '<div class="k-sec">PnL <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">тыс ₽</span></div>' +
      (isBond ? K.fieldsHtml([['Цена D−1 → D', K.pricePairHtml(p), true]]) : '') +
      K.pnlWhyNote(p) + K.pnlAssumeNote(p) + '<div class="k-fields">' + [['Итого день', pn.total], ['Кэрри', pn.carry, K.tips.carry], ['Фондирование', pn.funding, K.tips.funding], ['Ставки', pn.rates], ['Спред', pn.spread], ...yieldFields, ['FX', pn.fx, K.tips.fx], ['Сделки', pn.trading], ['Прочее', pn.other], ['MTD', p.pnlMtd], ['YTD', p.pnlYtd]].map(([l, v, tip]) => '<div><div class="l">' + K.hint(l, tip) + '</div><div class="v ' + f.cls(v) + '">' + (v == null ? '<span class="mut3">—</span>' : Math.abs(v) >= 1e7 ? f.mns(v, 1) + ' <small>mm ₽</small>' : f.ks(v) + ' <small>тыс ₽</small>') + '</div></div>').join('') + '</div>' + K.fundingLine(p) +
      '<div class="k-sec">История <span class="sp"></span><span class="hunit" style="margin-right:6px"></span><span class="hseg"></span></div><div class="hchart" style="height:230px"></div><div class="hnote mut3" style="font-size:11.5px;line-height:1.45;margin:4px 0 0"></div>' +
      '<div class="k-sec">Риск по бакетам <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">тыс ₽/бп</span></div><div class="rchart" style="height:200px"></div>' +
      '<div class="k-sec">Риск по кривым и срокам <span class="sp"></span><span class="mut3" style="text-transform:none;letter-spacing:0">тыс ₽/бп · подпись — как считается</span></div>' + K.curveRiskTable(p) +
      (isBond ? '<div class="k-sec">Потоки</div><div class="cfs"></div>' : '');
    // история: у облигации вся (M.posHistory deep: с 2024 через API истории хаба), видно последний год, колесо и
    // ползунок — глубже; спред фикс-купона — G и Z (MOEX, к КБД), флоатера — DM (по прогонам); у линкера BEI и IR
    const H = M.posHistory(p.id, isBond ? { deep: true } : undefined);
    const isFloat = isBond && p.cpn.type === 'float';
    const isLinker = isBond && (p.kind === 'IN' || !!H.bei);
    let mode = isFloat ? 'spread' : isBond ? 'yield' : 'notional', unit = 'pos';
    const hnote = o.bd.querySelector('.hnote'), hunit = o.bd.querySelector('.hunit');
    const perBondOk = !!(H.qty && H.qty.some(v => v));
    const hc = K.chart(o.bd.querySelector('.hchart'), () => {
      const xs = H.dates, long = xs.length > 300;
      // ряды по прогонам (R44): точка — прогон своей даты; прошлой версией — пунктиром, другим методом — маркером,
      // без прогона или без оценки — разрыв (причина в подсказке)
      const R = mode === 'dv01' || mode === 'notional' || (mode === 'spread' && isFloat && H.dm) ? K.runSeries(H, mode === 'spread' ? 'dm' : mode, { ccy: p.ccy, color: K.issuerColor(p.issuer), perBond: unit === 'bond' }) : null;
      if (R && mode === 'spread' && H.dmPx) {  // R35: DM ядра по прогонам (R44) и оценка по цене за всю историю пунктиром
        R.series.forEach(x => { if (x.name === 'DM, б.п.') x.name = 'DM ядра (прогоны), б.п.'; });
        R.series.push({ type: 'line', name: 'DM по цене (оценка), б.п.', data: H.dmPx, connectNulls: true, showSymbol: false, lineStyle: { type: 'dashed', width: 1.2 }, color: css('--fg-3') });
        const tf = R.tooltip.formatter, at = Object.fromEntries(H.dates.map((d, i) => [d, i]));
        R.tooltip.formatter = ps => { const i = at[(ps[0] || {}).axisValue], v = i == null ? null : H.dmPx[i]; return tf(ps) + (v != null ? '<br>DM по цене (оценка): <b>' + f.n(v, 1) + '</b>' : ''); };
      }
      hnote.innerHTML = R ? R.note + (isFloat && mode === 'dv01' ? '<div style="margin-top:3px">' + esc(K.tips.floaterDv01) + '</div>' : '')
        + (isFloat && mode === 'spread' && H.dmNote ? '<div style="margin-top:3px">' + esc(H.dmNote) + '</div>' : '')  // #33: почему DM нет
        : mode === 'yield' && H.yieldNote ? esc(H.yieldNote) : '';
      hunit.style.display = mode === 'dv01' && perBondOk ? '' : 'none';
      const S = R ? R.series : mode === 'price' ? [{ name: 'Цена', data: H.price }]
        : mode === 'yield' ? [{ name: 'Доходность', data: H.ytm }, { name: 'ОФЗ на сроке', data: H.bench, lineStyle: { type: 'dashed', width: 1 } }]
          : mode === 'spread' ? (isFloat ? K.dmSeries(H)
            : [{ name: 'G-спред, б.п.', data: H.spr }].concat(H.zspr ? [{ name: 'Z-спред MOEX, б.п.', data: H.zspr }] : []))
            : mode === 'infl' ? [{ name: 'BEI, %', data: H.bei || [] }, { name: 'IR (реальная), %', data: H.ir || [] }].concat(H.cpi ? [{ name: 'ИПЦ г/г, %', data: H.cpi, step: 'end', lineStyle: { type: 'dashed', width: 1.2 } }] : [])
              : mode === 'dv01' ? [{ name: 'DV01, тыс ₽/бп', data: H.dv01.map(v => v / 1e3), step: 'end' }] : [{ name: 'Номинал, mm ' + p.ccy, data: H.notional.map(v => v / 1e6), step: 'end', areaStyle: { opacity: .15 } }];
      return { grid: { left: 6, right: 10, top: 26, bottom: long ? 30 : 4, containLabel: true }, legend: { top: 0, left: 0 }, tooltip: R ? R.tooltip : { trigger: 'axis' }, xAxis: { type: 'category', data: xs, axisLabel: { formatter: v => f.dshort(v) } }, yAxis: { type: 'value', scale: true }, series: S.map((s, i) => Object.assign({ type: 'line', showSymbol: false, lineStyle: { width: 1.6 }, color: i ? css('--fg-3') : K.issuerColor(p.issuer) }, s)),
        dataZoom: long ? [{ type: 'inside', startValue: xs.length - 260 }, { type: 'slider', height: 14, bottom: 4, startValue: xs.length - 260, labelFormatter: (i, v) => f.dshort(v) }] : [{ type: 'inside' }] };
    });
    o.charts.push(hc);
    K.seg(o.bd.querySelector('.hseg'), (isFloat ? [['price', 'цена'], ['spread', 'DM']] : isBond ? [['price', 'цена'], ['yield', 'доходность'], ['spread', 'спред']] : []).concat(isLinker && (H.bei || H.cpi) ? [['infl', H.cpi ? 'BEI/IR/ИПЦ' : 'BEI/IR']] : []).concat([['notional', 'позиция'], ['dv01', 'DV01']]), mode, v => { mode = v; hc.redraw(); });
    if (perBondOk) K.seg(hunit, [['pos', 'вся позиция'], ['bond', 'на 1 бумагу']], unit, v => { unit = v; hc.redraw(); });
    // риск по бакетам
    const cids = M.curves.filter(c => p.risk[c.id].some(v => Math.abs(v) > 1)).map(c => c.id);
    const rc = K.chart(o.bd.querySelector('.rchart'), () => ({
      grid: { left: 6, right: 10, top: 26, bottom: 4, containLabel: true }, legend: { top: 0, left: 0 }, tooltip: { trigger: 'axis', valueFormatter: v => f.dv(v) },
      xAxis: { type: 'category', data: M.buckets }, yAxis: { type: 'value', unit: 'тыс ₽/бп', axisLabel: { formatter: v => K.tick(v, 1e3) } },
      series: cids.map(id => ({ name: M.curve[id].short, type: 'bar', stack: 'a', data: p.risk[id], itemStyle: { color: K.curveColors[id] } })).concat(p.cs01 ? [{ name: 'CS01', type: 'bar', data: p.cs01b, itemStyle: { color: K.curveColors.CS01 } }] : []),
    }));
    o.charts.push(rc);
    K.cardTableTools(o.bd, p);
    K.provenanceSection(o.bd.querySelector('.prov'), p.id);  // «Откуда данные» (TDM#617): свёрнут, грузится при раскрытии
    if (isBond) {
      K.flows(o.bd.querySelector('.cfs'), p);
    }
    if (again) o.bd.scrollTop = keepScroll;
    return o;
  };

  // ---------- имя бумаги: алиас по ISIN (батч 1, п. 3, R33) ----------
  // p.name — алиас ?? биржевое имя (p.exchName); алиас хранится на сервере по ISIN (M.aliasApi: PUT
  // /api/v1/instruments/alias, только с компьютера сервера; в демо — в памяти страницы) и подставляется во все позиции
  // бумаги и на все экраны (события 'alias' и 'filter': страницы перерисовываются, поиск ищет по обоим именам)
  K.aliasOf = isin => (isin && M.aliases && M.aliases[isin] && M.aliases[isin].alias) || null;
  K.aliasRow = r => {
    if (!r || !r.isin) return r;
    if (r.exchName === undefined) r.exchName = r.name ?? null;
    r.alias = K.aliasOf(r.isin);
    r.name = r.alias || r.exchName;
    return r;
  };
  K.aliasRows = rows => { (rows || []).forEach(K.aliasRow); return rows; };
  K.renameKnown = () => {
    [M.universeRub, M.universeFx, M.marketMovers, M.pnlClosed, M.prevRun && M.prevRun.closed].forEach(K.aliasRows);
    if (M.marketCal && M.marketCal.renameCal) M.marketCal.renameCal();
  };
  K.renameKnown();

  K.setAlias = (isin, alias, meta) => {
    alias = alias || null;
    M.noteAliasEdit?.(isin);
    if (M.aliases) { if (alias) M.aliases[isin] = Object.assign({ alias }, meta || {}); else delete M.aliases[isin]; }
    M.positions.forEach(p => {
      if (p.isin !== isin) return;
      p.alias = alias; p.name = alias || p.exchName;
      p.searchText = (M.searchPrefix ? M.searchPrefix(p) : alias ? alias.toLowerCase() + ' ' : '') + (p.searchBase != null ? p.searchBase : p.searchText);
    });
    K.renameKnown();
    K.patchNames();
    fire('alias'); fire('filter', { names: true });
  };
  // короткое имя (TDM#776): своё по ISIN ?? биржевое (p.exchShort); то же, что K.setAlias, для p.shortOwn / p.shortName
  K.setShort = (isin, name, meta) => {
    name = name || null;
    if (M.shortNames) { if (name) M.shortNames[isin] = Object.assign({ shortName: name }, meta || {}); else delete M.shortNames[isin]; }
    M.positions.forEach(p => {
      if (p.isin !== isin) return;
      p.shortOwn = name; p.shortName = name || p.exchShort || null;
      p.searchText = (M.searchPrefix ? M.searchPrefix(p) : name ? name.toLowerCase() + ' ' : '') + (p.searchBase != null ? p.searchBase : p.searchText);
    });
    fire('alias'); fire('filter');
  };
  // Запасная кривая в позиции (extra.curve_proxy прогона, lib/real.js).
  K.offReportTag = r => r && r.offReport ? ' <span class="k-tag" title="вне отчёта позиций: оценена по условиям сделки">вне</span>' : '';
  K.curveProxyTag = r => r && r.curveProxy ? ' <span class="k-tag k-proxy" title="' + esc(r.curveProxy) + '">' +
    esc(!r.curveProxyId || r.curveProxyId === 'RUB OFZ' ? 'прокси RUB OFZ' : 'запасная ' + r.curveProxyId) + '</span>' : '';
  K.curveProxyNote = p => p && p.curveProxy ? '<div class="k-note curve-proxy" style="overflow-wrap:anywhere;margin:8px 0;color:var(--warn)"><b>Кривая:</b> ' + esc(p.curveProxy) + '</div>' : '';
  // нет PnL позиции (R10, #31): причина сервера (pnl.reasonText; смена кривой дисконтирования — с кривыми вчера и сегодня)
  K.pnlWhy = p => p && p.pnl && p.pnl.available === false ? p.pnl.reason || null : null;
  K.pnlWhyNote = p => K.pnlWhy(p) ? '<div class="k-note pnl-why" style="overflow-wrap:anywhere;margin:4px 0 8px"><b>Нет PnL:</b> ' + esc(K.pnlWhy(p)) + '</div>' : '';
  // PnL на допущении (#576): вместо «нет PnL» — число и пометка, что принято (pnl.assumption, текст сервера)
  K.pnlAssumed = p => p && p.pnl && p.pnl.available !== false ? p.pnl.assumption || null : null;
  K.pnlAssumeMark = p => K.pnlAssumed(p) ? ' <sup class="k-assume" title="' + esc('допущение: ' + K.pnlAssumed(p)) + '">~</sup>' : '';
  K.pnlAssumeNote = p => K.pnlAssumed(p) ? '<div class="k-note pnl-assume" style="overflow-wrap:anywhere;margin:4px 0 8px;color:var(--warn)"><b>PnL на допущении:</b> ' + esc(K.pnlAssumed(p)) + '</div>' : '';

  // ячейка «Бумага»: у бумаги с алиасом биржевое имя — в подсказке
  // Ячейка позиции помечена data-pn: пришли алиасы (TDM#629) — K.patchNames меняет имя в уже нарисованных таблицах на месте
  K.aliasTip = r => r?.alias && r.exchName && r.exchName !== r.alias ? 'биржевое имя: ' + r.exchName : '';
  K.nameTooltip = r => {
    const tip = K.aliasTip(r);
    return '<b>' + esc(r.name) + '</b>' + (tip ? '<br>' + esc(tip) : '');
  };
  K.nameCell = (r, v) => {
    const pos = r && M.pos[r.id], t = esc(v == null ? (r && r.name) : v), mark = r && r.isin && (pos === r || (pos && Object.getPrototypeOf(r) === pos)) && (v == null || v === r.name) ? ' data-pn="' + esc(String(r.id)) + '"' : '';
    const tip = K.aliasTip(r);
    return mark || tip ? '<span' + mark + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + t + '</span>' : t;
  };
  // Имена в уже нарисованном: ячейки K.nameCell (data-pn) и элементы с data-card (строка таблицы, ссылка, подпись), чей текст —
  // биржевое имя бумаги: заменяются на месте, страница целиком не перерисовывается (она тяжёлая: C03 — секунда)
  // ячейка «Кор. имя» (TDM#776): своё короткое имя или биржевое; своё — с биржевым в подсказке; нет имени — «—»; data-ps — как data-pn
  K.shortCell = (r, v) => {
    const pos = r && M.pos[r.id], val = v === undefined ? (r && r.shortName) : v;
    const mark = r && r.isin && (pos === r || (pos && Object.getPrototypeOf(r) === pos)) && val === r.shortName ? ' data-ps="' + esc(String(r.id)) + '"' : '';
    const tip = r && r.shortOwn && r.exchShort && r.exchShort !== r.shortOwn ? ' title="' + esc('биржевое короткое имя: ' + r.exchShort) + '"' : '';
    const t = val ? esc(val) : '<span class="mut3">—</span>';
    return mark || tip ? '<span' + mark + tip + '>' + t + '</span>' : t;
  };
  // «Имя»: своё короткое, алиас, биржевое короткое, биржевое полное. data-pi обновляет ячейку через K.patchNames.
  K.shownName = r => (r && (r.shortOwn || r.alias || r.exchShort || r.exchName || r.name)) || '';
  K.shownNameTip = r => {
    const shown = K.shownName(r);
    if (!shown) return '';
    const full = r.alias || r.exchName || r.name, tip = [shown];
    if (full && full !== shown) tip.push('полное название: ' + full);
    const source = K.aliasTip(r);
    if (source) tip.push(source);
    if (r.shortOwn && r.exchShort && r.exchShort !== shown) tip.push('биржевое короткое имя: ' + r.exchShort);
    return tip.join('\n');
  };
  K.shownNameCell = (r, v) => {
    const pos = r && M.pos[r.id], val = v === undefined ? K.shownName(r) : v;
    const mark = r && r.isin && (pos === r || (pos && Object.getPrototypeOf(r) === pos)) && val === K.shownName(r) ? ' data-pi="' + esc(String(r.id)) + '"' : '';
    return val ? '<span class="k-shown-name"' + mark + ' title="' + esc(K.shownNameTip(r)) + '">' + esc(val) + '</span>' :
      '<span class="mut3">—</span>';
  };
  K.patchNames = () => {
    K._gen++;  // память ячеек таблиц — заново; длинные таблицы (K.vwin): строки окна — сразу, остальные при показе
    VW.forEach(w => w.repaint());
    document.querySelectorAll('[data-ps]').forEach(el => {
      const p = M.pos[el.dataset.ps]; if (!p) return;
      el.innerHTML = p.shortName ? esc(p.shortName) : '<span class="mut3">—</span>';
      if (p.shortOwn && p.exchShort && p.exchShort !== p.shortOwn) el.title = 'биржевое короткое имя: ' + p.exchShort; else el.removeAttribute('title');
    });
    document.querySelectorAll('[data-pi]').forEach(el => {
      const p = M.pos[el.dataset.pi]; if (!p) return;
      el.innerHTML = K.shownName(p) ? esc(K.shownName(p)) : '<span class="mut3">—</span>';
      const tip = K.shownNameTip(p); if (tip) el.title = tip; else el.removeAttribute('title');
    });
    document.querySelectorAll('[data-pn]').forEach(el => {
      const p = M.pos[el.dataset.pn]; if (!p) return;
      if (el.textContent !== p.name) el.textContent = p.name;
      if (p.alias && p.exchName && p.exchName !== p.alias) el.title = 'биржевое имя: ' + p.exchName; else el.removeAttribute('title');
    });
    document.querySelectorAll('[data-card]').forEach(el => {
      const p = M.pos[el.dataset.card]; if (!p || !p.alias || p.alias === p.exchName) return;
      Array.from(el.tagName === 'TR' ? el.children : [el]).forEach(c => { if (!c.children.length && c.textContent === p.exchName) c.textContent = p.name; });
    });
  };
  // Два имени бумаги, одна машинерия правки (✎, ⟲, «Биржевое»): алиас (полное имя, R33) и короткое имя (TDM#776). Описание вида:
  // api — M.aliasApi / M.shortNameApi; shown, own, exch — что показано, своё и биржевое; field — поле истории ответа сервера; set —
  // подстановка во все позиции бумаги
  const NAME_ALIAS = {
    api: () => M.aliasApi, shown: p => p.name, own: p => p.alias, exch: p => p.exchName, exchTip: 'биржевое имя', field: 'alias', max: 120,
    editTip: 'переименовать бумагу (алиас по ISIN — на всех экранах)', histTip: 'история имени', histTitle: 'История имени', clearTxt: 'Биржевое имя',
    clearTip: 'убрать алиас: снова биржевое имя', hint: 'пусто — биржевое имя', set: (isin, v, meta) => K.setAlias(isin, v, meta), empty: '',
  };
  const NAME_SHORT = {
    api: () => M.shortNameApi, shown: p => p.shortName, own: p => p.shortOwn, exch: p => p.exchShort, exchTip: 'биржевое короткое имя', field: 'short_name', max: 40,
    editTip: 'изменить короткое имя бумаги (по ISIN — на всех экранах)', histTip: 'история короткого имени', histTitle: 'История короткого имени',
    clearTxt: 'Биржевое', clearTip: 'убрать своё короткое имя: снова биржевое', hint: 'пусто — биржевое короткое имя', set: (isin, v, meta) => K.setShort(isin, v, meta),
    empty: '<span class="mut3">—</span>',
  };
  const canAlias = (p, nk) => !!(p && p.isin && (nk || NAME_ALIAS).api());
  const nameView = (p, nk) => {
    const api = nk.api(), ro = api && api.editable === false, own = nk.own(p), exch = nk.exch(p), shown = nk.shown(p);
    return '<span class="k-nm-v">' + (shown ? esc(shown) : nk.empty) + '</span>' +
      (own && exch && exch !== own ? ' <span class="k-exch" title="' + esc(nk.exchTip) + '">' + esc(exch) + '</span>' : '') +
      (canAlias(p, nk) ? '<span class="k-alias-tools">' +
        '<button class="k-ico" data-al="edit"' + (ro ? ' disabled title="' + esc('только чтение: ' + api.readOnlyReason) + '"' : ' title="' + esc(nk.editTip) + '"') + ' data-ti="' + esc(nk.editTip) + '">✎</button>' +
        '<button class="k-ico" data-al="hist" title="' + esc(nk.histTip) + '">⟲</button></span>' : '');
  };
  const aliasView = p => nameView(p, NAME_ALIAS);
  K.aliasName = p => '<span class="k-nm">' + aliasView(p) + '</span>';
  // строка карточки «Короткое имя» (TDM#776): значение, ✎, ⟲; у позиции без ISIN (деривативы) строки нет. K.shortBind — правка на месте
  K.shortRow = p => canAlias(p, NAME_SHORT) ? '<div class="k-shortrow"><span class="mut3">Короткое имя</span> <span class="k-nm">' + nameView(p, NAME_SHORT) + '</span></div>' : '';
  // права на правку уточнились (ответ входа пришёл позже, чем нарисовали карточку, TDM#777): ✎ в уже открытых карточках — на месте
  K.refreshNameTools = () => document.querySelectorAll('[data-al=edit]').forEach(b => {
    const api = M.nameRights || M.aliasApi, ro = api && api.editable === false;
    b.disabled = !!ro; b.title = ro ? 'только чтение: ' + api.readOnlyReason : (b.dataset.ti || b.title);
  });
  const WHO = { local: 'этот компьютер', demo: 'демо' };
  const stamp = s => { if (!s) return '—'; const d = new Date(s); if (isNaN(d)) return esc(s); const z = n => String(n).padStart(2, '0'); return z(d.getDate()) + '.' + z(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); };
  // ответы сервера (английские) — по-русски; незнакомое — как есть
  const aliasWhy = m => [[/control characters/, 'в имени управляющие символы'], [/longer than (\d+)/, 'имя длиннее $1 знаков'],
    [/not an ISIN/, 'ISIN бумаги не принят сервером'], [/invalid request parameters/, 'неверный запрос']].reduce((s, [re, ru]) => re.test(m) ? m.match(re)[0].replace(re, ru) : s, m);
  let aliasPop = null;
  function closeAliasPop() { if (aliasPop) { aliasPop.remove(); aliasPop = null; } }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && aliasPop) { closeAliasPop(); e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  document.addEventListener('mousedown', e => { if (aliasPop && !aliasPop.contains(e.target) && !(e.target.closest && e.target.closest('[data-al=hist]'))) closeAliasPop(); }, true);
  // история имени: всплывающий список ревизий (новые сверху)
  K.aliasHistory = function (p, anchor, nk) {
    nk = nk || NAME_ALIAS;
    closeAliasPop();
    const pop = aliasPop = h('div', 'k-alias-pop');
    pop.innerHTML = '<div class="hd">' + nk.histTitle + ' <span class="mono mut3">' + esc(p.isin) + '</span></div><div class="bd"><div class="mut3">загрузка…</div></div>';
    document.body.appendChild(pop);
    if (anchor && anchor.getBoundingClientRect) {
      const r = anchor.getBoundingClientRect();
      pop.style.top = Math.round(r.bottom + 4) + 'px';
      pop.style.left = Math.round(Math.max(8, Math.min(r.left, (window.innerWidth || 1200) - 380))) + 'px';
    }
    return nk.api().history(p.isin).then(revs => {
      if (aliasPop !== pop) return;
      const bd = pop.querySelector('.bd');
      if (revs == null) { bd.innerHTML = '<div class="neg">история недоступна</div>'; return; }
      bd.innerHTML = (revs.length ? '<table class="k-tbl k-compact"><tbody>' + revs.map(r => '<tr><td class="mut">' + stamp(r.changed_at) + '</td><td class="mut3">' + esc(WHO[r.changed_by] || r.changed_by || '—') + '</td><td>' +
        (r[nk.field] ? esc(r[nk.field]) : '<span class="mut3">сброшено — ' + nk.exchTip + '</span>') + '</td></tr>').join('') + '</tbody></table>' : '<div class="mut3">имя не менялось</div>') +
        '<div class="mut3 ft">' + nk.exchTip + ': ' + esc(nk.exch(p) || '—') + '</div>';
    });
  };
  // правка на месте: el — заголовок с K.aliasName(p) (для короткого имени — строка K.shortRow(p), K.shortBind); onSaved — после
  // сохранения (заголовок уже перерисован); nk — какое имя правим (по умолчанию алиас)
  K.aliasBind = function (el, p, onSaved, nk) {
    nk = nk || NAME_ALIAS;
    const wrap = el && el.querySelector && el.querySelector('.k-nm');
    if (!wrap || !canAlias(p, nk)) return;
    const view = () => { wrap.innerHTML = nameView(p, nk); wire(); };
    function wire() {
      const ed = wrap.querySelector('[data-al=edit]'), hs = wrap.querySelector('[data-al=hist]');
      if (ed) ed.onclick = e => { e.stopPropagation(); edit(); };
      if (hs) hs.onclick = e => { e.stopPropagation(); if (aliasPop) closeAliasPop(); else K.aliasHistory(p, hs, nk); };
    }
    function edit() {
      closeAliasPop();
      const api = nk.api();
      wrap.innerHTML = '<span class="k-alias-ed"><input class="k-input" maxlength="' + nk.max + '" placeholder="' + esc(nk.exch(p) || '') + '" value="' + esc(nk.own(p) || '') + '">' +
        '<button class="k-btn pri" data-al="save">Сохранить</button>' + (nk.own(p) ? '<button class="k-btn" data-al="clear" title="' + esc(nk.clearTip) + '">' + nk.clearTxt + '</button>' : '') +
        '<button class="k-btn" data-al="cancel">Отмена</button><span class="k-alias-msg mut3">' + nk.hint + ' · Enter — сохранить · Esc — отмена' + (api.demo ? ' · демо: до перезагрузки' : '') + '</span></span>';
      const inp = wrap.querySelector('input'), msg = wrap.querySelector('.k-alias-msg');
      const busy = b => wrap.querySelectorAll('button[data-al=save],button[data-al=clear],input').forEach(x => x.disabled = b);
      const save = raw => {
        busy(true); msg.className = 'k-alias-msg mut3'; msg.textContent = 'сохранение…';
        return api.put(p.isin, raw).then(r => {
          if (r.status === 200 && r.body) {
            nk.set(p.isin, r.body[nk.field], { changedBy: r.body.changed_by, changedAt: r.body.changed_at });
            view(); if (onSaved) onSaved(r.body);
            return;
          }
          const why = aliasWhy((r.body && r.body.message) || ('ошибка ' + r.status));
          if (r.status === 403) {  // нет права (роль, не компьютер сервера): дальше только чтение, имя — как есть
            api.editable = false; K.refreshNameTools();  // ✎ всех открытых карточек (алиас и короткое имя) гаснут сразу
            msg.className = 'k-alias-msg warn'; msg.textContent = 'только чтение: ' + api.readOnlyReason;
            wrap.querySelectorAll('button[data-al=save],button[data-al=clear],input').forEach(x => x.disabled = true);
            return;
          }
          busy(false);
          msg.className = 'k-alias-msg neg'; msg.textContent = (r.status === 422 ? 'не принято: ' : 'не сохранено: ') + why;
          inp.focus();
        });
      };
      inp.onkeydown = e => {
        e.stopPropagation();  // Esc не закрывает карточку, стрелки и Enter не ходят по таблице (C03)
        if (e.key === 'Enter') { e.preventDefault(); save(inp.value); }
        if (e.key === 'Escape') { e.preventDefault(); view(); }
      };
      wrap.querySelector('[data-al=save]').onclick = e => { e.stopPropagation(); save(inp.value); };
      const cl = wrap.querySelector('[data-al=clear]'); if (cl) cl.onclick = e => { e.stopPropagation(); save(null); };
      wrap.querySelector('[data-al=cancel]').onclick = e => { e.stopPropagation(); view(); };
      if (inp.focus) { inp.focus(); if (inp.select) inp.select(); }
    }
    wire();
    return { edit, view };
  };
  K.shortBind = (el, p, onSaved) => K.aliasBind(el, p, onSaved, NAME_SHORT);

  // все потоки позиции до погашения: на прогоне — график выпуска с сервера (M.posFlows), иначе потоки набора данных;
  // потоки после оферты, к которой оценена бумага, приглушены: они будут, если бумагу не предъявят
  // K.flows(el, p): сразу — потоки набора данных, затем, когда сервер ответит, — весь график; графика нет — потоки
  // прогона и причина словами, сбой запроса — сообщение в карточке (M.posFlows: {flows, reason, error}, #288)
  K.flows = function (el, p) {
    const own = () => M.cashflows.filter(c => c.pos === p.id);
    el.innerHTML = K.flowsTable(p, own(), !!M.posFlows);
    K.cardTableTools(el, p);
    if (M.posFlows) M.posFlows(p.id).then(x => {
      if (!el.isConnected || el.dataset.pos !== String(p.id)) return;
      x = x || {};
      el.innerHTML = x.flows ? K.flowsTable(p, x.flows, false, null, x.note) : K.flowsTable(p, own(), false, x.error ? { error: x.error } : x.reason || null);
      K.cardTableTools(el, p);
    });
    el.dataset.pos = p.id;
  };
  // why — почему нет всего графика выпуска (показаны потоки прогона или их тоже нет): текст причины или {error} — сбой;
  // тогда прямо: «расписание до <дата>, полное недоступно: <причина>» (#166). note — откуда весь график, если не из статики
  K.flowsTable = function (p, cf, loading, why, note) {
    const err = why && why.error;
    const offer = p.offer || p.yieldDate || null;
    const KIND = { cpn: 'купон', amort: 'амортизация', mat: 'погашение', put: 'пут-оферта', call: 'колл' };
    if (!cf.length) return '<div class="k-empty">' + (loading ? 'загрузка потоков…' : err ? 'потоки не загружены: ' + esc(err) + (err === M.RUN_GONE ? ' · ' + K.reloadLink() : '') : 'потоков нет' + (why ? ': ' + esc(why) : '')) + '</div>';
    const sum = cf.reduce((s, c) => s + (c.kind === 'put' || c.kind === 'call' || c.amountRub == null ? 0 : c.amountRub), 0);
    return (why ? '<div class="mut" style="font-size:11px;margin-bottom:4px">Расписание до ' + f.date(cf[cf.length - 1].date) + ', полное недоступно: ' + esc(err || why) + '. Показаны потоки прогона.</div>' : '') +
      (note ? '<div class="mut3" style="font-size:11px;margin-bottom:4px">' + esc(note) + '</div>' : '') +
      '<div class="mut3" style="font-size:11px;margin-bottom:4px">' + (loading ? 'загрузка всех потоков… · ' : '') + cf.length + ' потоков до ' + f.date(cf[cf.length - 1].date) +
      (offer ? ' · после оферты ' + f.date(offer) + ' — бледнее' : '') + ' · оферта — номинал к предъявлению, в сумму не входит</div>' +
      '<div style="max-height:360px;overflow:auto"><table class="k-tbl k-cflows"><thead><tr><th>Дата</th><th>Тип</th><th class="n">Сумма, ' + p.ccy + '</th><th class="n">≈ mm ₽</th></tr></thead><tbody>' +
      cf.map(c => '<tr' + (offer && c.date > offer ? ' style="opacity:.55"' : '') + '><td data-date="' + esc(c.date) + '">' + f.date(c.date) + '</td><td>' + (c.amort ? 'амортизация' : KIND[c.kind] || c.kind) + (c.est ? ' <span class="mut3">прогноз</span>' : '') + '</td><td class="n">' + f.n(c.amount, 0) + '</td><td class="n">' + f.mn(c.amountRub, 1) + '</td></tr>').join('') +
      '</tbody><tfoot><tr><td></td><td>Итого без оферт</td><td></td><td class="n">' + f.mn(sum, 1) + '</td></tr></tfoot></table></div>';
  };

  // ---------- «Откуда данные» карточки позиции (TDM#617) ----------
  // K.provenanceSection(el, id): кнопка «Откуда данные», раздел свёрнут; при первом раскрытии — запрос M.posProvenance(id)
  // (/api/v1/positions/provenance; до раскрытия ничего не спрашивается), дальше раскрытие и сворачивание — без запросов.
  // Внутри: источники сделки (есть ли по ней данные, набор данных, код источника адаптера, файл, дата отчёта, когда
  // загружен), расхождения словами и рыночные данные оценки (есть / заменена / устарела / нет). Чего прогон не записал —
  // «нет сведений», отсутствующие данные — «нет данных», не ноль. Все тексты — через esc
  const PROV_CLS = { present: 'ok', ok: 'ok', absent: 'bad', missing: 'bad', unknown: 'unk', not_needed: 'unk', pending: 'unk', replaced: 'warn', stale: 'warn' };
  const provWhen = s => s ? esc(String(s).length > 10 ? K.mskTime(s, true) : f.date(s)) : '<span class="mut3">—</span>';
  K.provenanceHtml = function (d) {
    const chip = (state, text, cls) => '<span class="k-prov-st ' + (cls || PROV_CLS[state] || 'unk') + '" data-state="' + esc(state) + '">' + esc(text || state) + '</span>';
    const part = (l, v) => v == null || v === '' ? '' : '<span class="k-prov-kv"><span class="mut3">' + l + '</span> ' + v + '</span>';
    const item = it => '<li>' + [
      it.ccy ? part('валюта', '<b>' + esc(it.ccy) + '</b>' + (it.has_row === false ? ' <span class="mut3">нет данных</span>' : '')) : '',
      it.trade_id ? part('сделка', '<span class="mono">' + esc(it.trade_id) + '</span>' + (it.leg_id ? ' <span class="mut3">нога ' + esc(it.leg_id) + '</span>' : '') + (it.product_kind ? ' <span class="mut3">' + esc(it.product_kind) + '</span>' : '')) : '',
      it.state_text ? part('в позициях дня', esc(it.state_text)) : '',
      it.level_text ? part('уровень', esc(it.level_text)) : '',
      it.has_row === false ? '' : part('набор', esc(it.dataset_name || it.dataset)),
      part('источник', it.source ? '<span class="mono">' + esc(it.source) + '</span>' : null),
      part('откуда', it.origin_text ? esc(it.origin_text) + (it.feed_title ? ' · ' + esc(it.feed_title) : '') : null),
      part('файл', it.file_name ? '<span class="mono">' + esc(it.file_name) + '</span>' : null),
      part('строка', it.ref ? esc(it.ref) : null),
      it.has_row === false ? '' : part('отчёт за', provWhen(it.report_date)),
      it.has_row === false ? '' : part('загружен', provWhen(it.loaded_at)),
    ].join('') + '</li>';
    // «нет данных» у сделок дня и остатков — обычное дело (сделок по позиции не было, остатков по валюте нет): серым;
    // красным — только пробел, который мешает оценке (строки отчёта позиций, условий сделки)
    const NORMAL_ABSENCE = { trades: 1, cash_balances: 1, ocp: 1 };
    const src = s => '<div class="k-prov-src" data-src="' + esc(s.key) + '"><div class="k-prov-h"><b>' + esc(s.name) + '</b>' +
      (s.level && s.level !== 'deal' ? ' <span class="k-tag">' + esc(s.level_text || 'по книге и валюте') + '</span>' : '') + ' ' +
      chip(s.state, s.state_text, s.state === 'absent' && NORMAL_ABSENCE[s.key] ? 'unk' : null) +
      '<span class="mut" style="flex:1 1 200px">' + esc(s.text) + '</span></div>' +
      (s.items && s.items.length ? '<ul class="k-prov-items">' + s.items.map(item).join('') + '</ul>' : '') + '</div>';
    const m = d.market || { items: [], notes: [] };
    return (d.mismatches && d.mismatches.length ? '<div class="k-prov-mism"><b>Расхождения:</b><ul>' + d.mismatches.map(x => '<li data-code="' + esc(x.code) + '">' + esc(x.text) + '</li>').join('') + '</ul></div>' : '') +
      '<div class="k-prov-sub">Источники</div>' + (d.sources || []).map(src).join('') +
      '<div class="k-prov-sub">Рыночные данные</div><div class="mut" style="font-size:11.5px;margin-bottom:4px">' + esc(m.text || '') + '</div>' +
      ((m.notes || []).length ? '<ul class="k-prov-notes">' + m.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' : '') +
      (m.items && m.items.length ? '<div style="overflow:auto"><table class="k-tbl k-prov-mkt"><thead><tr><th>Что</th><th>Состояние</th><th>Пояснение</th></tr></thead><tbody>' +
        m.items.map(i => '<tr data-id="' + esc(i.id) + '"><td>' + esc(i.name || i.id) + (i.name && i.name !== i.id ? ' <span class="mut3 mono">' + esc(i.id) + '</span>' : '') + '</td><td>' + chip(i.state, i.state_text) + '</td><td class="k-prov-why">' + esc(i.text || '') + '</td></tr>').join('') +
        '</tbody></table></div>' : m.basis === 'none' ? '' : '<div class="k-empty">нет сведений</div>');  // «не использовались» — без списка
  };
  K.provenanceSection = function (el, id) {
    if (!el) return;
    el.innerHTML = '<div class="k-provsec"><button type="button" class="k-btn k-prov-btn" aria-expanded="false">Откуда данные <span class="k-prov-ar">▸</span></button><div class="k-prov-bd" hidden></div></div>';
    el.dataset.pos = id;
    const btn = el.querySelector('.k-prov-btn'), bd = el.querySelector('.k-prov-bd');
    let asked = false;
    const load = () => {
      asked = true;
      bd.innerHTML = '<div class="k-empty">загрузка…</div>';
      if (!M.posProvenance) { bd.innerHTML = '<div class="k-empty">нет сведений: сервер не отдаёт, откуда данные</div>'; return; }
      M.posProvenance(id).then(x => {
        if (!el.isConnected || el.dataset.pos !== String(id)) return;
        x = x || {};
        if (x.gone) { asked = false; bd.innerHTML = '<div class="k-empty k-prov-gone">' + esc(x.error) + ' · ' + K.reloadLink() + '</div>'; return; }  // прогон страницы заменён (TDM#675)
        if (x.error || !x.data) { asked = false; bd.innerHTML = '<div class="k-empty">не загружено: ' + esc(x.error || 'нет ответа') + '</div>'; return; }
        bd.innerHTML = K.provenanceHtml(x.data);
      });
    };
    btn.onclick = e => {
      e.stopPropagation();
      const open = bd.hidden;
      bd.hidden = !open; btn.setAttribute('aria-expanded', String(open));
      el.querySelector('.k-prov-ar').textContent = open ? '▾' : '▸';
      if (open && !asked) load();
    };
  };

  // ---------- палитра поиска ----------
  let palEl = null, cmds = [];
  K.commands = list => { cmds = cmds.concat(list); };
  function closePal() { if (palEl) { palEl.remove(); palEl = null; } }
  K.palette = function () {
    if (palEl) return;
    palEl = h('div', 'k-pal'); palEl.innerHTML = '<input placeholder="бумага, ISIN, номер сделки, эмитент, книга, валюта, экран…"><div class="res"></div><div class="ft"><span>↑↓ выбор</span><span>Enter открыть</span><span>Esc закрыть</span></div>';
    document.body.appendChild(palEl);
    const inp = palEl.querySelector('input'), res = palEl.querySelector('.res'); let items = [], sel = 0;
    function run(q) {
      q = q.toLowerCase().trim(); const words = q.split(/\s+/).filter(Boolean);
      const m = s => words.every(w => s.includes(w));
      items = [];
      cmds.forEach(c => { if (!q || m(c.label.toLowerCase())) items.push({ k: 'экран', t: c.label, r: c.hint || '', run: c.run }); });
      if (K.source === 'empty') { items = items.slice(0, 60); sel = 0; return paint(); }  // прогона нет (#319): только экраны, не демо-набор
      M.issuers.forEach(i => { const L = M.positions.filter(p => p.issuer === i.id); if (L.length && q && m((i.name + ' ' + i.short + ' ' + i.sector).toLowerCase())) items.push({ k: 'эмитент', t: i.name, r: L.length + ' поз · DV01 ' + f.dv(M.sum(L, 'dv01')), run: () => K.drill({ title: 'Эмитент ' + i.short, unit: 'mm ₽ MV', fmt: v => f.mn(v, 1), list: L, val: p => M.deal(p) ? p.notionalRub : p.mv }) }); });
      M.books.forEach(b => { if (q && m((b.id + ' ' + b.name + ' ' + b.desk).toLowerCase())) items.push({ k: 'книга', t: b.name + ' · ' + b.id, r: 'фильтр шапки', run: () => K.setFilter({ books: [b.id] }) }); });
      M.positions.forEach(p => { if (q && m(p.searchText)) items.push({ k: 'позиция', t: p.name, r: p.ccy + ' · ' + p.book + ' · ' + p.id + ' · DV01 ' + f.dv(p.dv01), run: () => K.card(p.id) }); });
      items = items.slice(0, 60); sel = 0; paint();
    }
    function paint() { res.innerHTML = items.map((it, i) => '<div class="it' + (i === sel ? ' sel' : '') + '" data-i="' + i + '"><span class="k">' + it.k + '</span><span class="m">' + esc(it.t) + '</span><span class="r">' + esc(it.r) + '</span></div>').join('') || '<div class="k-empty">ничего</div>'; res.querySelectorAll('.it').forEach(e => e.onclick = () => go(+e.dataset.i)); const s = res.querySelector('.sel'); if (s) s.scrollIntoView({ block: 'nearest' }); }
    function go(i) { const it = items[i]; closePal(); if (it) it.run(); }
    inp.oninput = () => run(inp.value);
    inp.onkeydown = e => { if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); } else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); } else if (e.key === 'Enter') go(sel); };
    setTimeout(() => document.addEventListener('click', function cl(e) { if (palEl && !palEl.contains(e.target)) { closePal(); document.removeEventListener('click', cl); } }), 0);
    run(''); inp.focus();
  };

  // ---------- подсказка ----------
  let tip = null;
  K.tip = (e, html) => { if (!tip) { tip = h('div', 'k-tip'); document.body.appendChild(tip); } if (!html) { tip.style.display = 'none'; return; } tip.innerHTML = html; tip.style.display = 'block'; const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8); tip.style.left = x + 'px'; tip.style.top = y + 'px'; };

  // ---------- готовые блоки ----------
  // сводная таблица рисков: строки — валюта → гос/корп/деривативы → тип, колонки — кривые; значения кликабельны.
  // Раскраска (переключатель над таблицей, запоминается): по типу (фон строки и цвет подписи), тепловая, по знаку, без цвета.
  K.RISK_COLOR = [['type', 'по типу'], ['heat', 'тепловая'], ['sign', 'по знаку'], ['none', 'без цвета']];
  K.riskColor = (() => { try { return localStorage.getItem('concepts-riskcolor') || 'type'; } catch (e) { return 'type'; } })();
  const tint = (hex, a) => hex && hex[0] === '#' && hex.length === 7 ? hex + Math.round(a * 255).toString(16).padStart(2, '0') : 'transparent';
  K.riskMatrix = function (el, opt) {
    opt = opt || {};
    const box = h('div', 'k-rm'); const bar = h('div', 'k-rm-bar');
    el.innerHTML = ''; if (opt.controls !== false) el.appendChild(bar); el.appendChild(box);
    if (opt.controls !== false) {
      bar.append(h('span', 'mut', 'цвет:'));
      const sb = h('span'); bar.appendChild(sb);
      K.seg(sb, K.RISK_COLOR, K.riskColor, v => { K.riskColor = v; try { localStorage.setItem('concepts-riskcolor', v); } catch (e) { } fire('riskcolor'); });
      bar.appendChild(h('span', 'k-note', 'тыс ' + K.SYM[K.repr] + '/бп · щелчок по цифре — из чего она'));
    }
    function draw() {
      const mode = K.riskColor, L = K.list();
      const ccys = M.ccys.filter(c => L.some(p => p.ccy === c));
      // колонки — кривые валют строк и любые кривые с риском (нога USD/CNY-кросса на кривой юаня видна и без юаневых позиций)
      const cols = [], used = id => L.some(p => p.dv01ByCurve[id]);
      M.ccys.forEach(c => M.curves.filter(x => x.ccy === c && (ccys.includes(c) || used(x.id))).forEach(x => cols.push(x)));
      M.curves.filter(x => !cols.includes(x) && used(x.id)).forEach(x => cols.push(x));
      const curCols = opt.curves ? cols.filter(c => opt.curves.includes(c.id)) : cols;
      const allMax = Math.max(1, ...M.typeRows.map(t => Math.abs(M.sum(L.filter(p => p.group + '.' + p.kind === t.id), 'dv01'))));
      const num = (v, spec, bold) => Math.abs(v) < 500 ? '<span class="mut3">·</span>' : (bold ? '<b>' : '') + K.d(spec, null, '') + (bold ? '</b>' : '');
      let html = '<table class="k-tbl k-compact"><thead><tr><th>Валюта / тип</th><th class="n" title="' + esc(K.tips.dv01) + '"><span class="k-hint">DV01</span></th>' +
        curCols.map(c => '<th class="n" title="' + esc(K.curveTip(c.id) || c.name) + '">' + (ccys.length > 1 ? '<span class="mut3">' + c.ccy + '</span> ' : '') + esc(c.short) + '</th>').join('') +
        '<th class="n" title="' + esc(K.tips.cs01) + '"><span class="k-hint">CS01</span></th><th class="n">MV, mm ₽</th></tr></thead><tbody>';
      // foot — строка «Итого» (липкая, #210): без полупрозрачного фона тепловой карты, иначе сквозь неё видны строки;
      // метка K.HEAT_PLAIN без фона — красный в ней того же оттенка, что в ячейках карты (#265)
      const row = (label, list, lvl, color, ccy, foot) => {
        const dv = M.sum(list, 'dv01'), cs = M.sum(list, 'cs01'), mv = M.sum(list, p => M.deal(p) ? 0 : p.mv);
        const heat = mode === 'heat' && !foot, cellStyle = v => mode === 'heat' ? (foot ? K.HEAT_PLAIN : K.heatRisk(v, allMax)) : mode === 'sign' ? 'color:' + (v < 0 ? 'var(--accent)' : 'var(--warn)') : '';
        const rowBg = mode === 'type' ? (color ? tint(color, 0.10) : ccy ? tint(K.ccyColor(ccy), 0.16) : '') : '';
        const lab = mode === 'type' && color ? '<span style="color:' + color + '">' + label + '</span>' : (color && mode !== 'type' ? '<b style="color:' + color + '">●</b> ' : '') + (mode === 'type' && color ? '' : label);
        return '<tr class="' + (lvl === 0 ? 'grp' : '') + '"' + (rowBg ? ' style="background:' + rowBg + '"' : '') + '><td style="padding-left:' + (6 + lvl * 12) + 'px">' + lab + ' <span class="mut3">' + list.length + '</span></td>' +
          '<td class="n" style="' + cellStyle(dv) + '">' + num(dv, { title: label.replace(/<[^>]+>/g, '') + ' · DV01', unit: 'тыс ₽/бп', list, val: 'dv01' }, true) + '</td>' +
          curCols.map(c => { const v = M.sum(list, p => p.dv01ByCurve[c.id]); return '<td class="n" style="' + cellStyle(v) + '">' + num(v, { title: label.replace(/<[^>]+>/g, '') + ' · ' + c.short, unit: 'тыс ₽/бп', list, val: p => p.dv01ByCurve[c.id] }) + '</td>'; }).join('') +
          '<td class="n" style="' + (heat ? K.heatMono(cs, allMax, '227,179,65') : cellStyle(cs)) + '">' + (cs ? num(cs, { title: label.replace(/<[^>]+>/g, '') + ' · CS01', unit: 'тыс ₽/бп', list, val: 'cs01' }) : '<span class="mut3">·</span>') + '</td>' +
          '<td class="n">' + (mv ? K.d({ title: label.replace(/<[^>]+>/g, '') + ' · MV', unit: 'mm ₽', fmt: v => f.mn(v, 0), list, val: p => M.deal(p) ? 0 : p.mv, color: false }) : '<span class="mut3">·</span>') + '</td></tr>';
      };
      ccys.forEach(c => {
        const Lc = L.filter(p => p.ccy === c);
        html += row(K.ccyTag(c) + ' ' + K.ccyName(c), Lc, 0, null, c);
        K.GROUPS.forEach(g => {
          const Lg = Lc.filter(p => p.group === g); if (!Lg.length) return;
          const kinds = M.typeRows.filter(t => t.group === g && Lg.some(p => p.kind === t.kind));
          if (kinds.length > 1) { html += row(M.groupLabel[g], Lg, 1); kinds.forEach(t => html += row(t.label, Lg.filter(p => p.kind === t.kind), 2, K.kindColor[t.kind])); }
          else kinds.forEach(t => html += row(M.groupLabel[g] + ' · ' + t.label, Lg.filter(p => p.kind === t.kind), 1, K.kindColor[t.kind]));
        });
      });
      html += '</tbody><tfoot>' + row('Итого', L, 0, null, null, true).replace('<tr class="grp"', '<tr') + '</tfoot></table>';
      box.innerHTML = html;
      K.tableTools(box, { viewKey: opt.viewKey || 'risk-matrix', title: 'Матрица рисков, тыс ₽/бп' });
    }
    draw(); K.live(el, 'filter', draw); K.live(el, 'theme', draw); K.live(el, 'riskcolor', () => { draw(); const b = bar.querySelector('.k-seg'); if (b) b.querySelectorAll('button').forEach((x, i) => x.classList.toggle('on', K.RISK_COLOR[i][0] === K.riskColor)); });
    return { redraw: draw };
  };

  // таблица «кривая × бакет» для одной валюты: название кривой и итог закреплены слева, справа — бакеты; снизу Σ и кумулятив
  K.bucketTable = function (el, ccy, opt) {
    opt = opt || {};
    function draw() {
      const L = K.list(), mode = K.riskColor;
      const cs = M.curves.filter(c => c.ccy === ccy);
      const rows = cs.map(c => ({ label: c.short, id: c.id, vals: M.buckets.map((_, k) => M.sum(L, p => p.risk[c.id][k])) }));
      if (opt.cs01) rows.push({ label: 'CS01', id: 'CS01', vals: M.buckets.map((_, k) => M.sum(L.filter(p => p.ccy === ccy), p => p.cs01b[k])) });
      const isRate = r => r.id !== 'CS01' && M.curve[r.id].kind === 'rate';
      const tot = M.buckets.map((_, k) => rows.filter(isRate).reduce((s, r) => s + r.vals[k], 0));
      let c = 0; const cum = tot.map(v => c += v);
      const max = Math.max(1, ...rows.flatMap(r => r.vals.map(Math.abs)));
      const st = v => mode === 'heat' ? K.heatRisk(v, max) : mode === 'sign' ? 'color:' + (v < 0 ? 'var(--accent)' : 'var(--warn)') : '';
      // итоги тепловой карты — без фона, с меткой K.HEAT_PLAIN: красный того же оттенка, что в ячейках (#265)
      const tn = mode === 'heat' ? '<td class="n" style="' + K.HEAT_PLAIN + '">' : '<td class="n">';
      const cell = (v, title, rowsFn) => '<td class="n" style="' + st(v) + '">' + (Math.abs(v) < 500 ? '<span class="mut3">·</span>' : K.d({ title, unit: 'тыс ₽/бп', rows: rowsFn() }, null, '')) + '</td>';
      const rowsOf = (r, k) => L.map(p => ({ p, v: r.id === 'CS01' ? (p.ccy === ccy ? (k == null ? p.cs01 : p.cs01b[k]) : 0) : (k == null ? p.dv01ByCurve[r.id] : p.risk[r.id][k]) }));
      const rateRows = (k, cumul) => L.map(p => ({ p, v: cs.filter(x => x.kind === 'rate').reduce((s, x) => s + (cumul ? p.risk[x.id].slice(0, k + 1).reduce((a, b) => a + b, 0) : p.risk[x.id][k]), 0) }));
      el.innerHTML = '<div class="k-tbl-wrap"><table class="k-tbl k-compact k-pin2"><thead><tr><th>' + K.ccyTag(ccy) + ' кривая</th><th class="n">Итого</th>' + M.buckets.map(b => '<th class="n">' + b + '</th>').join('') + '</tr></thead><tbody>' +
        rows.map(r => {
          const col = K.curveColors[r.id], bg = mode === 'type' ? ' style="background:' + tint(col, 0.10) + '"' : '';
          return '<tr' + bg + '><td><b style="color:' + col + '">■</b> ' + K.hint(mode === 'type' ? '<span style="color:' + col + '">' + esc(r.label) + '</span>' : esc(r.label), K.curveTip(r.id)) + (r.id !== 'CS01' && M.curve[r.id].kind === 'basis' ? ' <span class="mut3">базис</span>' : '') + '</td>' +
            tn + '<b>' + K.d({ title: r.label + ' · всего', unit: 'тыс ₽/бп', rows: rowsOf(r) }, null, '') + '</b></td>' +
            r.vals.map((v, k) => cell(v, r.label + ' · ' + M.buckets[k], () => rowsOf(r, k))).join('') + '</tr>';
        }).join('') +
        '</tbody><tfoot><tr><td>Σ ставки</td>' + tn + f.dv(tot.reduce((a, b) => a + b, 0)) + '</td>' + tot.map((v, k) => tn + K.d({ title: ccy + ' ставки · ' + M.buckets[k], unit: 'тыс ₽/бп', rows: rateRows(k) }, null, '') + '</td>').join('') + '</tr>' +
        '<tr><td class="mut">кумулятив</td><td></td>' + cum.map((v, k) => tn.replace('"n"', '"n mut"') + K.d({ title: ccy + ' кумулятив до ' + M.buckets[k], unit: 'тыс ₽/бп', rows: rateRows(k, true) }, null, '') + '</td>').join('') + '</tr></tfoot></table></div>';
      K.tableTools(el, { viewKey: opt.viewKey || 'buckets-' + ccy, title: 'Риск ' + ccy + ': кривая × бакет, тыс ₽/бп' });
    }
    draw(); K.live(el, 'filter', draw); K.live(el, 'theme', draw); K.live(el, 'riskcolor', draw);
    return { redraw: draw };
  };

  // PnL-водопад: кэрри → фондирование → ставки → спред → FX → сделки → прочее → итог; столбцы кликабельны.
  // Если самая длинная подпись категории (с зазором K.WF_GAP) не помещается в ширину столбца — ширина графика без
  // K.WF_AXIS px под подписи оси, делённая на число столбцов (плитка C06 на 1366 px, #261), — подписи стоят в два ряда
  // вперемешку (чётные выше, нечётные ниже), иначе соседние слова слипаются. Широкая плитка (1920 px) — в один ряд
  K.WF_AXIS = 50; K.WF_GAP = 8;
  let wfCtx = null;
  K.labelWidth = (s, px) => {
    try { if (!wfCtx) wfCtx = document.createElement('canvas').getContext('2d'); } catch (e) { }
    if (!wfCtx || !wfCtx.measureText) return String(s).length * px * 0.6;
    wfCtx.font = px + 'px system-ui, sans-serif'; return wfCtx.measureText(String(s)).width;
  };
  K.pnlWaterfall = function (el, opt) {
    let L, keys, cats = [], stag = false, sx = [];
    const need = () => Math.max(...cats.map(s => K.labelWidth(s, 10))) + K.WF_GAP;
    const narrow = () => cats.length > 0 && el.clientWidth > 0 && (el.clientWidth - K.WF_AXIS) / cats.length < need();
    const c = K.chart(el, () => {
      L = opt && opt.list ? opt.list : K.list();
      keys = K.pnlFactors(L);
      cats = keys.map(k => k[0] === 'funding' ? 'Фондир.' : k[1]).concat(['Итого']);
      stag = narrow();
      sx = keys.map(([k]) => M.sumX(L, p => p.pnl[k]));
      const vals = sx.map(x => x.v);  // null — фактор не посчитан ни у одной позиции (#327)
      // отрезки [от, до]: стек ECharts раскладывает отрицательные значения отдельно, поэтому рисуем прямоугольники сами
      let run = 0; const segs = vals.map(v => { const s = [run, run + (v || 0)]; run += v || 0; return s; });
      if (vals.every(v => v == null)) run = null;  // ни один фактор не посчитан — и «Итого» нет
      segs.push([0, run || 0]);
      const cols = vals.map(v => v >= 0 ? css('--pos') : css('--neg')).concat([css('--accent')]);
      const lo = Math.min(0, ...segs.map(x => Math.min(x[0], x[1]))), hi = Math.max(0, ...segs.map(x => Math.max(x[0], x[1])));
      return {
        grid: { left: 6, right: 10, top: 18, bottom: 4, containLabel: true }, tooltip: { trigger: 'item', formatter: p => (keys[p.dataIndex] ? keys[p.dataIndex][1] : 'Итого') + ': <b>' + K.wfTip(p.dataIndex < vals.length ? vals[p.dataIndex] : run) + '</b> mm ₽' + K.missNote(sx[p.dataIndex]) + (keys[p.dataIndex] && keys[p.dataIndex][0] === 'fx' ? K.fxPartialNote(L) : '') },
        xAxis: { type: 'category', data: cats, axisLabel: { interval: 0, fontSize: 10, formatter: (v, i) => stag && i % 2 ? '\n' + v : v } }, yAxis: { type: 'value', unit: 'mm ₽', nameGap: 20, min: lo, max: hi, scale: false, axisLabel: { formatter: v => K.tick(v, 1e6), hideOverlap: true, showMinLabel: !lo, showMaxLabel: !hi } },
        series: [{
          type: 'custom', data: segs.map((s, i) => [i, s[0], s[1]]),
          renderItem: (params, api) => {
            const i = api.value(0), a = api.coord([i, api.value(1)]), b = api.coord([i, api.value(2)]), w = Math.min(48, api.size([1, 0])[0] * 0.6);
            const y0 = Math.min(a[1], b[1]), hh = Math.max(1, Math.abs(a[1] - b[1]));
            const v = i < vals.length ? vals[i] : run;
            if (v == null) return { type: 'group', children: [K.wfNull(api, i, api.value(2), css('--fg-3'))] };
            return { type: 'group', children: [
              { type: 'rect', shape: { x: a[0] - w / 2, y: y0, width: w, height: hh }, style: { fill: cols[i] } },
              { type: 'text', style: { x: a[0], y: y0 - 4, text: K.wfLabel(v, api.size([1, 0])[0] - 1, i === vals.length), fill: css('--fg-2'), fontSize: 11, align: 'center', verticalAlign: 'bottom' } }] };
          },
        }],
      };
    });
    c.on('click', pp => { const i = pp.dataIndex; if (i < keys.length) K.drill({ title: 'PnL · ' + keys[i][1], unit: 'тыс ₽', fmt: f.k, list: L, val: p => p.pnl[keys[i][0]] }); else K.drill({ title: 'PnL дня', unit: 'тыс ₽', fmt: f.k, list: L, val: p => p.pnl.total }); });
    K.live(el, 'filter', () => c.redraw());
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => { if (!el.isConnected) { ro.disconnect(); return; } if (narrow() !== stag) c.redraw(); });
      ro.observe(el);
    }
    return c;
  };

  // KPI-плитка; spec — для разбора по щелчку. sub — строка или разбивка-массив [[подпись, значение], …] (B2-3, #103):
  // строки в стиле плитки ОВП — подпись слева, цифра справа, табличные цифры.
  K.kpiRows = rows => '<table class="k-kb"><tbody>' + rows.map(([label, value, tip, cls]) => '<tr' +
    (cls ? ' class="' + esc(cls) + '"' : '') + (tip ? ' title="' + esc(tip) + '"' : '') +
    '><td class="c">' + label + '</td><td>' + value + '</td></tr>').join('') + '</tbody></table>';
  K.kpiSub = sub => Array.isArray(sub) ? (sub.length ? K.kpiRows(sub) : '<span class="mut3">—</span>') : (sub || '&nbsp;');
  K.kpi = (label, valueHtml, sub, spark, tip, attrs) => '<div class="k-kpi"' + (attrs || '') + '><div class="l">' + K.hint(label, tip) + '</div><div class="v">' + valueHtml + '</div><div class="s">' +
    K.kpiSub(sub) + '</div>' + (spark || '') + '</div>';
  K.kpiUnit = u => ' <span class="u">' + u + '</span>';
  // разбивка по валютам: не больше n строк (по умолчанию 3, #103). Валюты по |rank| (по умолчанию — по самим значениям;
  // для сумм в родных валютах передают рублёвый эквивалент), показываются значения vals. Если валют больше n —
  // первые n−1 строками, остальные одной строкой «+N» с подсказкой. Точные нули не показываются; значения, которые
  // в формате fmt округляются до нуля, — в «+N», как «прочие» у ОВП.
  K.kpiCcyRows = (vals, cell, n, fmt, rank) => {
    rank = rank || vals; n = n || 3;
    const zero = v => /^[−+-]?0(?:[.,]0*)?(?:\s|$)/.test(String(fmt(v)).trim());  // fmt может нести единицу: «0.0 mm»
    const R = M.ccys.map(c => ({ c, v: vals[c] || 0, r: rank[c] || 0 })).filter(x => Math.abs(x.v) > 1e-9)
      .sort((a, b) => (Math.abs(b.r) - Math.abs(a.r)) || a.c.localeCompare(b.c));
    const big = R.filter(x => !zero(x.v)), minor = R.filter(x => zero(x.v));
    const top = big.length + (minor.length ? 1 : 0) > n ? big.slice(0, n - 1) : big, rest = big.slice(top.length).concat(minor);
    return top.map(x => [esc(x.c), cell(x.c, x.v)])
      .concat(rest.length ? [['<span class="mut3">+' + rest.length + '</span>', '<span class="mut3">' + esc(rest.map(x => x.c).join(', ')) + '</span>', rest.map(x => x.c + ' ' + fmt(x.v)).join(' · ')]] : []);
  };

  // ---------- ОВП в шапке (R43) ----------
  // Мини-таблица: валюта на строку — сумма в валюте (mm) и эквивалент в USD, по |эквиваленту| по убыванию,
  // один формат (1 знак, разделитель тысяч, знак цветом); строки, которые округляются до 0.0 mm, — под «+N прочих».
  // Суммы — по ногам (INSTR.fxIn: ключи fx_delta прогона; вторая валюта кросса — в своей строке).
  K.tips.fxMini = 'Открытая валютная позиция (ОВП) в миллионах каждой валюты и в миллионах долларов США. Эквивалент по курсу прогона или отчёта ОВП. Итог — сумма эквивалентов со знаком.';
  K.tips.fxMiniPub = 'Открытая валютная позиция прогона по валютам. Где книгу покрывает отчёт ОВП банка — его цифра плюс слагаемые, которых в отчёте нет, из позиций (какие — по настройке адаптера); книги вне отчёта и книги с устаревшим отчётом — из позиций. Метка у валюты — источник: «отчёт», «из позиций» или «отчёт + поз.». Часть отчёта по юрлицу целиком входит только без фильтра книг или когда фильтр покрывает все её книги. FX-дельта и PnL FX позиций не меняются. Щелчок по цифре — позиции с FX-дельтой в валюте (разбор из позиций, не отчёт)';
  // ---------- публикуемая ОВП прогона (TDM#416, M.ocp из D.OCP) ----------
  // справочник книги ОВП: прогона (M.book), иначе периода (meta); юрлицо книги — только отсюда (K.ocpScope и выбор книг
  // C16 — по одному правилу: книга без справочника под фильтром юрлица не входит и в выборе не предлагается)
  // книга ОВП без позиций в прогоне (TDM#556: её знает только отчёт ОВП, например старая книга) — из блока ОВП
  // прогона (M.ocp.books: юрлицо, деск, тип книги, как их задал владелец), раньше справочника периода
  // TDM#567 (D10): meta — справочник книг того же дня (ответ истории, день или период): книга, сменившая юрлицо или
  // тип, на прошлом дне фильтруется по тогдашним, не по нынешним; без meta — справочник прогона
  K.ocpBook = (id, meta) => (meta && meta[id]) || M.book[id] || (M.ocp && M.ocp.books && M.ocp.books[id]) || {};
  K.c16BookSelection = () => {
    const saved = K.viewStore.get(C16_BOOKS_KEY);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return undefined;
    const strings = list => list.filter(x => typeof x === 'string');
    const sel = { entity: typeof saved.entity === 'string' ? saved.entity : null, off: Array.isArray(saved.off) ? strings(saved.off) : [] };
    if (typeof saved.type === 'string') sel.type = saved.type;
    if (Array.isArray(saved.on)) sel.on = strings(saved.on);
    return sel;
  };
  // HUD передаёт строки прогона, C16 — строки истории. Юрлицо из справочника остаётся выбранным и без строк ОВП.
  K.c16ResolveScope = (sel, byBook, meta) => {
    const entities = [...new Set([
      ...(M.entities || []).map(x => x.id), ...Object.values(meta || {}).map(b => b.entity), ...byBook.map(x => x.entity),
    ].filter(Boolean))];
    const entity = entities.includes(sel.entity) ? sel.entity : null;
    const name = id => (M.book[id] || meta?.[id] || {}).name || id;
    const ids = [...new Set(byBook.flatMap(x => x.book ? [x.book] : x.books || []))];
    const allBooks = ids.sort((a, b) => name(a).localeCompare(name(b), 'ru') || a.localeCompare(b))
      .map(id => ({ ...K.ocpBook(id, meta), id }));
    const entityBooks = allBooks.filter(b => !entity || b.entity === entity);
    const types = [...new Set(entityBooks.map(b => b.type).filter(t => t && t !== '—'))].sort();
    const type = types.includes(sel.type) ? sel.type : null;
    const books = entityBooks.filter(b => !type || b.type === type);
    const off = new Set(sel.off), on = Array.isArray(sel.on) ? new Set(sel.on) : null;
    // Сужение сохраняется, пока есть совпадение по снятой или выбранной книге. Пустой on — явный выбор ни одной книги.
    const isNarrowed = list => off.size > 0 && (on?.size === 0 || list.some(b => off.has(b.id) || on?.has(b.id)));
    const narrowed = isNarrowed(books);
    const selected = narrowed ? books.filter(b => !off.has(b.id) && (!on || on.has(b.id))) : books;
    const filter = narrowed && !selected.length ? null : { entity, type, books: narrowed ? selected.map(b => b.id) : null };
    return { entity, entities, type, types, books, allBooks, narrowed, allNarrowed: isNarrowed(allBooks), selected, filter };
  };
  // строки M.ocp.byBook под фильтром книг: строка книги — если книга проходит фильтр (юрлицо, деск, книги, валюта);
  // строка части отчёта по юрлицу (book null, books — её книги) — только своего юрлица и если фильтр снят или покрывает
  // все её книги; без книг (books пуст) — только без фильтра книг и деска;
  // частично покрытая не входит и называется в notes. Фильтр портфелей к ОВП по книгам не применяется (notes).
  // null — у прогона нет публикуемой ОВП (до v2 блока, ошибка расчёта): страницы пишут «ОВП нет» (K.ocpNone), сумма FX-дельт ею не подменяется.
  // ccyNote — смысл фильтра валюты для ОВП (валюта строки ОВП), он не входит в notes и счётчик «не вся».
  // byBook, meta (C16, TDM#446): строки другого дня той же формы (/api/v1/history/ocp) и справочник его книг ({ книга:
  // { entity, desk } }) — для книги, которой нет в M.book; flt (C16, TDM#533) — свой фильтр экрана той же формы, что
  // K.filter ({ entity, desk, books, ccy, portsOff }), вместо фильтра шапки; без него — фильтр шапки, как раньше.
  // Со своим фильтром часть отчёта по юрлицу без книг под выбором книг тоже названа в notes и partial (без него — нет,
  // как раньше). TDM#604: под суженным выбором книг (flt.books) она не входит ни в один день — какие книги в ней, не
  // известно (раньше остаток юрлица, у которого ничего не снято, входил: старые дни по юрлицу целиком давали на графике
  // ОВП снятых книг)
  K.ocpScope = function (byBook, meta, flt) {
    const B = byBook || (M.ocp && Array.isArray(M.ocp.byBook) ? M.ocp.byBook : null);
    if (!B) return null;
    const F = flt || K.filter, bk = id => K.ocpBook(id, meta);
    // flt.type (C16, TDM#556) — тип книги справочника (TRADING, HTM, …): как деск, по книге целиком
    const bookOk = id => SC.bookIn(F, id, bk(id));
    const lines = [], partial = [], bookless = [];
    B.forEach(x => {
      if (!SC.ccyIn(F, x.ccy)) return;  // валюта строки ОВП (K.scope)
      if (x.book) { if (bookOk(x.book)) lines.push(x); return; }
      if (F.entity && x.entity !== F.entity) return;  // часть отчёта другого юрлица
      const books = x.books || [], ok = books.filter(bookOk);
      // без книг (остаток юрлица за вычетом частей по книгам, юрлицо без известных книг): только без фильтра книг и деска
      if (!books.length) {
        if (!F.desk && !F.type && !(F.books && F.books.length)) lines.push(x);
        else if (flt) bookless.push(x);
        return;
      }
      if (ok.length === books.length) lines.push(x);
      else if (ok.length) partial.push(x);
    });
    const notes = [...new Set(partial.map(x => 'часть отчёта ОВП по юрлицу ' + x.entity + ' учтена только целиком: без фильтра книг или с фильтром на все её книги (' + (x.books || []).join(', ') + ')')
      .concat(bookless.map(x => 'часть отчёта ОВП по юрлицу ' + x.entity + ' без книг — только без выбора книг' + (F.type ? ' и типа книги' : ''))))];
    if ((F.portsOff || []).length) notes.push('фильтр портфелей к ОВП по книгам не применяется');
    // не «часть ОВП потеряна», а смысл фильтра: валюта строки ОВП против валюты позиции (TDM#566); в счётчике notes её нет
    const ccyNote = F.ccy ? 'фильтр валюты: в ОВП — по валюте строки ОВП, в разборе по позициям (бонды, деривативы, Σ FX-дельт) — по валюте позиции' : null;
    return { lines, notes, ccyNote, partial: partial.length + bookless.length > 0 };
  };
  // источник суммы валюты: отчёт / из позиций / отчёт + поз.
  K.ocpSrcMark = src => { const k = Object.keys(src || {}).filter(s => src[s]); const rep = k.includes('report'), der = k.some(s => s !== 'report'); return rep && der ? 'отчёт + поз.' : rep ? 'отчёт' : der ? 'из позиций' : ''; };
  K.ocpSrcTitle = src => Object.entries(src || {}).filter(([, v]) => v).map(([s, v]) => (((M.ocp || {}).sourceNames || {})[s] || s) + ' ' + f.mns(v, 1)).join(' · ');
  // курс валюты к валюте отчёта: курса прогона нет (валюта только в отчёте ОВП) — курс из блока ОВП
  const reprRate = c => (M.toRepr && M.toRepr[c]) || (M.ocp && M.ocp.byCcy && M.ocp.byCcy[c] && M.ocp.byCcy[c].rate && M.fx[K.repr] ? M.ocp.byCcy[c].rate / M.fx[K.repr] : 1);
  // Курсы к рублю, независимо от валюты отчёта. real.js заполняет пропуски в M.fx единицей, поэтому
  // для ОВП берём исходные курсы прогона. Как на C16, курс отчёта ОВП дополняет курс прогона.
  const rubRate = c => {
    const rate = (M.source === 'real' ? window.CONCEPTS_RUN.FX : M.fx)[c];
    if (Number.isFinite(rate) && rate > 0) return rate;
    const reported = M.ocp?.byCcy?.[c]?.rate;
    return Number.isFinite(reported) && reported > 0 ? reported : null;
  };
  const ocpToUsd = (v, c) => {
    if (c === 'USD') return v;
    const rate = rubRate(c), usd = rubRate('USD');
    return rate && usd ? v * rate / usd : null;
  };
  // строки ОВП по валютам: публикуемая ОВП (v, src — суммы по источникам, pub: true); der — Σ FX-дельт
  // позиций — только отдельным разбором (der); публикуемой ОВП нет — строк нет (K.ocpNone), TDM#566
  K.fxRows = (L, { ocpFilter, usd = false } = {}) => {
    const S = ocpFilter !== null && K.ocpScope(undefined, undefined, ocpFilter);
    if (!S) return [];
    const by = {};
    S.lines.forEach(x => {
      if (x.ccy === 'RUB' || (usd && x.amount == null)) return;
      const r = by[x.ccy] = by[x.ccy] || { c: x.ccy, v: 0, src: {} };
      r.v += x.amount || 0;
      r.src[x.source] = (r.src[x.source] || 0) + (x.amount || 0);
    });
    const R = Object.values(by).map(r => Object.assign(r, { pub: true, der: M.sum(L, p => INSTR.fxIn(p, r.c)), eq: usd ? ocpToUsd(r.v, r.c) : r.v * reprRate(r.c) }));
    const rank = r => r.eq == null ? -1 : Math.abs(r.eq);
    return R.sort((a, b) => rank(b) - rank(a) || a.c.localeCompare(b.c));
  };
  K.FX_MINOR = 0.05e6;  // меньше — 0.0 mm: в «прочих»
  // заметка под ОВП: часть отчёта по юрлицу не вошла из-за фильтра, фильтр портфелей (K.ocpScope)
  K.ocpNote = ocpFilter => {
    const S = ocpFilter !== null && K.ocpScope(undefined, undefined, ocpFilter);
    return (S && S.notes.length ? '<span class="mut3 k-ocpnote" title="' + esc(S.notes.join('; ')) + '">ОВП под фильтром — не вся (' + S.notes.length + ')</span> ' : '') +
      (S && S.ccyNote ? '<span class="mut3 k-ocpnote" title="' + esc(S.ccyNote) + '">валюта: ОВП и позиции по-разному</span> ' : '');
  };
  // публикуемой ОВП в прогоне нет (до блока v2, ошибка расчёта ОВП, демо): шапка и C06 пишут это, а не показывают
  // сумму FX-дельт позиций под именем ОВП (она — другая величина; у C06 она остаётся отдельным столбцом)
  // TDM#567 (D24, D11): ОВП прогона не по текущей методике (отчёт ещё с деривативами, другая методика) — подпись
  // сервера (M.ocp.methodNote); пусто, когда по текущей
  // По basis report_base_plus_day подпись сервера — про строки с отчётом ещё с деривативами: под фильтром книг она есть,
  // только если такая строка в срезе; иная методика (basis) — на весь прогон
  K.ocpMethodText = ocpFilter => {
    if (!M.ocp || !M.ocp.methodNote) return '';
    if (M.ocp.basis === 'report_base_plus_day') { const S = K.ocpScope(undefined, undefined, ocpFilter); if (!S || !S.lines.some(x => x.baseKind === 'with_derivatives')) return ''; }
    return M.ocp.methodNote;
  };
  K.ocpMethodNote = ocpFilter => { const n = K.ocpMethodText(ocpFilter); return n ? '<span class="k-ocpmethod" style="color:var(--warn)" title="' + esc(n) + '">' + esc(n) + '</span> ' : ''; };
  K.ocpNone = 'ОВП нет: в этом прогоне нет публикуемой ОВП (прогон до её блока, ошибка расчёта или демо). Причина по отчёту ОВП — на экране «ОВП» (C16)';
  const ocpHref = () => {
    const sel = window.CONCEPTS_SEL, query = sel && new URLSearchParams(sel).toString();
    return 'c16-ocp.html' + (query ? '?' + query : '');
  };
  K.fxMini = function (L, { ocpFilter } = {}) {
    if (!Array.isArray(M.ocp?.byBook)) return '<span class="mut3" title="' + esc(K.ocpNone) + '">ОВП нет · <a href="' + esc(ocpHref()) + '">почему</a></span>';
    if (ocpFilter === null) return '<span class="mut3">книги не выбраны</span>';
    const R = K.fxRows(L, { ocpFilter, usd: true });
    if (!R.length) return '<span class="mut3">открытых позиций нет</span>';
    const minor = r => Math.abs(r.v) < K.FX_MINOR;
    const big = R.filter(r => !minor(r)), rest = R.filter(minor);
    // у публикуемой ОВП — метка источника у валюты; разбор по щелчку — позиции с FX-дельтой в валюте
    const mark = r => r.pub ? ' <small class="mut3 k-ocpsrc" title="' + esc(K.ocpSrcTitle(r.src) + ' · FX-дельта позиций ' + f.mns(r.der, 1)) + '">' + esc(K.ocpSrcMark(r.src)) + '</small>' : '';
    const row = (r, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td class="c">' + esc(r.c) + mark(r) + '</td><td>' +
      K.d(Object.assign({ title: 'ОВП ' + r.c + (ocpFilter ? ' (книги C16)' : '') + (r.pub ? ' — позиции с FX-дельтой (разбор из позиций)' : ' (FX-дельта)'), unit: 'mm ' + r.c, fmt: v => f.mns(v, 1), list: L, val: p => INSTR.fxIn(p, r.c) }, r.pub ? { v: r.v } : {}), f.mns(r.v, 1)) +
      '</td><td class="' + f.cls(r.eq) + '">' + f.mns(r.eq, 1) + '</td></tr>';
    const net = R.reduce((sum, r) => sum + (r.eq ?? 0), 0);
    const missing = R.filter(r => r.eq == null).map(r => r.c);
    const netMark = missing.length ? ' ' + K.hint('*', 'Без курса к USD, вне итога: ' + missing.join(', ')) : '';
    const method = K.ocpMethodNote(ocpFilter);
    return '<table class="k-fxm"><thead><tr><th>Валюта</th><th>В вал., mm</th><th>Экв., mm $</th></tr></thead><tbody>' +
      big.map(r => row(r)).join('') +
      (rest.length ? '<tr class="more" data-fxmore="' + rest.length + '"><td colspan="3" title="' + esc(rest.map(r => r.c + ' ' + f.mns(r.v, 3) + ' mm').join(' · ')) + '">+' + rest.length + ' прочих: ' + esc(rest.map(r => r.c).join(', ')) + '</td></tr>' + rest.map(r => row(r, 'small')).join('') : '') +
      '</tbody><tfoot><tr><td class="c" colspan="2">Итого нетто' + netMark + '</td><td class="' + f.cls(net) + '">' + f.mns(net, 1) + '</td></tr></tfoot></table>' +
      (method ? '<div class="mut3" style="font-size:10.5px" data-ocp-method>' + method + '</div>' : '');
  };
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-fxmore]');
    if (!t) return;
    const tb = t.closest('.k-fxm'); tb.classList.toggle('open');
    t.firstChild.textContent = tb.classList.contains('open') ? 'свернуть ' + t.dataset.fxmore + ' прочих' : '+' + t.dataset.fxmore + ' прочих';
  });

  // стандартная строка HUD: риск по валютам и кривым, PnL, кэрри, объём.
  // opt.fitCcy (C01, TDM#803): «DV01 ставки» и «Облигации MV» показывают валют строками столько, сколько помещается по высоте ряда карточек
  // (её задаёт самая высокая из остальных карточек ряда — обычно ОВП), но не меньше трёх; высота ряда не растёт, прокрутки в карточке нет.
  // Без opt — как раньше: три строки (C12, команда hud)
  K.hud = function (el, opt) {
    opt = opt || {};
    const FIT_MIN = 3, FIT_MAX = 12;
    const rubOrder = { 'RUB RUONIA': 0, 'RUB KEY': 1 };
    const hudScope = K.dScope(), scopes = {};
    let cur = null;
    // строки валют карточки id при n строках; цифры строк — в своей области записей разбора, прошлая освобождается
    const ccyRows = (id, n) => {
      const { L, k } = cur, sc = scopes[id] || (scopes[id] = K.dScope());
      K.dFree(sc);
      const prev = K.dScopeSet(sc);
      try {
        return id === 'dv01'
          ? K.kpiCcyRows(M.ccys.reduce((o, c) => (o[c] = k.byCcy[c].dv01, o), {}), c => K.d({ title: 'DV01 ' + c + ' (кривые ' + c + ')', unit: 'тыс ₽/бп', list: L, val: p => INSTR.dv01In(p, c) }), n, f.dv)
          : K.kpiCcyRows(M.ccys.reduce((o, c) => (o[c] = k.byCcy[c].mv, o), {}), (c, v) => f.bn(v, 1), n, v => f.bn(v, 1));
      } finally { K.dScopeSet(prev); }
    };
    // сколько валют карточки id есть что показать (с ненулевым значением): дальше строк добавлять незачем
    const ccyCount = id => M.ccys.filter(c => Math.abs((id === 'dv01' ? cur.k.byCcy[c].dv01 : cur.k.byCcy[c].mv) || 0) > 1e-9).length;
    function fit() {
      const grid = el.querySelector('.k-kpis');
      if (!grid || !cur) return;
      const cards = Array.from(grid.children), fits = cards.filter(c => c.dataset.fit);
      if (!fits.length) return;
      const setN = (c, n) => { c.querySelector('.s').innerHTML = K.kpiSub(ccyRows(c.dataset.fit, n)); };
      fits.forEach(c => setN(c, FIT_MIN));
      // естественная высота карточек (не растянутых по ряду): «align-self: start» на время замера; ряд — карточки с одним offsetTop
      cards.forEach(c => { c.style.alignSelf = 'start'; });
      try {
        const hOf = c => c.getBoundingClientRect().height, topOf = c => Math.round(c.getBoundingClientRect().top);
        fits.forEach(c => {
          const others = cards.filter(x => !x.dataset.fit && topOf(x) === topOf(c));
          const limit = others.length ? Math.max(...others.map(hOf)) : hOf(c);  // ряд без других карточек — как есть, три строки
          const max = Math.min(FIT_MAX, ccyCount(c.dataset.fit));
          for (let n = FIT_MIN + 1; n <= max; n++) {
            setN(c, n);
            if (hOf(c) > limit + 0.5) { setN(c, n - 1); break; }
          }
        });
      } finally { cards.forEach(c => { c.style.alignSelf = ''; }); }
    }
    function render() {
      const L = K.list(), k = M.kpis(L);
      cur = { L, k };
      const pnlH = M.hist.pnl.total.slice(-30);
      const netCarryOf = p => Number.isFinite(p.carryDay) && Number.isFinite(p.fundingDay) ? p.carryDay + p.fundingDay : null;
      const net = M.sum(L, netCarryOf), netTitle = 'Нетто-кэрри / день';
      const omitted = M.sumX(L, p => p.fundingDay == null ? p.carryDay : null);
      const netNote = omitted.n ? K.u('Не в нетто: кэрри ' + f.k(omitted.v) + ' тыс ₽ у ' + omitted.n + ' поз. без фондирования') : '';
      const netMark = netNote ? ' ' + K.hint('*', netNote) : '';
      const rubRows = M.curves.filter(c => c.ccy === 'RUB' && c.kind === 'rate')
        .sort((a, b) => (rubOrder[a.id] ?? 2) - (rubOrder[b.id] ?? 2))
        .flatMap(c => {
          const val = p => p.dv01ByCurve[c.id], label = c.short || c.name || c.id;
          if (rubOrder[c.id] == null && !M.sum(L, val)) return [];
          return [[K.hint(esc(label), K.curveTip(c.id)), K.d({ title: 'DV01 ' + label, unit: 'тыс ₽/бп', list: L, val })]];
        });
      if (M.ofzView !== 'kbd') rubRows.push([K.hint('базис ОФЗ', K.tips.basis01),
        K.d({ title: 'Базис ОФЗ−RUONIA', unit: 'тыс ₽/бп', list: L, val: 'basis01' }), null, 'sep']);
      const savedBooks = K.c16BookSelection();
      const ocpFilter = savedBooks && K.c16ResolveScope(savedBooks, M.ocp?.byBook || [], M.ocp?.books).filter;
      const ocpPositions = ocpFilter ? M.positions.filter(p => SC.bookIn(ocpFilter, p.book, K.ocpBook(p.book))) : L;
      const bookHint = ocpFilter === null ? 'На экране C16 книги не выбраны'
        : ocpFilter ? [ocpFilter.books ? 'Книг выбрано: ' + ocpFilter.books.length : 'Все книги в выбранном срезе',
          ocpFilter.entity && 'юрлицо: ' + ((M.entities || []).find(e => e.id === ocpFilter.entity)?.name || ocpFilter.entity),
          ocpFilter.type && 'тип: ' + ocpFilter.type].filter(Boolean).join(' · ') : '';
      const bookMark = bookHint ? ' <small class="k-ocpbooks">' + K.hint('книги C16', bookHint + '. Фильтр шапки к ОВП не применяется.') + '</small>' : '';
      el.innerHTML = '<div class="k-kpis">' +
        K.kpi('PnL дня', K.d({ title: 'PnL дня', unit: 'mm ₽', fmt: v => f.mns(v, 2), list: L, val: p => p.pnl.total }, f.mns(k.pnl, 1)) + K.kpiUnit('mm ₽'),
          [['MTD', K.d({ title: 'PnL MTD', unit: 'mm ₽', fmt: v => f.mns(v, 1), list: K.pnlPeriodList(L), val: 'pnlMtd' }) + K.partial('mtd')],
           ['YTD', K.d({ title: 'PnL YTD', unit: 'mm ₽', fmt: v => f.mns(v, 0), list: K.pnlPeriodList(L), val: 'pnlYtd' }) + K.partial('ytd')]], K.spark(pnlH, 64, 20)) +
        K.kpi('DV01 ставки', K.d({ title: 'DV01 ставки (все кривые)', unit: 'тыс ₽/бп', list: L, val: 'dv01' }) + K.kpiUnit('тыс ₽/бп'),
          ccyRows('dv01', FIT_MIN), null, K.tips.dv01, opt.fitCcy ? ' data-fit="dv01"' : '') +
        K.kpi('DV01 RUB', K.d({ title: 'DV01 RUB (ставки)', unit: 'тыс ₽/бп', list: L, val: p => INSTR.dv01In(p, 'RUB') }) + K.kpiUnit('тыс ₽/бп'),
          rubRows, null, 'Сумма DV01 по кривым рублёвых ставок.') +
        K.kpi('CS01', K.d({ title: 'CS01', unit: 'тыс ₽/бп', list: L, val: 'cs01' }) + K.kpiUnit('тыс ₽/бп'),
          [['корп. RUB', K.d({ title: 'CS01 корп RUB', unit: 'тыс ₽/бп', list: L.filter(p => p.ccy === 'RUB'), val: 'cs01' })],
           ['вал.', K.d({ title: 'CS01 валютные', unit: 'тыс ₽/бп', list: L.filter(p => p.ccy !== 'RUB'), val: 'cs01' })]], null, K.tips.cs01) +
        K.kpi(netTitle, K.d({ title: netTitle, unit: 'тыс ₽', fmt: f.k, list: L, val: netCarryOf, note: netNote }) + K.kpiUnit('тыс ₽' + netMark),
          [['в год ≈', '<span class="' + f.cls(net) + '">' + f.mn(net == null ? null : net * 365, 0) + '</span>' + K.kpiUnit('mm ₽' + (net == null ? '' : netMark))],
           [K.hint('кэрри', K.tips.carry), K.d({ title: 'Кэрри за день (без фондирования)', unit: 'тыс ₽', fmt: f.k, list: L, val: 'carryDay' })],
           [K.hint('фондир.', K.tips.funding), K.d({ title: 'Фондирование за день', unit: 'тыс ₽', fmt: f.k, list: L, val: 'fundingDay', nullable: true })]], null, K.tips.netCarry, ' data-net-carry') +
        K.kpi('Облигации MV', K.d({ title: 'MV облигаций', unit: 'bn ₽', fmt: v => f.bn(v, 1), list: L.filter(p => !M.deal(p)), val: 'mv', color: false }) + K.kpiUnit('bn ₽'),
          ccyRows('mv', FIT_MIN), null, null, opt.fitCcy ? ' data-fit="mv"' : '') +
        '<div class="k-kpi k-fxk"><div class="l">' + K.hint('ОВП', K.tips.fxMini + (M.ocp ? '\n\n' + K.tips.fxMiniPub : '')) + bookMark +
          '</div><div class="v">' + K.fxMini(ocpPositions, { ocpFilter }) + '</div><div class="s"><a class="go" href="' + esc(ocpHref()) + '">подробно (C16) →</a> ' +
          K.ocpNote(ocpFilter) + '</div></div>' +
        '</div>';
    }
    function draw() {
      K.dFree(hudScope);
      const prev = K.dScopeSet(hudScope);
      try { render(); } finally { K.dScopeSet(prev); }
      if (opt.fitCcy) fit();
    }
    draw(); K.live(el, 'filter', draw); K.live(el, C16_BOOKS_KEY, draw);
    if (opt.fitCcy) {
      // раскладка зависит от ширины окна (число колонок сетки, перенос карточек в другой ряд), шрифты и разворот «+N прочих» у ОВП меняют высоту
      // карточек: подгонка заново; при смене только высоты — нет (подгонка сама высоту ряда не меняет)
      let w = el.clientWidth, t = 0;
      const refit = () => { clearTimeout(t); t = setTimeout(() => { if (el.isConnected) fit(); }, 30); };
      if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; refit(); } }).observe(el);
      else window.addEventListener('resize', refit);
      el.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-fxmore]')) refit(); });
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
    }
    return { redraw: draw, fit };
  };

  // ---------- сделки дня на общих экранах (TDM#585) ----------
  // Слова состояния сделки и её источника — те же, что у сервера (backend desk/trades.py: STATE_TEXT, ORIGIN_TEXT;
  // tests/js/day_trades_585.test.js держит их равными): сервер присылает свои в ответе, эти — для демо-набора.
  K.TRADE_STATE = { applied: 'в позициях', cancelled: 'отменена', not_bond: 'не облигация — в позиции дня пока не входит',
    other_trade_date: 'дата сделки другая — войдёт с отчётом позиций', no_quantity: 'нет количества',
    no_instrument: 'бумага не найдена', units_mismatch: 'количество и номинал не сопоставить',
    other_book: 'книги нет среди книг с позициями', position_id_taken: 'номер позиции занят другой книгой',
    no_currency: 'валюта бумаги неизвестна', mixed_units: 'лоты бумаги в разных единицах (штуки и номинал) — сделка не в PnL',
    pending: 'ждёт прогона', unknown: 'нет сведений о прогоне', off: 'расчёт по сделкам дня выключен' };
  K.TRADE_ORIGIN = { file: 'из папки с отчётами', feed: 'фид сервисов адаптера', history: 'догрузка прошлых дат', request: 'загрузка по запросу' };
  // «Цена оценки» сделки (TDM#751): чистая цена оценки прогона, % номинала, от которой считается PnL сделки; откуда она
  // (сервер: pnl/new_trades.py MARK_ORIGINS): модель, внутридневной срез, закрытие,
  // средневзвешенная, отчёт, номинал (допущение), устаревшая цена (последняя цена более раннего дня;
  // mark_date — её дата)
  K.TRADE_MARK_ORIGIN = { model: 'модель', intraday: 'внутридневной срез', close: 'закрытие', report: 'отчёт', par: 'номинал (допущение)',
    waprice: 'средневзвешенная', stale: 'устаревшая цена', mixed: 'разные у сделок', trade: 'цена сделки' };
  K.tradeMarkOrigin = (origin, date) => origin === 'stale' && date ? 'последняя цена от ' + date.slice(8, 10) + '.' + date.slice(5, 7) : K.TRADE_MARK_ORIGIN[origin] || origin;
  K.tradeMarkTitle = (origin, date) => 'Цена оценки: чистая цена, по которой прогон оценил бумагу, % номинала (как цена сделки); PnL сделки считается от неё' +
    (origin ? '. Откуда: ' + K.tradeMarkOrigin(origin, date) : '');
  // живая сделка по облигации, которая должна была войти в позиции дня и не вошла (trades.PROBLEMS сервера)
  K.TRADE_PROBLEMS = ['no_quantity', 'no_instrument', 'units_mismatch', 'other_book', 'position_id_taken', 'no_currency', 'mixed_units'];
  // книги фильтра шапки: юрлицо, деск и выбор книг (то же правило, K.scope.bookIn); фильтр книг не задан — null (все)
  K.headerBooks = () => {
    if (!filt.entity && !filt.desk && !(filt.books && filt.books.length)) return null;
    return [...new Set((M.books || []).filter(b => SC.bookIn(filt, b.id, b)).map(b => b.id))].sort();
  };
  // фильтр шапки целиком для сервера (сводка сделок дня, TDM#585): юрлицо, деск, выбор книг, валюта, снятые портфели —
  // сервер применяет к каждой сделке то же правило, что C20 (K.scope.rowIn: юрлицо и деск книги сделки, а не книги
  // прогона — сделка книги без позиций считается так же); фильтра нет — null
  K.headerFilter = () => {
    const off = portsOff(), x = {};
    if (filt.entity) x.entity = filt.entity;
    if (filt.desk) x.desk = filt.desk;
    if (filt.books && filt.books.length) x.books = [...filt.books].sort();
    if (filt.ccy) x.ccy = filt.ccy;
    if (off.length) x.ports_off = [...off].sort();
    return Object.keys(x).length ? x : null;
  };
  // время сделки — ЧЧ:ММ из trade_ts как есть (без пересчёта поясов, как на C20); время получения — по Москве
  K.hhmm = ts => ts ? String(ts).slice(11, 16) : '';
  K.mskTime = (iso, withDay) => {
    if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return '';
    return d.toLocaleString('ru-RU', Object.assign({ timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' }, withDay ? { day: '2-digit', month: '2-digit' } : {}));
  };
  // сводка сделок дня (GET ../api/v1/trades/summary: дата и прогон экрана, фильтр шапки) — одна на страницу и фильтр;
  // opt.all — по всем книгам (C14: статус дня — по всем). Готова — возвращает её, иначе null и cb(сводка) по готовности.
  // Демо (файл, ?demo=1) — из позиций демо-набора с пометкой «сделки сегодня»: вымышленные.
  const DT = new Map();
  function demoTrades() {
    const L = K.list().filter(p => p.tradedToday), n = L.reduce((s, p) => s + ((p.tradeToday && p.tradeToday.n) || 1), 0);
    const top = L.slice().sort((a, b) => Math.abs((b.pnl && b.pnl.trading) || 0) - Math.abs((a.pnl && a.pnl.trading) || 0)).slice(0, 5);
    return { date: M.asOf, demo: true, trades: n, live: n, cancelled: 0, applied: n, problems: 0, last_trade_ts: M.asOf + 'T16:40:00',
      states: n ? [{ state: 'applied', text: K.TRADE_STATE.applied, n }] : [], state_text: K.TRADE_STATE,
      sources: n ? [{ origin: 'feed', text: K.TRADE_ORIGIN.feed, trades: n, last_at: null }] : [], by_book: {},
      top: top.map((p, i) => ({ trade_id: 'ДЕМО-' + (i + 1), book_id: p.book, position_id: p.id, source_instrument_name: p.name,
        side: p.tradeToday && p.tradeToday.qty < 0 ? 'sell' : 'buy', pnl_rub: p.pnl && p.pnl.trading != null ? p.pnl.trading : null,
        intraday: 'applied', trade_ts: null, origin: 'feed' })) };
  }
  // opt.date — своя дата экрана (C14), иначе дата прогона страницы; прогон — только на его дату
  K.dayTrades = (cb, opt) => {
    opt = opt || {};
    // прогона нет (источник 'empty') — чипов шапки нет, и C20 фильтр не применяет: сводка тоже по всем книгам
    const real = K.source === 'real' || K.source === 'empty', hf = opt.all || K.source !== 'real' ? null : K.headerFilter();
    const date = opt.date || (K.source === 'real' ? M.asOf : null) || null;
    const run = K.source === 'real' && M.run && M.run.id != null && (!opt.date || opt.date === M.asOf) ? M.run.id : null;
    const key = JSON.stringify([K.source, date, run, hf, real ? null : filt]);
    let e = DT.get(key);
    if (!e) {
      e = { doc: null, wait: null };
      DT.set(key, e);
      if (!real) e.wait = Promise.resolve(e.doc = demoTrades());
      else {
        const q = new URLSearchParams();
        if (date) q.set('date', date);
        if (run != null) q.set('run_id', String(run));
        Object.entries(hf || {}).forEach(([k, v]) => (Array.isArray(v) ? v : [v]).forEach(x => q.append(k, x)));
        e.wait = fetch('../api/v1/trades/summary' + (String(q) ? '?' + q : ''), { cache: 'no-store' })
          .then(r => r.ok ? r.json() : { error: r.status === 401 || r.status === 403 ? 'нужно войти' : 'ответ ' + r.status })
          .catch(x => ({ error: x.message || 'нет связи' })).then(d => (e.doc = d));
      }
    }
    if (!e.doc && cb) e.wait.then(d => cb(d));
    return e.doc;
  };
  // пометка «сд N» у позиции со сделками дня: щелчок — сделки этой позиции на C20 (TDM#585). Прогон может положить
  // сделку в другую строку той же бумаги книги, чем её номер позиции: C20 отбирает по позиции, куда сделку положил
  // прогон (run_position_id сервера), поэтому ссылка несёт и прогон этой страницы
  K.tradesHref = id => K.c20Href({ date: M.asOf }, '&pos=' + encodeURIComponent(id) + (K.source === 'real' && M.run && M.run.id != null ? '&run_id=' + encodeURIComponent(M.run.id) : ''));
  K.tradesTag = r => {
    const n = r.tradeToday && r.tradeToday.n;
    return '<a class="k-tag sd-n" href="' + K.tradesHref(r.id) + '" title="сделки сегодня' + (n ? ': ' + n : '') + ' — открыть на C20" onclick="event.stopPropagation()">сд' + (n ? ' ' + n : '') + '</a>';
  };
  // блок «Сделки за день» в карточке позиции (TDM#726): сколько куплено и продано — количество, номинал, средняя цена
  // (% номинала, взвешенная по количеству) и число сделок, нетто и ссылка на сделки этой позиции на C20. Данные —
  // сделки, которые прогон положил в позицию (p.tradeToday.buy / .sell / .net, сервер: api/concepts.py trade_of),
  // нового запроса нет. Нет разбивки по сторонам (прогон до неё, строка по отчёту, позиция не облигация) — блока нет.
  // Цену нетто не считаем: она зависит от того, как продажи зачитываются против покупок
  K.dayTradesBlock = p => {
    const t = p && p.tradeToday;
    if (!t || (!t.buy && !t.sell)) return '';
    const ccy = esc(p.ccy || ''), none = '<span class="mut3">—</span>';
    // номинал — второй строкой под количеством: карточка справа узкая, пять столбцов в неё не входят
    const qty = (v, fc, b) => (b ? '<b>' + f.n(v, 0) + '</b>' : f.n(v, 0)) + ' <span class="mut3">шт.</span><div class="mut3" style="font-size:11px">' + (fc == null ? '—' : f.money(fc) + ' ' + ccy) + '</div>';
    // цена оценки (TDM#751) — второй строкой под ценой: колонок и так четыре; нет её в прогоне (до TDM#751) — «—»
    const mark = x => '<div class="mut3" style="font-size:11px" title="' + esc(K.tradeMarkTitle(x && x.mark != null ? x.mark_origin : null, x && x.mark_date)) + '">оценка ' + (x && x.mark != null ? f.n(x.mark, 4) + ' %' : '—') + '</div>';
    const side = (label, x) => '<tr><td>' + label + '</td>' + (x ? '<td class="n">' + (x.counted ? qty(x.bonds, x.face) : none) + '</td><td class="n">' +
      (x.avg == null ? none : f.n(x.avg, 4) + ' <span class="mut3">%</span>') + mark(x) + '</td><td class="n">' + f.n(x.n, 0) + '</td></tr>'
      : '<td class="n mut3" colspan="3">нет</td></tr>');
    const nb0 = t.net ? t.net.bonds : (t.buy ? t.buy.bonds : 0) - (t.sell ? t.sell.bonds : 0), nb = Math.abs(nb0) < 1e-6 ? 0 : nb0, nf = t.net ? t.net.face : null;
    const total = (t.buy ? t.buy.n : 0) + (t.sell ? t.sell.n : 0);
    const known = [t.buy, t.sell].some(x => x && x.counted);  // ни у одной сделки нет количества — нетто неизвестно, а не ноль
    const net = '<tr class="grp"><td>' + (known && nb > 0 ? 'Нетто: куплено' : known && nb < 0 ? 'Нетто: продано' : 'Нетто') + '</td><td class="n">' + (known ? qty(Math.abs(nb), nf == null ? null : Math.abs(nf), true) : none) + '</td>' +
      '<td class="n"><span title="Цена нетто не считается: она зависит от того, как продажи зачитываются против покупок">' + none + '</span>' + mark(t) + '</td><td class="n">' + f.n(total, 0) + '</td></tr>';
    // сделка без количества или без цены в сумму или среднюю цену не входит: об этом — строкой под таблицей
    const noQty = [t.buy, t.sell].reduce((s, x) => s + (x ? x.n - x.counted : 0), 0), noPx = [t.buy, t.sell].reduce((s, x) => s + (x ? x.counted - x.priced : 0), 0);
    const note = (noQty ? 'Сделок без количества: ' + noQty + ' — в суммах их нет. ' : '') + (noPx ? 'Сделок без цены: ' + noPx + ' — в средней цене их нет.' : '');
    // дата — прогона, чьи это сделки (сервер кладёт её в trade.date), иначе дата страницы: без неё не видно, за какой день сделки (TDM#750)
    const day = t.date || M.asOf, title = day ? 'Сделки за ' + day.slice(8, 10) + '.' + day.slice(5, 7) : 'Сделки за день';
    return '<div class="k-sec dtb-sec">' + esc(title) + ' <span class="sp"></span><a href="' + K.tradesHref(p.id) + '" title="Экран «Сделки дня» (C20), отобраны сделки этой позиции" style="text-transform:none;letter-spacing:0">сделки позиции на экране «Сделки дня» →</a></div>' +
      '<div class="k-tbl-wrap k-fit dtb"><table class="k-tbl k-compact"><thead><tr><th></th><th class="n" title="Количество бумаг и их номинал">Количество</th>' +
      '<th class="n" title="Средняя цена, % номинала, взвешена по количеству. Под ней — цена оценки: по какой цене прогон оценил бумагу, от неё считается PnL сделок">Цена, % ном.</th><th class="n">Сделок</th></tr></thead><tbody>' +
      side('Куплено', t.buy) + side('Продано', t.sell) + net + '</tbody></table></div>' + (note ? '<div class="k-note mut3" style="margin:4px 0 0">' + note + '</div>' : '');
  };
  // забыть сводки (C14 перечитывает дату по новым событиям ленты: сделки могли прийти)
  K.dayTradesForget = () => DT.clear();
  K.c20Href = (d, extra) => 'c20-trades.html' + (d && d.date ? '?date=' + encodeURIComponent(d.date) + (extra || '') : '');
  // строка «Сделки дня: N, в позициях M, последняя в ЧЧ:ММ» со ссылкой на C20 (C01, C03, C05)
  K.dayTradesLine = (d, opt) => {
    opt = opt || {};
    if (!d) return '<span class="mut3">сделки дня: загрузка…</span>';
    if (d.error) return '<span class="mut3" title="' + esc(String(d.error)) + '">сделки дня не загрузились</span>';
    // день без сделок (TDM#750: сервер открывает дату прогона, а не последнюю дату со сделками): так и сказать и дать ссылку на последний день со сделками
    const dm = x => x.slice(8, 10) + '.' + x.slice(5, 7);
    if (d.trades === 0 && d.earlier && d.earlier.date)
      return '<span class="k-dtl">Сделок за ' + esc(dm(d.date)) + ' пока нет; последние — за <a href="' + K.c20Href({ date: d.earlier.date }) + '" title="Экран C20 «Сделки дня» за ' + esc(f.date(d.earlier.date)) + ': ' + f.n(d.earlier.trades, 0) + ' сд.">' + esc(dm(d.earlier.date)) + ' →</a></span>';
    const scope = opt.all ? 'по всем книгам' : d.filter ? 'под фильтром шапки (как на C20)' : 'по всем книгам';
    const out = d.trades - d.applied - (d.cancelled || 0);
    return '<span class="k-dtl" title="Сделки за ' + esc(f.date(d.date)) + ' ' + scope + (d.demo ? ' (демо)' : '') + '. «В позициях» — сделки по облигациям, вошедшие в позиции дня прогона">' +
      'Сделки дня: <b>' + f.n(d.trades, 0) + '</b>, в позициях <b>' + f.n(d.applied, 0) + '</b>' +
      (d.last_trade_ts ? ', последняя в <b>' + esc(K.hhmm(d.last_trade_ts)) + '</b>' : '') +
      (d.problems ? ', <span style="color:var(--warn)">не учтено с ошибкой: ' + d.problems + '</span>' : out > 0 ? ', <span class="mut3">вне позиций: ' + out + '</span>' : '') +
      ' <a href="' + K.c20Href(d) + '" title="Экран C20 «Сделки дня»: каждая сделка, её источник и учёт">все сделки (C20) →</a></span>';
  };
  // плитка сделок дня (C01, C14): строка, источники и когда получено; перерисовывается при смене фильтра шапки
  K.dayTradesTile = (el, opt) => {
    opt = opt || {};
    function paint(d) {
      if (!el.isConnected && el.parentNode == null) return;
      const src = d && !d.error && (d.sources || []).length ? '<div class="s">' + d.sources.map(s => esc(s.text || K.TRADE_ORIGIN[s.origin] || s.origin) + ': <b>' + f.n(s.trades, 0) + '</b>' + (s.last_at ? ' <span class="mut3">получено ' + esc(K.mskTime(s.last_at, true)) + '</span>' : '')).join(' · ') + '</div>' : '';
      const st = d && !d.error ? (d.states || []).filter(x => x.state !== 'applied' && x.state !== 'cancelled') : [];
      const why = st.length ? '<div class="s mut3">вне позиций: ' + st.map(x => esc(x.text || K.TRADE_STATE[x.state] || x.state) + ' — ' + x.n).join('; ') + '</div>' : '';
      el.innerHTML = '<div class="k-dt' + (d && d.problems ? ' warn' : '') + '">' + K.dayTradesLine(d, opt) + src + why + (opt.extra ? opt.extra(d) : '') + '</div>';
    }
    function draw() { const d = K.dayTrades(paint, opt); paint(d); }  // готово — сразу, иначе «загрузка…» и paint по ответу
    draw();
    if (!opt.all) K.live(el, 'filter', draw);
    return { redraw: draw };
  };
  // крупнейшие сделки дня и их PnL (C05): PnL — от цены сделки до оценки прогона (C20)
  K.dayTradesTop = d => {
    if (!d || d.error || !(d.top || []).length) return '';
    const side = { buy: 'покупка', sell: 'продажа' };
    return '<div class="lst">' + d.top.map(t => '<a href="' + K.c20Href(d, (t.run_position_id || t.position_id) ? '&pos=' + encodeURIComponent(t.run_position_id || t.position_id) + (d.run_id != null ? '&run_id=' + encodeURIComponent(d.run_id) : '') : '') + '" title="' + esc((t.book_id || '') + ' · ' + (side[t.side] || t.side || '') + (t.trade_ts ? ' · ' + K.hhmm(t.trade_ts) : '')) + '">' +
      K.nameCell(K.aliasRow({ isin: t.isin, name: t.source_instrument_name || t.source_instrument_id || t.trade_id })) + ' ' + (t.pnl_rub != null ? '<span class="' + f.cls(t.pnl_rub) + '">' + f.s(t.pnl_rub, 0) + ' ₽</span>' : '<span class="mut3">' + esc((d.state_text || K.TRADE_STATE)[t.intraday] || 'PnL нет') + '</span>') + '</a>').join(' · ') + '</div>';
  };

  // стандартные команды поиска
  K.commands([
    { label: 'Сбросить фильтр книг', run: () => K.setFilter({ entity: null, desk: null, books: null, ccy: null, portsOff: null }) },
    { label: 'Переключить тему', run: () => K.toggleTheme() },
    { label: 'Все мониторы', run: () => location.href = 'index.html' },
  ]);
})();
