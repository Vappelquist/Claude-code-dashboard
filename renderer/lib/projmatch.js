// Match sessions to the projects the user added, and total them up. No DOM: unit-tested in Node.
// Git Bash style /c/Users/... is the same folder as C:\Users\...
const norm = (p) => String(p || '').replace(/^\/([a-z])\//i, '$1:/').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

/** The folder name Claude Code files a project's sessions under (~/.claude/projects/<key>). */
export const claudeProjectKey = (dir) => String(dir || '').replace(/[\\/]+$/, '').replace(/[^A-Za-z0-9]/g, '-').toLowerCase();

/** True when child is parent or a folder inside it (case-insensitive, either slash). */
export function isInside(child, parent) {
  const c = norm(child), p = norm(parent);
  return !!p && (c === p || c.startsWith(p + '\\'));
}

/** The key a project is pinned/remembered by: its folder, or its repo URL when it has no folder. */
export const projectKey = (p) => p.path || p.repoUrl || p.id;

export function sessionsFor(project, sessions) {
  if (!project.path) return [];
  // A session belongs to the project if it ran in the folder (or a subfolder), or if Claude Code filed it
  // under the project's folder: a session that started elsewhere and then moved in keeps its first cwd.
  const key = claudeProjectKey(project.path);
  return sessions.filter((s) => (s.cwd && isInside(s.cwd, project.path)) || (s.projectKey && s.projectKey.toLowerCase() === key));
}

export function totals(sessions) {
  const t = { sessions: sessions.length, tokens: 0, costUsd: 0, activeMs: 0, last: 0, days: {} };
  for (const s of sessions) {
    t.costUsd += s.costUsd || 0;
    t.activeMs += s.activeMs || 0;
    if (s.end > t.last) t.last = s.end;
    for (const [dk, d] of Object.entries(s.daily || {})) {
      const D = t.days[dk] || (t.days[dk] = { tokens: 0, costUsd: 0 });
      D.tokens += d.tokens || 0; D.costUsd += d.costUsd || 0;
      t.tokens += d.tokens || 0;
    }
  }
  return t;
}
