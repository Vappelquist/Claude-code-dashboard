'use strict';
// $ per million tokens. Cache writes: 1.25x input (5m) / 2x input (1h). Cache read defaults to 0.1x input.
const DEFAULT_PRICES = {
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50 },
  'claude-mythos-5': { input: 10, output: 50 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-opus-4-7': { input: 5, output: 25 },
  'claude-opus-4-6': { input: 5, output: 25 },
  'claude-opus-4-5': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.20 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-sonnet-4-5': { input: 3, output: 15 },
  'claude-haiku-5-5': { input: 0.10, output: 0.50 },
  'claude-haiku-4-5': { input: 1, output: 5 },
};

function normalizeModel(model) {
  return String(model || '').replace(/\[.*?\]/g, '').replace(/-\d{8}$/, '').trim();
}

function resolvePrice(model, overrides = {}) {
  const m = normalizeModel(model);
  const table = { ...DEFAULT_PRICES };
  for (const [k, v] of Object.entries(overrides || {})) table[k] = { ...(table[k] || {}), ...v };
  if (table[m] && table[m].input != null) return table[m];
  let best = null;
  for (const k of Object.keys(table)) if (m.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best && table[best].input != null ? table[best] : null;
}

function costOf(model, usage, overrides) {
  const p = resolvePrice(model, overrides);
  if (!p) return { usd: 0, known: false };
  const u = usage || {};
  const input = u.input_tokens || 0;
  const output = u.output_tokens || 0;
  const read = u.cache_read_input_tokens || 0;
  const write = u.cache_creation_input_tokens || 0;
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;
  const w5m = cc.ephemeral_5m_input_tokens != null || cc.ephemeral_1h_input_tokens != null
    ? (cc.ephemeral_5m_input_tokens || 0) : write;
  const readRate = p.cacheRead != null ? p.cacheRead : p.input * 0.1;
  const usd = (input * p.input + output * p.output + read * readRate
    + w5m * p.input * 1.25 + w1h * p.input * 2) / 1e6;
  return { usd, known: true };
}

module.exports = { DEFAULT_PRICES, costOf, resolvePrice, normalizeModel };
