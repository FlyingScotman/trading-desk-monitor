'use strict';

// Published zero rates for two synthetic runs, in the market-slice response shape.
function marketSlice(run, vs, priorDate = run.prevDate) {
  const { asOf, CURVES, CURVE_MOVES, BUCKETS: buckets, PILLARS: pillars } = run;
  const cmpSlot = vs && /^\d/.test(vs) && vs.length === 10 ? 'vs' : vs || '1D';
  const date = priorDate || null;
  const slots = {
    asOf: { date: asOf, requested: asOf, marketDate: asOf, runId: run.source.runId },
    [cmpSlot]: { date, requested: cmpSlot === 'vs' ? vs : date, marketDate: date, runId: date ? 1 : null },
  };
  if (date && cmpSlot === 'vs' && vs !== date) slots.vs.why = 'нет прогона за ' + vs + ' — показан ' + date;
  const exists = pts => pts.some(Number.isFinite);
  const curves = Object.fromEntries(Object.entries(CURVES).map(([id, c]) => {
    const current = c.pts;
    const prior = date ? current.map((v, i) => v == null || CURVE_MOVES[id]?.[i] == null ? null : v - CURVE_MOVES[id][i] / 100) : [];
    return [id, { name: c.name, ccy: c.ccy, kind: c.kind, measure: 'zero_annual_from_bd',
      pts: { asOf: exists(current) ? current.slice() : null, [cmpSlot]: exists(prior) ? prior : null },
      status: { asOf: exists(current) ? 'ok' : 'absent', [cmpSlot]: !date ? 'no_run' : exists(prior) ? 'ok' : 'absent' },
      flags: {}, lastNode: {} }];
  }));
  const fx = Object.entries(run.FX).map(([ccy, rate]) => ({ ccy, rate }));
  const indices = Object.entries(run.INDICES).map(([index_name, value]) => ({ index_name, value }));
  return { runId: run.source.runId, asOf, dates: [{ date: asOf }, ...(date ? [{ date }] : [])], buckets, pillars, cmpSlot, slots, curves,
    inputs: { asOf: null, cmp: null }, slice: { asOf: { indices, fx }, cmp: { indices: [], fx: [] } }, notes: [] };
}

module.exports = { marketSlice };
