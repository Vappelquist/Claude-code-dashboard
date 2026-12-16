# My Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the auto-discovered Projects page with projects the user adds (local folder,
GitHub clone or link, or from recent activity). Each project has a CLAUDE.md, notes and links,
and its sessions with cost and active time.

**Architecture:** `main/data/projects.js` is a pure store module that holds the
`projects.json` logic and GitHub URL parsing, plus an injectable clone function. `main/ipc.js`
exposes it. The renderer works out per-project usage from `sessions.list`, matching each
session's folder to a project.

**Tech Stack:** Electron, Node `child_process.execFile`, vanilla ES modules, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-my-projects-design.md`

## Global Constraints
- Removing a project never deletes files.
- Clone runs with no shell (`execFile` with an args array). It refuses a destination that
  exists and isn't empty.
- The default clone parent is `~\Projects`.
- Active-time gap cap: 5 minutes (300000 ms).

## Review Focus
- A GitHub URL with `.git`, a trailing slash or the ssh form must parse to the same repo
  (Task 1 tests).
- Sessions in a subfolder of a project count, but a sibling folder whose name starts the same
  (`C:\a\proj` and `C:\a\proj2`) must not (Task 3 test).
- A project folder deleted after being added must not crash the page: show "Folder missing"
  (Task 4).
- A clone into an existing non-empty folder is refused before git runs (Task 1 test).
- A session whose entries have no timestamps gets `activeMs` 0, not NaN (Task 2 test).

---

### Task 1: Project store and clone (main)
**Files:** Create `main/data/projects.js`, `test/projects.test.js`. Modify `main/ipc.js`,
`main/preload.js`.

**Produces:**
- `parseRepoUrl(s) -> {owner, repo, url}|null`, where `url` = `https://github.com/owner/repo`
- `readGitRemote(dir, fsMod?) -> url|null`
- `normalizeProject(p) -> project`
- `addProject(list, p) -> {list, project}`. Throws on a duplicate path or repo.
- `updateProject(list, id, patch) -> list`
- `removeProject(list, id) -> list`
- `cloneTarget(parent, url) -> path`
- `clone({url, parent, run, exists, isEmpty}) -> Promise<path>`

IPC channels: `projects.list`, `projects.add`, `projects.update`, `projects.remove`,
`projects.inspect(dir) -> {name, repoUrl, hasClaudeMd}`,
`projects.clone({url, parent}) -> project`, `projects.defaults -> {cloneParent}`.
`knownProjects()` includes added paths.

- [ ] Tests:
  - `parseRepoUrl` gives the same url for `https://github.com/o/r`,
    `https://github.com/o/r.git/`, `git@github.com:o/r.git` and `o/r`; non-GitHub text gives
    null
  - `addProject` rejects a duplicate path case-insensitively
  - `clone` rejects when the target exists and isn't empty, and does not call `run`
  - `clone` calls `run('git', ['clone', url, target])`
- [ ] Run `npm test`: the new tests fail.
- [ ] Implement, then run `npm test`: everything passes.

### Task 2: Active time per session
**Files:** Modify `main/data/transcripts.js`, `test/transcripts.test.js`.

**Produces:** a session summary field `activeMs: number`, the sum of gaps ≤ 300000 ms between
the session's sorted timestamps.

- [ ] Tests:
  - timestamps 0, 60s, 2min, 1h, 1h+30s give `activeMs` = 150000
  - no timestamps give 0
- [ ] Implement in `parseSessionFile`, then run `npm test`.

### Task 3: Projects page rewrite
**Files:**
- Rewrite `renderer/views/projects.js`
- Create `renderer/lib/projmatch.js`, with `sessionsFor(project, sessions)` and
  `isInside(child, parent)`, both case-insensitive
- Test `test/projmatch.test.mjs`
- Modify `renderer/lib/projprefs.js` (names map, `prune(keys)`), `renderer/app.js`,
  `renderer/lib/search.js`, `renderer/app.css`

- [ ] Test: `sessionsFor` includes `C:\a\proj\sub` and excludes `C:\a\proj2`.
- [ ] Build the page as the spec describes: the empty state, the add dialog with its 3 tabs,
  cards, and the panel tabs Overview, Sessions, CLAUDE.md (view/edit/create), Notes & links,
  and Memory.

### Task 4: Verify in the app
- [ ] Run a smoke test with `CCD_HOME` set to a scratch folder, so the empty state shows.
  Script it to add a local folder, open the panel, check each tab, edit notes, and create a
  CLAUDE.md in a scratch folder.
- [ ] Run a real clone of a small public repo into the scratch folder.
- [ ] Run `npm test`: everything passes, and the smoke run reports 0 errors.
