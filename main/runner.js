'use strict';
const child_process = require('child_process');
const { findClaude, cleanEnv, INSTALL_HINT } = require('./claudebin');

const SAFE_ARG = /^[\w.:@\-\/\[\]]+$/;

function parseLines(buffer) {
  const parts = buffer.split('\n');
  const rest = parts.pop();
  return { lines: parts.map((l) => l.replace(/\r$/, '')).filter((l) => l.length), rest };
}

function buildArgs({ model, permissionMode, resume } = {}) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  for (const [flag, v] of [['--model', model], ['--permission-mode', permissionMode], ['--resume', resume]]) {
    if (!v) continue;
    // Arguments may pass through a shell on Windows; only allow plain tokens.
    if (!SAFE_ARG.test(v)) throw new Error(`Invalid value for ${flag}: ${v}`);
    args.push(flag, v);
  }
  return args;
}

// cmd.exe metacharacters (and wt's ';' separator) that cannot be safely quoted in a folder path.
const UNSAFE_CWD = /["&|<>^%;!\r\n]/;
function checkCwd(cwd) {
  if (!cwd || UNSAFE_CWD.test(cwd)) throw new Error(`Unsupported characters in folder path for terminal launch: ${cwd}`);
}
const quoteIfSpaced = (p) => (/\s/.test(p) ? `"${p}"` : p);

/** Command line for `cmd.exe /c <this>` (run with windowsVerbatimArguments). */
function terminalFallbackCommand(cwd, resume, claudeCmd = 'claude') {
  checkCwd(cwd);
  if (resume && !SAFE_ARG.test(resume)) throw new Error('Invalid session id');
  if (UNSAFE_CWD.test(claudeCmd)) throw new Error(`Unsupported characters in claude path: ${claudeCmd}`);
  return `start "" /D "${cwd}" cmd /k ${quoteIfSpaced(claudeCmd)}${resume ? ` --resume ${resume}` : ''}`;
}

function killTree(child) {
  if (!child || child.exitCode != null) return;
  if (process.platform === 'win32') {
    try { child_process.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); }
    catch { child.kill(); }
  } else {
    child.kill('SIGTERM');
  }
}

/**
 * claude: { cmd, args, shell } to use. Omit it to look claude up (PATH, install folders, the Claude
 * desktop app's copy) on every call, so installing Claude Code later works without a restart.
 */
function createRunner({ claude = null, spawnFn = child_process.spawn, find = findClaude } = {}) {
  const runs = new Map();
  const resolveClaude = () => claude || find();
  // With shell:true Node concatenates args anyway; pass one string (all args are validated safe tokens).
  const spawnClaude = (c, args, opts) => (c.shell
    ? spawnFn([quoteIfSpaced(c.cmd), ...args].join(' '), { ...opts, shell: true })
    : spawnFn(c.cmd, args, opts));

  function start({ runId, prompt, cwd, model, permissionMode, resume }, onEvent) {
    const c = resolveClaude();
    if (!c) { onEvent({ type: 'error', message: INSTALL_HINT }); return; }
    let args;
    try { args = [...c.args, ...buildArgs({ model, permissionMode, resume })]; }
    catch (e) { onEvent({ type: 'error', message: e.message }); return; }
    let child;
    let done = false;
    const finish = (ev) => { if (done) return; done = true; runs.delete(runId); onEvent(ev); };
    try {
      // A run is its own session: drop variables inherited from a Claude Code session that started the dashboard.
      child = spawnClaude(c, args, { cwd: cwd || undefined, windowsHide: true, env: cleanEnv(process.env) });
    } catch (e) {
      finish({ type: 'error', message: e.message });
      return;
    }
    runs.set(runId, child);
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      const { lines, rest } = parseLines(buf + chunk);
      buf = rest;
      for (const line of lines) {
        try { onEvent({ type: 'event', data: JSON.parse(line) }); }
        catch { onEvent({ type: 'stderr', text: line }); }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text) => onEvent({ type: 'stderr', text }));
    child.on('error', (e) => finish({ type: 'error', message: e.message }));
    child.on('close', (code) => {
      if (buf.trim()) {
        try { onEvent({ type: 'event', data: JSON.parse(buf) }); } catch { onEvent({ type: 'stderr', text: buf }); }
      }
      finish({ type: 'exit', code: code == null ? -1 : code });
    });
    child.stdin.on('error', () => { /* process may exit before reading stdin */ });
    child.stdin.end(String(prompt || ''));
  }

  function stop(runId) { killTree(runs.get(runId)); }
  const isRunning = (runId) => runs.has(runId);

  function version() {
    return new Promise((resolve) => {
      const c = resolveClaude();
      if (!c) { resolve(null); return; }
      let out = '';
      let child;
      try {
        child = spawnClaude(c, [...c.args, '--version'], { windowsHide: true, env: cleanEnv(process.env) });
      } catch { resolve(null); return; }
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code === 0 && out.trim() ? out.trim() : null));
      setTimeout(() => { killTree(child); resolve(null); }, 15000);
    });
  }

  /** Where claude was found, for the UI: { cmd, source } or null. */
  function locate() {
    const c = resolveClaude();
    return c ? { cmd: c.cmd, source: c.source || 'configured' } : null;
  }

  function openTerminal({ cwd, resume } = {}) {
    if (resume && !SAFE_ARG.test(resume)) throw new Error('Invalid session id');
    if (process.platform === 'win32') checkCwd(cwd);
    const c = resolveClaude();
    if (!c) throw new Error(INSTALL_HINT);
    const claudeArgs = [c.cmd, ...c.args, ...(resume ? ['--resume', resume] : [])];
    const env = cleanEnv(process.env);
    if (process.platform !== 'win32') {
      const t = spawnFn('x-terminal-emulator', ['-e', ...claudeArgs], { cwd, detached: true, stdio: 'ignore', env });
      t.on('error', () => {});
      t.unref();
      return;
    }
    const fallback = () => {
      const t = spawnFn('cmd.exe', ['/d', '/s', '/c', `"${terminalFallbackCommand(cwd, resume, c.cmd)}"`],
        { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env });
      t.on('error', () => {});
      t.unref();
    };
    try {
      const t = spawnFn('wt.exe', ['-d', cwd, 'cmd', '/k', ...claudeArgs], { detached: true, stdio: 'ignore', env });
      t.on('error', fallback);
      t.unref();
    } catch { fallback(); }
  }

  return { start, stop, isRunning, version, locate, openTerminal };
}

module.exports = { createRunner, parseLines, buildArgs, terminalFallbackCommand };
