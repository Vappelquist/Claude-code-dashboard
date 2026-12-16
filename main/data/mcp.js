'use strict';
const path = require('path');
const paths = require('../paths');
const config = require('./config');
const guard = require('./guard');

function list(knownProjects = []) {
  const out = [];
  const cj = config.readJson(paths.claudeJson());
  const d = cj.data || {};
  for (const [name, c] of Object.entries(d.mcpServers || {})) out.push({ name, scope: 'user', project: null, path: paths.claudeJson(), config: c });
  for (const [proj, pd] of Object.entries(d.projects || {})) {
    for (const [name, c] of Object.entries((pd && pd.mcpServers) || {})) out.push({ name, scope: 'local', project: proj, path: paths.claudeJson(), config: c });
  }
  for (const proj of knownProjects) {
    const p = path.join(proj, '.mcp.json');
    const r = config.readJson(p);
    for (const [name, c] of Object.entries((r.data && r.data.mcpServers) || {})) out.push({ name, scope: 'project', project: proj, path: p, config: c });
  }
  return { servers: out, error: cj.error || null };
}

function targetOf({ scope, project }) {
  if (scope === 'user' || scope === 'local') return paths.claudeJson();
  if (scope === 'project') return path.join(project || '', '.mcp.json');
  throw new Error(`Unknown scope ${scope}`);
}

function mutate(data, { scope, project, name, config: cfg }) {
  let holder;
  if (scope === 'local') {
    data.projects = data.projects || {};
    const norm = (p) => path.resolve(p).toLowerCase();
    // Claude Code keys projects with forward slashes on Windows; reuse whichever key already exists.
    const key = Object.keys(data.projects).find((k) => norm(k) === norm(project))
      || (process.platform === 'win32' ? project.split('\\').join('/') : project);
    data.projects[key] = data.projects[key] || {};
    holder = data.projects[key];
  } else holder = data;
  holder.mcpServers = holder.mcpServers || {};
  if (cfg == null) delete holder.mcpServers[name];
  else holder.mcpServers[name] = cfg;
  return data;
}

function compute(change, knownProjects) {
  if (!change || !/^[\w.\-]+$/.test(change.name || '')) throw new Error('Invalid server name (letters, digits, . _ - only)');
  const target = targetOf(change);
  guard.assertWritable(target, knownProjects);
  const r = config.readJson(target);
  if (r.error) throw new Error(`${target} is not valid JSON (${r.error})`);
  const next = mutate(r.data ? JSON.parse(r.raw || '{}') : {}, change);
  // Keep the file's existing indentation style (Claude Code writes 2-space JSON).
  const text = JSON.stringify(next, null, 2) + (r.raw && !r.raw.endsWith('\n') ? '' : '\n');
  return { path: target, before: r.exists ? r.raw : '', text };
}

function plan(change, knownProjects) {
  const c = compute(change, knownProjects);
  return { path: c.path, diff: config.diffLines(c.before, c.text) };
}

/** Recompute against the latest file content, then write (with backup). */
function apply(change, knownProjects) {
  const c = compute(change, knownProjects);
  return config.writeText(c.path, c.text, { json: true, knownProjects, expected: c.before });
}

module.exports = { list, plan, apply };
