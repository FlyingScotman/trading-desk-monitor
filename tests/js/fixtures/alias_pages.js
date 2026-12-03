'use strict';
const fs = require('node:fs'), path = require('node:path');
const { TEXT: RUN } = require('./concepts_run');
const ROOT = path.join(__dirname, '..', '..', '..', 'prototypes');
const ORIGIN = 'http://desk.test';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const json = (route, body, status) => route.fulfill({ status: status || 200, contentType: 'application/json', body: JSON.stringify(body) });
const ALIAS = 'АЛИАС-ТЕСТ-629';

// страница на файлах prototypes/; ответ алиасов ждёт release(isin); extras — window.DESK_EXTRAS страницы; api — остальные ответы
async function open(browser, page, { D = JSON.parse(RUN), extras = { notes: [] }, api, store = {}, search = '',
  auth = { enabled: false, user: null }, ready = () => document.documentElement.dataset.ready === '1' ||
    (window.MOCK && !window.CONCEPTS_RUN_EMPTY && document.querySelector('.k-page')) }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const pg = await ctx.newPage(), errors = [];
  pg.setDefaultTimeout(10_000);
  let gate, isin = null;
  const opened = new Promise(r => { gate = r; });
  pg.on('pageerror', e => errors.push(e.message));
  await pg.addInitScript(s => { try { Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)); } catch (e) { } }, store);
  await pg.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.abort();
    if (u.pathname === '/concepts-run.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: D ? 'window.CONCEPTS_RUN = ' + JSON.stringify(D) + ';' : 'window.CONCEPTS_RUN_EMPTY = {};' });
    if (u.pathname === '/concepts-data.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.DESK_EXTRAS = ' + JSON.stringify(extras) + ';' });
    if (u.pathname === '/api/v1/auth/state') return json(route, auth);
    if (u.pathname === '/api/v1/instruments/aliases') {
      // ответ приходит, только когда тест его отпустил
      return opened.then(() => json(route, { aliases: [{ isin, alias: ALIAS, changed_by: 'local', changed_at: '2026-11-10T09:00:00+00:00' }] }));
    }
    if (u.pathname.startsWith('/api/')) {
      if (api && api(u, route) === true) return undefined;
      return json(route, {}, 404);
    }
    const f = path.join(ROOT, decodeURIComponent(u.pathname));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await pg.goto(ORIGIN + '/concepts/' + page + search);
  await pg.waitForFunction(ready);
  return { pg, ctx, errors, release: i => { isin = i; gate(); } };
}
module.exports = { open, json, ALIAS };
