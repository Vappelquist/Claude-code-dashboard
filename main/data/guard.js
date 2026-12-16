'use strict';
const path = require('path');
const paths = require('../paths');

const norm = (p) => path.resolve(p).toLowerCase();
const isInside = (child, parent) => {
  const rel = path.relative(norm(parent), norm(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

const PROJECT_FILES = ['.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md'];

function isWritable(target, knownProjects = []) {
  const t = norm(target);
  if (isInside(t, paths.claudeDir())) return true;
  if (t === norm(paths.claudeJson())) return true;
  for (const p of knownProjects) {
    if (!p) continue;
    if (isInside(t, path.join(p, '.claude'))) return true;
    if (PROJECT_FILES.some((f) => t === norm(path.join(p, f)))) return true;
  }
  return false;
}

function assertWritable(target, knownProjects) {
  if (!isWritable(target, knownProjects)) throw new Error(`Path not allowed: ${target}`);
}

/** Paths the UI may open with the OS shell: anything under ~/.claude, ~/.claude.json, or inside a known project. */
function isOpenable(target, knownProjects = []) {
  if (isWritable(target, knownProjects)) return true;
  const t = norm(target);
  return knownProjects.some((p) => p && (t === norm(p) || isInside(t, p)));
}

module.exports = { assertWritable, isWritable, isOpenable };
