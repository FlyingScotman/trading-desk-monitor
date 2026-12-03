/* «Рассылка PnL» в настройках. CSRF для POST/PUT добавляет desk-auth.js. */
(function () {
  'use strict';

  const SETTINGS = '/api/v1/settings/flash-email';
  const REPORT = '/api/v1/reports/flash-email';
  const MODES = { scheduled: 'по расписанию', now: 'вручную', test: 'тест' };
  const OUTCOMES = {
    sent: ['ok', 'передано серверу'],
    failed: ['bad', 'ошибка'],
    unknown: ['warn', 'неизвестно'],
    skipped: ['warn', 'пропущено'],
    sending: ['', 'отправляется']
  };
  const MSK = { timeZone: 'Europe/Moscow' };
  const mskDate = new Intl.DateTimeFormat('sv-SE', MSK);
  const mskTime = new Intl.DateTimeFormat('ru-RU', { ...MSK, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  function parseList(value) {
    return value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  }

  function formatList(values) {
    return (values || []).join('\n');
  }

  function number(value) {
    return value.trim() ? Number(value) : null;
  }

  function previewDraft(fields) {
    return {
      books: [...fields.books],
      top_n: number(fields.top_n),
      min_abs_pnl_rub: number(fields.min_abs_pnl_rub),
      subject_prefix: fields.subject_prefix.trim(),
      subject_include_pnl: fields.subject_include_pnl,
      public_url: fields.public_url.trim()
    };
  }

  function settingsPayload(fields) {
    return {
      ...previewDraft(fields),
      enabled: fields.enabled,
      from: fields.from.trim(),
      from_name: fields.from_name.trim(),
      to: parseList(fields.to),
      cc: parseList(fields.cc),
      allowed_domains: parseList(fields.allowed_domains),
      send_time: fields.send_time,
      wait_for_close_until: fields.wait ? fields.wait_for_close_until : null,
      if_no_run: fields.if_no_run,
      smtp: {
        host: fields.host.trim(),
        port: number(fields.port),
        security: fields.security,
        username: fields.username.trim() || null,
        timeout_s: number(fields.timeout_s)
      }
    };
  }

  function dateLabel(iso, year = false) {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-');
    return [d, m, ...(year ? [y] : [])].join('.');
  }

  function when(value) {
    if (!value) return '—';
    const date = new Date(value);
    return dateLabel(mskDate.format(date)) + ' ' + mskTime.format(date) + ' МСК';
  }

  function statusBadge(config) {
    const { effective, schedule, error } = config;
    const last = schedule.last;
    if (last && ['failed', 'unknown'].includes(last.status)) {
      return { text: 'ошибка отправки ' + dateLabel(last.report_date), cls: 'bad', dot: 'bad' };
    }
    const text = effective.enabled ? 'вкл · ' + effective.send_time.padStart(5, '0') + ' МСК' : 'выкл';
    const cls = error ? 'warn' : effective.enabled ? 'ok' : '';
    return { text, cls, dot: error ? 'warn' : '' };
  }

  function errorMessage(status, response) {
    const detail = response?.detail;
    const messages = Array.isArray(detail) ? detail.map(issue => issue?.msg).filter(Boolean).join(' ') : detail;
    if (typeof response?.message === 'string' && response.message) return response.message;
    if (typeof messages === 'string' && messages) return messages;
    if (status === 409) return 'Письмо уже отправляется. Повторите после завершения отправки.';
    if (status === 422) return 'Проверьте настройки рассылки.';
    return 'Ошибка сервера (HTTP ' + status + ').';
  }

  function historyRow(item) {
    const [cls, outcome] = OUTCOMES[item.status] || ['', '—'];
    const recipients = item.recipients || [];
    const refused = item.status === 'sent' && item.refused?.length
      ? 'Отклонены адреса (' + item.refused.length + '): ' + item.refused.join(', ') : '';
    return {
      when: when(item.finished_at || item.created_at),
      mode: MODES[item.mode] || '—',
      date: dateLabel(item.report_date, true),
      run: item.run_label || (item.run_id == null ? '—' : '#' + item.run_id),
      count: recipients.length,
      addresses: recipients.join(', '),
      outcome, cls,
      detail: [item.reason, item.error, refused].filter(Boolean).join(' · ') || '—'
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseList, formatList, settingsPayload, previewDraft, statusBadge, errorMessage, historyRow };
    return;
  }

  async function api(method, url, body) {
    const init = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (method !== 'GET') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await fetch(url, init).catch(() => { throw new Error('Нет связи с монитором.'); });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(errorMessage(response.status, data)), { status: response.status });
    if (!data) throw new Error('Монитор вернул пустой ответ.');
    return data;
  }

  const css = `
    #sec-email fieldset{margin:0;padding:0;border:0;min-width:0}
    #sec-email .email-time{width:120px;max-width:100%}
    #sec-email .email-wait{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    #sec-email .email-password{border-top:1px solid var(--line);margin-top:12px;padding-top:12px}
    #sec-email .email-books-label{padding-top:6px;color:var(--fg-2)}
    #sec-email .email-books{display:flex;flex-wrap:wrap;gap:6px 12px;max-height:160px;overflow:auto;margin:8px 0}
    #sec-email .email-books label{display:flex;align-items:baseline;gap:4px;overflow-wrap:anywhere;min-width:0}
    #sec-email .email-history-table{overflow:auto;max-height:420px}
    #sec-email .email-history-table table{margin:0}
    #sec-email .email-history-table td:last-child{min-width:160px;overflow-wrap:anywhere}
    #sec-email .email-history-table th,#sec-email .email-history-table .mono{white-space:nowrap}
    #sec-email .email-note{margin:0 0 10px}
    #sec-email dialog:not([open]){display:none}
    #email-preview{margin:0 0 0 auto;padding:0;border:0;border-left:1px solid var(--line-2);
      max-width:none;max-height:none;height:100%;height:100dvh;color:var(--fg)}
    #email-preview::backdrop{background:rgba(0,0,0,.35)}
    #email-preview .hd > div:first-child{min-width:0;overflow-wrap:anywhere}
    #email-preview .email-preview-tools{margin-bottom:10px}
    #email-preview .email-preview-tools .inp{min-width:0;width:auto;max-width:100%}
    #email-preview .email-preview-frame{overflow:auto;background:var(--panel-2);border:1px solid var(--line-2);border-radius:6px}
    #email-preview iframe{display:block;width:var(--email-width,680px);height:min(68vh,880px);margin:0 auto;border:0;background:#f4f5f7}
    #email-preview pre{white-space:pre-wrap;overflow-wrap:anywhere}
    #email-preview ul{margin:0;padding-left:18px}
    @media(max-width:700px){#sec-email .cols2 .form{grid-template-columns:minmax(0,1fr)}}
  `;

  function el(tag, attrs, value) {
    const node = document.createElement(tag);
    for (const [name, attr] of Object.entries(attrs || {})) node.setAttribute(name, attr);
    if (value != null) node.textContent = value;
    return node;
  }

  function build(root) {
    document.head.append(el('style', null, css));
    root.innerHTML = `
      <div class="card">
        <div class="hd"><h2>Статус и управление</h2></div>
        <div class="bd">
          <div class="note err" id="email-config-error" role="alert" hidden></div>
          <fieldset id="email-actions" disabled>
            <label class="tgl"><input type="checkbox" name="enabled" form="email-settings"><span class="tgl-s"></span><span>Отправлять каждый рабочий день</span></label>
            <p class="hint" id="email-schedule">Загружаем настройки…</p>
            <p class="hint" id="email-last" hidden></p>
            <div class="row" style="margin-top:10px">
              <button class="btn" type="submit" form="email-settings">Сохранить</button>
              <button class="ibtn" type="button" id="email-show">Показать письмо</button>
              <button class="ibtn" type="button" id="email-test">Отправить тестовое письмо</button>
              <button class="ibtn" type="button" id="email-now">Отправить сейчас</button>
            </div>
          </fieldset>
          <div id="email-result" role="status" hidden></div>
        </div>
      </div>
      <form id="email-settings" novalidate>
        <fieldset id="email-fields" disabled>
          <div class="cols2">
            <div class="card">
              <div class="hd"><h2>Почтовый сервер (SMTP)</h2></div>
              <div class="bd">
                <div class="form">
                  <label for="email-host">Сервер</label>
                  <input class="inp mono" id="email-host" name="host" placeholder="smtp.example.com">
                  <label for="email-port">Порт</label>
                  <input class="inp mono" id="email-port" name="port" type="number" min="1" max="65535">
                  <label for="email-security">Шифрование</label>
                  <select class="inp" id="email-security" name="security">
                    <option value="none">Без шифрования</option><option value="starttls">STARTTLS</option><option value="ssl">SSL/TLS</option>
                  </select>
                  <label for="email-user">Логин</label>
                  <input class="inp mono" id="email-user" name="username" autocomplete="off">
                  <label for="email-timeout">Таймаут, с</label>
                  <input class="inp mono" id="email-timeout" name="timeout_s" type="number" min="5" max="120" step="any">
                </div>
                <div class="email-password">
                  <label for="email-password">Пароль SMTP</label>
                  <p class="hint" id="email-password-state"></p>
                  <div class="row">
                    <input class="inp mono" id="email-password" type="password" autocomplete="new-password" aria-describedby="email-password-state">
                    <button class="ibtn" type="button" id="email-password-save">Сохранить пароль</button>
                    <button class="lnk" type="button" id="email-password-clear">Удалить пароль</button>
                  </div>
                  <div id="email-password-result" role="status" hidden></div>
                </div>
              </div>
            </div>
            <div class="card">
              <div class="hd"><h2>Получатели и расписание</h2></div>
              <div class="bd form">
                <label for="email-from">От кого</label>
                <input class="inp mono" id="email-from" name="from" type="email" placeholder="desk@example.com">
                <label for="email-from-name">Имя отправителя</label>
                <input class="inp" id="email-from-name" name="from_name">
                <label for="email-to">Кому</label>
                <div><textarea class="ta ta-s" id="email-to" name="to" rows="2" placeholder="desk@example.com"></textarea>
                  <p class="hint">Адреса с новой строки или через запятую.</p></div>
                <label for="email-cc">Копия</label>
                <textarea class="ta ta-s" id="email-cc" name="cc" rows="2" placeholder="desk@example.com"></textarea>
                <label for="email-domains">Разрешённые домены</label>
                <div><textarea class="ta ta-s" id="email-domains" name="allowed_domains" rows="2" placeholder="example.com"></textarea>
                  <p class="hint">Пусто — только домен отправителя.</p></div>
                <label for="email-time">Время отправки, МСК</label>
                <input class="inp mono email-time" id="email-time" name="send_time" type="time">
                <label for="email-wait">Ждать закрытия дня до</label>
                <div class="email-wait">
                  <input type="checkbox" id="email-wait" name="wait">
                  <input class="inp mono email-time" id="email-deadline" name="wait_for_close_until" type="time" aria-label="Срок ожидания закрытия, МСК">
                  <span class="unit">МСК</span>
                </div>
                <label for="email-missing">Если прогона за день нет</label>
                <select class="inp" id="email-missing" name="if_no_run">
                  <option value="notice">Прислать письмо „не готов“</option><option value="skip">Не отправлять</option>
                </select>
              </div>
            </div>
          </div>
          <div class="card">
            <div class="hd"><h2>Содержимое письма</h2></div>
            <div class="bd form">
              <span class="email-books-label" id="email-books-label">Книги</span>
              <div role="group" aria-labelledby="email-books-label">
                <button class="ibtn" type="button" id="email-all-books" aria-pressed="true">Все книги</button>
                <span class="hint" id="email-book-count"></span>
                <div id="email-books" class="email-books"></div>
                <div class="row">
                  <input class="inp mono" id="email-custom-book" aria-label="Код книги" placeholder="BOOK-A">
                  <button class="ibtn" type="button" id="email-add-book">Добавить книгу</button>
                </div>
              </div>
              <label for="email-top">Позиций в топе</label>
              <input class="inp mono num" id="email-top" name="top_n" type="number" min="0" max="20">
              <label for="email-threshold">Порог по модулю, ₽</label>
              <input class="inp mono num" id="email-threshold" name="min_abs_pnl_rub" type="number" min="0" step="any">
              <label for="email-subject">Префикс темы</label>
              <input class="inp" id="email-subject" name="subject_prefix">
              <div></div><label class="tgl"><input type="checkbox" name="subject_include_pnl"><span class="tgl-s"></span><span>Сумма PnL в теме письма</span></label>
              <label for="email-url">Ссылка на монитор в письме</label>
              <input class="inp mono" id="email-url" name="public_url" type="url" placeholder="https://example.com">
            </div>
          </div>
        </fieldset>
      </form>
      <div class="card">
        <div class="hd"><h2>Журнал отправок</h2><span class="sp"></span><button class="ibtn" type="button" id="email-refresh">Обновить</button></div>
        <div class="bd">
          <div class="note warn email-note" id="email-newer" hidden></div>
          <div id="email-history-status" class="muted" role="status"></div>
          <div class="email-history-table" id="email-history-table" hidden>
            <table class="t"><thead><tr>
              <th>Когда</th><th>Режим</th><th>За дату</th><th>Прогон</th><th>Кому</th><th>Итог</th><th>Причина / ошибка</th>
            </tr></thead><tbody id="email-history"></tbody></table>
          </div>
        </div>
      </div>
      <dialog class="k-drawer wide" id="email-preview" aria-labelledby="email-preview-title">
        <div class="hd">
          <div><div class="t" id="email-preview-title">Предпросмотр письма</div>
            <div id="email-preview-subject"></div><div class="hint" id="email-preview-meta"></div></div>
          <span class="sp"></span><button class="close" type="button" id="email-close" aria-label="Закрыть">×</button>
        </div>
        <div class="bd">
          <div class="row email-preview-tools">
            <label for="email-preview-run">Прогон</label>
            <select class="inp" id="email-preview-run"><option value="">Последний прогон</option></select>
            <div class="k-seg" role="group" aria-label="Формат письма">
              <button type="button" data-format="html" class="on" aria-pressed="true">HTML</button>
              <button type="button" data-format="text" aria-pressed="false">Текст</button>
            </div>
            <div class="k-seg" id="email-widths" role="group" aria-label="Ширина письма">
              <button type="button" data-width="680" class="on" aria-pressed="true">Desktop (680 px)</button>
              <button type="button" data-width="375" aria-pressed="false">Mobile (375 px)</button>
            </div>
            <button class="ibtn" type="button" id="email-preview-test" disabled>Отправить тестовое письмо</button>
          </div>
          <div class="note warn email-note" id="email-run-list-error" hidden></div>
          <div id="email-preview-result" role="status" hidden></div>
          <div id="email-preview-status" role="status" hidden></div>
          <div class="note warn email-note" id="email-preview-warnings" hidden><ul></ul></div>
          <div class="email-preview-frame" id="email-preview-frame" hidden></div>
          <pre id="email-preview-text" hidden></pre>
        </div>
      </dialog>`;
  }

  function mount(root) {
    build(root);
    const $ = id => document.getElementById('email-' + id);
    const form = $('settings');
    const dialog = $('preview');
    const frameBox = $('preview-frame');
    const runSelect = $('preview-run');
    const selectedBooks = new Set();
    let recentBooks = [];
    let config, preview, frame, previewFormat = 'html';
    let busy = false, historyRequest = 0, previewRequest = 0, statusRequest = 0;

    function result(id, text, cls = '') {
      const node = $(id);
      node.hidden = !text;
      node.className = cls ? 'res ' + cls : 'res';
      node.textContent = text;
    }

    function fields() {
      const values = { books: selectedBooks };
      for (const field of form.elements) {
        if (field.name) values[field.name] = field.type === 'checkbox' ? field.checked : field.value;
      }
      return values;
    }

    function syncWait() {
      $('deadline').disabled = !$('wait').checked;
    }

    function drawBooks() {
      const ids = [...new Set([...recentBooks, ...selectedBooks])];
      $('books').replaceChildren(...ids.map(id => {
        const label = el('label');
        const input = el('input', { type: 'checkbox', value: id });
        input.checked = selectedBooks.has(id);
        label.append(input, id);
        return label;
      }));
      bookCount();
    }

    function bookCount() {
      $('all-books').setAttribute('aria-pressed', String(!selectedBooks.size));
      $('book-count').textContent = selectedBooks.size ? 'Выбрано книг: ' + selectedBooks.size : '';
    }

    function hydrate({ effective, stored }) {
      // Не переносим адреса и хост из демонстрационных DEFAULTS в сохраняемую форму.
      const values = { ...effective, ...effective.smtp, host: stored?.smtp?.host ?? '', from: stored?.from ?? '',
        to: formatList(stored?.to), cc: formatList(stored?.cc), allowed_domains: formatList(effective.allowed_domains) };
      for (const field of form.elements) {
        if (!field.name) continue;
        if (field.name === 'wait') field.checked = effective.wait_for_close_until != null;
        else if (field.type === 'checkbox') field.checked = !!values[field.name];
        else if (field.type === 'time') field.value = (values[field.name] ?? '21:00').padStart(5, '0');
        else field.value = values[field.name] ?? '';
      }
      effective.books.forEach(id => selectedBooks.add(id));
      drawBooks();
      syncWait();
    }

    function configError(text) {
      $('config-error').textContent = text || '';
      $('config-error').hidden = !text;
    }

    function syncControls() {
      $('actions').disabled = !config || busy;
      $('fields').disabled = !config || busy;
      const env = config?.password_source === 'env';
      $('password').disabled = env;
      $('password-save').disabled = env;
      $('password-clear').disabled = env || !config?.password_set;
      $('preview-test').disabled = busy || !preview;
      runSelect.disabled = busy || runSelect.options.length === 1;
    }

    function drawStatus() {
      const { effective, schedule, error, password_set: passwordSet, password_source: passwordSource } = config;
      const badge = statusBadge(config);
      $('st').className = 'badge st ' + badge.cls;
      $('st').textContent = badge.text;
      const { last, next_at: next, waiting_for: waiting } = schedule;
      const sent = last?.status === 'sent' ? 'Отправлено ' + when(last.finished_at || last.created_at)
        + (last.run_label ? ' · ' + last.run_label : '') : '';
      const issue = badge.dot === 'bad' ? (last.status === 'unknown' ? 'Исход последней плановой отправки неизвестен.'
        : 'Последняя плановая отправка завершилась ошибкой.') : '';
      const scheduleLine = !effective.enabled ? 'Рассылка по расписанию выключена.'
        : waiting === 'close' ? 'Ждёт прогона закрытия до ' + when(next)
          : next ? 'Следующая отправка: ' + when(next) : '';
      $('schedule').textContent = scheduleLine;
      $('last').textContent = [sent || issue, issue && last.error].filter(Boolean).join(' ');
      $('last').hidden = !$('last').textContent;
      configError(error ? 'Ошибка настроек рассылки: ' + error : '');
      window.DeskSettings.dot('email', badge.dot, issue || error || badge.text);
      window.DeskSettings.status('email', effective.enabled || badge.dot ? {
        cls: badge.cls, href: '#email', k: 'Рассылка', text: badge.dot === 'warn' ? 'ошибка настроек' : badge.text,
        title: issue || error || scheduleLine
      } : null);
      $('password-state').textContent = passwordSource === 'env' ? 'задан переменной окружения DESK_SMTP_PASSWORD'
        : passwordSet ? 'задан (файл)' : 'не задан';
      syncControls();
    }

    async function refreshStatus() {
      const request = ++statusRequest;
      try {
        const data = await api('GET', SETTINGS);
        if (request !== statusRequest) return;
        if (!config) hydrate(data);
        config = data;
        drawStatus();
      } catch (e) {
        if (request === statusRequest) configError('Не удалось получить настройки рассылки. ' + e.message);
      }
    }

    async function change(id, action) {
      if (busy) return;
      busy = true;
      ++statusRequest;
      syncControls();
      try {
        await action();
      } catch (e) {
        result(id, e.message, 'bad');
      } finally {
        busy = false;
        syncControls();
      }
    }

    async function refreshHistory() {
      const request = ++historyRequest;
      $('refresh').disabled = true;
      $('history-status').textContent = 'Загружаем журнал…';
      try {
        const { items, newer_run: newer } = await api('GET', REPORT + '/history?limit=30');
        if (request !== historyRequest) return;
        $('history').replaceChildren(...items.map(item => {
          const row = historyRow(item);
          const tr = el('tr');
          tr.append(el('td', { class: 'mono' }, row.when), el('td', null, row.mode),
            el('td', { class: 'mono' }, row.date), el('td', null, row.run),
            el('td', { title: row.addresses }, row.count));
          const status = el('td');
          status.append(el('span', { class: 'badge ' + row.cls }, row.outcome));
          tr.append(status, el('td', null, row.detail));
          return tr;
        }));
        $('history-status').textContent = items.length ? '' : 'Отправок пока не было.';
        $('history-table').hidden = !items.length;
        $('newer').hidden = !newer;
        $('newer').textContent = newer ? 'За ' + dateLabel(newer.report_date, true)
          + ' появился прогон новее отправленного: ' + newer.run_label + ' (#' + newer.run_id + ').' : '';
      } catch (e) {
        if (request === historyRequest) $('history-status').textContent = 'Не удалось получить журнал. ' + e.message;
      } finally {
        if (request === historyRequest) $('refresh').disabled = false;
      }
    }

    function putPassword(clear) {
      if (config?.password_source === 'env' || busy) return;
      const password = clear ? null : $('password').value;
      if (!clear && !password) {
        result('password-result', 'Введите пароль SMTP.', 'bad');
        return;
      }
      if (clear && !window.confirm('Удалить сохранённый пароль SMTP?')) return;
      $('password').value = '';
      change('password-result', async () => {
        result('password-result', 'Сохраняем…');
        Object.assign(config, await api('PUT', SETTINGS + '/password', { password }));
        drawStatus();
        result('password-result', clear ? 'Пароль удалён.' : 'Пароль сохранён.', 'ok');
        await refreshStatus();
      });
    }

    function drawPreviewFormat() {
      frameBox.hidden = !preview || previewFormat !== 'html';
      $('preview-text').hidden = !preview || previewFormat !== 'text';
      $('widths').hidden = previewFormat !== 'html';
    }

    async function loadPreview() {
      const request = ++previewRequest;
      preview = null;
      drawPreviewFormat();
      syncControls();
      $('preview-subject').textContent = '';
      $('preview-meta').textContent = '';
      $('preview-warnings').hidden = true;
      result('preview-result', '');
      result('preview-status', 'Собираем письмо…');
      const body = { draft: previewDraft(fields()) };
      if (runSelect.value) body.run_id = Number(runSelect.value);
      try {
        const data = await api('POST', REPORT + '/preview', body);
        if (request !== previewRequest || !dialog.open) return;
        preview = data;
        $('preview-subject').textContent = data.subject;
        $('preview-meta').textContent = [data.run?.label, Number(data.bytes).toLocaleString('ru-RU') + ' байт'].filter(Boolean).join(' · ');
        $('preview-warnings').querySelector('ul').replaceChildren(...data.warnings.map(w => el('li', null, w)));
        $('preview-warnings').hidden = !data.warnings.length;
        frame.srcdoc = data.html;
        $('preview-text').textContent = data.text;
        result('preview-status', '');
        drawPreviewFormat();
        syncControls();
      } catch (e) {
        if (request === previewRequest) result('preview-status', 'Не удалось показать письмо. ' + e.message, 'bad');
      }
    }

    async function openPreview() {
      runSelect.replaceChildren(el('option', { value: '' }, 'Последний прогон'));
      $('run-list-error').hidden = true;
      dialog.showModal();
      frame = el('iframe', { sandbox: '', title: 'HTML письма Flash PnL' });
      frameBox.replaceChildren(frame);
      const request = previewRequest + 1;
      loadPreview();
      try {
        const { runs } = await api('GET', '/api/v1/runs?status=complete&limit=15');
        if (request !== previewRequest || !dialog.open) return;
        runSelect.replaceChildren(el('option', { value: '' }, 'Последний прогон'),
          ...runs.filter(run => run.run_type !== 'TEST').map(run => el('option', { value: run.run_id }, run.label + ' · #' + run.run_id)));
        syncControls();
      } catch (e) {
        if (request !== previewRequest || !dialog.open) return;
        $('run-list-error').textContent = 'Список прогонов недоступен. ' + e.message;
        $('run-list-error').hidden = false;
      }
    }

    async function send(body, id) {
      result(id, 'Отправляем письмо…');
      const response = await api('POST', REPORT + '/send', body);
      const refused = response.refused?.length || 0;
      const label = body.mode === 'test' ? 'Тестовое письмо' : 'Письмо Flash PnL';
      const text = response.status === 'sent' ? label + ' передано почтовому серверу.'
        + (refused ? ' Отклонено адресов: ' + refused + '.' : '')
        : (response.status === 'unknown' ? 'Исход отправки неизвестен.' : 'Не удалось отправить письмо.')
          + (response.error ? ' ' + response.error : '');
      result(id, text, response.status === 'sent' && !refused ? 'ok' : 'bad');
      await Promise.all([refreshStatus(), refreshHistory()]);
    }

    function testEmail(id, runId) {
      if (busy) return;
      const address = window.prompt('Адрес для тестового письма. Сервер и содержимое берутся из сохранённых настроек.',
        parseList(fields().to)[0] || '');
      if (address === null) return;
      if (!address.trim()) {
        result(id, 'Введите адрес для тестового письма.', 'bad');
        return;
      }
      const body = { mode: 'test', to: [address.trim()] };
      if (runId != null) body.run_id = runId;
      change(id, () => send(body, id));
    }

    async function sendNow() {
      result('result', 'Проверяем прогон и получателей…');
      const today = mskDate.format(new Date());
      const [saved, run] = await Promise.all([
        api('GET', SETTINGS),
        api('GET', '/api/v1/runs/default?business_date=' + today).catch(e => {
          if (e.status !== 404) throw e;
          return null;
        })
      ]);
      if (saved.error) throw new Error(saved.error);
      const stored = saved.stored;
      if (!stored?.smtp?.host || !stored?.from) throw new Error('Заполните «Сервер» и «От кого», затем нажмите «Сохранить».');
      if (!stored.to?.length) throw new Error('Заполните «Кому» и нажмите «Сохранить».');
      const count = stored.to.length + (stored.cc || []).length;
      const slice = run ? run.label
        : 'прогона пока нет, сервер отправит письмо «не готов», если к отправке прогон не появится';
      const confirmed = window.confirm('Отправить Flash PnL за ' + dateLabel(today, true) + ' (' + slice
        + ')?\nАдресатов: ' + count + '. Используются сохранённые настройки.');
      if (!confirmed) {
        result('result', '');
        return;
      }
      // Фиксируем просмотренный прогон, чтобы новый расчёт не мог сменить срез после подтверждения.
      await send(run ? { mode: 'now', run_id: run.run_id } : { mode: 'now' }, 'result');
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      const payload = settingsPayload(fields());
      change('result', async () => {
        result('result', 'Сохраняем…');
        config = await api('PUT', SETTINGS, payload);
        drawStatus();
        result('result', 'Сохранено.', 'ok');
      });
    });
    $('wait').addEventListener('change', syncWait);
    $('books').addEventListener('change', event => {
      const input = event.target;
      if (input.checked) selectedBooks.add(input.value);
      else selectedBooks.delete(input.value);
      bookCount();
    });
    $('all-books').addEventListener('click', () => { selectedBooks.clear(); drawBooks(); });
    $('add-book').addEventListener('click', () => {
      const input = $('custom-book');
      const id = input.value.trim();
      if (!id) { input.focus(); return; }
      selectedBooks.add(id);
      input.value = '';
      drawBooks();
    });
    for (const [input, button] of [['password', 'password-save'], ['custom-book', 'add-book']]) {
      $(input).addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); $(button).click(); }
      });
    }
    $('password-save').addEventListener('click', () => putPassword(false));
    $('password-clear').addEventListener('click', () => putPassword(true));
    $('show').addEventListener('click', openPreview);
    $('close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      ++previewRequest;
      preview = null;
      frame?.remove();
      frame = null;
      $('preview-text').textContent = '';
      drawPreviewFormat();
    });
    runSelect.addEventListener('change', loadPreview);
    for (const key of ['format', 'width']) {
      const buttons = dialog.querySelectorAll('button[data-' + key + ']');
      buttons.forEach(button => button.addEventListener('click', () => {
        buttons.forEach(b => {
          b.classList.toggle('on', b === button);
          b.setAttribute('aria-pressed', String(b === button));
        });
        if (key === 'format') {
          previewFormat = button.dataset.format;
          drawPreviewFormat();
        } else frameBox.style.setProperty('--email-width', button.dataset.width + 'px');
      }));
    }
    $('test').addEventListener('click', () => testEmail('result'));
    $('preview-test').addEventListener('click', () => testEmail('preview-result', preview?.run?.id));
    $('now').addEventListener('click', () => change('result', sendNow));
    $('refresh').addEventListener('click', () => { refreshHistory(); if (!busy) refreshStatus(); });
    window.DeskSettings.onShow(({ sec }) => {
      if (sec === 'email') {
        if (!busy) refreshStatus();
        refreshHistory();
        if (!recentBooks.length) {
          api('GET', '/api/v1/adapter/settings-context').then(data => {
            recentBooks = (data.recent_books || []).map(book => book.book_id).filter(Boolean);
            drawBooks();
          }).catch(() => { $('book-count').textContent = 'Список книг недоступен. Можно ввести код книги.'; });
        }
      }
    });
    if (!root.closest('section').classList.contains('on')) refreshStatus();
  }

  function boot() {
    const root = document.querySelector('[data-desk-flash-email]');
    if (root && /^https?:$/.test(location.protocol)) mount(root);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
