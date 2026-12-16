'use strict';
// Daily usage alerts: a warning at 80% and an alert at 100% of a token or cost limit, each sent once per day.

const LEVELS = [{ level: 'warning', ratio: 0.8 }, { level: 'reached', ratio: 1 }];
const METRICS = ['tokens', 'costUsd'];

const fmtTokens = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n));
const fmtUsd = (n) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));

function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function normalizeLimits(raw) {
  const out = {};
  for (const m of METRICS) {
    const v = raw && raw[m] != null && raw[m] !== '' ? Number(raw[m]) : NaN;
    out[m] = Number.isFinite(v) && v > 0 ? v : null;
  }
  return out;
}

const usedOf = (stats, metric) => (metric === 'tokens' ? (stats.tokens && stats.tokens.total) || 0 : stats.costUsd || 0);

/**
 * Compare today's stats with the limits. Returns the alerts to send now and the state to save.
 * state = { day, fired: [key] }; a key includes the limit, so raising a limit re-arms its alerts.
 */
function checkAlerts({ stats, limits, state, day }) {
  const lim = normalizeLimits(limits);
  const fired = new Set(state && state.day === day ? state.fired || [] : []);
  const alerts = [];
  for (const metric of METRICS) {
    const limit = lim[metric];
    if (limit == null) continue;
    const used = usedOf(stats, metric);
    // Only the highest level crossed is sent; lower ones are marked as fired too.
    let top = null;
    for (const { level, ratio } of LEVELS) {
      const key = `${metric}:${level}:${limit}`;
      if (used >= limit * ratio && !fired.has(key)) top = { metric, level, used, limit };
      if (used >= limit * ratio) fired.add(key);
    }
    if (top) alerts.push(top);
  }
  return { alerts, state: { day, fired: [...fired] } };
}

function alertMessage({ metric, level, used, limit }) {
  const pct = Math.round((used / limit) * 100);
  const what = metric === 'tokens' ? `${fmtTokens(used)} of ${fmtTokens(limit)} tokens` : `${fmtUsd(+used.toFixed(2))} of ${fmtUsd(limit)} (est.)`;
  return {
    title: level === 'reached' ? `Daily ${metric === 'tokens' ? 'token' : 'cost'} limit reached` : `${pct}% of daily ${metric === 'tokens' ? 'token' : 'cost'} limit`,
    body: `Today: ${what}`,
  };
}

function trayLabel(stats, limits) {
  const lim = normalizeLimits(limits);
  const parts = [`Today: ${fmtTokens(usedOf(stats, 'tokens'))} tokens · $${usedOf(stats, 'costUsd').toFixed(2)} (est.)`];
  if (lim.tokens) parts.push(`${Math.round((usedOf(stats, 'tokens') / lim.tokens) * 100)}% of ${fmtTokens(lim.tokens)} tokens`);
  if (lim.costUsd) parts.push(`${Math.round((usedOf(stats, 'costUsd') / lim.costUsd) * 100)}% of ${fmtUsd(lim.costUsd)} limit`);
  return parts.join(' · ');
}

module.exports = { normalizeLimits, checkAlerts, alertMessage, trayLabel, dayKey, fmtTokens };
