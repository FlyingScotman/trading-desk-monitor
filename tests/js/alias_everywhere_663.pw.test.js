'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pw = (() => { try { return require('/opt/node22/lib/node_modules/playwright'); } catch { try { return require('playwright'); } catch { return null; } } })();
const { open, json, ALIAS } = require('./fixtures/alias_pages');
const { TEXT: RUN } = require('./fixtures/concepts_run');
const PNL = require('./fixtures/pnl_period.json');
const { mock: bridgeDoc } = require('../../prototypes/concepts/lib/ocp-bridge.js');

const ISIN = 'XS0000000001', MOEX = 'Synthetic exchange name';
const ready = () => !!window.KIT;
const update = (pg, name, isin = ISIN) => pg.evaluate(([isin, alias]) => KIT.setAlias(isin, alias), [isin, name]);
const titled = (loc, text) => loc.locator('span[title^="биржевое имя:"]', { hasText: text }).first();
const original = (loc, text = MOEX) => loc.getByText(text).first().waitFor();
const alias = async (loc, text = ALIAS, exchangeName = MOEX) => {
  const name = titled(loc, text);
  await name.waitFor();
  assert.equal(await name.getAttribute('title'), 'биржевое имя: ' + exchangeName);
};

test('TDM#663 aliases on server rows', { skip: !pw, timeout: 180_000 }, async t => {
  const browser = await pw.chromium.launch();
  async function screen(page, options, run) {
    const env = await open(browser, page, { ready, ...options });
    try {
      await run(env);
      assert.deepEqual(env.errors, []);
    } finally { await env.ctx.close(); }
  }

  try {
    await t.test('C19: six tabs, original name in tooltip, and server-side search', async () => {
      const fixture = structuredClone(PNL), ref = 'DEMO-A|CORP-1', asked = [];
      const row = fixture.period.positions.find(p => p.ref === ref);
      const old = row.name;
      row.isin = ISIN;
      fixture.position[ref].position.isin = ISIN;
      for (const f of fixture.checks.findings.filter(f => f.ref === ref)) f.isin = ISIN;
      await screen('c19-pnl-history.html', {
        api(u, r) {
          const key = u.pathname.split('/').pop();
          if (!['period', 'position', 'curves', 'checks'].includes(key)) return false;
          asked.push(u);
          json(r, key === 'position' ? fixture.position[u.searchParams.get('position_book') + '|' + u.searchParams.get('position_id')] : fixture[key]);
          return true;
        },
      }, async ({ pg, release }) => {
        const tab = key => pg.locator('#tabs [data-tab=' + key + ']').click();
        const pos = scope => pg.locator(scope + ' [data-ref="' + ref + '"]').first();
        const hasName = (node, name) => node.getByText(name, { exact: true }).first();
        await pos('#contrib').filter({ hasText: old }).waitFor();
        release(ISIN);
        await alias(pg.locator('#contrib'), ALIAS, old);
        for (const [tabName, target] of [['matrix', '#mt'], ['carry', '#ct'], ['curves', '#cvPos']]) {
          await tab(tabName);
          await hasName(pos(target), ALIAS).waitFor();
        }
        await pos('#cvPos').click();
        await alias(pg.locator('#pHead'), ALIAS, old);
        await alias(pos('#plist'), ALIAS, old);
        await tab('control');
        await alias(pos('#ckList'), ALIAS, old);
        await update(pg, null);
        await pos('#ckList').filter({ hasText: old }).waitFor();
        await pg.locator('#search').fill(ALIAS);
        await pg.waitForResponse(r => r.url().includes('/pnl/period?') && new URL(r.url()).searchParams.get('q') === ALIAS);
        assert.equal(asked.filter(u => u.pathname.endsWith('/period')).length, 2);
      });
    });

    await t.test('C16: the open breakdown and already loaded bridge items update in place', async () => {
      const D = JSON.parse(RUN), date = D.asOf, prev = D.prevDate, id = 12, book = 'DEMO-A';
      D.source.runId = id;
      const lines = n => [{ entity: 'Example', book, books: [book], ccy: 'USD', amount: n, source: 'derived' }];
      const history = { runId: id, asOf: date, books: { [book]: { name: 'Example book', entity: 'Example', type: 'TRADING' } },
        days: [[prev, id - 1, 200], [date, id, 300]].map(([date, runId, n]) => ({ date, runId, state: 'computed',
          basis: 'derived', fx: { USD: { market: 80, cbr: 81 } }, lines: lines(n) })) };
      const row = { kind: 'position', key: 'TEST', position_id: 'TEST', book_id: book, component: 'bonds',
        basis: 'pv', amount: 300, name: MOEX, isin: ISIN };
      const origin = { entity: 'Example', book_id: book, books: [book], ccy: 'USD', source: 'derived',
        amount: 300, sum: 300, matches: true, items: [row] };
      const block = { run_id: id, state: 'computed', origins: [origin], published: {
        by_book: [{ ...lines(300)[0], book_id: book, components: [], outside: {} }],
      } };
      let itemsAsked = 0;
      await screen('c16-ocp.html', {
        D,
        api(u, r) {
          const path = u.pathname;
          if (path === '/api/v1/history/ocp') json(r, history);
          else if (path === '/api/v1/history/ocp/day') json(r, history.days[1]);
          else if (/\/runs\/\d+\/ocp$/.test(path)) json(r, block);
          else if (path.endsWith('/bridge/items')) {
            itemsAsked++;
            const doc = bridgeDoc(history, prev, date, () => true, true);
            json(r, { items: doc.lines[0].items.reval_bonds_price.map(x => ({ ...x, isin: ISIN, name: MOEX })) });
          } else if (path.endsWith('/bridge')) {
            const doc = bridgeDoc(history, prev, date, () => true);
            const line = doc.lines[0], items = line.items.reval_bonds_price;
            line.rest.reval_bonds_price = { count: items.length, amount: items.reduce((a, x) => a + x.amount, 0) };
            line.items.reval_bonds_price = [];
            json(r, doc);
          } else return false;
          return true;
        },
      }, async ({ pg, release }) => {
        const changes = pg.locator('.ocpb');
        await changes.locator('[data-ocpb-row]').first().click();
        await changes.getByText('Вклад бумаг и позиций', { exact: true }).click();
        const items = changes.locator('details[open][data-ocpb-detail="position"]');
        await items.getByRole('button', { name: 'Показать все вклады' }).click();
        await original(items);
        await pg.locator('[data-ocp-row="' + book + '"] td').first().click();
        const breakdown = pg.locator('.k-drawer [data-c16-origin="position"]');
        const body = pg.locator('.k-drawer [data-c16-dbody]');
        await body.locator('table, .k-empty').first().waitFor();
        assert.match(await body.innerText(), /Synthetic exchange name/);
        release(ISIN);
        await alias(breakdown);
        await alias(items);
        await update(pg, 'New example alias');
        await alias(breakdown, 'New example alias');
        await alias(items, 'New example alias');
        await update(pg, null);
        await original(breakdown);
        await original(items);
        assert.equal(itemsAsked, 1);
      });
    });

    for (const noRun of [false, true]) {
      await t.test('C20: aliases and search ' + (noRun ? 'before the first run' : 'on the selected run'), async () => {
        const isin = noRun ? 'RU000A105RL4' : ISIN; // the no-run page shares an ISIN with the demo
        const date = '2026-10-15', trade = { trade_id: 'TRADE-1', trade_date: date, book_id: 'DEMO',
          source_instrument_id: 'EXAMPLE-SEC', source_instrument_name: MOEX, isin, asset_class: 'bond', status: 'live' };
        await screen('c20-trades.html', {
          ...(noRun ? { D: null } : {}),
          api(u, r) {
            if (u.pathname !== '/api/v1/trades') return false;
            json(r, { date, rows: [trade], summary: { trades: 1 } }); return true;
          },
        }, async ({ pg, release }) => {
          const table = pg.locator('[data-vk="c20-trades"]');
          await original(table);
          release(isin);
          await alias(table);
          for (const q of [ALIAS, MOEX, isin]) {
            await pg.locator('#q').fill(q);
            await alias(table);
          }
          await pg.locator('#q').fill(ALIAS);
          await update(pg, null, isin);
          await pg.getByText('Под фильтр ничего не попало', { exact: true }).waitFor();
          await pg.locator('#q').fill(MOEX);
          await original(table);
        });
      });
    }

    await t.test('C08: a market event outside the portfolio and its open drill-down update', async () => {
      const date = JSON.parse(RUN).asOf, next = new Date(Date.parse(date) + 7 * 86400000).toISOString().slice(0, 10);
      const cal = { asOf: date, staticDate: date, horizonEnd: next, bigRub: 1e10, ccys: ['USD'], held: [],
        fields: { rub: [], rubSector: [], rubBig: [], fx: ['date', 'ccy', 'kind', 'amount', 'count', 'estAmount'],
          fxIssuers: [], fxEvents: ['date', 'kind', 'secid', 'name', 'issuer', 'ccy', 'amount', 'isin'] },
        types: [], typeLabels: {}, fx: [[next, 'USD', 'mat', 1e6, 1, 0]],
        fxEvents: [[next, 'mat', 'TEST', MOEX, 'Example', 'USD', 1e6, ISIN]] };
      await screen('c08-calendar.html', {
        store: { c08: JSON.stringify({ mode: 'fx', fxCcy: 'USD' }) },
        api(u, r) {
          if (u.pathname !== '/api/v1/calendar/market') return false;
          json(r, u.searchParams.has('market') ? {
            count: 1, amount: 1e6, rows: [{ date: next, kind: 'mat', secid: 'TEST', name: MOEX, isin: ISIN, amount: 1e6 }],
          } : cal);
          return true;
        },
      }, async ({ pg, release }) => {
        const table = pg.locator('#view');
        await original(table);
        await table.getByText(MOEX, { exact: true }).click();
        const drawer = pg.locator('.k-drawer .bd');
        await original(drawer);
        release(ISIN);
        await alias(table);
        await alias(drawer);
        await update(pg, null);
        await original(table);
        await original(drawer);
      });
    });

    const bond = { id: 'TEST', isin: ISIN, name: MOEX, rating: 'AA', sector: 'Example', ccy: 'USD',
      ytm: 5, ytmMoex: 5, chgBp: 15, vol: 1e6, tenor: 1, outstanding: 1e6, cpn: 5, freq: 'S', held: false };
    for (const [page, tableSelector] of [['c05-morning-brief.html', '[data-vk="c05-movers-up"]'], ['c09-market.html', '#movers']]) {
      await t.test(page + ': a market mover updates without reloading', async () => {
        await screen(page, { extras: { marketMovers: [bond] } }, async ({ pg, release }) => {
          const table = pg.locator(tableSelector);
          await original(table);
          release(ISIN);
          await alias(table);
          if (page.startsWith('c09')) {
            for (const q of [ALIAS, MOEX, ISIN]) {
              await table.getByPlaceholder('поиск в таблице…').fill(q);
              await alias(table);
            }
          }
          await update(pg, null);
          await original(table);
        });
      });
    }

    await t.test('C12: market calendar command updates the open pane', async () => {
      const D = JSON.parse(RUN), future = new Date(Date.parse(D.asOf) + 7 * 86400000).toISOString().slice(0, 10);
      await screen('c12-terminal.html', { D, extras: { universeFx: [{ ...bond, coupons: [future] }] } }, async ({ pg, release }) => {
        await pg.locator('#cmd').fill('cal fx');
        await pg.locator('#cmd').press('Enter');
        const table = pg.locator('[data-vk="c12-fx-calendar"]');
        await original(table);
        release(ISIN);
        await alias(table);
        await update(pg, null);
        await original(table);
      });
    });

    await t.test('C13: market points update on the issuer yield chart', async () => {
      const D = JSON.parse(RUN), issuer = D.positions.find(p => p.ccy === 'USD' && p.issuer).issuer;
      await screen('c13-issuers.html', {
        D, extras: { universeFx: [{ ...bond, issuer }] }, store: { c13: JSON.stringify({ sel: issuer }) },
      }, async ({ pg, release }) => {
        const point = name => pg.waitForFunction(name => {
          for (const el of document.querySelectorAll('#dash [_echarts_instance_]')) {
            const option = echarts.getInstanceByDom(el)?.getOption();
            const market = option?.series.find(s => s.name === 'USD рынок');
            const data = market?.data.find(p => p.name === name);
            if (data) return option.tooltip[0].formatter({ data, value: data.value, seriesName: market.name });
          }
          return null;
        }, name);
        await point(MOEX);
        release(ISIN);
        assert.match(await (await point(ALIAS)).jsonValue(), /биржевое имя: Synthetic exchange name/);
        await update(pg, null);
        await point(MOEX);
      });
    });

    await t.test('C01 and C03: names of closed positions and the narrow column after an edit in the card', async () => {
      const D = JSON.parse(RUN), p = D.positions.find(p => p.isin && p.instrType === 'BOND');
      Object.assign(p, { isin: ISIN, name: MOEX, extra: { ...p.extra, short_name: 'Exchange short' } });
      const closed = { positionId: 'DEMO-CLOSED', isin: ISIN, name: 'Synthetic historical issue',
        book: p.book, ccy: p.ccy, notional: 1e6, mtd: 2e6, ytd: 3e6 };
      const extras = { pnlClosed: [closed], prevRun: { date: D.prevDate, runId: D.source.runId - 1, closed: [closed] } };
      await screen('c01-cockpit.html', { D, extras }, async ({ pg, release }) => {
        const pnl = pg.locator('.k-kpi').filter({ has: pg.getByText('PnL дня', { exact: true }) }).first();
        for (const period of ['MTD', 'YTD']) {
          await pnl.getByText(period, { exact: true }).locator('..').locator('[data-dr]').click();
          const drawer = pg.locator('.k-drawer');
          const issue = drawer.locator('tr[data-k="DEMO-CLOSED"]');
          await original(issue, closed.name);
          if (period === 'MTD') release(ISIN); else await update(pg, ALIAS);
          await alias(issue, ALIAS, closed.name);
          await drawer.getByPlaceholder('фильтр…').fill(closed.name);
          await alias(issue, ALIAS, closed.name);
          await drawer.getByPlaceholder('фильтр…').fill(ALIAS);
          await alias(issue, ALIAS, closed.name);
          await drawer.getByPlaceholder('фильтр…').fill('');
          await update(pg, null);
          await original(issue, closed.name);
          await drawer.locator('.close').click();
        }
      });
      const long = 'Long example alias for the narrow stock name column with the full text in the tooltip';
      const saved = [];
      await screen('c03-blotter.html', {
        D, extras, auth: { enabled: false, loopback: true },
        api(u, r) {
          if (u.pathname !== '/api/v1/instruments/alias' || r.request().method() !== 'PUT') return false;
          const data = r.request().postDataJSON();
          saved.push(data.alias);
          json(r, { ...data, changed: true }); return true;
        },
      }, async ({ pg, release }) => {
        const closedTip = pg.locator('#c3-closed [title]'), short = pg.locator('[data-pi="' + p.id + '"]').first();
        await short.filter({ hasText: 'Exchange short' }).waitFor();
        assert.match(await closedTip.getAttribute('title'), /Synthetic historical issue/);
        release('XS0000000002');
        await pg.evaluate(id => KIT.card(String(id)), p.id);
        const drawer = pg.locator('.k-drawer').last(), edit = drawer.locator('.k-nm [data-al="edit"]').first();
        await edit.click();
        await drawer.locator('.k-alias-ed input').fill(long);
        await drawer.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await short.filter({ hasText: long }).waitFor();
        assert.equal(await short.getAttribute('title'), long + '\nбиржевое имя: ' + MOEX);
        assert.ok(await short.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'));
        assert.ok((await closedTip.getAttribute('title')).includes(long));
        await pg.evaluate(isin => KIT.setShort(isin, 'Own short'), ISIN);
        await short.filter({ hasText: 'Own short' }).waitFor();
        await pg.evaluate(isin => KIT.setShort(isin, null), ISIN);
        await short.filter({ hasText: long }).waitFor();
        await edit.click();
        await drawer.getByRole('button', { name: 'Биржевое имя', exact: true }).click();
        await short.filter({ hasText: 'Exchange short' }).waitFor();
        assert.doesNotMatch(await closedTip.getAttribute('title'), /Long example alias/);
        assert.deepEqual(saved, [long, null]);
      });
    });
  } finally { await browser.close(); }
});
