const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'lib', 'projmatch.js')).href);

test('sessionsFor includes subfolders but not look-alike siblings', async () => {
  const M = await load();
  const sessions = [{ cwd: 'C:\\a\\proj' }, { cwd: 'c:/a/proj/sub' }, { cwd: 'C:\\a\\proj2' }, { cwd: null }];
  const got = M.sessionsFor({ path: 'C:\\a\\Proj\\' }, sessions);
  assert.deepEqual(got.map((s) => s.cwd), ['C:\\a\\proj', 'c:/a/proj/sub']);
  assert.deepEqual(M.sessionsFor({ repoUrl: 'https://github.com/o/r' }, sessions), []);
});

test('totals adds cost, active time and per-day tokens', async () => {
  const M = await load();
  const t = M.totals([
    { costUsd: 1, activeMs: 1000, end: 5, daily: { '2026-01-01': { tokens: 10, costUsd: 1 } } },
    { costUsd: 2, activeMs: 500, end: 9, daily: { '2026-01-01': { tokens: 5, costUsd: 2 } } },
  ]);
  assert.equal(t.costUsd, 3);
  assert.equal(t.activeMs, 1500);
  assert.equal(t.last, 9);
  assert.equal(t.tokens, 15);
  assert.deepEqual(t.days['2026-01-01'], { tokens: 15, costUsd: 3 });
});

test('sessionsFor matches Git Bash paths and the Claude Code project folder', async () => {
  const M = await load();
  const sessions = [
    { cwd: '/c/a/proj/x' },
    { cwd: 'C:\\scratch\\elsewhere', projectKey: 'C--a-proj' },
    { cwd: 'C:\\scratch\\other', projectKey: 'C--a-proj2' },
  ];
  assert.equal(M.claudeProjectKey('C:\\Users\\me\\My code'), 'c--users-me-my-code');
  assert.deepEqual(M.sessionsFor({ path: 'C:\\a\\proj' }, sessions).map((s) => s.cwd), ['/c/a/proj/x', 'C:\\scratch\\elsewhere']);
});
