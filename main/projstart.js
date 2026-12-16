'use strict';
// Start a project with its saved start command, in its own terminal window.
// The command is written to a small .cmd script so it runs exactly as typed (&&, |, quotes)
// without being re-quoted through wt.exe or cmd.exe arguments.
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');

const UNSAFE_PATH = /["&|<>^%;!\r\n]/;

/** Likely start commands for a folder, most likely first. */
function suggestStartCommands(dir, fsMod = fs) {
  const has = (f) => { try { return fsMod.existsSync(path.join(dir, f)); } catch { return false; } };
  const out = [];
  if (has('package.json')) {
    let scripts = {};
    try { scripts = JSON.parse(String(fsMod.readFileSync(path.join(dir, 'package.json'), 'utf8'))).scripts || {}; } catch { scripts = {}; }
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : (has('bun.lockb') || has('bun.lock')) ? 'bun' : 'npm';
    for (const s of ['dev', 'start', 'serve', 'preview']) {
      if (!scripts[s]) continue;
      if (s === 'start' && pm !== 'bun') out.push(`${pm} start`);
      else out.push(pm === 'yarn' ? `yarn ${s}` : `${pm} run ${s}`);
    }
  }
  if (['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].some(has)) out.push('docker compose up');
  if (has('manage.py')) out.push('python manage.py runserver');
  else for (const f of ['main.py', 'app.py']) if (has(f)) { out.push(`python ${f}`); break; }
  if (has('Cargo.toml')) out.push('cargo run');
  if (has('go.mod')) out.push('go run .');
  return out;
}

function checkCommand(cmd) {
  const c = String(cmd || '').trim();
  if (!c) throw new Error('This project has no start command yet. Add one with Edit.');
  if (/[\r\n]/.test(c)) throw new Error('The start command must be one line. Join steps with &&.');
  if (c.length > 500) throw new Error('The start command is too long.');
  return c;
}

const safeTitle = (t) => String(t || 'Project').replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Project';

/** Contents of the .cmd script that runs the command in the project folder. */
function startScript({ cwd, command, title }) {
  if (!cwd || UNSAFE_PATH.test(cwd)) throw new Error(`Unsupported characters in folder path: ${cwd}`);
  return ['@echo off', 'chcp 65001 >nul', `title ${safeTitle(title)}`, `cd /d "${cwd}"`, checkCommand(command)].join('\r\n') + '\r\n';
}

/** Open a terminal window in cwd that runs the script and stays open afterwards. */
function launch({ cwd, scriptPath, title, spawnFn = child_process.spawn, env = process.env, platform = process.platform }) {
  if (!cwd || UNSAFE_PATH.test(cwd)) throw new Error(`Unsupported characters in folder path: ${cwd}`);
  if (!scriptPath || UNSAFE_PATH.test(scriptPath)) throw new Error(`Unsupported characters in script path: ${scriptPath}`);
  const t = safeTitle(title);
  if (platform !== 'win32') {
    const p = spawnFn('x-terminal-emulator', ['-T', t, '-e', 'sh', '-c', `sh "${scriptPath}"; exec "\${SHELL:-sh}"`], { cwd, detached: true, stdio: 'ignore', env });
    p.on('error', () => {});
    p.unref();
    return;
  }
  const fallback = () => {
    const p = spawnFn('cmd.exe', ['/d', '/s', '/c', `"start "${t}" /D "${cwd}" cmd /k "${scriptPath}""`],
      { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env });
    p.on('error', () => {});
    p.unref();
  };
  try {
    const p = spawnFn('wt.exe', ['--title', t, '-d', cwd, 'cmd', '/k', scriptPath], { detached: true, stdio: 'ignore', env });
    p.on('error', fallback);
    p.unref();
  } catch { fallback(); }
}

/** Shell script for non-Windows systems. */
function startShellScript({ cwd, command }) {
  return `cd '${String(cwd).replace(/'/g, "'\\''")}' || exit 1\n${checkCommand(command)}\n`;
}

module.exports = { suggestStartCommands, checkCommand, startScript, startShellScript, launch, safeTitle };
