/* Срезы прогонов (zero) и история котировок хаба (par) для «Рынка» и «Кокпита». */
(function (root) {
  'use strict';
  const K = root.KIT, M = root.MOCK;
  const PRESETS = [['1D', 'Вчера (1D)'], ['1W', '1W'], ['1M', '1M'], ['3M', '3M'], ['YTD', 'YTD']];
  const CCYS = ['RUB', 'USD', 'EUR', 'CNY'];
  const CURVES = {
    'RUB OFZ': ['ОФЗ', 'OFZ', '#9b7bff', '#6850b8'],
    'RUB RUONIA': ['RUONIA', 'RUB RUONIA', '#4c9dff', '#1f6bc1'],
    'RUB KEY': ['КС', 'RUB KEY', '#22c3d6', '#097c8d'],
    'USD FX': ['USD FX', null, '#3fb67a', '#147344'],
    'USD UST': ['USD UST', 'usd_ust_par', '#7ee0b0', '#2c7a5b'],
    'EUR FX': ['EUR FX', null, '#b48cff', '#8250df'],
    'EUR AAA': ['EUR AAA', 'eur_aaa_par', '#d5b3ff', '#6639ba'],
    'CNY RUSFAR': ['CNY RUSFAR', 'cny_rusfar_ois', '#f0645a', '#b3342a'],
    'CNY XCCY': ['CNY XCCY', 'cny_ruonia_xccy', '#ff985e', '#ac4a12'],
    'CNY FX': ['CNY FX', null, '#e3b341', '#896204'],
  };
  const MEASURE = 'zero_annual_from_bd';
  const COMPARE_KEY = 'concepts-market-compare', UI_KEY = 'concepts-curves-ui';
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const DAY = 864e5;
  const has = values => values?.some(Number.isFinite);
  const number = v => typeof v === 'string' && v.trim() ? +v : v;
  const numeric = v => Number.isFinite(number(v)) ? number(v) : null;
  const delta = (a, b, scale = 100) => Number.isFinite(a) && Number.isFinite(b) ? +((a - b) * scale).toFixed(6) : null;
  const relative = (a, b) => b && Number.isFinite(a) ? +((a / b - 1) * 100).toFixed(6) : null;
  const time = day => Date.parse(day + 'T00:00:00Z');
  const shortDate = day => day ? day.slice(8, 10) + '.' + day.slice(5, 7) : '—';
  const dateText = day => day ? shortDate(day) + '.' + day.slice(0, 4) : '—';
  const validDate = day => ISO.test(day) && Number.isFinite(time(day)) && new Date(time(day)).toISOString().slice(0, 10) === day;
  const pillarDays = years => {
    const days = years * 365.25, floor = Math.floor(days);
    // Как round() в market_slice.py: половины округляются к ближайшему чётному.
    return Math.max(1, days - floor === 0.5 ? floor + floor % 2 : Math.round(days));
  };

  function selection(value) {
    if (value?.preset === 'custom' && validDate(value.customDate)) return { preset: 'custom', customDate: value.customDate };
    return { preset: PRESETS.some(([id]) => id === value?.preset) ? value.preset : '1D', customDate: null };
  }
  const slotKey = choice => choice.preset === 'custom' ? 'vs' : choice.preset;
  const compareSlot = (slice, choice) => slice?.slots?.[slotKey(choice)] || null;
  const historyIndex = (history, key) => history?.periodOrder?.indexOf(key) ?? -1;
  const pointsSource = (curve, key, info) => info?.points_source ||
    curve.flags?.[key]?.find(flag => flag.startsWith('points_source:'))?.slice('points_source:'.length);
  const pointsSourceFamily = source => source === 'futures_prices_intraday' ? 'futures_prices' : source;
  const sourceChanged = (a, b) => Boolean(a) && Boolean(b) && pointsSourceFamily(a) !== pointsSourceFamily(b);
  const isProxy = (id, curve, key) => id === 'USD UST' || id === 'EUR AAA' || !!curve?.flags?.[key]?.includes('proxy');

  // Хвост начинается на границе между двумя соседними пиллярами. Точкам до неё оставляем исходный стиль,
  // общая последняя точка нужна лишь для соединения линий. Разрывы в данных не заполняем.
  function splitTail(values, pillars, slot, lastNode) {
    if (!lastNode || !slot?.date) return { main: values, tail: null, start: -1 };
    const days = (time(lastNode) - time(slot?.marketDate || slot?.date)) / DAY;
    const start = pillars.findIndex(t => pillarDays(t) > days);
    if (start === -1 || !has(values.slice(start))) return { main: values, tail: null, start: -1 };
    const main = values.map((v, i) => i < start ? v : null);
    const tail = values.map((v, i) => i >= Math.max(0, start - 1) ? v : null);
    return { main, tail, start };
  }

  function buildSeries(slice, ccy, key, mode, color = () => undefined) {
    const names = Object.keys(slice?.curves || {});
    const ids = [...new Set(Object.keys(CURVES).concat(names))].filter(id => {
      const curve = slice?.curves[id];
      return curve?.ccy === ccy && curve.measure === MEASURE && has(curve.pts.asOf);
    });
    const label = (id, curve) => (CURVES[id]?.[0] || id) + (isProxy(id, curve, 'asOf') ? ' (прокси)' : '');
    const line = (id, name, data, cmp = false, tail = false) => ({
      name, type: 'line', color: color(id), data, symbolSize: tail ? 3 : 4, showSymbol: true,
      lineStyle: { width: tail ? 0.9 : cmp ? 1.2 : 2, type: tail ? 'dashed' : cmp ? 'dotted' : 'solid', opacity: tail ? 0.72 : 1 },
    });
    const row = (value, curveId, index, extra) => value == null ? null : { value, curveId, index, ...extra };
    if (mode === 'basis') {
      const a = slice?.curves['RUB OFZ'], b = slice?.curves['RUB RUONIA'];
      if (a?.measure !== MEASURE || b?.measure !== MEASURE) return [];
      const levels = k => slice.buckets.map((_, i) => delta(a.pts[k]?.[i], b.pts[k]?.[i]));
      const current = levels('asOf'), prior = levels(key);
      const series = [];
      if (has(current)) series.push({
        name: 'базис ОФЗ − RUONIA', type: 'bar', barMaxWidth: 22,
        data: current.map((v, i) => row(v, null, i, { prior: prior[i], basis: true })),
      });
      if (has(prior)) series.push(line('RUB OFZ', 'D₀', prior.map((v, i) => row(v, null, i, { basis: true, prior: v })), true));
      return series;
    }
    return ids.flatMap(id => {
      const c = slice.curves[id], name = label(id, c), current = c.pts.asOf, prior = c.pts[key] || [];
      if (mode === 'chg') {
        const d = current.map((v, i) => delta(v, prior[i]));
        const extrapolated = ['asOf', key].map(slot => splitTail(c.pts[slot] || [], slice.pillars, slice.slots[slot], c.lastNode?.[slot]).start);
        return has(d) ? [{
          name, type: 'bar', color: color(id), barMaxWidth: 14,
          data: d.map((v, i) => {
            const tails = ccy === 'RUB' ? [] : ['asOf', key].filter((_, j) => extrapolated[j] >= 0 && i >= extrapolated[j]);
            return row(v, id, i, tails.length ? { tails, itemStyle: { opacity: 0.5 } } : {});
          }),
        }] : [];
      }
      return ['asOf', key].flatMap(slot => {
        if (!has(c.pts[slot])) return [];
        const cmp = slot !== 'asOf', title = name + (cmp ? ' · D₀' : ' · D');
        const parts = ccy === 'RUB' ? { main: c.pts[slot], tail: null } : splitTail(c.pts[slot], slice.pillars, slice.slots[slot], c.lastNode?.[slot]);
        const series = [];
        if (has(parts.main)) {
          const s = line(id, title, parts.main.map((v, i) => row(v, id, i, { slot })), cmp);
          if (!cmp && (isProxy(id, c, slot) || id === 'CNY FX')) s.lineStyle.type = 'dashed';
          series.push(s);
        }
        if (parts.tail) series.push(line(id, title, parts.tail.map((v, i) => row(v, id, i, {
          slot, tails: i >= parts.start ? [slot] : [], ...(i < parts.start ? { symbol: 'none' } : {}),
        })), cmp, true));
        return series;
      });
    });
  }

  function historySeries(history, ccy, color) {
    return Object.entries(CURVES).filter(([id, [, dataset]]) => id.startsWith(ccy + ' ') && dataset).flatMap(([id, [label, dataset]]) => {
      const h = history?.curves?.[dataset];
      if (!h?.series?.dates.length || (h.measure && h.measure !== 'par_quote')) return [];
      return ['1Y', '5Y'].filter(t => has(h.series[t])).map(t => ({
        name: label + (h.proxy ? ' (прокси)' : '') + ' ' + t, type: 'line', color: color(id), showSymbol: false,
        lineStyle: { width: t === '1Y' ? 1.2 : 2, type: t === '1Y' ? 'dotted' : 'solid' },
        data: h.series.dates.map((day, i) => [time(day), h.series[t][i] ?? null]),
      }));
    });
  }

  function formatInputs(info) {
    if (!info) return null;
    const { spot, spotText, fx_input_group: group = {} } = info;
    const clock = spot?.clock || spot?.quote_ts || spot?.update_ts || group?.spot_quote_ts || info.fetched_at;
    const spotDetails = [];
    let spotRate = null, spotLabel = spotText || (typeof spot === 'string' ? spot : null);
    if (spot?.status === 'error') spotLabel = 'ошибка спота' + (spot.error || spot.reason ? ' · ' + (spot.error || spot.reason) : '');
    else if (numeric(spot?.rate) != null) {
      spotRate = numeric(spot.rate);
      spotLabel = null;
      spotDetails.push(spot.source, spot.value_date && 'расчёты ' + dateText(spot.value_date),
        spot.calendar, spot.settle_source, spot.age_sec != null && 'возраст ' + spot.age_sec + ' с');
    }
    const legacy = (rows, kind) => (rows || []).map(x => typeof x === 'string' ? { label: x, kind } : { ...x, kind: x.kind || kind });
    const used = info.nodes || [...legacy(info.swaps, 'своп'), ...legacy(info.futures, 'фьючерс'), ...legacy(group?.nodes_used, 'узел'),
      ...legacy(info.tenors_used, 'срок')];
    const dropped = new Map();
    for (const list of [group?.nodes_dropped, info.nodes_dropped, info.dropped]) {
      if (Array.isArray(list)) list.forEach(x => dropped.set(x.secid || x.ticker || x.label || String(x), x.reason || String(x)));
      else Object.entries(list || {}).forEach(([name, reason]) => dropped.set(name, reason));
    }
    return { source: info.points_source || info.source || info.dataset, spotRate, spotLabel, spotDetails: spotDetails.filter(Boolean), clock,
      used, quotes: info.quotes || [], dropped: [...dropped], legacy: !info.nodes && !info.quotes,
      last: info.last_node, tail: info.extrapolation, quoteSet: info.quote_set_id, issue: info.error || group?.reason };
  }

  // Полная панель использует ответ slice. Только компактное «Вчера» строится из уже опубликованных CURVE_MOVES.
  function dailySlice() {
    const requested = M.util.addDays(M.run?.marketDate || M.asOf, -1), date = M.prevDate || null;
    const curves = Object.fromEntries(M.allCurves.map(c => {
      const prior = K.yest(c.pts, c.chg);
      return [c.id, { name: c.name, ccy: c.ccy, measure: MEASURE, pts: { asOf: c.pts, '1D': prior }, flags: {}, lastNode: {},
        status: { asOf: has(c.pts) ? 'ok' : 'absent', '1D': !date ? 'no_run' : has(prior) ? 'ok' : 'absent' } }];
    }));
    return { asOf: M.asOf, pillars: M.pillars, buckets: M.buckets, cmpSlot: '1D', curves,
      slots: { asOf: { date: M.asOf, marketDate: M.run?.marketDate }, '1D': { requested, date,
        ...(date !== requested ? { why: date ? 'Предыдущая рыночная дата прогона' : 'В прогоне нет предыдущей рыночной даты' } : {}) } } };
  }

  const get = key => { try { return JSON.parse(root.localStorage.getItem(key)); } catch (e) { return null; } };
  const put = (key, value) => { try { root.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { } };
  const make = (cls, html = '') => K.h('div', cls, html);
  const empty = text => '<div class="k-empty">' + K.esc(text) + '</div>';
  const loadErrorText = error => 'Не загрузилось · ' + error.message;
  const sliceLoadNote = (error, loading) => error
    ? '<div class="k-note k-load-err">' + K.esc(loadErrorText(error)) + '</div>'
    : K.loadingNote(loading);
  if (K) root.addEventListener('storage', e => {
    if (e.key === COMPARE_KEY) K.emit('marketcompare', { choice: selection(get(COMPARE_KEY)) });
  });

  function compareBar(el, opts = {}) {
    const esc = K.esc;
    let disposed = false, revision = 0, selected, dates = [], committed = null, state = {};
    const listeners = new Set();
    const publish = next => { state = next; listeners.forEach(fn => fn(next)); };
    el.classList.add('k-cmp-bar');
    el.innerHTML = '<span class="k-note">Дата прогона <b>D</b> · ' + dateText(M.asOf) + '</span>' +
      '<span class="k-note">Сравнить с D₀</span><span class="k-cmp-presets"></span>' +
      '<input class="k-input k-cmp-date" type="date" aria-label="Дата сравнения" max="' + esc(M.asOf) + '">' +
      '<span role="status" class="k-cmp-status k-note"></span><button type="button" class="k-input k-cmp-retry" hidden>Повторить</button>';
    const input = el.querySelector('input'), status = el.querySelector('.k-cmp-status'), retry = el.querySelector('button');
    const presets = PRESETS.slice(0, opts.compact ? 3 : PRESETS.length).map(([v, t]) => [v, opts.compact && v === '1D' ? 'Вчера' : t]);
    const seg = K.seg(el.querySelector('.k-cmp-presets'), presets, '', preset => choose({ preset }));
    function controls() {
      const slot = committed && compareSlot(committed.slice, committed.choice);
      input.min = dates[dates.length - 1]?.date || '';
      input.value = selected.customDate || slot?.date || '';
      [...seg.children].forEach((b, i) => {
        const pressed = presets[i][0] === selected.preset;
        b.classList.toggle('on', pressed);
        b.setAttribute('aria-pressed', pressed);
      });
    }
    function showSlot(slot) {
      retry.hidden = true;
      status.className = 'k-cmp-status k-note';
      status.title = slot?.why || '';
      if (slot?.why) status.classList.add('k-tag', 'k-prov');
      status.textContent = !slot?.date ? 'Нет прогона для сравнения' :
        slot.date !== slot.requested ? shortDate(slot.requested) + ' → факт. ' + dateText(slot.date) : 'База ' + dateText(slot.date);
    }
    const setBusy = busy => { el.setAttribute('aria-busy', String(busy)); opts.onBusy?.(busy); };
    function failed(error) {
      status.className = 'k-cmp-status k-note k-load-err';
      status.textContent = (committed ? status.textContent + ' · ' : '') + loadErrorText(error);
      if (error.gone) status.insertAdjacentHTML('beforeend', ' · ' + K.reloadLink());
      retry.hidden = !!error.gone;
    }
    function evaluate(choice) {
      selected = choice;
      const token = ++revision;
      controls();
      const request = choice.customDate || (choice.preset === '1D' ? undefined : choice.preset);
      const requestKey = slotKey(choice);
      const apply = (slice, history, prevError) => {
        if (disposed || token !== revision) return;
        if (slice.dates?.length) dates = slice.dates;
        committed = { slice, choice, history, historyError: prevError };
        opts.onChange?.(committed);
        publish(committed);
        controls();
        showSlot(compareSlot(slice, choice));
        setBusy(false);
        if (prevError) failed(prevError);
      };
      if (opts.compact && !request) { apply(dailySlice(), null); return; }
      setBusy(true);
      if (!committed) publish({});
      retry.hidden = true;
      status.className = 'k-cmp-status k-note';
      status.title = '';
      status.textContent = 'Загрузка…';
      const history = opts.compact ? Promise.resolve(null) : M.loadMarket(requestKey === 'vs' ? request : undefined);
      const historyResult = history.then(value => ({ value }), reason => ({ reason }));
      Promise.all([M.loadSlice(request), historyResult]).then(
        ([slice, hist]) => apply(slice, hist.value || null, hist.reason),
        error => {
          if (disposed || token !== revision) return;
          setBusy(false);
          showSlot(committed && compareSlot(committed.slice, committed.choice));
          failed(error);
          if (!committed) publish({ error });
        });
    }
    function validated(value) {
      const choice = selection(value);
      if (choice.customDate && (choice.customDate > M.asOf || (input.min && choice.customDate < input.min))) {
        const base = committed && compareSlot(committed.slice, committed.choice)?.date;
        controls();
        status.className = 'k-cmp-status k-note k-tag k-prov';
        status.title = '';
        status.textContent = 'Выберите дату' + (input.min ? ' с ' + dateText(input.min) : '') + ' по ' + dateText(M.asOf) +
          (base ? ' · база ' + dateText(base) : '');
        return null;
      }
      return choice;
    }
    function choose(value) {
      const choice = validated(value);
      if (!choice) return;
      put(COMPARE_KEY, choice);
      const state = { choice, origin: el };
      // Событие шины KIT синхронизирует открытые компактные панели на странице.
      K.emit('marketcompare', state);
    }
    const off = K.on('marketcompare', ({ choice, origin }) => {
      if (disposed) return;
      if (choice.preset === selected.preset && choice.customDate === selected.customDate && origin !== el) return;
      const next = validated(choice);
      if (next) evaluate(next);
    });
    input.onchange = () => input.value ? choose({ preset: 'custom', customDate: input.value }) : choose({ preset: '1D' });
    retry.onclick = () => evaluate(selected);
    let initial = selection(get(COMPARE_KEY));
    if (initial.customDate > M.asOf) initial = selection();
    evaluate(initial);
    return {
      subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
      dispose() { disposed = true; off(); listeners.clear(); },
    };
  }

  function curveSourceChange(slice, id, key) {
    const curve = slice.curves[id];
    const d = pointsSource(curve, 'asOf', slice.inputs?.asOf?.[id]), d0 = pointsSource(curve, key, slice.inputs?.cmp?.[id]);
    return sourceChanged(d, d0) ? 'D · ' + d + ' / D₀ · ' + d0 : null;
  }

  function curveWarnings(slice, id, key) {
    const curve = slice.curves[id], names = { asOf: 'D', [key]: 'D₀' };
    const sourceChange = curveSourceChange(slice, id, key);
    const out = [];
    if (sourceChange) out.push(['смена источника', sourceChange]);
    for (const slot of ['asOf', key]) {
      const flags = curve.flags?.[slot] || [];
      const info = slice.inputs?.[slot === 'asOf' ? 'asOf' : 'cmp']?.[id];
      const detail = names[slot] + ' · ' + dateText(slice.slots[slot]?.date);
      const why = curve.errors?.[slot] || slice.slots[slot]?.why || detail;
      if (curve.status?.[slot] === 'no_run') continue;
      if (!has(curve.pts[slot])) out.push(['нет данных на ' + names[slot], why]);
      if (has(curve.pts[slot]) && isProxy(id, curve, slot)) out.push(['прокси · ' + names[slot],
        info?.proxy && typeof info.proxy === 'string' ? info.proxy : detail]);
      if (flags.includes('stale')) out.push(['устарела · ' + names[slot],
        info?.stale_reasons?.join(', ') || (typeof info?.stale === 'string' ? info.stale : detail)]);
      if (flags.includes('negative_tail_forward')) out.push(['отриц. форвард · ' + names[slot], info?.tail_warning || detail]);
      if (flags.includes('provisional')) out.push(['предварительные данные · ' + names[slot], detail]);
    }
    return out;
  }

  const table = (heads, rows, attrs = '') => '<div class="k-tbl-wrap"><table class="k-tbl k-compact"' + attrs + '>' +
    '<thead><tr>' + heads.map(h => '<th>' + K.esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(cells => '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';

  function inputHtml(info, title) {
    const esc = K.esc, f = K.f;
    const heading = '<h4>' + esc(title) + '</h4>';
    const x = formatInputs(info);
    if (!x) return heading + empty('Детальные входы в прогоне не сохранены');
    const text = v => esc(v ?? '—');
    const n = v => f.n(numeric(v), 4);
    const fields = [
      ['Источник (points_source)', x.source], ['Спот', x.spotRate == null ? x.spotLabel : [f.n(x.spotRate, 4), ...x.spotDetails].join(' · ')],
      ['Время котировки / набора', x.clock], ['Набор котировок', x.quoteSet],
      ['Последний узел', x.last && dateText(x.last)], ['Хвост', x.tail],
    ];
    const fieldHtml = ([label, value]) => '<div><div class="l">' + text(label) + '</div><div class="v" title="' + text(value) + '">' + text(value) + '</div></div>';
    const used = x.used.map(v => [
      text(v.secid || v.ticker || v.label), text(v.kind), text(v.value_date || v.delivery_date || v.far || v.tenor),
      text(v.days_from_spot), n(v.bid), n(v.offer ?? v.ask), n(v.mid), n(v.points ?? v.quote_val),
      n(v.implied_pct), n(v.rub_fwd_pct), text(v.skew_s), text(v.update_ts || v.clock), text(v.source),
    ]);
    const quotes = x.quotes.map(q => [text(q.tenor), n(q.bid), n(q.ask ?? q.offer), n(q.mid), text(q.end_date)]);
    return heading + (x.issue ? '<div class="k-prov-mism">' + text(x.issue) + '</div>' : '') +
      '<div class="k-fields">' + fields.filter(([, v], i) => v != null || i < 3).map(fieldHtml).join('') + '</div>' +
      (x.legacy ? empty(used.length ? 'Сохранены обозначения узлов. Подробные котировки недоступны.' :
        'Детальные входы в прогоне не сохранены') : '') +
      (used.length ? table(['Инструмент', 'Тип', 'Дата расчётов', 'Дней от спота', 'Bid', 'Offer', 'Mid', 'Пункты', 'Implied, %', 'RUB форвард, %',
        'Сдвиг, с', 'Время', 'Источник'], used) : '') +
      (quotes.length ? table(['Срок', 'Bid, %', 'Ask, %', 'Mid, %', 'Дата окончания'], quotes) : '') +
      (x.dropped.length ? '<details class="k-cv-dropped"><summary>Отброшенные инструменты (' + x.dropped.length + ')</summary>' +
        table(['Инструмент', 'Причина'], x.dropped.map(([name, why]) => [text(name), text(why)])) + '</details>' : '');
  }

  function inputChanges(current, prior) {
    const a = formatInputs(current), b = formatInputs(prior);
    if (!a || !b || a.legacy || b.legacy) return '';
    const esc = K.esc, f = K.f;
    const byId = x => new Map(x.used.concat(x.quotes).flatMap(n => {
      const id = n.secid || n.ticker || n.label || n.tenor;
      return id ? [[id, n]] : [];
    }));
    const d = byId(a), d0 = byId(b);
    const change = (r, s, field, scale) => delta(numeric(r?.[field]), numeric(s?.[field]), scale);
    const rows = [...new Set([...d.keys(), ...d0.keys()])].map(id => {
      const r = d.get(id), s = d0.get(id);
      const mid = change(r, s, 'mid', 1), implied = change(r, s, 'implied_pct', 100);
      return [esc(id), f.n(numeric(r?.mid), 4), f.n(numeric(s?.mid), 4), f.s(mid, 4), f.s(implied, 1),
        !s ? 'появился' : !r ? 'выпал' : '—'];
    });
    return rows.length ? '<h4>Изменения по инструментам</h4>' +
      table(['Инструмент', 'Mid D', 'Mid D₀', 'Δ Mid', 'Δ implied, б.п.', 'Статус'], rows) : '';
  }

  function curvesPanel(el, opts = {}) {
    const f = K.f, esc = K.esc, compact = !!opts.compact;
    const ui = get(UI_KEY) || {};
    let ccy = opts.ccy || (CCYS.includes(ui.ccy) ? ui.ccy : 'RUB');
    let mode = (compact ? 'lvl' : ui.mode || opts.initialMode) || 'lvl';
    let inputsTab = ui.inputsTab === 'inputs' ? 'inputs' : 'nodes', inputsDate = ui.inputsDate || 'both', inputId = '';
    let view = null, chart = null;
    const riskScope = K.dScope();
    const save = values => { if (!compact) put(UI_KEY, { ...get(UI_KEY), ...values }); };
    const color = id => CURVES[id]?.[K.theme() === 'light' ? 3 : 2] || K.curveColors[id] || K.css('--accent');
    el.classList.add('k-cv');
    el.innerHTML = (compact ? '' : '<div class="hd k-cv-head"><h3>Кривые</h3><span class="sp"></span><span class="k-cv-ccy"></span></div>') +
      '<div class="k-cv-ctl"' + (opts.modeId ? ' id="' + esc(opts.modeId) + '"' : '') + '></div><div class="k-cv-meta"></div>' +
      '<div class="k-cv-chart"' + (opts.chartId ? ' id="' + esc(opts.chartId) + '"' : '') + '></div>' +
      (compact ? (opts.openMarket ? '<div class="k-cv-meta"><button class="k-input k-cv-open" type="button">Открыть в Маркет-дате</button></div>' : '') :
        '<details class="k-cv-foot"><summary>Входы кривой и узлы</summary><div class="k-cv-drawer"></div></details>');
    const meta = el.querySelector('.k-cv-meta'), chartEl = el.querySelector('.k-cv-chart'), ctl = el.querySelector('.k-cv-ctl');
    chartEl.style.height = (opts.height || 300) + 'px';
    const currency = el.querySelector('.k-cv-ccy'), details = el.querySelector('.k-cv-foot'), body = el.querySelector('.k-cv-drawer');
    const open = el.querySelector('.k-cv-open');
    if (open) open.onclick = () => opts.openMarket(ccy);
    if (details) {
      details.open = !!ui.inputsOpen;
      details.ontoggle = () => { save({ inputsOpen: details.open }); if (details.open) renderDetails(); };
    }
    function currencies() {
      if (!currency) return;
      K.seg(currency, CCYS.map(c => [c, c]), ccy, v => {
        ccy = v;
        inputId = '';
        if (mode === 'basis' && ccy !== 'RUB') mode = 'lvl';
        save({ ccy, mode });
        render();
      });
    }
    const idsFor = slice => [...new Set(Object.keys(CURVES).filter(id => id.startsWith(ccy + ' '))
      .concat(Object.keys(slice.curves).filter(id => slice.curves[id].ccy === ccy)))];
    function tooltip(params) {
      const { slice, choice } = view, key = slotKey(choice);
      const lines = new Set();
      for (const p of params) {
        const d = p.data;
        if (!d || d.value == null) continue;
        const c = slice.curves[d.curveId], tails = (d.tails || []).map(k => (k === 'asOf' ? 'D' : 'D₀') + ' · экстраполяция за ' + dateText(c.lastNode[k]));
        const risk = c && opts.risk?.(d.curveId, slice.buckets[d.index]);
        const v = mode === 'lvl' ? f.pct(d.value) : f.s(d.value, 1) + ' б.п.';
        const chg = mode === 'lvl' && c ? delta(c.pts.asOf[d.index], c.pts[key]?.[d.index]) : null;
        const sourceChange = c && mode === 'chg' ? curveSourceChange(slice, d.curveId, key) : null;
        lines.add(esc(p.seriesName) + ' · ' + v + (chg == null ? '' : ' · Δ ' + f.s(chg, 1) + ' б.п.') +
          (tails.length ? '<br><span class="mut">' + esc(tails.join(' / ')) + '</span>' : '') +
          (sourceChange ? '<br>' + esc(sourceChange) : '') +
          (risk ? '<br>Наш DV01 · ' + f.dv(M.sum(risk.rows, 'v')) + ' тыс ₽/бп' : ''));
      }
      return lines.size ? '<b>' + esc(params[0].axisValueLabel) + '</b><br>' + [...lines].join('<br>') : '';
    }

    function chartOptions() {
      const { slice, choice, history } = view, key = slotKey(choice);
      const historyMode = mode === 'hist';
      const series = historyMode ? historySeries(history, ccy, color) : buildSeries(slice, ccy, key, mode, color);
      const unit = mode === 'lvl' || historyMode ? '%' : 'б.п.';
      const base = {
        grid: { left: 8, right: 12, top: 34, bottom: historyMode ? 22 : 6, containLabel: true },
        legend: { top: 4, left: 8, type: 'scroll', data: [...new Set(series.map(s => s.name))] },
        xAxis: historyMode ? { type: 'time', axisLabel: { formatter: '{dd}.{MM}.{yy}' } } : { type: 'category', data: slice.buckets },
        yAxis: { type: 'value', unit, scale: unit === '%', axisLabel: { formatter: v => f.n(v, unit === '%' ? 1 : 0) } },
        tooltip: { trigger: 'axis', formatter: tooltip },
        series,
      };
      if (!series.length) {
        const text = mode === 'chg' ? 'Нет сдвигов для выбранной даты' :
          mode === 'basis' ? 'Нет данных для базиса ОФЗ − RUONIA' : 'Нет кривых ' + ccy + ' за ' + dateText(slice.asOf);
        base.graphic = [{ type: 'text', left: 'center', top: 'middle', style: { text, fill: K.css('--fg-3'), fontSize: 12 } }];
      }
      if (historyMode && series.length) {
        base.tooltip = { trigger: 'axis', valueFormatter: v => f.pct(Array.isArray(v) ? v[1] : v) };
        base.dataZoom = [{ type: 'inside' }, { type: 'slider', height: 12, bottom: 2 }];
        const date = compareSlot(slice, choice)?.date;
        const start = Math.min(...series.map(s => s.data[0][0])), end = Math.max(...series.map(s => s.data.at(-1)[0]));
        base.useUTC = true;
        if (date && time(date) >= start && time(date) <= end) series[0].markLine = {
          silent: true, symbol: 'none', lineStyle: { color: K.css('--accent'), type: 'dashed' },
          label: { formatter: 'D₀ ' + shortDate(date) }, data: [{ xAxis: time(date) }],
        };
      }
      if (mode === 'basis' && series[0]?.type === 'bar') {
        const s = series[0];
        base.barFit = true;
        s.data = s.data.map(d => d && ({ ...d, itemStyle: { color: d.value >= 0 ? color('RUB OFZ') : K.css('--warn') },
          label: K.barEnd(d.value, true) }));
        s.label = { show: true, position: 'top', fontSize: 10, color: K.css('--fg-2'), formatter: p => f.bp(p.value) };
        // Отодвигаем подпись только там, где она пересекает маркер D₀.
        s.labelLayout = p => {
          const d = s.data[p.dataIndex], c = root.echarts.getInstanceByDom(chartEl);
          if (d?.prior == null || !c) return {};
          const end = c.convertToPixel({ yAxisIndex: 0 }, d.value), mark = c.convertToPixel({ yAxisIndex: 0 }, d.prior);
          const height = p.labelRect.height, y = d.value < 0 ? end + 5 : end - 5 - height;
          if (y + height <= mark - 5 || y >= mark + 5) return {};
          return { y: mark + (d.value < 0 ? 5 : -5), align: 'center', verticalAlign: d.value < 0 ? 'top' : 'bottom' };
        };
      }
      return base;
    }

    function renderDetails() {
      if (!details.open || !view?.slice) return;
      const { slice, choice } = view, key = slotKey(choice), ids = idsFor(slice);
      K.dFree(riskScope);
      body.innerHTML = '<div class="k-cv-detail-tabs"></div><div class="k-cv-content"></div>';
      const content = body.lastElementChild;
      K.seg(body.firstElementChild, [['nodes', 'Узлы кривой'], ['inputs', 'Входы расчёта']], inputsTab, v => {
        inputsTab = v;
        save({ inputsTab });
        renderDetails();
      });
      if (inputsTab === 'nodes') {
        const rows = [], all = [];
        for (const id of ids) {
          const c = slice.curves[id];
          if (c?.measure !== MEASURE) continue;
          const a = c.pts.asOf || [], b = c.pts[key] || [], d = slice.buckets.map((_, i) => delta(a[i], b[i]));
          const max = Math.max(1, ...d.map(v => Math.abs(v)));
          rows.push([esc(id), 'D · ' + shortDate(slice.asOf), ...slice.buckets.map((_, i) => f.pct(a[i]))],
            [esc(id), 'D₀ · ' + shortDate(compareSlot(slice, choice)?.date), ...slice.buckets.map((_, i) => f.pct(b[i]))],
            [esc(id), 'Δ, б.п.', ...d.map(v => v == null ? '—' : '<span style="' + K.heat(-v, max) + '">' + f.s(v, 1) + '</span>')]);
          if (opts.risk) {
            const risk = slice.buckets.map(bucket => opts.risk(id, bucket));
            if (risk.some(Boolean)) all.push([rows.length, id, risk]);
          }
        }
        const scope = K.dScopeSet(riskScope);
        for (const [at, id, risk] of all.reverse()) rows.splice(at, 0,
          [esc(id), 'Наш DV01', ...risk.map(r => r ? K.d(r) : '—')]);
        K.dScopeSet(scope);
        content.innerHTML = rows.length ? table(['Кривая', 'Срез', ...slice.buckets], rows,
          ' data-vk="market-nodes" data-title="Узлы кривых ' + esc(ccy) + '"') : empty('Нет узлов кривых ' + ccy);
        content.querySelector('table')?.classList.add('k-pin2');
        K.tableToolsAll(content);
        return;
      }

      if (!ids.includes(inputId)) inputId = ids.find(id => slice.inputs?.asOf?.[id] || slice.inputs?.cmp?.[id]) || ids[0];
      if (!inputId) { content.innerHTML = empty('Нет кривых ' + ccy); return; }
      content.innerHTML = '<div class="k-cv-controls"><span></span><span></span></div><div class="k-cv-inputs"></div>';
      const [inCurve, inDate] = content.firstElementChild.children;
      K.seg(inCurve, ids.map(id => [id, esc(CURVES[id]?.[0] || id)]), inputId, v => { inputId = v; renderDetails(); });
      K.seg(inDate, [['D', 'На дату D'], ['D0', 'На дату D₀'], ['both', 'Сравнить D ↔ D₀']], inputsDate, v => {
        inputsDate = v;
        save({ inputsDate });
        renderDetails();
      });
      const current = slice.inputs?.asOf?.[inputId], prior = slice.inputs?.cmp?.[inputId], c = slice.curves[inputId];
      const from = c && pointsSource(c, key, prior), to = c && pointsSource(c, 'asOf', current);
      const rows = (sourceChanged(from, to) ? '<div class="k-prov-mism">Источник изменился · D₀ ' + esc(from) + ' → D ' + esc(to) + '</div>' : '') +
        (inputsDate !== 'D0' ? inputHtml(current, 'D · ' + dateText(slice.asOf)) : '') +
        (inputsDate !== 'D' ? compareSlot(slice, choice)?.date
          ? inputHtml(prior, 'D₀ · ' + dateText(compareSlot(slice, choice).date)) : empty('Нет прогона для сравнения') : '') +
        (inputsDate === 'both' ? inputChanges(current, prior) : '');
      content.lastElementChild.innerHTML = rows;
    }

    function render() {
      currencies();
      if (!view.slice) { chartEl.innerHTML = sliceLoadNote(view.error, 'Загрузка кривых…'); return; }
      const { slice, choice, history } = view, key = slotKey(choice);
      const modes = [['lvl', 'Уровни'], ['chg', 'Δ б.п.']];
      if (ccy === 'RUB') modes.push(['basis', 'Базис']);
      if (!compact && historySeries(history, ccy, color).length) modes.push(['hist', 'Динамика']);
      if (!modes.some(([v]) => v === mode)) mode = 'lvl';
      K.seg(ctl, modes, mode, v => { mode = v; save({ mode }); render(); });
      const slot = compareSlot(slice, choice);
      const warnings = idsFor(slice).flatMap(id => slice.curves[id]
        ? curveWarnings(slice, id, key).map(([label, why]) => [id, (CURVES[id]?.[0] || id) + ' · ' + label, why])
        : [[id, (CURVES[id]?.[0] || id) + ' · нет данных на D', 'Кривой нет в сохранённых прогонах']]);
      const meaning = mode === 'hist' ? 'котировки хаба (par)' + (ccy === 'RUB' && history.curves?.OFZ ? ' · ОФЗ по КБД' : '') : compact && key === '1D' ?
        'zero-ставки · дневной сдвиг прогона' : 'zero-ставки прогона';
      meta.innerHTML = '<span> D ' + dateText(slice.asOf) + ' / D₀ ' + dateText(slot?.date) + ' · ' + meaning + '</span>' +
        warnings.map(([id, t, why]) => '<button type="button" class="k-tag k-prov" data-id="' + esc(id) + '" title="' + esc(why) + '"' +
          (compact && !opts.openMarket ? ' disabled' : '') + '>' + esc(t) + '</button>').join('');
      meta.querySelectorAll('button').forEach(button => button.onclick = () => {
        if (compact) { opts.openMarket?.(ccy); return; }
        inputId = button.dataset.id;
        inputsTab = 'inputs';
        save({ inputsTab });
        details.open = true;
        renderDetails();
      });
      const notes = (slice.notes || []).filter(note => note !== slot?.why);
      if (notes.length) meta.insertAdjacentHTML('beforeend', '<ul class="k-cv-notes">' + notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>');
      if (!chart) {
        chartEl.replaceChildren();
        chart = K.chart(chartEl, chartOptions);
        chart.on('click', p => {
          if (mode === 'hist' || !p.data?.curveId) return;
          const risk = opts.risk?.(p.data.curveId, view.slice.buckets[p.data.index]);
          if (risk) K.drill(risk);
        });
      } else chart.redraw();
      if (details?.open) renderDetails();
    }

    const off = opts.compare.subscribe(next => { view = next; render(); });
    const offNum = K.on('numfmt', () => { chart?.redraw(); if (details?.open) renderDetails(); });
    const offFilter = opts.risk ? K.onFilter(() => { if (details?.open) renderDetails(); }) : () => {};
    return { dispose() { off(); offNum(); offFilter(); K.dFree(riskScope); chart?.dispose(); } };
  }

  const CATEGORIES = { rates: 'Ставки и фиксинги', fx: 'Курсы и кроссы', curves: 'Опорные точки кривых' };
  const FX = ['USD', 'EUR', 'CNY'], PAIRS = [['EUR/USD', 'EUR', 'USD'], ['USD/CNY', 'USD', 'CNY']];
  const RATE_NAMES = ['КС', 'RUONIA', 'RUSFAR', 'RUSFAR CNY', 'SOFR', '€STR', 'CPI г/г'];
  function marketRows({ slice, history, choice }) {
    const key = slotKey(choice), idx = historyIndex(history, key);
    const byName = (side, kind, id) => Object.fromEntries((slice.slice?.[side]?.[kind] || []).map(x => [id(x), x]));
    const iD = byName('asOf', 'indices', x => x.index_name || x.name), i0 = byName('cmp', 'indices', x => x.index_name || x.name);
    const xD = byName('asOf', 'fx', x => x.ccy), x0 = byName('cmp', 'fx', x => x.ccy);
    const hubDate = history?.periods?.[key], marketDate = history?.marketDate;
    const runDate = compareSlot(slice, choice)?.date;
    const rows = [];
    function add(label, group, val, prev, source, status, extra = {}) {
      const current = numeric(val), prior = numeric(prev);
      const mode = group === 'fx' ? 'pct' : 'bp';
      const difference = mode === 'pct' ? relative(current, prior) : delta(current, prior);
      rows.push({ id: label, label, group, current, prior, source, status: status || (current == null ? 'нет данных на D' : prior == null ? 'нет данных на D₀' : '—'),
        mode, difference, ...extra });
    }
    function hub(label, group, current, changes, source, init = {}) {
      const val = numeric(current), diff = numeric(changes?.[idx]);
      const prev = val == null || diff == null ? null : group === 'rates' ? val - diff / 100 : val / (1 + diff / 100);
      add(label, group, val, prev, source, init.status, { ...init, hub: true, difference: diff });
    }
    for (const name of RATE_NAMES) {
      const a = iD[name], b = i0[name], h = history?.indices?.[name];
      if (numeric(a?.value) != null || !h) add(name, 'rates', a?.value, b?.value, a?.source || 'Фиксинг прогона');
      else hub(name, 'rates', h.value, h.chgBp, h.source || 'Фиксинг хаба', { quoteDate: h.date, ...(h.lag ? { status: 'от ' + dateText(h.date) } : {}) });
    }
    for (const ccy of FX) {
      const a = xD[ccy], b = x0[ccy], h = history?.fx?.[ccy], pair = ccy + '/RUB';
      const from = a?.rate_source || a?.source, to = b?.rate_source || b?.source;
      const source = from && to && from !== to ? 'D · ' + from + ' / D₀ · ' + to : from || 'Курс прогона';
      add(pair, 'fx', a?.rate, b?.rate, source, from && to && from !== to ? 'смена источника' : null,
        { strip: numeric(a?.rate) != null || numeric(a?.rate_cbr ?? h?.cbr) == null, digits: ccy === 'CNY' ? 3 : 2 });
      if (numeric(a?.rate_cbr) != null) add(pair + ' (ЦБ)', 'fx', a.rate_cbr, b?.rate_cbr, 'ЦБ · прогон', null, { strip: numeric(a.rate) == null, digits: 4 });
      else if (numeric(h?.cbr) != null) hub(pair + ' (ЦБ)', 'fx', h.cbr, h.chgPct, 'ЦБ · хаб', { strip: numeric(a?.rate) == null, digits: 4 });
    }
    for (const [pair, base, quote] of PAIRS) {
      const h = history?.crosses?.[pair];
      const cross = side => {
        const a = numeric(side[base]?.rate), b = numeric(side[quote]?.rate);
        return a != null && b ? a / b : null;
      };
      if (h) hub(pair, 'fx', h.value, h.chgPct, h.label || 'Кросс хаба', { quoteDate: h.date, digits: 4 });
      else add(pair, 'fx', cross(xD), cross(x0), 'Кросс курсов прогона', null, { digits: 4 });
    }
    for (const [id, curve] of Object.entries(slice.curves)) {
      if (curve.measure !== MEASURE || !has(curve.pts.asOf)) continue;
      const source = pointsSource(curve, 'asOf', slice.inputs?.asOf?.[id]);
      const priorSource = pointsSource(curve, key, slice.inputs?.cmp?.[id]);
      for (const tenor of ['1Y', '2Y', '5Y', '10Y']) {
        const i = slice.buckets.indexOf(tenor);
        if (i < 0 || !Number.isFinite(curve.pts.asOf[i])) continue;
        const flags = [...new Set([...(curve.flags?.asOf || []), ...(curve.flags?.[key] || [])])];
        const tags = [isProxy(id, curve, 'asOf') || isProxy(id, curve, key) ? 'прокси' : '',
          flags.includes('stale') ? 'устарела' : '', flags.includes('negative_tail_forward') ? 'отриц. форвард' : '',
          sourceChanged(source, priorSource) ? 'смена источника' : ''].filter(Boolean).join(' · ');
        add((CURVES[id]?.[0] || id) + ' ' + tenor, 'curves', curve.pts.asOf[i], curve.pts[key]?.[i], source || 'Кривая прогона', tags, { strip: false, curveId: id, tenor });
      }
    }
    rows.forEach(row => {
      row.dates = row.hub ? [marketDate, hubDate] : [slice.asOf, runDate];
      if (row.hub && !row.source.includes('хаб')) row.source += ' · хаб';
    });
    return rows;
  }

  const levelText = (v, row) => row.group === 'fx' ? K.f.n(v, row.digits ?? 4) : K.f.pct(v);
  const changeText = (v, row) => v == null ? '—' : row.mode === 'pct' ? K.f.pcts(v, 2) : K.f.s(v, 1) + ' б.п.';
  function marketStrip(el, opts) {
    const f = K.f, esc = K.esc;
    let view;
    el.classList.add('k-mkt-strip');
    const tile = (name, value, sub, cls = '') => '<div class="k-kpi ' + cls + '"><div class="l">' + name +
      '</div><div class="v">' + value + '</div><div class="s">' + (sub || '&nbsp;') + '</div></div>';
    const diff = (v, row) => '<span class="' + f.cls(v) + '">' + changeText(v, row) + '</span>';
    function render() {
      if (!view.slice) { el.innerHTML = sliceLoadNote(view.error, 'Загрузка рыночных индикаторов…'); return; }
      const rows = marketRows(view);
      let h = rows.filter(r => r.strip !== false).map(r => {
        const [date, base] = r.dates;
        const title = [r.source, 'D ' + dateText(date) + ' / D₀ ' + dateText(base), r.quoteDate && 'котировка от ' + dateText(r.quoteDate)].filter(Boolean).join(' · ');
        const otherBase = r.hub && base !== compareSlot(view.slice, view.choice)?.date && base;
        return tile(esc(r.label), levelText(r.current, r), '<span title="' + esc(title) + '">' +
          diff(r.difference, r) + (otherBase ? ' · ' + esc(shortDate(otherBase)) : '') + '</span>');
      }).join('');
      const a = rows.find(r => r.curveId === 'RUB OFZ' && r.tenor === '2Y'), b = rows.find(r => r.curveId === 'RUB OFZ' && r.tenor === '10Y');
      const current = delta(b?.current, a?.current), prior = delta(b?.prior, a?.prior);
      if (a || b) {
        const changes = 'Δ ' + diff(a?.difference, { mode: 'bp' }) + ' / ' + diff(b?.difference, { mode: 'bp' });
        h += tile('ОФЗ 2Y / 10Y', f.n(a?.current, 2) + ' / ' + f.n(b?.current, 2),
          changes + (current == null ? '' : '<br>наклон ' + f.bp(current) + ' б.п. · ' + diff(delta(current, prior, 1), { mode: 'bp' })), 'k-mkt-wide');
      }
      if (opts.cbr && M.cbr?.next) {
        const { next, past, meetings, keyRate } = M.cbr;
        const future = meetings.slice(1, 4).map(f.dshort).join(', ');
        const last = past?.[0], consensus = next.consensus && !['—', 'нет данных'].includes(next.consensus);
        h += consensus || !next.date
          ? tile('ЦБ · ' + f.dshort(next.date), esc(next.consensus) + ' <small>консенсус</small>', 'в кривой ' + esc(next.priced) + ' · дальше ' + future, 'k-mkt-wide')
          : tile('ЦБ · ' + f.dshort(next.date) + (next.estimated ? ' (ориент.)' : ''), 'КС ' + f.pct(keyRate) + ' <small>сейчас</small>',
            (last ? 'последнее ' + f.dshort(last.date) + ' · ' + esc(last.decisionText) + ' · ' : '') + 'дальше ' + future, 'k-mkt-wide');
      }
      el.innerHTML = h;
    }
    const off = opts.compare.subscribe(next => { view = next; render(); });
    const offNum = K.on('numfmt', render);
    return { dispose() { off(); offNum(); } };
  }

  function marketSnapTable(el, opts) {
    const esc = K.esc;
    let view, group = 'all', rows = [];
    el.innerHTML = '<div class="hd k-mkt-snapshot-head"><h3>Срез ставок и курсов</h3><span class="sp"></span><span class="k-cv-controls"></span></div>' +
      '<div class="k-cv-meta"></div><div class="bd flush"></div>';
    const controls = el.querySelector('.k-cv-controls'), meta = el.querySelector('.k-cv-meta'), body = el.querySelector('.bd');
    const tableView = K.table(body, { viewKey: 'market-snapshot', title: 'Срез ставок и курсов', autoFilter: false, footer: false, maxHeight: '420px',
      groupBy: [{ key: r => r.group, label: key => CATEGORIES[key] }],
      rowsFn: () => rows.filter(r => group === 'all' || r.group === group),
      columns: [{ key: 'label', label: 'Индикатор' }, { key: 'source', label: 'Источник',
        fmt: (v, r) => K.hint(esc(v), 'D ' + dateText(r.dates[0]) + ' / D₀ ' + dateText(r.dates[1])),
        csvExtra: ['Дата D', 'Дата D₀'], csvFmt: (v, r) => [esc(v), ...r.dates.map(K.csvDate)] },
      { key: 'current', label: 'D', num: true, fmt: levelText }, { key: 'prior', label: 'D₀', num: true, fmt: levelText },
      { key: 'difference', label: 'Изм.', num: true, fmt: changeText, cls: K.f.cls,
        csvExtra: ['Единица Δ'], csvFmt: (v, r) => [K.f.n(v, 4), r.mode === 'pct' ? '%' : 'б.п.'] },
      { key: 'status', label: 'Статус' }],
    });
    K.seg(controls, [['all', 'Все'], ...Object.entries(CATEGORIES)], group, v => { group = v; tableView.redraw(); });
    const off = opts.compare.subscribe(next => {
      view = next;
      if (!view.slice) { meta.innerHTML = sliceLoadNote(view.error, 'Загрузка среза ставок и курсов…'); return; }
      rows = marketRows(view);
      const { slice, history, choice } = view, slot = compareSlot(slice, choice), key = slotKey(choice);
      const historyDates = history?.marketDate && rows.some(r => r.hub) ? ' · по хабу D ' +
        dateText(history.marketDate) + ' / D₀ ' + dateText(history.periods?.[key]) : '';
      meta.textContent = 'D ' + dateText(slice.asOf) + ' / D₀ ' + dateText(slot?.date) + historyDates;
      tableView.redraw();
    });
    return { dispose: off };
  }

  if (K) Object.assign(K, { compareBar, curvesPanel, marketStrip, marketSnapTable, marketHistoryIndex: historyIndex });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { selection, slotKey, compareSlot, splitTail, buildSeries, historySeries, formatInputs, marketRows };
  }
})(typeof window !== 'undefined' ? window : globalThis);
