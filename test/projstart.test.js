'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const S = require('../main/projstart');

const fakeFs = (files) => ({
  existsSync: (p) => Object.prototype.hasOwnProperty.call(files, path.basename(p)),
  readFileSync: (p) => { const k = path.basename(p); if (!(k in files)) throw new Error('ENOENT'); return files[k]; },
});

test('suggests package.json scripts with the right package manager', () => {
  const pkg = JSON.stringify({ scripts: { test: 'x', start: 'node .', dev: 'vite', build: 'vite build' } });
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'package.json': pkg })), ['npm run dev', 'npm start']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'package.json': pkg, 'pnpm-lock.yaml': '' })), ['pnpm run dev', 'pnpm start']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'package.json': pkg, 'yarn.lock': '' })), ['yarn dev', 'yarn start']);
});

test('suggests docker compose, python, cargo and go', () => {
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'compose.yaml': '' })), ['docker compose up']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'manage.py': '' })), ['python manage.py runserver']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'main.py': '' })), ['python main.py']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'Cargo.toml': '' })), ['cargo run']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'go.mod': '' })), ['go run .']);
  assert.deepEqual(S.suggestStartCommands('C:\\p', fakeFs({ 'package.json': '{oops' })), []);
});

test('checkCommand rejects empty and multi-line commands', () => {
  assert.equal(S.checkCommand('  npm run dev  '), 'npm run dev');
  assert.throws(() => S.checkCommand(''), /start command/);
  assert.throws(() => S.checkCommand('npm i\r\nnpm start'), /one line/);
});

test('startScript runs the command in the project folder', () => {
  const s = S.startScript({ cwd: 'C:\\My App', command: 'npm install && npm run dev', title: 'My "App" & co' });
  assert.match(s, /^@echo off\r\n/);
  assert.match(s, /\r\ncd \/d "C:\\My App"\r\n/);
  assert.match(s, /\r\ntitle My App co\r\n/);
  assert.match(s, /\r\nnpm install && npm run dev\r\n$/);
});

test('launch opens Windows Terminal with the script, falling back to cmd start', () => {
  const calls = [];
  const okSpawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
  S.launch({ cwd: 'C:\\My App', scriptPath: 'C:\\data\\start\\a.cmd', title: 'My App', spawnFn: okSpawn, env: {} });
  assert.equal(calls[0].cmd, 'wt.exe');
  assert.deepEqual(calls[0].args, ['--title', 'My App', '-d', 'C:\\My App', 'cmd', '/k', 'C:\\data\\start\\a.cmd']);

  const calls2 = [];
  const failing = (cmd, args, opts) => {
    calls2.push({ cmd, args, opts });
    return { on(ev, fn) { if (cmd === 'wt.exe' && ev === 'error') fn(new Error('ENOENT')); }, unref() {} };
  };
  S.launch({ cwd: 'C:\\My App', scriptPath: 'C:\\data\\start\\a.cmd', title: 'My App', spawnFn: failing, env: {} });
  assert.equal(calls2[1].cmd, 'cmd.exe');
  assert.equal(calls2[1].args[3], '"start "My App" /D "C:\\My App" cmd /k "C:\\data\\start\\a.cmd""');
  assert.throws(() => S.launch({ cwd: 'C:\\a;b', scriptPath: 'x', title: 't', spawnFn: okSpawn, env: {} }), /Unsupported/);
});
