'use strict';
// Projects the user added to the dashboard (projects.json in the app's settings folder).
// Pure list helpers plus a GitHub clone that runs git (or gh) without a shell.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const NAME_RE = /^[A-Za-z0-9_.-]+$/;
const COLORS = ['#d97757', '#6a9bcc', '#788c5d', '#c4a35a', '#9b7bc4', '#c46a8a', '#5aa5a0'];

/** GitHub https/ssh URL or owner/repo shorthand -> { owner, repo, url } (url without .git), else null. */
function parseRepoUrl(input) {
  const s = String(input || '').trim();
  let m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?$/i)
    || s.match(/^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i)
    || s.match(/^([^/\s:]+)\/([^/\s:]+?)(?:\.git)?$/);
  if (!m) return null;
  const [, owner, repo] = m;
  if (!NAME_RE.test(owner) || !NAME_RE.test(repo) || repo === '.' || repo === '..') return null;
  return { owner, repo, url: `https://github.com/${owner}/${repo}` };
}

/** The GitHub origin of a local git checkout, as a normalized https URL, or null. */
function readGitRemote(dir, fsMod = fs) {
  let text;
  try { text = String(fsMod.readFileSync(path.join(dir, '.git', 'config'), 'utf8')); } catch { return null; }
  const sec = text.split(/^\s*\[/m).find((b) => /^remote\s+"origin"\]/.test(b));
  const m = sec && sec.match(/^\s*url\s*=\s*(.+)$/m);
  const r = m && parseRepoUrl(m[1]);
  return r ? r.url : null;
}

const normPath = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

function normalizeProject(p, i = 0) {
  const repo = p.repoUrl ? parseRepoUrl(p.repoUrl) : null;
  const dir = p.path ? path.resolve(String(p.path)).replace(/[\\/]+$/, '') : null;
  const name = String(p.name || '').trim() || (dir ? path.basename(dir) : repo ? repo.repo : 'Project');
  return {
    id: String(p.id || crypto.randomUUID()),
    name: name.slice(0, 80),
    path: dir,
    repoUrl: repo ? repo.url : null,
    description: String(p.description || '').slice(0, 300),
    color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : COLORS[i % COLORS.length],
    notes: String(p.notes || ''),
    startCommand: String(p.startCommand || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 500),
    links: (Array.isArray(p.links) ? p.links : [])
      .filter((l) => l && /^https?:\/\//i.test(String(l.url || '').trim()))
      .map((l) => ({ label: String(l.label || '').trim().slice(0, 60), url: String(l.url).trim() })),
    addedAt: Number(p.addedAt) || Date.now(),
  };
}

function addProject(list, p) {
  if (!p || (!p.path && !p.repoUrl)) throw new Error('A project needs a folder or a GitHub repo.');
  if (p.repoUrl && !parseRepoUrl(p.repoUrl)) throw new Error(`Not a GitHub repo: ${p.repoUrl}`);
  const project = normalizeProject(p, list.length);
  for (const q of list) {
    if (project.path && q.path && normPath(q.path) === normPath(project.path)) throw new Error(`${q.name} already uses that folder.`);
    if (!project.path && !q.path && project.repoUrl && q.repoUrl && q.repoUrl.toLowerCase() === project.repoUrl.toLowerCase()) {
      throw new Error(`${q.name} is already linked to that repo.`);
    }
  }
  return { list: [...list, project], project };
}

function updateProject(list, id, patch) {
  return list.map((q, i) => {
    if (q.id !== id) return q;
    const { id: _i, addedAt: _a, ...rest } = patch || {};
    return normalizeProject({ ...q, ...rest, id: q.id, addedAt: q.addedAt }, i);
  });
}

const removeProject = (list, id) => list.filter((q) => q.id !== id);

function cloneTarget(parent, url) {
  const r = parseRepoUrl(url);
  if (!r) throw new Error(`Not a GitHub repo: ${url}`);
  return path.join(parent, r.repo);
}

function isEmptyDir(p) { try { return fs.readdirSync(p).length === 0; } catch { return true; } }

const GIT_CANDIDATES = ['git', 'C:\\Program Files\\Git\\cmd\\git.exe'];
const GH_CANDIDATES = ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe'];

function execP(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 10 * 60e3, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); reject(err); } else resolve(String(stdout || ''));
    });
  });
}

/** Run git clone; if git isn't installed, fall back to gh repo clone. */
async function defaultRun(cmd, args) {
  for (const c of GIT_CANDIDATES) {
    try { return await execP(c, args); } catch (e) { if (e.code !== 'ENOENT') throw cloneError(e); }
  }
  const [, url, target] = args;
  for (const c of GH_CANDIDATES) {
    try { return await execP(c, ['repo', 'clone', url, target]); } catch (e) { if (e.code !== 'ENOENT') throw cloneError(e); }
  }
  throw new Error('Neither git nor the GitHub CLI (gh) is installed, so the repo cannot be cloned. Install Git from https://git-scm.com, or link the repo instead.');
}

function cloneError(e) {
  const msg = (e.stderr || e.message || '').trim().split('\n').filter(Boolean).slice(-3).join(' ');
  return new Error(`Clone failed: ${msg || 'unknown error'}`);
}

/** Clone a GitHub repo into parent/<repo>. Resolves to the new folder. */
async function clone({ url, parent, run = defaultRun, exists = fs.existsSync, isEmpty = isEmptyDir }) {
  const r = parseRepoUrl(url);
  if (!r) throw new Error(`Not a GitHub repo: ${url}`);
  if (!parent) throw new Error('Choose a folder to clone into.');
  const target = path.join(parent, r.repo);
  if (exists(target) && !isEmpty(target)) {
    throw new Error(`${target} already exists. Use "Link a copy I already have" to add that folder instead.`);
  }
  await run('git', ['clone', `${r.url}.git`, target]);
  return target;
}

module.exports = { parseRepoUrl, readGitRemote, normalizeProject, addProject, updateProject, removeProject, cloneTarget, clone, COLORS };
