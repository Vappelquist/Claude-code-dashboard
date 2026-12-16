'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('../paths');

// Backup file name: <timestamp>__<counter>__<base64url(originalPath)>
// base64url may itself contain "__", so ids are parsed by the first two separators only.
const MAX_PER_FILE = 20;
let counter = 0;
const encode = (p) => Buffer.from(p, 'utf8').toString('base64url');
const decode = (s) => Buffer.from(s, 'base64url').toString('utf8');
const ID_RE = /^([\w-]+?)__(\d{5})__([\w-]+)$/;

function ensureDir() {
  const d = paths.backupsDir();
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function parseId(id) {
  const m = ID_RE.exec(id);
  if (!m) return null;
  try { return { stamp: m[1], original: decode(m[3]) }; } catch { return null; }
}

function list() {
  let files = [];
  try { files = fs.readdirSync(paths.backupsDir()); } catch { return []; }
  const out = [];
  for (const id of files) {
    const p = parseId(id);
    if (!p) continue;
    let st;
    try { st = fs.statSync(path.join(paths.backupsDir(), id)); } catch { continue; } // vanished meanwhile
    out.push({ id, original: p.original, time: st.mtimeMs, size: st.size, stamp: p.stamp });
  }
  return out.sort((a, b) => (b.id > a.id ? 1 : -1));
}

function prune(original) {
  const mine = list().filter((b) => b.original === original); // newest first
  for (const b of mine.slice(MAX_PER_FILE)) {
    try { fs.unlinkSync(path.join(paths.backupsDir(), b.id)); } catch { /* ignore */ }
  }
}

function backupFile(target) {
  if (!fs.existsSync(target)) return null;
  const d = ensureDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  counter = (counter + 1) % 100000;
  const original = path.resolve(target);
  const name = `${stamp}__${String(counter).padStart(5, '0')}__${encode(original)}`;
  const dest = path.join(d, name);
  fs.copyFileSync(target, dest);
  prune(original);
  return dest;
}

function safeId(id) {
  if (!parseId(id)) throw new Error('Invalid backup id');
  return path.join(paths.backupsDir(), id);
}

function read(id) { return fs.readFileSync(safeId(id), 'utf8'); }

function restore(id, knownProjects = []) {
  const entry = list().find((b) => b.id === id);
  if (!entry) throw new Error('Backup not found');
  const content = read(id); // read before writing: the write's own backup may prune this one
  // Lazy require to avoid a cycle (config uses backup).
  const config = require('./config');
  return config.writeText(entry.original, content, { json: false, knownProjects });
}

module.exports = { backupFile, list, read, restore, MAX_PER_FILE };
