'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseList, formatList, settingsPayload, previewDraft, statusBadge, errorMessage, historyRow
} = require('../../prototypes/desk-flash-email.js');

const fields = {
  enabled: true, books: new Set(['BOOK-A', 'BOOK-B']), top_n: '0', min_abs_pnl_rub: '1.5',
  subject_prefix: ' Flash PnL ', subject_include_pnl: false, public_url: ' https://example.com ',
  host: ' smtp.example.com ', port: '25', security: 'none', username: '', timeout_s: '20',
  from: ' desk@example.com ', from_name: ' Desk Monitor ', to: 'desk@example.com', cc: '',
  allowed_domains: 'example.com', send_time: '20:00', wait: true, wait_for_close_until: '21:00', if_no_run: 'skip',
  password: 'synthetic-value'
};

test('списки адресов принимают строки и запятые, сохраняют адреса для серверной проверки', () => {
  const values = ['desk@example.com', 'test@example.com'];
  assert.deepEqual(parseList(' desk@example.com,\r\n test@example.com,\n '), values);
  assert.equal(formatList(values), 'desk@example.com\ntest@example.com');
  assert.equal(formatList(undefined), '');
  assert.deepEqual(parseList(' , \n, '), []);
  assert.deepEqual(parseList('desk@example.com, desk@example.com'), [values[0], values[0]]);
});

test('форма строит настройки и отдельный черновик письма', () => {
  const draft = { books: ['BOOK-A', 'BOOK-B'], top_n: 0, min_abs_pnl_rub: 1.5,
    subject_prefix: 'Flash PnL', subject_include_pnl: false, public_url: 'https://example.com' };
  assert.deepEqual(previewDraft(fields), draft);
  assert.deepEqual(settingsPayload(fields), {
    ...draft, enabled: true, from: 'desk@example.com', from_name: 'Desk Monitor', to: ['desk@example.com'],
    cc: [], allowed_domains: ['example.com'], send_time: '20:00', wait_for_close_until: '21:00', if_no_run: 'skip',
    smtp: { host: 'smtp.example.com', port: 25, security: 'none', username: null, timeout_s: 20 }
  });
  const partial = settingsPayload({ ...fields, enabled: false, from: '', to: '', host: '', port: '', books: [], wait: false });
  assert.deepEqual(partial.to, []);
  assert.equal(partial.from, '');
  assert.equal(partial.smtp.host, '');
  assert.equal(partial.smtp.port, null);
  assert.equal(partial.wait_for_close_until, null);
  assert.deepEqual(partial.books, []);
});

test('бейдж включения и красная точка последней плановой ошибки', () => {
  const config = (enabled, status, error = null) => ({
    effective: { enabled, send_time: '9:30' }, schedule: { last: status && { status, report_date: '2026-12-03' } }, error
  });
  assert.deepEqual(statusBadge(config(false, null)), { text: 'выкл', cls: '', dot: '' });
  assert.deepEqual(statusBadge(config(true, 'sent')), { text: 'вкл · 09:30 МСК', cls: 'ok', dot: '' });
  for (const status of ['failed', 'unknown']) {
    assert.deepEqual(statusBadge(config(status === 'failed', status)), { text: 'ошибка отправки 03.12', cls: 'bad', dot: 'bad' });
  }
  assert.equal(statusBadge(config(true, 'skipped')).dot, '');
  assert.equal(statusBadge(config(true, null, 'Заполните настройки')).dot, 'warn');
});

test('ошибки читаются из JSON, а 409 и 422 имеют понятные сообщения', () => {
  assert.equal(errorMessage(422, { message: 'Укажите сервер SMTP.' }), 'Укажите сервер SMTP.');
  assert.equal(errorMessage(409, { detail: 'Письмо уже отправляется.' }), 'Письмо уже отправляется.');
  assert.equal(errorMessage(422, { detail: [{ msg: 'Укажите адрес.' }, { msg: 'Проверьте порт.' }] }), 'Укажите адрес. Проверьте порт.');
  assert.match(errorMessage(409, null), /Письмо уже отправляется/);
  assert.equal(errorMessage(422, {}), 'Проверьте настройки рассылки.');
  assert.match(errorMessage(503, null), /HTTP 503/);
});

test('журнал показывает московское время, адреса, исход и причину', () => {
  assert.deepEqual(historyRow({
    finished_at: '2026-12-03T22:04:00Z', mode: 'scheduled', report_date: '2026-12-03', run_label: '03.12 · закрытие предв.',
    recipients: ['desk@example.com', 'test@example.com'], status: 'failed', reason: 'нет расчёта', error: 'отказ SMTP'
  }), {
    when: '04.12 01:04 МСК', mode: 'по расписанию', date: '03.12.2026', run: '03.12 · закрытие предв.', count: 2,
    addresses: 'desk@example.com, test@example.com', outcome: 'ошибка', cls: 'bad', detail: 'нет расчёта · отказ SMTP'
  });
  assert.deepEqual(historyRow({ mode: 'test', status: 'unknown', run_id: 14 }), {
    when: '—', mode: 'тест', date: '—', run: '#14', count: 0, addresses: '', outcome: 'неизвестно', cls: 'warn', detail: '—'
  });
  assert.equal(historyRow({ mode: 'now', status: 'sent' }).outcome, 'передано серверу');
  assert.equal(historyRow({ mode: 'scheduled', status: 'skipped' }).outcome, 'пропущено');
});

test('журнал показывает адреса, отклонённые при частичной отправке', () => {
  const row = historyRow({
    mode: 'now', status: 'sent', recipients: ['desk@example.com', 'test@example.com', 'copy@example.com'],
    refused: ['test@example.com', 'copy@example.com']
  });
  assert.equal(row.outcome, 'передано серверу');
  assert.equal(row.count, 3);
  assert.equal(row.detail, 'Отклонены адреса (2): test@example.com, copy@example.com');
});
