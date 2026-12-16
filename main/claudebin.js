'use strict';
// Locate the Claude Code CLI. The dashboard may be started without `claude` on PATH (for example
// when Claude Code only came with the Claude desktop app), so look in the usual install places too.
const fs = require('fs');
const path = require('path');

const INSTALL_HINT = 'Claude Code CLI not found. Install it (https://docs.claude.com/en/docs/claude-code/setup), '
  + 'or set CCD_CLAUDE to the full path of claude.exe, then try again.';

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Returns { cmd, args, shell, source } or null. Order: CCD_CLAUDE, PATH, native installer
 * (~/.local/bin), npm global, newest copy bundled with the Claude desktop app.
 */
function findClaude({ env = process.env, platform = process.platform, pathMod = path,
  exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const win = platform === 'win32';
  const P = pathMod;
  const make = (cmd, source) => ({ cmd, args: [], shell: win && /\.(cmd|bat)$/i.test(cmd), source });
  const ls = (d) => { try { return readdir(d); } catch { return []; } };

  if (env.CCD_CLAUDE && exists(env.CCD_CLAUDE)) return make(env.CCD_CLAUDE, 'CCD_CLAUDE');

  const names = win ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const dir of String(env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean)) {
    for (const n of names) { const p = P.join(dir, n); if (exists(p)) return make(p, 'PATH'); }
  }

  const home = env.USERPROFILE || env.HOME || '';
  if (home) {
    const native = P.join(home, '.local', 'bin', win ? 'claude.exe' : 'claude');
    if (exists(native)) return make(native, 'native installer');
  }
  if (win && env.APPDATA) {
    const npm = P.join(env.APPDATA, 'npm', 'claude.cmd');
    if (exists(npm)) return make(npm, 'npm');
  }

  // %LOCALAPPDATA%\Claude-Data\claude_<id>\claude-code\<version>\<hash>\claude.exe
  if (win && env.LOCALAPPDATA) {
    const root = P.join(env.LOCALAPPDATA, 'Claude-Data');
    let best = null;
    for (const inst of ls(root).filter((n) => /^claude_/i.test(n))) {
      const cc = P.join(root, inst, 'claude-code');
      for (const ver of ls(cc).filter((v) => /^\d+(\.\d+)*$/.test(v))) {
        for (const hash of ls(P.join(cc, ver))) {
          const exe = P.join(cc, ver, hash, 'claude.exe');
          if (exists(exe) && (!best || compareVersions(ver, best.ver) > 0)) best = { ver, exe };
        }
      }
    }
    if (best) return make(best.exe, 'Claude desktop app');
  }
  return null;
}

// Variables a Claude Code session (or the Claude desktop app) sets for its own child processes.
// A run started from the dashboard is its own session, so these must not leak into it.
const SESSION_VAR = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK_.*|CLAUDE_PID|CLAUDE_PREVIEW_.*)$/;

function cleanEnv(env = process.env) {
  const fromDesktop = !!env.CLAUDE_CODE_DESKTOP_APP_VERSION || !!env.CLAUDE_CODE_ENTRYPOINT;
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (SESSION_VAR.test(k)) continue;
    if (fromDesktop && k === 'ANTHROPIC_BASE_URL') continue;
    out[k] = v;
  }
  return out;
}

module.exports = { findClaude, cleanEnv, compareVersions, INSTALL_HINT };
