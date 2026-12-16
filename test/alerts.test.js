const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLimits, checkAlerts, trayLabel, dayKey } = require('../main/data/alerts');

const stats = (tokens, costUsd) => ({ tokens: { total: tokens }, costUsd });
const DAY = '2026-12-16';

test('normalizeLimits drops empty, zero, negative and non-numeric limits', () => {
  assert.deepEqual(normalizeLimits({}), { tokens: null, costUsd: null });
  assert.deepEqual(normalizeLimits({ tokens: 0, costUsd: -1 }), { tokens: null, costUsd: null });
  assert.deepEqual(normalizeLimits({ tokens: 'abc', costUsd: '5' }), { tokens: null, costUsd: 5 });
  assert.deepEqual(normalizeLimits(null), { tokens: null, costUsd: null });
});

test('no limits means no alerts', () => {
  const r = checkAlerts({ stats: stats(9e9, 999), limits: {}, state: {}, day: DAY });
  assert.deepEqual(r.alerts, []);
});

test('fires a warning at 80% and a limit alert at 100%', () => {
  const limits = { costUsd: 10 };
  let r = checkAlerts({ stats: stats(0, 7.9), limits, state: {}, day: DAY });
  assert.deepEqual(r.alerts, []);
  r = checkAlerts({ stats: stats(0, 8), limits, state: r.state, day: DAY });
  assert.deepEqual(r.alerts.map((a) => [a.metric, a.level]), [['costUsd', 'warning']]);
  r = checkAlerts({ stats: stats(0, 10.5), limits, state: r.state, day: DAY });
  assert.deepEqual(r.alerts.map((a) => [a.metric, a.level]), [['costUsd', 'reached']]);
});

test('each alert fires only once per day', () => {
  const limits = { tokens: 1000 };
  const first = checkAlerts({ stats: stats(2000, 0), limits, state: {}, day: DAY });
  assert.equal(first.alerts.length, 1, 'jumping straight past 100% sends only the 100% alert');
  assert.equal(first.alerts[0].level, 'reached');
  const again = checkAlerts({ stats: stats(3000, 0), limits, state: first.state, day: DAY });
  assert.deepEqual(again.alerts, []);
});

test('fired alerts reset on a new day', () => {
  const limits = { tokens: 1000 };
  const first = checkAlerts({ stats: stats(2000, 0), limits, state: {}, day: DAY });
  const next = checkAlerts({ stats: stats(2000, 0), limits, state: first.state, day: '2026-12-17' });
  assert.equal(next.alerts.length, 1);
  assert.equal(next.state.day, '2026-12-17');
});

test('raising a limit lets its alerts fire again', () => {
  const first = checkAlerts({ stats: stats(0, 6), limits: { costUsd: 5 }, state: {}, day: DAY });
  assert.equal(first.alerts.length, 1);
  const raised = checkAlerts({ stats: stats(0, 9), limits: { costUsd: 10 }, state: first.state, day: DAY });
  assert.deepEqual(raised.alerts.map((a) => a.level), ['warning']);
});

test('tokens and cost are checked independently', () => {
  const r = checkAlerts({ stats: stats(900, 9), limits: { tokens: 1000, costUsd: 10 }, state: {}, day: DAY });
  assert.deepEqual(r.alerts.map((a) => a.metric).sort(), ['costUsd', 'tokens']);
});

test('trayLabel shows today and progress toward limits', () => {
  assert.equal(trayLabel(stats(1.9e6, 1.333), {}), 'Today: 1.9M tokens · $1.33 (est.)');
  assert.equal(trayLabel(stats(1.9e6, 1.333), { costUsd: 5 }), 'Today: 1.9M tokens · $1.33 (est.) · 27% of $5 limit');
  assert.equal(trayLabel(stats(5e6, 1), { tokens: 10e6, costUsd: 4 }),
    'Today: 5.0M tokens · $1.00 (est.) · 50% of 10.0M tokens · 25% of $4 limit');
});

test('dayKey uses the local calendar date', () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
