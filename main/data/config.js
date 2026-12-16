'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('../paths');
const guard = require('./guard');
const backup = require('./backup');

function readText(target) {
  try { return fs.readFileSync(target, 'utf8'); } catch { return null; }
}

function readJson(target) {
  const raw = readText(target);
  if (raw == null) return { exists: false, raw: '', data: null, error: null };
  if (!raw.replace(/^﻿/, '').trim()) return { exists: true, raw, data: {}, error: null };
  try { return { exists: true, raw, data: JSON.parse(raw.replace(/^﻿/, '')), error: null }; }
  catch (e) { return { exists: true, raw, data: null, error: e.message }; }
}

function writeText(target, text, { json = false, knownProjects = [], expected } = {}) {
  guard.assertWritable(target, knownProjects);
  if (json) JSON.parse(text); // throws on invalid JSON before anything is touched
  // Optimistic concurrency: refuse if the file changed since the caller read it ('' = must not exist / empty).
  if (expected !== undefined && expected !== null) {
    const now = readText(target);
    if ((now == null ? '' : now) !== expected) {
      throw new Error(`${target} changed on disk since it was loaded (Claude Code may have updated it). Reload and try again.`);
    }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const backupPath = backup.backupFile(target);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return { backupPath };
}

/** Read-modify-write a JSON file. mutate(data) returns the new object. */
function updateJson(target, mutate, opts) {
  const r = readJson(target);
  if (r.error) throw new Error(`Cannot update ${target}: existing file is not valid JSON (${r.error})`);
  const next = mutate(r.data ? JSON.parse(JSON.stringify(r.data)) : {});
  const text = JSON.stringify(next, null, 2) + '\n';
  return { text, ...writeText(target, text, { ...opts, json: true }) };
}

function diffLines(a, b) {
  const A = String(a ?? '').split(/\r?\n/), B = String(b ?? '').split(/\r?\n/);
  const n = A.length, m = B.length;
  // For very large files fall back to a simple prefix/suffix diff to bound memory.
  if (n * m > 4e6) {
    let s = 0; while (s < n && s < m && A[s] === B[s]) s++;
    let e = 0; while (e < n - s && e < m - s && A[n - 1 - e] === B[m - 1 - e]) e++;
    return [
      ...A.slice(0, s).map((line) => ({ op: '=', line })),
      ...A.slice(s, n - e).map((line) => ({ op: '-', line })),
      ...B.slice(s, m - e).map((line) => ({ op: '+', line })),
      ...A.slice(n - e).map((line) => ({ op: '=', line })),
    ];
  }
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ op: '=', line: A[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: '-', line: A[i++] });
    else out.push({ op: '+', line: B[j++] });
  }
  while (i < n) out.push({ op: '-', line: A[i++] });
  while (j < m) out.push({ op: '+', line: B[j++] });
  return out;
}

function locations(knownProjects = []) {
  const ex = (p) => fs.existsSync(p);
  const loc = (scope, kind, p, project = null) => ({ scope, kind, path: p, project, exists: ex(p) });
  const out = [
    loc('user', 'settings', path.join(paths.claudeDir(), 'settings.json')),
    loc('user', 'claudemd', path.join(paths.claudeDir(), 'CLAUDE.md')),
    loc('user', 'claudejson', paths.claudeJson()),
  ];
  for (const p of knownProjects) {
    out.push(loc('project', 'settings', path.join(p, '.claude', 'settings.json'), p));
    out.push(loc('local', 'settings', path.join(p, '.claude', 'settings.local.json'), p));
    out.push(loc('project', 'mcp', path.join(p, '.mcp.json'), p));
    out.push(loc('project', 'claudemd', path.join(p, 'CLAUDE.md'), p));
    out.push(loc('local', 'claudemd', path.join(p, 'CLAUDE.local.md'), p));
  }
  return out;
}

module.exports = { readText, readJson, writeText, updateJson, diffLines, locations };
