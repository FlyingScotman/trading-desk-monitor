'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pw = (() => {
  try { return require('/opt/node22/lib/node_modules/playwright'); } catch {
    try { return require('playwright'); } catch { return null; }
  }
})();
const ROOT = path.join(__dirname, '..', '..', 'prototypes');
const ORIGIN = 'http://example.com';
const SETTINGS = '/api/v1/settings/flash-email';
const REPORT = '/api/v1/reports/flash-email';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const DEFAULTS = {
  enabled: false, send_time: '20:00', wait_for_close_until: '21:00', if_no_run: 'notice',
  from: 'sender@example.com', from_name: 'Desk Monitor', to: ['desk@example.com'], cc: [], allowed_domains: [],
  books: [], top_n: 5, min_abs_pnl_rub: 0, subject_prefix: 'Flash PnL', subject_include_pnl: true, public_url: '',
  smtp: { host: 'smtp.example.com', port: 25, security: 'none', username: null, timeout_s: 20 }
};
const SAVED = { from: 'sender@example.com', to: ['desk@example.com'], cc: ['copy@example.com'],
  smtp: { host: 'smtp.example.com' } };
const RUNS = [
  { run_id: 24, business_date: '2026-12-03', label: '03.12 · закрытие предв.', run_type: 'EOD' },
  { run_id: 23, business_date: '2026-12-02', label: '02.12 · закрытие', run_type: 'EOD' }
];
const FAILED = {
  status: 'failed', mode: 'scheduled', report_date: '2026-12-03', created_at: '2026-12-03T17:02:00Z',
  run_id: 24, run_label: RUNS[0].label, recipients: ['desk@example.com', 'copy@example.com'], error: 'Сервер SMTP отклонил письмо.'
};

async function open(t, state = {}, options = {}) {
  const browser = await pw.chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: options.viewport });
  await context.addCookies([{ name: 'desk_csrf', value: 'sample-token', url: ORIGIN }]);
  const page = await context.newPage();
  const write = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.setFixedTime(new Date('2026-12-02T22:00:00Z'));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    const method = request.method(), pathname = url.pathname;
    const respond = (json, status = 200) => route.fulfill({ json, status });
    if (pathname === '/api/v1/auth/state') return respond({ enabled: false });
    if (pathname === '/api/v1/settings') return respond({ home: '', inbox_dirs: [], effective: {}, env_overrides: [] });
    if (pathname === '/api/v1/adapter/settings-context') return respond({ recent_books: state.books ?? [{ book_id: 'BOOK-A' }] });
    if (pathname === '/api/v1/runs/default') {
      assert.equal(url.searchParams.get('business_date'), '2026-12-03');
      return respond(RUNS[0]);
    }
    if (pathname === '/api/v1/runs') return respond({ runs: url.searchParams.get('limit') === '15' ? RUNS : [] });
    if ([SETTINGS, SETTINGS + '/password', REPORT + '/preview', REPORT + '/send'].includes(pathname) && method !== 'GET') {
      assert.equal(request.headers()['content-type'], 'application/json');
      assert.equal(request.headers()['x-csrf-token'], 'sample-token');
      write.push({ method, pathname, body: request.postDataJSON() });
    }
    if (pathname === SETTINGS) {
      if (method === 'PUT') {
        if (state.saveError) return respond({ code: 'invalid_parameter', message: state.saveError }, 422);
        state.stored = write.at(-1).body;
      }
      const effective = { ...DEFAULTS, ...state.stored, smtp: { ...DEFAULTS.smtp, ...state.stored?.smtp } };
      return respond({ stored: state.stored ?? null, effective, password_set: !!state.passwordSource,
        password_source: state.passwordSource || 'not set', error: state.configError || null,
        schedule: { next_at: effective.enabled ? '2026-12-03T21:00:00+03:00' : null,
          waiting_for: effective.enabled ? 'close' : null, last: state.last || null } });
    }
    if (pathname === SETTINGS + '/password') {
      state.passwordSource = write.at(-1).body.password ? 'file' : null;
      return respond({ password_set: !!state.passwordSource, password_source: state.passwordSource || 'not set' });
    }
    if (pathname === REPORT + '/preview') {
      const { draft, run_id: id } = write.at(-1).body;
      const run = RUNS.find(r => r.run_id === id) || RUNS[0];
      return respond({
        subject: draft.subject_prefix + ' · ' + run.business_date,
        html: '<!doctype html><body><h1>Письмо Flash PnL</h1></body>',
        text: 'Текстовое письмо Flash PnL', bytes: 55, warnings: ['Предварительные данные.'],
        run: { id: run.run_id, label: run.label, date: run.business_date }
      });
    }
    if (pathname === REPORT + '/send') {
      if (state.sendBusy) return respond({ code: 'invalid_parameter', message: 'Письмо Flash PnL уже отправляется.' }, 409);
      return respond({ status: 'sent', delivery_id: 1, refused: [] });
    }
    if (pathname === REPORT + '/history') {
      assert.equal(url.search, '?limit=30');
      return respond({ items: state.history || [], newer_run: state.newer || null });
    }
    if (pathname.startsWith('/api/')) return respond({}, 404);
    const file = path.join(ROOT, decodeURIComponent(pathname));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ path: file, contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  await page.goto(ORIGIN + '/settings.html#' + (options.section || 'email'));
  const section = page.locator('#sec-email');
  const button = name => section.getByRole('button', { name, exact: true });
  const field = name => section.getByLabel(name, { exact: true });
  return { page, section, button, field, write };
}

async function hasText(locator, text) {
  await locator.getByText(text).waitFor();
}

test('настройки: переход из меню, пустые адреса, сохранение и перечитывание', { skip: !pw }, async t => {
  const state = {};
  const { page, section, button, field, write } = await open(t, state, { section: 'backup' });
  const link = page.getByRole('link', { name: 'Рассылка PnL', exact: true });
  await link.click();
  await hasText(section, 'Рассылка по расписанию выключена.');
  for (const recipient of ['От кого', 'Кому', 'Копия']) {
    assert.equal(await field(recipient).inputValue(), '');
    assert.equal(await field(recipient).getAttribute('placeholder'), 'desk@example.com');
  }
  assert.equal(await field('Порт').inputValue(), '25');
  assert.equal(await field('Время отправки, МСК').inputValue(), '20:00');
  assert.equal(await field('Срок ожидания закрытия, МСК').inputValue(), '21:00');
  assert.equal(await field('Позиций в топе').inputValue(), '5');

  await field('Префикс темы').fill('Отчёт PnL');
  await button('Сохранить').click();
  await hasText(section, 'Сохранено.');
  assert.deepEqual(write.at(-1).body.to, []);
  assert.deepEqual(write.at(-1).body.cc, []);
  assert.equal(write.at(-1).body.from, '');
  assert.equal(write.at(-1).body.smtp.host, '');

  await field('Сервер').fill('smtp.example.com');
  await field('От кого').fill('sender@example.com');
  await field('Кому').fill(' desk@example.com, test@example.com\n');
  await field('Копия').fill('copy@example.com');
  await section.getByText('Отправлять каждый рабочий день', { exact: true }).click();
  await field('BOOK-A').check();
  await field('Код книги').fill('BOOK-B');
  await button('Добавить книгу').click();
  await button('Сохранить').click();
  await hasText(section, 'Сохранено.');
  assert.equal(write.at(-1).method, 'PUT');
  assert.deepEqual(write.at(-1).body.to, ['desk@example.com', 'test@example.com']);
  assert.deepEqual(write.at(-1).body.books, ['BOOK-A', 'BOOK-B']);

  state.books = [];
  await page.reload();
  await hasText(section, 'вкл · 20:00 МСК');
  await hasText(section, 'Ждёт прогона закрытия до 03.12 21:00 МСК');
  assert.equal(await field('Кому').inputValue(), 'desk@example.com\ntest@example.com');
  assert.equal(await field('Префикс темы').inputValue(), 'Отчёт PnL');
  assert.equal(await field('Копия').inputValue(), 'copy@example.com');
  assert.equal(await field('BOOK-A').isChecked(), true);
  assert.equal(await field('BOOK-B').isChecked(), true);
  await button('Все книги').click();
  await button('Сохранить').click();
  await hasText(section, 'Сохранено.');
  assert.deepEqual(write.at(-1).body.books, []);
});

test('пароль SMTP сохраняется и удаляется отдельно, режим env блокирует управление', { skip: !pw }, async t => {
  const marker = 'synthetic-value';
  const state = { stored: SAVED, passwordSource: 'file' };
  const { page, section, button, field, write } = await open(t, state);
  const input = field('Пароль SMTP');
  await hasText(section, 'задан (файл)');
  assert.equal(await input.inputValue(), '');
  await input.fill(marker);
  await button('Сохранить пароль').click();
  await hasText(section, 'Пароль сохранён.');
  assert.deepEqual(write.at(-1), { method: 'PUT', pathname: SETTINGS + '/password', body: { password: marker } });
  assert.equal(await input.inputValue(), '');
  assert.ok(!(await section.innerHTML()).includes(marker));

  page.once('dialog', dialog => dialog.accept());
  await button('Удалить пароль').click();
  await hasText(section, 'Пароль удалён.');
  assert.deepEqual(write.at(-1).body, { password: null });
  await hasText(section, 'не задан');

  state.passwordSource = 'env';
  await page.reload();
  await hasText(section, 'задан переменной окружения DESK_SMTP_PASSWORD');
  assert.equal(await input.isDisabled(), true);
  assert.equal(await button('Сохранить пароль').isDisabled(), true);
  assert.equal(await button('Удалить пароль').isDisabled(), true);
  assert.equal(await input.inputValue(), '');
});

test('предпросмотр принимает черновик, изолирует HTML, меняет ширину, формат и прогон', { skip: !pw }, async t => {
  const { page, section, button, field, write } = await open(t, { stored: SAVED }, { viewport: { width: 390, height: 844 } });
  await field('Префикс темы').fill('Черновик PnL');
  await field('Позиций в топе').fill('0');
  await section.getByText('Сумма PnL в теме письма', { exact: true }).click();
  await field('Сервер').fill('example.com');
  const frame = section.locator('iframe');
  assert.equal(await frame.count(), 0);
  await button('Показать письмо').click();
  const preview = page.getByRole('dialog', { name: 'Предпросмотр письма' });
  await preview.frameLocator('iframe').getByRole('heading', { name: 'Письмо Flash PnL' }).waitFor();
  assert.equal(await frame.getAttribute('sandbox'), '');
  assert.equal(await frame.evaluate(f => f.contentDocument), null);
  assert.equal(await frame.evaluate(f => f.clientWidth), 680);
  await hasText(preview, 'Черновик PnL · 2026-12-03');
  await hasText(preview, '55 байт');
  await hasText(preview, 'Предварительные данные.');
  assert.deepEqual(write.at(-1).body, {
    draft: { books: [], top_n: 0, min_abs_pnl_rub: 0, subject_prefix: 'Черновик PnL', subject_include_pnl: false, public_url: '' }
  });

  await preview.getByRole('button', { name: 'Mobile (375 px)', exact: true }).click();
  assert.equal(await frame.evaluate(f => f.clientWidth), 375);
  await preview.getByRole('button', { name: 'Текст', exact: true }).click();
  await hasText(preview, 'Текстовое письмо Flash PnL');
  assert.equal(await frame.isVisible(), false);
  await preview.getByRole('button', { name: 'HTML', exact: true }).click();
  await preview.getByRole('button', { name: 'Desktop (680 px)', exact: true }).click();
  assert.equal(await frame.evaluate(f => f.clientWidth), 680);
  await preview.getByLabel('Прогон', { exact: true }).selectOption('23');
  await hasText(preview, 'Черновик PnL · 2026-12-02');
  assert.equal(write.at(-1).body.run_id, 23);
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  await frame.waitFor({ state: 'detached' });
  await button('Показать письмо').click();
  await preview.frameLocator('iframe').getByRole('heading', { name: 'Письмо Flash PnL' }).waitFor();
  assert.equal(await frame.getAttribute('sandbox'), '');
  await preview.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await frame.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(await field('Префикс темы').inputValue(), 'Черновик PnL');
});

test('тестовая и ручная отправка: адрес, подтверждение, ответ и конфликт', { skip: !pw }, async t => {
  const state = { stored: SAVED };
  const { page, section, button, field, write } = await open(t, state);
  await field('Кому').fill('desk@example.com, test@example.com');
  const prompt = page.waitForEvent('dialog').then(async dialog => {
    assert.equal(dialog.type(), 'prompt');
    assert.equal(dialog.defaultValue(), 'desk@example.com');
    await dialog.accept('test@example.com');
  });
  await Promise.all([button('Отправить тестовое письмо').click(), prompt]);
  await hasText(section, 'Тестовое письмо передано почтовому серверу.');
  assert.deepEqual(write.at(-1).body, { mode: 'test', to: ['test@example.com'] });

  for (const accepted of [false, true]) {
    const confirm = page.waitForEvent('dialog').then(async dialog => {
      assert.equal(dialog.type(), 'confirm');
      assert.match(dialog.message(), /03\.12\.2026.*закрытие предв\./);
      assert.match(dialog.message(), /Адресатов: 2/);
      if (accepted) await dialog.accept();
      else await dialog.dismiss();
    });
    await Promise.all([button('Отправить сейчас').click(), confirm]);
    if (accepted) await hasText(section, 'Письмо Flash PnL передано почтовому серверу.');
    assert.deepEqual(write.at(-1).body, accepted ? { mode: 'now', run_id: 24 } : { mode: 'test', to: ['test@example.com'] });
  }

  state.sendBusy = true;
  page.once('dialog', dialog => dialog.accept(dialog.defaultValue()));
  await button('Отправить тестовое письмо').click();
  await hasText(section, 'Письмо Flash PnL уже отправляется.');
});

test('журнал, новый прогон, ошибка рассылки в меню и русское сообщение 422', { skip: !pw }, async t => {
  const state = { stored: { ...SAVED, enabled: true }, last: FAILED, history: [FAILED],
    newer: { report_date: '2026-12-03', run_id: 25, run_label: '03.12 · закрытие' },
    saveError: 'Порт SMTP — целое число от 1 до 65535.' };
  const { page, section, button, field } = await open(t, state);
  const dot = page.locator('.st-nav .dot[data-nav="email"]');
  await hasText(section, 'ошибка отправки 03.12');
  assert.match(await dot.getAttribute('class'), /\bbad\b/);
  const row = section.getByRole('row').filter({ hasText: FAILED.error });
  await row.waitFor();
  assert.deepEqual(await row.getByRole('cell').allTextContents(), [
    '03.12 20:02 МСК', 'по расписанию', '03.12.2026', RUNS[0].label, '2', 'ошибка', FAILED.error
  ]);
  assert.equal(await row.getByText('2', { exact: true }).getAttribute('title'), 'desk@example.com, copy@example.com');
  await hasText(section, 'появился прогон новее отправленного');

  await field('Порт').fill('0');
  await button('Сохранить').click();
  await hasText(section, state.saveError);
  assert.equal(await field('Порт').inputValue(), '0');
  state.last = { ...FAILED, status: 'sent', error: null };
  state.history = [{ ...state.last, refused: ['copy@example.com'] }];
  state.newer = null;
  await button('Обновить').click();
  await hasText(section, 'Отправлено 03.12 20:02 МСК');
  await section.getByRole('row').filter({ hasText: 'передано серверу' })
    .getByRole('cell', { name: 'Отклонены адреса (1): copy@example.com', exact: true }).waitFor();
  assert.doesNotMatch(await dot.getAttribute('class'), /\bbad\b/);
  assert.equal(await section.getByText('появился прогон новее отправленного').isVisible(), false);
  assert.equal(await field('Порт').inputValue(), '0');
});
