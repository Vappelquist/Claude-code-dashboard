# My Projects: projects you add yourself

## Why
Today the Projects page lists every folder Claude Code has ever run in, including scratch
folders. The user wants a tidy home for the projects they actually care about: added on
purpose, each card holding that project's CLAUDE.md, notes and links, and its sessions with
cost and active time.

## Goals
- The Projects page shows only projects the user added.
- Add a project from a local folder, from a GitHub repo, or with one click from folders Claude
  Code has already worked in.
- GitHub: cloning is the main path. Linking without downloading is possible when needed: use
  a copy already on disk, or keep only the URL.
- Each project: its CLAUDE.md (found automatically, editable, or created from a starter),
  notes and links, and its sessions with cost and active time.

## Non-goals and anti-goals
- Removing a project never deletes files on disk.
- No git operations beyond the initial clone (no pull or push from the dashboard).
- Other pages (Run, Settings, MCP) keep listing every known folder.

## Approaches
1. **Store added projects in the dashboard's settings folder, and work out usage from the
   session list in the page** (chosen). It is one new JSON file plus a small main-process
   module. Per-project numbers come from sessions whose folder is the project folder or
   inside it, so subfolder sessions count too.
2. Keep auto-discovery and only hide what isn't added. Rejected: it can't hold projects with
   no sessions yet, or repos you have only linked.
3. Store projects in localStorage. Rejected: the main process needs the list to allow
   CLAUDE.md writes, and a JSON file survives a reset of browser storage.

## Design
- **Storage:** `projects.json` in the dashboard's settings folder holds
  `[{ id, name, path|null, repoUrl|null, description, color, notes, links:[{label,url}], addedAt }]`.
  The main-process module `main/data/projects.js` validates and normalizes entries, parses
  GitHub URLs (https, ssh, or `owner/repo`) and reads a folder's GitHub remote from
  `.git/config`.
- **Main process:**
  - New channels `projects.list`, `projects.add`, `projects.update`, `projects.remove`,
    `projects.clone` and `projects.inspect`. `inspect` reads a folder's name, GitHub remote
    and whether it has a CLAUDE.md.
  - Added project folders join the folder list that decides which CLAUDE.md files may be
    written.
- **Clone:**
  - `git clone <url> <parent>\<repo>`, run without a shell. If git is missing, `gh repo clone`
    instead.
  - It refuses a destination that already exists and isn't empty, and offers to link that
    folder instead.
  - The default parent folder is `~\Projects`. The last one used is remembered.
- **Active time:** each session gets `activeMs`, the sum of gaps under 5 minutes between its
  timestamped entries. A project's active time is the sum over its sessions.
- **Page:**
  - The header has **+ Add project**, search and sort. Cards come in two sections, Pinned and
    All.
  - With no projects, the page shows a short intro, the Add button and up to 6 recent
    folders, each with an Add button.
- **Add dialog:** three tabs.
  - **GitHub**: URL and "Clone into" folder, with a "Link a copy I already have" option and a
    "Just save the link" option.
  - **Local folder**: Browse. Name and GitHub remote are filled in automatically.
  - **Recent activity**: a list of recent folders.

  It also has name, description and color fields.
- **Card:** a color stripe, name, a GitHub link or the path, and a description. Then
  Sessions, Active time and Cost, a 30-day sparkline, last active, and a CLAUDE.md
  found/none badge.
- **Side panel:** header actions are Pin, Edit and Remove, then New run, Terminal and Folder
  (those need a local path). Tabs:
  - **Overview**: KPIs and a 30-day chart
  - **Sessions**: date, title, active time, tokens and cost
  - **CLAUDE.md**: view; Edit, then Save through the existing safe writer with backups; or
    Create from a starter
  - **Notes & links**
  - **Memory**: when the project has memory files
- **Pins and recent projects:** these stay in localStorage, keyed by path (or by repo URL for
  link-only projects), and are pruned to added projects. The sidebar shows saved names.
  Ctrl+K searches added projects.

## Left to the builder
Styling details, the starter CLAUDE.md wording, and exact error messages.
