const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { findClaude, cleanEnv, compareVersions } = require('../main/claudebin');

const W = path.win32;
const HOME = 'C:\\Users\\u';
const LOCAL = `${HOME}\\AppData\\Local`;
const ROAMING = `${HOME}\\AppData\\Roaming`;
const baseEnv = { PATH: 'C:\\Windows\\System32;C:\\tools', USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING };

// A fake file system: a set of files; directories are derived from their paths.
function fakeFs(files) {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return {
    exists: (p) => set.has(p.toLowerCase()),
    readdir: (dir) => {
      const pre = dir.toLowerCase().replace(/\\$/, '') + '\\';
      const names = new Set();
      for (const f of files) if (f.toLowerCase().startsWith(pre)) names.add(f.slice(pre.length).split('\\')[0]);
      if (!names.size) throw new Error('ENOENT');
      return [...names];
    },
  };
}
const find = (files, env = baseEnv) => findClaude({ env, platform: 'win32', pathMod: W, ...fakeFs(files) });

test('finds claude.exe on PATH first, run without a shell', () => {
  const r = find(['C:\\tools\\claude.exe', `${HOME}\\.local\\bin\\claude.exe`]);
  assert.deepEqual(r, { cmd: 'C:\\tools\\claude.exe', args: [], shell: false, source: 'PATH' });
});

test('a .cmd shim on PATH needs a shell', () => {
  const r = find(['C:\\tools\\claude.cmd']);
  assert.equal(r.cmd, 'C:\\tools\\claude.cmd');
  assert.equal(r.shell, true);
});

test('falls back to the native installer location, then npm', () => {
  assert.equal(find([`${HOME}\\.local\\bin\\claude.exe`, `${ROAMING}\\npm\\claude.cmd`]).source, 'native installer');
  const npm = find([`${ROAMING}\\npm\\claude.cmd`]);
  assert.equal(npm.source, 'npm');
  assert.equal(npm.shell, true);
});

test('falls back to the newest copy bundled with the Claude desktop app', () => {
  const base = `${LOCAL}\\Claude-Data\\claude_abc\\claude-code`;
  const r = find([`${base}\\2.1.9\\aaa\\claude.exe`, `${base}\\2.1.341\\bbb\\claude.exe`, `${base}\\2.1.40\\ccc\\claude.exe`]);
  assert.equal(r.cmd, `${base}\\2.1.341\\bbb\\claude.exe`);
  assert.equal(r.source, 'Claude desktop app');
  assert.equal(r.shell, false);
});

test('CCD_CLAUDE overrides everything when the file exists', () => {
  const env = { ...baseEnv, CCD_CLAUDE: 'D:\\my\\claude.exe' };
  assert.equal(find(['D:\\my\\claude.exe', 'C:\\tools\\claude.exe'], env).cmd, 'D:\\my\\claude.exe');
  assert.equal(find(['C:\\tools\\claude.exe'], env).cmd, 'C:\\tools\\claude.exe', 'missing override is ignored');
});

test('returns null when claude is nowhere', () => {
  assert.equal(find([]), null);
});

test('compareVersions orders numerically', () => {
  assert.ok(compareVersions('2.1.341', '2.1.40') > 0);
  assert.ok(compareVersions('2.10.0', '2.9.9') > 0);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

test('cleanEnv drops variables inherited from a Claude Code session', () => {
  const env = { PATH: 'x', HOME: 'h', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_ENTRYPOINT: 'desktop',
    CLAUDE_AGENT_SDK_VERSION: '1', CLAUDE_PID: '9', ANTHROPIC_BASE_URL: 'http://proxy', CLAUDE_CODE_DESKTOP_APP_VERSION: '19',
    CCD_CLAUDE: 'keep', ANTHROPIC_MODEL: 'keep' };
  assert.deepEqual(cleanEnv(env), { PATH: 'x', HOME: 'h', CCD_CLAUDE: 'keep', ANTHROPIC_MODEL: 'keep' });
});

test('cleanEnv keeps a user-set ANTHROPIC_BASE_URL outside the desktop app', () => {
  assert.deepEqual(cleanEnv({ ANTHROPIC_BASE_URL: 'http://mine' }), { ANTHROPIC_BASE_URL: 'http://mine' });
});
