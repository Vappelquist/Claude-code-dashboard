'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('../paths');
const config = require('./config');

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(["\\])/g, '$1');
    else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
    out[kv[1]] = v;
  }
  return out;
}

const readDir = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

/** Recursively find files named `name` under dir, skipping `skip` dir names. Depth-limited. */
function findFiles(dir, name, { skip = [], depth = 8 } = {}) {
  const out = [];
  const walk = (d, lvl) => {
    if (lvl > depth) return;
    for (const e of readDir(d)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!skip.includes(e.name) && e.name !== 'node_modules' && e.name !== '.git') walk(p, lvl + 1); }
      else if (e.name === name) out.push(p);
    }
  };
  walk(dir, 0);
  return out;
}

function mdItems(dir, scope) {
  return readDir(dir).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => {
    const p = path.join(dir, e.name);
    const fm = parseFrontmatter(readText(p));
    return { name: fm.name || e.name.replace(/\.md$/, ''), description: fm.description || '', scope, path: p };
  });
}

function skillItem(p, scope) {
  const fm = parseFrontmatter(readText(p));
  return { name: fm.name || path.basename(path.dirname(p)), description: fm.description || '', scope, path: p };
}

function findPlugins(pluginsDir) {
  const manifests = [
    ...findFiles(pluginsDir, 'plugin.json', { skip: ['marketplaces', 'data'], depth: 5 }),
  ];
  const seen = new Set();
  const out = [];
  for (const m of manifests) {
    let root = path.dirname(m);
    const dirName = path.basename(root);
    if (dirName === '.claude-plugin') root = path.dirname(root);
    else if (dirName.startsWith('.')) continue; // .codex-plugin, .cursor-plugin, … are other tools' manifests
    if (seen.has(root)) continue;
    seen.add(root);
    const j = readJsonSafe(m) || {};
    out.push({ name: j.name || path.basename(root), version: j.version || '', description: j.description || '', path: root });
  }
  return out;
}

function inventory(knownProjects = []) {
  const C = paths.claudeDir();
  const pluginsDir = path.join(C, 'plugins');
  const settings = config.readJson(path.join(C, 'settings.json')).data || {};
  const enabledMap = settings.enabledPlugins || {};

  const plugins = findPlugins(pluginsDir).map((p) => {
    const key = Object.keys(enabledMap).find((k) => k === p.name || k.startsWith(p.name + '@'));
    return { ...p, key: key || p.name, enabled: key ? enabledMap[key] !== false : true };
  });

  const km = readJsonSafe(path.join(pluginsDir, 'known_marketplaces.json')) || {};
  const marketplaces = Object.entries(km).map(([name, v]) => {
    const loc = (v && v.installLocation) || path.join(pluginsDir, 'marketplaces', name);
    const mf = readJsonSafe(path.join(loc, '.claude-plugin', 'marketplace.json'));
    const src = v && v.source ? (v.source.repo || v.source.url || v.source.path || v.source.source) : '';
    return {
      name, source: src, path: loc, lastUpdated: (v && v.lastUpdated) || null,
      available: mf && Array.isArray(mf.plugins) ? mf.plugins.length : 0,
      catalog: mf && Array.isArray(mf.plugins) ? mf.plugins.map((p) => ({ name: p.name, description: p.description || '' })) : [],
    };
  });

  const skills = [];
  for (const p of findFiles(path.join(C, 'skills'), 'SKILL.md')) skills.push(skillItem(p, 'user'));
  for (const pl of plugins) for (const p of findFiles(pl.path, 'SKILL.md')) skills.push(skillItem(p, `plugin:${pl.name}`));
  for (const proj of knownProjects) for (const p of findFiles(path.join(proj, '.claude', 'skills'), 'SKILL.md')) skills.push({ ...skillItem(p, 'project'), project: proj });

  const agents = [...mdItems(path.join(C, 'agents'), 'user')];
  const commands = [...mdItems(path.join(C, 'commands'), 'user')];
  for (const pl of plugins) {
    agents.push(...mdItems(path.join(pl.path, 'agents'), `plugin:${pl.name}`));
    commands.push(...mdItems(path.join(pl.path, 'commands'), `plugin:${pl.name}`));
  }
  for (const proj of knownProjects) {
    agents.push(...mdItems(path.join(proj, '.claude', 'agents'), 'project').map((a) => ({ ...a, project: proj })));
    commands.push(...mdItems(path.join(proj, '.claude', 'commands'), 'project').map((a) => ({ ...a, project: proj })));
  }

  const memory = [];
  for (const d of readDir(paths.projectsDir())) {
    if (!d.isDirectory()) continue;
    const md = path.join(paths.projectsDir(), d.name, 'memory');
    const files = readDir(md).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => path.join(md, e.name));
    if (files.length) memory.push({ project: d.name, dir: md, files });
  }

  return { plugins, marketplaces, skills, agents, commands, memory };
}

const TEMPLATES = {
  skill: (n) => `---\nname: ${n}\ndescription: Describe when Claude should use this skill.\n---\n\n# ${n}\n\nInstructions for Claude go here.\n`,
  agent: (n) => `---\nname: ${n}\ndescription: Describe when this agent should be used.\ntools: Read, Grep, Glob\n---\n\nYou are a specialized agent. Describe its role and approach here.\n`,
  command: (n) => `---\ndescription: What /${n} does\n---\n\nPrompt for /${n} goes here. Use $ARGUMENTS for arguments.\n`,
};

function createFromTemplate(kind, scope, name, knownProjects = [], project = null) {
  if (!TEMPLATES[kind]) throw new Error(`Unknown kind: ${kind}`);
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(name || '')) throw new Error('Invalid name (letters, digits, - and _ only)');
  let base;
  if (scope === 'user') base = paths.claudeDir();
  else if (scope === 'project' && project) base = path.join(project, '.claude');
  else throw new Error('Project scope requires a project path');
  const target = kind === 'skill'
    ? path.join(base, 'skills', name, 'SKILL.md')
    : path.join(base, kind === 'agent' ? 'agents' : 'commands', `${name}.md`);
  if (fs.existsSync(target)) throw new Error(`${target} already exists`);
  config.writeText(target, TEMPLATES[kind](name), { json: false, knownProjects });
  return target;
}

module.exports = { parseFrontmatter, inventory, createFromTemplate };
