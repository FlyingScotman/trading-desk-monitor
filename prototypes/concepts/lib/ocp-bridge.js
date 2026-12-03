/* C16: explain the difference between two published OCP figures under the screen's own selection. */
(function (root) {
  'use strict';

  const LABEL = {
    trades_fx: 'Валютные сделки', trades_bonds: 'Сделки с облигациями',
    trades_new_derivatives: 'Новые деривативы', trades_closed_derivatives: 'Закрытие деривативов сделками',
    reval_bonds_price: 'Цена облигаций', reval_bonds_paid: 'Выплаты по облигациям',
    reval_derivatives: 'Переоценка деривативов', reval_outside: 'Вне отчёта ОВП',
    bonds: 'Облигации без разбивки', trades: 'Сделки без разбивки', transitions: 'Ожидаемые переходы',
    base_drift_rest: 'Остаток сдвига базы', source_switch: 'Смена источника или методики',
    unattributed: 'Сумма без разбивки', scope_added: 'Вошла в выбор книг', scope_removed: 'Вышла из выбора книг',
    fx_effect: 'Курсовой эффект', rate_appeared: 'Валюта появилась в итоге', rate_missing: 'Валюта выпала из итога',
  };
  const KIND = { fx_forward: 'Форварды', fx_swap: 'Валютные свопы', fx_future: 'Фьючерсы', ndf: 'NDF',
    fx_option: 'Опционы', swap: 'Процентные и валютно-процентные свопы', other: 'Прочие деривативы' };
  const MODE = { same_base: 'Та же дата базы', rebased: 'База обновилась', base_back: 'База вернулась на более раннюю дату',
    added: 'Строка появилась', removed: 'Строка исчезла' };
  const HINT = {
    base_older: 'Отчёт ОВП взят за дату раньше начала шага',
    intermediate_day_missing: 'Отчёт ОВП датирован днём между сравниваемыми прогонами',
    trades_not_loaded: 'Сделки загружены не за все дни после базы',
    report_set_changed: 'Отчёт ОВП за ту же дату перечитан (изменился набор данных)',
    base_run_revised: 'Более поздний прогон пересчитал ОВП за начало шага. Для облигаций показаны цены прогона, который использовала новая база.',
  };
  const STATUS = { revalued: 'переоценка', new: 'новый', settled: 'исполнен', closed: 'закрыт сделкой',
    in_report: 'перенесён в отчёт ОВП', nominal_to_pv: 'номинал → PV', removed: 'вклад исчез', added: 'вклад появился' };
  const PART = { base: 'База отчёта ОВП', balances: 'Остатки', trades: 'Сделки', bonds: 'Переоценка облигаций',
    derivatives: 'Деривативы', outside: 'Вне отчёта ОВП' };
  const CHECK_LABEL = { match: 'сходится ✓', partial: 'есть сумма без разбивки', mismatch: 'не сходится' };
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const sum = xs => xs.reduce((a, x) => a + x, 0);
  const close = (a, b, scale) => Math.abs(a - b) <= 64 * Number.EPSILON * scale;
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  const currencies = rows => [...new Set(rows.map(r => r.ccy))].sort();
  const order = xs => [...new Set(xs)].sort((a, b) => Object.keys(LABEL).indexOf(a) - Object.keys(LABEL).indexOf(b));
  const nonRub = x => x.ccy !== 'RUB' && x.amount != null;

  // Also used by C16's headline and history chart. The report's rate fills a missing rate of the selected source.
  function toUsd(value, ccy, day, source) {
    if (value == null || ccy === 'USD') return value;
    const rate = c => day.fx?.[c]?.[source] || day.reportFx?.[c];
    const a = rate(ccy), u = rate('USD');
    return a && u ? value * a / u : null;
  }

  function scopedDays(doc, scope, selection, metadata) {
    return doc.days.map(day => {
      const meta = metadata(day, doc);
      const all = new Map(day.lines.filter(nonRub).map(x => [x.key, x]));
      const lines = selection ? scope(day.lines, meta, selection).lines.filter(nonRub) : [];
      const by = {};
      for (const x of lines) add(by, x.ccy, x.amount);
      return { day, all, by, selected: new Set(lines.map(x => x.key)) };
    });
  }

  function money(row, from, to, unit, source) {
    const { ccy, native, before, after } = row;
    if (unit !== 'usd') return { before, after, factors: native };
    const a = toUsd(before, ccy, from, source), b = toUsd(after, ccy, to, source);
    let factors = {};
    if (a != null && b != null) {
      factors = Object.fromEntries(Object.entries(native).map(([k, v]) => [k, toUsd(v, ccy, to, source)]));
      const fx = toUsd(before, ccy, to, source) - a;
      if (fx) factors.fx_effect = fx;
    } else if (a != null && a) factors.rate_missing = -a;
    else if (b != null && b) factors.rate_appeared = b;
    return { before: a || 0, after: b || 0, factors };
  }

  function sliceStep(step, first, last) {
    const rows = new Map();
    for (const row of step.lines) {
      const { key } = row, a = first.selected.has(key), b = last.selected.has(key);
      if (!a && !b) continue;
      const before = a ? row.before : 0, after = b ? row.after : 0;
      const scopeChange = a !== b && first.all.has(key) && last.all.has(key);
      rows.set(key, { before, after, native: scopeChange ? { [b ? 'scope_added' : 'scope_removed']: after - before } : row.factors,
        scopeChange });
    }
    return rows;
  }

  function model(doc, { scope, selection, unit, source, metadata = day => ({ ...doc.books, ...day.books }) }) {
    const days = scopedDays(doc, scope, selection, metadata);
    const first = days[0], last = days[days.length - 1];
    const indexed = new Map(doc.lines.map(line => [line.key, line]));
    const all = new Map();
    const daily = doc.steps.map((step, i) => {
      const rows = sliceStep(step, days[i], days[i + 1]);
      const shown = [];
      for (const [key, row] of rows) {
        const { ccy } = indexed.get(key);
        const acc = all.get(key) || { native: {}, active: new Set() };
        for (const [factor, amount] of Object.entries(row.native)) add(acc.native, factor, amount);
        if (!row.scopeChange) acc.active.add(step.to);
        all.set(key, acc);
        shown.push({ ccy, ...money({ ccy, ...row }, days[i].day, days[i + 1].day, unit, source) });
      }
      return { date: step.to, rows: shown };
    });
    const rows = [];
    for (const [key, acc] of all) {
      const line = indexed.get(key);
      const before = first.selected.has(key) ? first.all.get(key).amount : 0;
      const after = last.selected.has(key) ? last.all.get(key).amount : 0;
      const shown = money({ ...line, before, after, native: acc.native }, first.day, last.day, unit, source);
      rows.push({ ...line, ...shown, active: acc.active, delta: shown.after - shown.before });
    }
    const ccys = currencies(rows);
    const totals = {};
    for (const ccy of (unit === 'usd' ? ['USD'] : ccys)) {
      const displayed = unit === 'usd' ? rows : rows.filter(x => x.ccy === ccy);
      const at = endpoint => unit === 'usd'
        ? sum(Object.entries(endpoint.by).map(([c, v]) => toUsd(v, c, endpoint.day, source) || 0))
        : endpoint.by[ccy] || 0;
      const a = at(first), b = at(last), factors = factorsOf(displayed);
      const scale = sum(displayed.map(x => Math.abs(x.before) + Math.abs(x.after) + sum(Object.values(x.factors).map(Math.abs))));
      totals[ccy] = { before: a, after: b, factors, sumsMatch: close(b - a, sum(Object.values(factors)), scale) };
    }
    const failures = [...doc.lines, ...doc.steps.flatMap(s => s.lines)]
      .filter(x => !x.sumsMatch || x.factors.unattributed);
    const totalsMatch = Object.values(totals).every(x => x.sumsMatch);
    const sumsMatch = doc.check.sumsMatch && !failures.length && totalsMatch;
    const partial = totalsMatch && failures.length && failures.every(x => x.unattributedReason === 'derived_items_absent');
    return { rows, daily, ccys, totals, sumsMatch, checkStatus: sumsMatch ? 'match' : partial ? 'partial' : 'mismatch' };
  }

  function factorsOf(rows) {
    const factors = {};
    for (const r of rows) for (const [f, v] of Object.entries(r.factors)) add(factors, f, v);
    return factors;
  }

  function positionHref(x) {
    return 'c03-blotter.html?' + new URLSearchParams({ pos: x.position_id, ...(x.runId ? { run_id: x.runId } : {}) });
  }

  function tradeHref(x) {
    return 'c20-trades.html?' + new URLSearchParams({ date: x.trade_date || x.to, book_id: x.book_id || '',
      ...(x.runId ? { run_id: x.runId } : {}) });
  }

  function chartOptions(K, rows, unit) {
    const mm = n => n / 1e6;
    return {
      grid: { top: 22, bottom: 80, left: 67, right: 14 },
      xAxis: { type: 'category', data: rows.map(x => x.name), axisLabel: { interval: 0, rotate: 24, width: 130, overflow: 'truncate' } },
      yAxis: { type: 'value', name: 'млн ' + unit },
      tooltip: { trigger: 'item', formatter: p => K.esc(rows[p.dataIndex].name) + '<br>' + K.f.s(mm(rows[p.dataIndex].value), 3) + ' млн ' + K.esc(unit) },
      series: [{
        type: 'custom', encode: { x: 0, y: [1, 2] },
        data: rows.map((r, i) => [i, mm(r.start), mm(r.end)]),
        renderItem(params, api) {
          const start = api.coord([api.value(0), api.value(1)]), stop = api.coord([api.value(0), api.value(2)]);
          const width = Math.min(42, api.size([1, 0])[0] * 0.6);
          const r = rows[params.dataIndex];
          return { type: 'rect', shape: { x: start[0] - width / 2, y: Math.min(start[1], stop[1]),
            width, height: Math.max(1, Math.abs(stop[1] - start[1])) }, style: { fill: r.color } };
        },
      }],
    };
  }

  function waterfall(K, total, from, to, unit) {
    let v = total.before;
    const rows = [{ name: 'ОВП ' + K.f.dshort(from), start: 0, end: v, value: v, color: K.css('--accent') }];
    order(Object.keys(total.factors).filter(f => total.factors[f])).forEach(f => {
      const value = total.factors[f], start = v;
      v += value;
      rows.push({ name: LABEL[f] || f, start, end: v, value, color: K.css(value < 0 ? '--neg' : '--pos') });
    });
    rows.push({ name: 'ОВП ' + K.f.dshort(to), start: 0, end: total.after, value: total.after, color: K.css('--accent') });
    return chartOptions(K, rows, unit);
  }

  function dailyChart(K, daily, ccy, usd) {
    const rows = daily.map(d => factorsOf(usd ? d.rows : d.rows.filter(r => r.ccy === ccy)));
    const fs = order(rows.flatMap(r => Object.keys(r).filter(f => r[f])));
    return {
      grid: { top: 44, bottom: 35, left: 67, right: 14 }, legend: { type: 'scroll' },
      xAxis: { type: 'category', data: daily.map(d => K.f.dshort(d.date)) },
      yAxis: { type: 'value', name: 'млн ' + ccy }, tooltip: { trigger: 'axis' },
      series: fs.map(f => ({ name: LABEL[f] || f, type: 'bar', stack: 'day', data: rows.map(r => (r[f] || 0) / 1e6) })),
    };
  }

  function create(K) {
    const { f, esc } = K;
    const charts = [], requests = new Map(), repaintItems = [];
    K.onAlias(() => repaintItems.forEach(draw => draw()));
    let token = 0, currency = null;
    const get = (path, params) => {
      const url = '../api/v1/history/ocp/bridge' + path + '?' + new URLSearchParams(
        Object.entries(params).filter(([, value]) => value != null && value !== ''));
      if (!requests.has(url)) {
        const request = fetch(url, { cache: 'no-store' }).then(async r => {
          if (!r.ok) {
            const j = await r.json().catch(() => ({}));
            if (r.status === 404 && j.details?.reason === 'run_not_found') throw new Error('Выбранный прогон недоступен. Обновите страницу.');
            if (r.status === 404 && !path) throw new Error('Для выбранных дат нет двух прогонов с опубликованной ОВП.');
            throw new Error(j.message || 'Не удалось загрузить изменение ОВП (HTTP ' + r.status + ').');
          }
          return r.json();
        }).catch(e => { requests.delete(url); throw e; });
        requests.set(url, request);
      }
      return requests.get(url);
    };
    const releaseCharts = () => charts.splice(0).forEach(chart => chart.dispose());
    const dispose = () => { token++; releaseCharts(); repaintItems.length = 0; };
    const n = x => x == null ? '—' : f.n(x, 2);
    const mv = x => x == null ? '—' : f.s(x / 1e6, 3);
    const date = x => x ? f.date(x) : '—';
    const itemDate = x => date(x.from) + ' → ' + date(x.to);
    const detail = (title, body, attr = '') => '<details ' + attr + '><summary>' + title + '</summary>' + body + '</details>';
    const table = (heads, rows) => '<div class="ocpb-scroll"><table><thead><tr>' +
      heads.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row =>
        '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';

    function position(x) {
      K.aliasRow(x);
      const name = K.nameCell(x, x.name || x.secid || x.position_id || x.component || x.key || 'Номинал отчёта ОВП');
      const pid = x.position_id && x.kind !== 'line' ? '<a href="' + esc(positionHref(x)) + '">' + name + '</a>' : name;
      if (x.kind === 'bond') return [pid, itemDate(x), esc(x.ccy || ''),
        'Количество ' + n(x.q1) + ' → ' + n(x.q2) + '<br>Чистая цена, % ' + n(x.price1) + ' → ' + n(x.price2) +
        '<br>MV ' + n(x.mv1) + ' → ' + n(x.mv2) + '<br>Вклад цены ' + n(x.priceEffect) +
        ' · вклад количества ' + n(x.quantityEffect) + ' · выплаты ' + n(x.paid) +
        (x.baseRunRevised ? '<br><span class="mut">Цена начала шага из прогона базы #' + esc(x.priceRunId1) + '</span>' : '') +
        (x.note ? '<br><span class="mut">' + esc(x.note) + '</span>' : ''), n(x.amount)];
      const descr = [];
      if (x.derivative) descr.push(esc(KIND[x.derivative] || x.derivative));
      if (x.status) descr.push(esc(STATUS[x.status] || x.status));
      if ('pv1' in x || 'pv2' in x) descr.push(pv(x));
      if ('before' in x || 'after' in x) descr.push(n(x.before) + ' → ' + n(x.after));
      if (x.marker || x.note) descr.push(esc(x.marker || x.note));
      return [pid, itemDate(x), esc(x.ccy || ''), descr.join('<br>'), n(x.amount)];
    }

    function pv(x) {
      const name = b => !b || ['spot_equivalent', 'pv'].includes(b) ? 'PV'
        : /nominal|notional/.test(b) ? 'Номинал' : 'Оценка ОВП';
      return name(x.basis1) + ' ' + n(x.pv1) + ' → ' + name(x.basis2) + ' ' + n(x.pv2);
    }

    function trade(x) {
      return ['<a href="' + esc(tradeHref(x)) + '">' + esc(x.trade_id) + '</a>', esc(x.book_id || '—'),
        esc(({ fx: 'валютная', bond: 'облигация', otc: 'внебиржевая' })[x.asset] || x.asset || '—'),
        esc(({ fx: 'валютная', cash: 'денежная', security: 'бумага' })[x.leg] || x.leg || '—'),
        esc(x.ccy || '—'), date(x.trade_date), date(x.value_date), n(x.trade_amount ?? x.after ?? x.before ?? x.amount),
        n(x.trade_amount == null ? x.amount : null)];
    }

    function transition(x) {
      return [position(x)[0], itemDate(x), esc(STATUS[x.status] || x.status || '—'),
        esc(PART[x.part] || x.part), n(x.amount)];
    }

    function drift(x) {
      const rolled = x.mode !== 'same_base' && x.mode !== 'removed';
      const est = x.estimate.base + x.estimate.balances + (rolled ? x.estimate.trades + x.estimate.bonds : 0);
      return '<div class="ocpb-drift"><strong>' + date(x.from) + ' → ' + date(x.to) + ' · ' + esc(MODE[x.mode] || x.mode) +
        '</strong><div class="mut">База ' + date(x.base1) + ' → ' + date(x.base2) + '</div>' +
        table(['Сверка', 'Сумма'], [
          ['Отчёт ОВП за ' + date(x.base2) + ('balances' in x.estimate ? ' + остатки' : ''), n(x.report)],
          ['Оценка на начало шага' + (rolled ? '' : ' · база и остатки'), n(est)],
          ...Object.entries(x.estimate).filter(([k]) => rolled || k === 'base' || k === 'balances')
            .map(([k, v]) => ['<span class="mut">' + (PART[k] || esc(k)) + '</span>', n(v)]),
          ['Сдвиг базы', n(x.shift)], ['Ожидаемые переходы в базе', n(x.expected)], ['Необъяснённый остаток', n(x.rest)],
        ]) + (x.hints || []).map(k => '<p class="mut">' + esc(HINT[k] || k) + '</p>').join('') + '</div>';
    }

    function itemGroups(items, row, kind) {
      const picked = items.filter(x => row.active.has(x.to)).map(x => ({ ...x, ccy: x.ccy || row.ccy }));
      if (kind === 'position') {
        const unique = new Map();
        for (const x of picked) {
          if (x.kind === 'trade' || (x.part && x.part !== 'derivatives')) continue;
          const key = x.kind === 'bond' && x.position_id ? JSON.stringify([x.book_id, x.position_id, x.to]) : null;
          if (!key) unique.set(unique.size, x);
          else if (!unique.has(key)) unique.set(key, { ...x });
          else {
            const prior = unique.get(key);
            prior.amount += x.amount;
          }
        }
        return [...unique.values()];
      }
      if (kind === 'trade') {
        const unique = new Map();
        for (const x of picked) for (const t of (x.kind === 'trade' ? [x] : x.trades || (x.trade ? [x.trade] : []))) {
          unique.set(JSON.stringify([t.book_id, t.trade_id, t.leg, x.to]), { ...t, ccy: t.ccy || row.ccy, to: x.to });
        }
        return [...unique.values()];
      }
      return picked;
    }

    function breakdown(row, doc, loadItems) {
      const fs = order(Object.keys(row.items));
      const groups = [
        ['position', 'Вклад бумаг и позиций', ['Позиция', 'Шаг', 'Валюта', 'Расчёт', 'Вклад'], position,
          f => f !== 'trades_fx'],
        ['trade', 'Сделки', ['Номер', 'Книга', 'Тип', 'Нога', 'Валюта', 'Дата сделки', 'Дата расчёта', 'Сумма', 'Вклад'], trade,
          f => f.startsWith('trades_') || f === 'transitions'],
        ['transition', 'Сдвиг базы отчёта', ['Позиция', 'Шаг', 'Переход', 'Слагаемое', 'Вклад'], transition,
          f => f === 'transitions'],
      ];
      return groups.map(([kind, title, heads, fmt, take]) => {
        const factors = fs.filter(take);
        const items = Object.fromEntries(factors.map(f => [f, row.items[f]]));
        const unseen = factors.filter(f => row.rest[f]);
        const render = data => {
          const ds = row.drift.filter(x => row.active.has(x.to));
          const visible = itemGroups(Object.values(data).flat(), row, kind);
          return (kind === 'transition' ? ds.map(drift).join('') : '') +
            (visible.length ? table(heads, visible.map(fmt)) : '<p class="mut">Нет сохранённых вкладов в этом разделе.</p>');
        };
        let visibleItems = items;
        const paint = target => { target.querySelector('[data-ocpb-items]').innerHTML = render(visibleItems); };
        return { kind, html: detail(title, '<div data-ocpb-items="' + kind + '">' + render(items) + '</div>' +
          (unseen.length ? '<button type="button" class="k-chip">Показать все вклады</button>' : ''), 'data-ocpb-detail="' + kind + '"'),
        paint, expand: async target => {
          const all = await Promise.all(unseen.map(async factor => {
            return [factor, await loadItems(doc, row.key, factor)];
          }));
          visibleItems = { ...items, ...Object.fromEntries(all) };
          paint(target);
        } };
      });
    }

    function books(target, state, doc, options) {
      repaintItems.length = 0;
      const fs = order(state.rows.flatMap(x => Object.keys(x.factors)));
      const titleOf = r => r.book ? doc.books?.[r.book]?.name || options.bookName(r.book) : r.entity + ' · часть отчёта ОВП';
      const rows = state.rows.slice().sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'ru') || a.ccy.localeCompare(b.ccy));
      const html = table(['Книга / часть отчёта ОВП', 'Валюта', ...fs.map(f => esc(LABEL[f] || f)),
        'Δ, млн' + (options.unit === 'usd' ? ' USD' : '')], rows.map((r, i) => [
        '<button type="button" class="k-chip" aria-expanded="false" aria-controls="ocpb-book-' + i + '" data-ocpb-row="' + i + '">' + esc(titleOf(r)) + '</button>',
        esc(r.ccy), ...fs.map(f => mv(r.factors[f])), mv(r.delta),
      ]));
      target.innerHTML = '<h4>По книгам</h4>' + html;
      for (const button of target.querySelectorAll('[data-ocpb-row]')) {
        const i = Number(button.dataset.ocpbRow), row = rows[i];
        const tr = document.createElement('tr');
        tr.hidden = true;
        const td = tr.insertCell();
        td.id = 'ocpb-book-' + i;
        td.colSpan = fs.length + 3;
        button.closest('tr').after(tr);
        button.onclick = () => {
          tr.hidden = !tr.hidden;
          button.setAttribute('aria-expanded', String(!tr.hidden));
          if (td.firstChild) return;
          const blocks = breakdown(row, doc, options.loadItems);
          const kinds = Object.entries(row.derivativesByKind || {});
          td.innerHTML = row.itemsAbsent.map(x => '<p class="mut">' + esc(x) + '</p>').join('') +
            (kinds.length && row.active.size === doc.steps.length ? detail('По видам деривативов',
              table(['Вид', 'Фактор', 'Вклад, ' + esc(row.ccy)], kinds.flatMap(([k, xs]) =>
                Object.entries(xs).map(([factor, amount]) => [esc(KIND[k] || k), esc(LABEL[factor] || factor), n(amount)])))) : '') +
            blocks.map(x => x.html).join('');
          for (const block of blocks) {
            const node = td.querySelector('[data-ocpb-detail="' + block.kind + '"]'), more = node.querySelector('button');
            repaintItems.push(() => block.paint(node));
            if (!more) continue;
            more.onclick = async () => {
              more.disabled = true;
              try { await block.expand(node); more.remove(); }
              catch (e) { more.textContent = 'Повторить загрузку вкладов'; more.title = e.message; more.disabled = false; }
            };
          }
        };
      }
    }

    function show(panel, doc, options) {
      const target = panel.querySelector('[data-ocpb-body]');
      const state = model(doc, options);
      const check = panel.querySelector('[data-ocpb-check]');
      check.dataset.state = state.checkStatus;
      check.textContent = CHECK_LABEL[state.checkStatus];
      if (!state.rows.length) { target.innerHTML = '<div class="k-empty">Нет валютной позиции под выбранными книгами.</div>'; return; }
      const USD = options.unit === 'usd';
      const ccys = USD ? ['USD'] : state.ccys;
      const fs = order(Object.values(state.totals).flatMap(x => Object.keys(x.factors)));
      if (!ccys.includes(currency) && !USD) currency = ccys[0];
      const unit = USD ? 'USD' : currency;
      const summary = table(['млн', ...ccys.map(esc)],
        [['ОВП ' + date(doc.from), ...ccys.map(c => mv(state.totals[c].before))],
          ...fs.map(k => [esc(LABEL[k] || k), ...ccys.map(c => mv(state.totals[c].factors[k]))]),
          ['ОВП ' + date(doc.to), ...ccys.map(c => mv(state.totals[c].after))]]);
      target.innerHTML = '<div class="ocpb-summary">' + summary + '</div><div data-ocpb-ccys></div>' +
        '<div class="ocpb-chart" data-ocpb-waterfall aria-label="Водопад изменения ОВП"></div>' +
        (doc.steps.length > 1 ? '<h4>Изменения по дням</h4><div class="ocpb-chart" data-ocpb-daily></div>' : '') +
        '<div data-ocpb-books></div>';
      if (!USD) K.seg(target.querySelector('[data-ocpb-ccys]'), ccys.map(c => [c, c]), unit, v => {
        currency = v;
        releaseCharts();
        show(panel, doc, options);
      });
      charts.push(K.chart(target.querySelector('[data-ocpb-waterfall]'), () => waterfall(K, state.totals[unit], doc.from, doc.to, unit)));
      const daily = target.querySelector('[data-ocpb-daily]');
      if (daily) charts.push(K.chart(daily, () => dailyChart(K, state.daily, unit, USD)));
      books(target.querySelector('[data-ocpb-books]'), state, doc, options);
    }

    function mount(panel, options) {
      dispose();
      const { current, previous, server, runId, history: h } = options;
      const to = current.date, seq = token;
      const u = new URL(root.location.href), requested = u.searchParams.get('from');
      const from = ISO.test(requested || '') ? requested : null;
      const bound = n => Number.isFinite(Date.parse(to)) ? new Date(Date.parse(to) - n * 86400000).toISOString().slice(0, 10) : '';
      const limit = bound(91), latest = bound(1);
      panel.innerHTML = '<div class="hd"><h3>Изменение ОВП</h3><span class="sp"></span><span class="m" data-ocpb-check aria-live="polite"></span></div>' +
        '<div class="bd"><div class="ocpb-dates"><span>с</span><button type="button" class="k-chip' + (!from ? ' on' : '') +
        '" data-ocpb-prev>Предыдущий день' + (previous ? ' · ' + f.dshort(previous.date) : '') +
        '</button><input type="date" aria-label="Дата начала сравнения" class="inp" data-ocpb-from min="' + limit +
        '" max="' + latest + '"><span>по <b>' + date(to) + '</b></span></div><div data-ocpb-body role="region" aria-label="Разбор изменения ОВП"></div></div>';
      const body = panel.querySelector('[data-ocpb-body]'), input = panel.querySelector('input');
      input.value = from || previous?.date || '';
      const updateFrom = value => {
        const url = new URL(root.location.href);
        if (value) url.searchParams.set('from', value);
        else url.searchParams.delete('from');
        root.history.replaceState(null, '', url.href);
      };
      const choose = value => {
        updateFrom(value);
        mount(panel, options);
      };
      panel.querySelector('[data-ocpb-prev]').onclick = () => choose(null);
      input.onchange = () => choose(input.value || null);
      if (!options.usable(current)) { body.textContent = 'На текущую дату ОВП не опубликована.'; return; }
      if (requested && (!from || from < limit || from >= to)) {
        body.textContent = 'Начало должно быть раньше текущей даты. Период до 92 календарных дней включительно.';
        return;
      }
      body.textContent = 'Загрузка изменения ОВП…';
      const load = server ? get('', { from, to, run_id: runId }) : Promise.resolve(mock(h, from, to, options.usable));
      load.then(doc => {
        if (seq !== token || !panel.isConnected) return;
        if (!doc) { body.textContent = 'Для выбранных дат нет двух прогонов с опубликованной ОВП.'; return; }
        input.value = doc.from;
        if (!from) panel.querySelector('[data-ocpb-prev]').textContent = 'Предыдущий день · ' + f.dshort(doc.from);
        else if (from !== doc.from) updateFrom(doc.from);
        const loadItems = server
          ? (d, line, factor) => get('/items', { from: d.from, to: d.to, line, factor, run_id: d.anchorRunId }).then(x => x.items)
          : (d, line, factor) => mock(h, d.from, d.to, options.usable, true).lines.find(x => x.key === line).items[factor];
        show(panel, doc, { ...options, loadItems });
      }).catch(e => { if (seq === token) body.textContent = e.message; });
    }
    return { dispose, mount };
  }

  function mock(history, from, to, usable, full = false) {
    const published = history.days.filter(d => d.date <= to && Date.parse(to) - Date.parse(d.date) <= 91 * 86400000 && usable(d));
    const start = from ? published.findLastIndex(d => d.date <= from) : published.length - 2;
    if (start < 0 || start >= published.length - 1 || published.at(-1).date !== to) return null;
    const days = published.slice(start)
      .map(d => ({ ...d, lines: d.lines.map(x => ({ ...x, key: JSON.stringify([x.entity, x.book, x.ccy]) })) }));
    const all = new Map();
    const steps = days.slice(1).map((b, i) => {
      const a = days[i], before = new Map(a.lines.map(x => [x.key, x])), after = new Map(b.lines.map(x => [x.key, x]));
      return { from: a.date, to: b.date, fromRunId: a.runId, toRunId: b.runId, lines: [...new Set([...before.keys(), ...after.keys()])].map(key => {
        const x = before.get(key), y = after.get(key), row = y || x;
        const p = x?.amount || 0, q = y?.amount || 0, delta = q - p;
        const factors = {};
        const acc = all.get(key) || { ...row, factors: {}, items: {}, rest: {}, drift: [], derivativesByKind: {},
          itemsAbsent: [], sumsMatch: true, before: i === 0 ? p : 0 };
        const item = (f, amount, x) => {
          add(factors, f, amount);
          (acc.items[f] ||= []).push({ ...x, amount, from: a.date, to: b.date, ccy: row.ccy });
        };
        const flow = x && y ? Math.round(delta * 0.3) || 100 : 0;
        const price = x && y ? Math.round(delta * 0.2) || 10 : 0;
        const pv = x && y ? Math.round(delta * 0.1) || 5 : 0;
        if (x && y) {
          item('trades_fx', flow, { kind: 'trade', trade_id: 'DEMO-' + (i + 1), book_id: row.book || row.books[0],
            asset: 'fx', leg: 'fx', trade_date: b.date, value_date: b.date });
          item('reval_bonds_price', price, { kind: 'bond', position_id: 'DEMO-BOND', book_id: row.book,
            q1: 100, q2: 100, price1: 98, price2: 98 + price / 1000, mv1: 98000, mv2: 98000 + price,
            name: 'Облигация · демо', priceEffect: price, quantityEffect: 0, paid: 0 });
          item('reval_derivatives', pv, { kind: 'position', position_id: 'DEMO-FWD', book_id: row.book,
            derivative: 'fx_forward', name: 'Форвард · демо', pv1: 300, pv2: 300 + pv, status: 'revalued' });
          add((acc.derivativesByKind.fx_forward ||= {}), 'reval_derivatives', pv);
        }
        factors.base_drift_rest = delta - flow - price - pv;
        const drift = { from: a.date, to: b.date, base1: a.date, base2: a.date, mode: 'same_base',
          report: p + factors.base_drift_rest, estimate: { base: p, balances: 0, trades: 0, bonds: 0 },
          shift: factors.base_drift_rest, expected: 0, rest: factors.base_drift_rest, hints: [] };
        acc.drift.push(drift);
        for (const [f, v] of Object.entries(factors)) add(acc.factors, f, v);
        all.set(key, acc);
        return { key, before: p, after: q, delta, mode: 'same_base', factors, sumsMatch: true, drift: [drift] };
      }) };
    });
    const end = new Map(days.at(-1).lines.map(x => [x.key, x.amount]));
    const lines = [...all.values()].map(x => ({ ...x, after: end.get(x.key) || 0, delta: (end.get(x.key) || 0) - x.before }));
    if (!full) for (const line of lines) for (const [factor, items] of Object.entries(line.items)) {
      if (items.length <= 50) continue;
      items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
      const rest = items.splice(50);
      line.rest[factor] = { count: rest.length, amount: sum(rest.map(x => x.amount)) };
    }
    return { from: days[0].date, to, asOf: history.asOf, anchorRunId: history.runId, days, steps, lines,
      books: history.books, check: { lines: lines.length, sumsMatch: true, itemsFrom: days[0].date } };
  }

  const api = { create, model, mock, toUsd };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OCP_BRIDGE = api;
})(typeof window === 'object' ? window : globalThis);
