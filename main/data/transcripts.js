'use strict';
const fs = require('fs');
const path = require('path');
const { costOf } = require('./pricing');

const dayKey = (ts) => {
  const d = new Date(ts);
  if (isNaN(d)) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function readJsonl(filePath) {
  let text;
  try { text = fs.readFileSync(filePath, 'utf8'); } catch { return { items: [], skipped: 0 }; }
  const parts = text.split('\n');
  // A file being written may end in a partial line; it is not an error.
  if (!text.endsWith('\n')) parts.pop();
  const items = [];
  let skipped = 0;
  for (const line of parts) {
    if (!line.trim()) continue;
    try { items.push(JSON.parse(line)); } catch { skipped++; }
  }
  return { items, skipped };
}

function promptText(entry) {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) return null;
  const c = entry.message && entry.message.content;
  let text = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    const t = c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
    if (t) text = t;
  }
  if (!text) return null;
  if (/^\s*<(local-command-stdout|local-command-caveat|system-reminder)/.test(text)) return null;
  return text;
}

function bucket(s, ts) {
  const dk = dayKey(ts) || 'unknown';
  return s.daily[dk] || (s.daily[dk] = {
    tokens: 0, costUsd: 0, prompts: 0, byModel: {}, costByModel: {},
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
  });
}

function emptySession(id, projectKey) {
  return {
    id, projectKey, cwd: null, gitBranch: null, version: null, title: '', start: null, end: null,
    userMsgs: 0, assistantMsgs: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0, activeMs: 0, unknownModel: false, models: {}, tools: {}, toolErrors: 0,
    bashCommands: [], editedFiles: [], skippedLines: 0, daily: {}, entries: [],
    toolErrorsByName: {}, costByModel: {},
  };
}

function addEntries(s, items, overrides, seen, sidechainFile) {
  for (const e of items) {
    if (sidechainFile && e && typeof e === 'object') e.isSidechain = true;
    s.entries.push(e);
    const ts = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (!isNaN(ts)) {
      if (s.start == null || ts < s.start) s.start = ts;
      if (s.end == null || ts > s.end) s.end = ts;
    }
    if (!sidechainFile) {
      if (e.cwd && !s.cwd) s.cwd = e.cwd;
      if (e.gitBranch && !s.gitBranch) s.gitBranch = e.gitBranch;
      if (e.version) s.version = e.version;
    }
    const p = !e.isSidechain ? promptText(e) : null;
    if (p) {
      s.userMsgs++;
      bucket(s, ts).prompts++;
      if (!s.title) s.title = p.replace(/\s+/g, ' ').trim().slice(0, 80);
    }
    const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
    if (e.type === 'user') {
      for (const b of content) if (b && b.type === 'tool_result' && b.is_error) {
        s.toolErrors++;
        const n = seen.toolNames.get(b.tool_use_id) || 'unknown';
        s.toolErrorsByName[n] = (s.toolErrorsByName[n] || 0) + 1;
      }
    }
    if (e.type !== 'assistant' || !e.message) continue;
    const msg = e.message;
    const key = msg.id || e.uuid;
    for (const b of content) {
      if (!b || b.type !== 'tool_use') continue;
      if (seen.tools.has(b.id)) continue;
      seen.tools.add(b.id);
      seen.toolNames.set(b.id, b.name);
      s.tools[b.name] = (s.tools[b.name] || 0) + 1;
      const inp = b.input || {};
      if (b.name === 'Bash' && inp.command) s.bashCommands.push(String(inp.command));
      if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(b.name) && (inp.file_path || inp.notebook_path)) {
        s.editedFiles.push(String(inp.file_path || inp.notebook_path));
      }
    }
    if (seen.msgs.has(key)) continue;
    seen.msgs.add(key);
    if (msg.model === '<synthetic>') continue;
    s.assistantMsgs++;
    if (msg.model) s.models[msg.model] = (s.models[msg.model] || 0) + 1;
    const u = msg.usage;
    if (!u) continue;
    const t = {
      input: u.input_tokens || 0, output: u.output_tokens || 0,
      cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0,
    };
    for (const k of Object.keys(t)) s.tokens[k] += t[k];
    const c = costOf(msg.model, u, overrides);
    if (!c.known) s.unknownModel = true;
    s.costUsd += c.usd;
    const mk = msg.model || 'unknown';
    s.costByModel[mk] = (s.costByModel[mk] || 0) + c.usd;
    const d = bucket(s, ts);
    const total = t.input + t.output + t.cacheRead + t.cacheWrite;
    for (const k of Object.keys(t)) d[k] += t[k];
    d.tokens += total;
    d.costUsd += c.usd;
    d.byModel[mk] = (d.byModel[mk] || 0) + total;
    d.costByModel[mk] = (d.costByModel[mk] || 0) + c.usd;
  }
}

function subagentFiles(sessionFile) {
  const dir = path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
  } catch { return []; }
}

function parseSessionFile(filePath, overrides) {
  const id = path.basename(filePath, '.jsonl');
  const s = emptySession(id, path.basename(path.dirname(filePath)));
  const seen = { msgs: new Set(), tools: new Set(), toolNames: new Map() };
  const main = readJsonl(filePath);
  s.skippedLines += main.skipped;
  addEntries(s, main.items, overrides, seen, false);
  for (const f of subagentFiles(filePath)) {
    const sub = readJsonl(f);
    s.skippedLines += sub.skipped;
    addEntries(s, sub.items, overrides, seen, true);
  }
  s.activeMs = activeTime(s.entries);
  return s;
}

const ACTIVE_GAP_MS = 5 * 60e3;
/** Time actually spent working: the sum of gaps of at most 5 minutes between timestamped entries. */
function activeTime(entries) {
  const ts = entries.map((e) => (e && e.timestamp ? Date.parse(e.timestamp) : NaN)).filter((x) => !isNaN(x)).sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < ts.length; i++) { const gap = ts[i] - ts[i - 1]; if (gap <= ACTIVE_GAP_MS) ms += gap; }
  return ms;
}

const summary = (s) => { const { entries, ...rest } = s; return rest; };

function fileSig(f) {
  try {
    const st = fs.statSync(f);
    let sig = `${st.mtimeMs}:${st.size}`;
    for (const sf of subagentFiles(f)) {
      const s2 = fs.statSync(sf);
      sig += `|${s2.mtimeMs}:${s2.size}`;
    }
    return sig;
  } catch { return null; }
}

function listSessionFiles(projectsDir) {
  let dirs = [];
  try { dirs = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  const out = [];
  for (const d of dirs) {
    const pd = path.join(projectsDir, d.name);
    let files = [];
    try { files = fs.readdirSync(pd).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) out.push(path.join(pd, f));
  }
  return out;
}

function topN(counts, n, keyName) {
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, count]) => ({ [keyName]: k, count }));
}

function computeStats(sessions, { from, to } = {}) {
  const inRange = sessions.filter((s) => {
    if (s.start == null) return from == null && to == null;
    if (from != null && s.end < from) return false;
    if (to != null && s.start > to) return false;
    return true;
  });
  const st = {
    sessions: inRange.length, prompts: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, costUsd: 0,
    byDay: [], byModel: {}, byTool: {}, topBash: [], topFiles: [], mcpTools: {},
    cacheHitRate: 0, streakDays: 0, byProject: [],
  };
  const days = {}, bash = {}, files = {}, projects = {};
  const fromKey = from != null ? dayKey(from) : null;
  const toKey = to != null ? dayKey(to) : null;
  const modelOf = (m) => st.byModel[m] || (st.byModel[m] = { messages: 0, tokens: 0, costUsd: 0 });
  for (const s of inRange) {
    // Token, cost and prompt totals come from the per-day buckets inside the range, so a long or
    // resumed session only contributes the activity that actually happened in the range.
    let sTokens = 0, sCost = 0;
    const pk = s.projectKey;
    const P = projects[pk] || (projects[pk] = { projectKey: pk, cwd: s.cwd, sessions: 0, tokens: 0, costUsd: 0, last: 0, days: {} });
    for (const [dk, d] of Object.entries(s.daily)) {
      if ((fromKey && dk < fromKey) || (toKey && dk > toKey)) continue;
      const PD = P.days[dk] || (P.days[dk] = { tokens: 0, costUsd: 0 });
      PD.tokens += d.tokens; PD.costUsd += d.costUsd;
      st.prompts += d.prompts || 0;
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) st.tokens[k] += d[k] || 0;
      st.costUsd += d.costUsd;
      sTokens += d.tokens; sCost += d.costUsd;
      const D = days[dk] || (days[dk] = { date: dk, tokens: 0, costUsd: 0, byModel: {}, sessions: 0 });
      D.tokens += d.tokens; D.costUsd += d.costUsd; D.sessions++;
      for (const [m, v] of Object.entries(d.byModel)) {
        D.byModel[m] = (D.byModel[m] || 0) + v;
        modelOf(m).tokens += v;
      }
      for (const [m, c] of Object.entries(d.costByModel || {})) modelOf(m).costUsd += c;
    }
    for (const [m, c] of Object.entries(s.models)) modelOf(m).messages += c;
    for (const [name, c] of Object.entries(s.tools)) {
      const T = st.byTool[name] || (st.byTool[name] = { count: 0, errors: 0 });
      T.count += c;
      if (name.startsWith('mcp__')) st.mcpTools[name] = (st.mcpTools[name] || 0) + c;
    }
    for (const [name, e] of Object.entries(s.toolErrorsByName)) {
      const T = st.byTool[name] || (st.byTool[name] = { count: 0, errors: 0 });
      T.errors += e;
    }
    for (const c of s.bashCommands) { const k = c.split('\n')[0].slice(0, 200); bash[k] = (bash[k] || 0) + 1; }
    for (const f of s.editedFiles) files[f] = (files[f] || 0) + 1;
    P.sessions++;
    P.tokens += sTokens;
    P.costUsd += sCost;
    if (s.cwd && !P.cwd) P.cwd = s.cwd;
    if (s.end && s.end > P.last) P.last = s.end;
  }
  const t = st.tokens;
  t.total = t.input + t.output + t.cacheRead + t.cacheWrite;
  const denom = t.cacheRead + t.cacheWrite + t.input;
  st.cacheHitRate = denom ? t.cacheRead / denom : 0;
  st.byDay = Object.values(days).sort((a, b) => a.date.localeCompare(b.date));
  st.topBash = topN(bash, 20, 'cmd');
  st.topFiles = topN(files, 20, 'path');
  st.byProject = Object.values(projects).sort((a, b) => b.last - a.last);
  // Streak: consecutive active days ending today or yesterday.
  const active = new Set(Object.keys(days));
  let cur = new Date();
  if (!active.has(dayKey(cur))) cur.setDate(cur.getDate() - 1);
  while (active.has(dayKey(cur))) { st.streakDays++; cur.setDate(cur.getDate() - 1); }
  return st;
}

function createIndex(projectsDir, getOverrides = () => ({})) {
  const cache = new Map(); // file -> { sig, session }
  let parses = 0;
  let order = [];
  async function refresh() {
    const files = listSessionFiles(projectsDir);
    const live = new Set(files);
    for (const k of [...cache.keys()]) if (!live.has(k)) cache.delete(k);
    for (const f of files) {
      const sig = fileSig(f);
      const c = cache.get(f);
      if (c && c.sig === sig) continue;
      const s = parseSessionFile(f, getOverrides());
      parses++;
      cache.set(f, { sig, session: s });
      // Yield so a large first scan doesn't block the main process event loop for too long.
      if (parses % 25 === 0) await new Promise((r) => setImmediate(r));
    }
    order = [...cache.values()].map((c) => c.session).sort((a, b) => (b.end || 0) - (a.end || 0));
    return order.map(summary);
  }
  function getSession(id) {
    const s = order.find((x) => x.id === id);
    return s || null;
  }
  function invalidate() { cache.clear(); }
  return {
    refresh, getSession, invalidate,
    list: () => order.map(summary),
    stats: (range) => computeStats(order, range),
    parseCount: () => parses,
    knownProjects: () => [...new Set(order.map((s) => s.cwd).filter(Boolean))],
  };
}

module.exports = { parseSessionFile, createIndex, computeStats, readJsonl, promptText, dayKey };
