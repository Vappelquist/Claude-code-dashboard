'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const P = require('../main/data/projects');

test('parseRepoUrl accepts the common GitHub forms', () => {
  const want = 'https://github.com/o/r';
  for (const s of ['https://github.com/o/r', 'https://github.com/o/r.git/', 'git@github.com:o/r.git', 'o/r', ' github.com/o/r ']) {
    const r = P.parseRepoUrl(s);
    assert.ok(r, s);
    assert.strictEqual(r.url, want, s);
    assert.strictEqual(r.repo, 'r');
  }
  assert.strictEqual(P.parseRepoUrl('https://gitlab.com/o/r'), null);
  assert.strictEqual(P.parseRepoUrl('hello world'), null);
  assert.strictEqual(P.parseRepoUrl('o/r; rm -rf'), null);
});

test('readGitRemote finds the origin url', () => {
  const cfg = '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:me/thing.git\n\tfetch = +refs/heads/*\n';
  const fsMod = { readFileSync: (p) => { if (p.endsWith(path.join('.git', 'config'))) return cfg; throw new Error('nope'); } };
  assert.strictEqual(P.readGitRemote('C:\\x', fsMod), 'https://github.com/me/thing');
  assert.strictEqual(P.readGitRemote('C:\\x', { readFileSync: () => { throw new Error('x'); } }), null);
});

test('addProject rejects duplicates and fills defaults', () => {
  let { list, project } = P.addProject([], { path: 'C:\\Code\\App' });
  assert.strictEqual(project.name, 'App');
  assert.ok(project.id);
  assert.deepStrictEqual(project.links, []);
  assert.throws(() => P.addProject(list, { path: 'c:\\code\\app\\' }), /already/);
  ({ list } = P.addProject(list, { repoUrl: 'o/r' }));
  assert.strictEqual(list[1].repoUrl, 'https://github.com/o/r');
  assert.strictEqual(list[1].name, 'r');
  assert.throws(() => P.addProject(list, { repoUrl: 'https://github.com/o/r.git' }), /already/);
  assert.throws(() => P.addProject(list, {}), /folder or a GitHub/);
});

test('updateProject keeps id and path, removeProject drops it', () => {
  const { list, project } = P.addProject([], { path: 'C:\\A' });
  const l2 = P.updateProject(list, project.id, { id: 'x', name: 'New', notes: 'hi', links: [{ label: 'Docs', url: 'https://x.dev' }, { url: '' }] });
  assert.strictEqual(l2[0].id, project.id);
  assert.strictEqual(l2[0].name, 'New');
  assert.strictEqual(l2[0].links.length, 1);
  assert.strictEqual(P.removeProject(l2, project.id).length, 0);
});

test('clone refuses a non-empty target without running git', async () => {
  let ran = false;
  await assert.rejects(P.clone({ url: 'o/r', parent: 'C:\\P', run: async () => { ran = true; }, exists: () => true, isEmpty: () => false }), /already exists/);
  assert.strictEqual(ran, false);
});

test('clone runs git clone into parent/repo', async () => {
  const calls = [];
  const out = await P.clone({ url: 'git@github.com:o/r.git', parent: 'C:\\P', run: async (cmd, args) => { calls.push([cmd, args]); }, exists: () => false, isEmpty: () => true });
  assert.strictEqual(out, path.join('C:\\P', 'r'));
  assert.deepStrictEqual(calls, [['git', ['clone', 'https://github.com/o/r.git', path.join('C:\\P', 'r')]]]);
});

test('clone rejects a bad url', async () => {
  await assert.rejects(P.clone({ url: 'nope', parent: 'C:\\P', run: async () => {}, exists: () => false, isEmpty: () => true }), /GitHub/);
});

test('startCommand is kept on one line', () => {
  const { list, project } = P.addProject([], { path: 'C:\\A', startCommand: '  npm run dev  ' });
  assert.strictEqual(project.startCommand, 'npm run dev');
  assert.strictEqual(P.updateProject(list, project.id, { startCommand: 'a\r\nb' })[0].startCommand, 'a b');
});
