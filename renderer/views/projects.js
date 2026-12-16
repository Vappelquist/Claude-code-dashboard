import { h, s, clear, api, guarded, debounce, toast, confirm } from '../lib/dom.js';
import * as f from '../lib/format.js';
import { render as md } from '../lib/md.js';
import { stackedBars } from '../lib/charts.js';
import * as prefs from '../lib/projprefs.js';
import { projectKey, sessionsFor, totals } from '../lib/projmatch.js';

const DAYS = 30;
const COLORS = ['#d97757', '#6a9bcc', '#788c5d', '#c4a35a', '#9b7bc4', '#c46a8a', '#5aa5a0'];

function dayKeys(n = DAYS) {
  const out = [];
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function sparkline(days) {
  const keys = dayKeys();
  const vals = keys.map((k) => (days[k] && days[k].tokens) || 0);
  const max = Math.max(...vals);
  const W = 120, H = 26, bw = W / keys.length;
  const svg = s('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
  vals.forEach((v, i) => {
    const hgt = max ? Math.max(v ? 2 : 0, (v / max) * H) : 0;
    svg.append(s('rect', { x: i * bw + 0.5, y: H - hgt, width: Math.max(1, bw - 1), height: hgt, rx: 1 }));
  });
  if (!max) svg.append(s('line', { x1: 0, x2: W, y1: H - 0.5, y2: H - 0.5 }));
  return h('div', { class: 'spark-wrap', title: `Tokens per day, last ${DAYS} days` }, svg);
}

const activeLabel = (ms) => (ms ? f.duration(ms).replace(/ \d+s$/, '') : '—');
const repoShort = (url) => (url ? url.replace(/^https:\/\/github\.com\//, '') : '');

const SORTS = {
  last: { label: 'Last active', key: (p) => p.t.last || p.addedAt || 0 },
  cost: { label: 'Est. cost', key: (p) => p.t.costUsd },
  active: { label: 'Active time', key: (p) => p.t.activeMs },
  sessions: { label: 'Sessions', key: (p) => p.t.sessions },
  name: { label: 'Name', key: (p) => p.name.toLowerCase(), asc: true },
};

/** A dialog that stays open while its action runs, and shows the action's error inline. */
function dialog({ title, body, okLabel, busyLabel, onOk }) {
  return new Promise((resolve) => {
    const err = h('div', { class: 'form-error' });
    const ok = h('button', { class: 'btn primary' }, okLabel);
    const cancel = h('button', { class: 'btn' }, 'Cancel');
    const close = (v) => { bg.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape' && !ok.disabled) { e.stopPropagation(); close(null); } };
    ok.onclick = async () => {
      err.textContent = '';
      ok.disabled = true; cancel.disabled = true; ok.textContent = busyLabel || okLabel;
      try { const v = await onOk(); if (v !== undefined) return close(v); } catch (e) { err.textContent = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
      ok.disabled = false; cancel.disabled = false; ok.textContent = okLabel;
    };
    cancel.onclick = () => close(null);
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal', style: { width: 'min(620px, 92vw)' } },
        h('header', null, title), h('div', { class: 'body' }, body, err), h('footer', null, cancel, ok)));
    document.addEventListener('keydown', onKey, true);
    document.body.append(bg);
    const first = bg.querySelector('input'); if (first) first.focus();
  });
}

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'k' }, label), input, hint ? h('span', { class: 'muted small' }, hint) : null);

function folderInput(value = '', onPicked) {
  const input = h('input', { type: 'text', value, placeholder: 'C:\\path\\to\\folder', style: { flex: '1' } });
  const btn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const p = await api('dialog.pickFolder'); if (p) { input.value = p; if (onPicked) onPicked(p); }
  } }, 'Browse…');
  input.addEventListener('change', () => onPicked && input.value.trim() && onPicked(input.value.trim()));
  return { input, el: h('div', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' } }, input, btn) };
}

function colorPicker(value) {
  let cur = value || COLORS[0];
  const wrap = h('div', { class: 'row', style: { gap: '6px' } });
  const draw = () => { clear(wrap).append(...COLORS.map((c) => h('button', { type: 'button', class: `swatch ${c === cur ? 'on' : ''}`, style: { background: c }, title: c, onclick: () => { cur = c; draw(); } }))); };
  draw();
  return { el: wrap, get value() { return cur; } };
}

/** Start command input with one-click suggestions read from the project folder. */
function startField(value = '', suggestions = []) {
  const input = h('input', { type: 'text', value, placeholder: 'e.g. npm run dev, docker compose up' });
  const chips = h('div', { class: 'row', style: { gap: '6px', marginTop: '2px' } });
  const setSuggestions = (list) => {
    clear(chips).append(...(list || []).map((c) => h('button', { type: 'button', class: 'chip', onclick: () => { input.value = c; } }, c)));
  };
  setSuggestions(suggestions);
  return { input, setSuggestions, el: h('div', null, input, chips) };
}

/** Add-project dialog: GitHub (clone / link a local copy / link only), a local folder, or a recent folder. */
async function addDialog(recentFolders, existingCount) {
  const defaults = await api('projects.defaults');
  let mode = 'github';
  let ghMode = 'clone';
  const name = h('input', { type: 'text', placeholder: 'Defaults to the folder or repo name' });
  const desc = h('input', { type: 'text', placeholder: 'Optional: one line about the project' });
  const color = colorPicker(COLORS[existingCount % COLORS.length]);
  const info = h('div', { class: 'muted small', style: { minHeight: '18px' } });

  const url = h('input', { type: 'text', placeholder: 'https://github.com/owner/repo  or  owner/repo' });
  const parent = folderInput(defaults.cloneParent, () => updatePreview());
  const local = folderInput('', (p) => inspectInto(p));
  const own = folderInput('', (p) => inspectInto(p));
  let picked = null;
  const start = startField();

  const repoName = () => { const m = url.value.trim().replace(/\.git\/?$/, '').replace(/\/$/, '').match(/([A-Za-z0-9_.-]+)$/); return m ? m[1] : ''; };
  function updatePreview() {
    if (mode === 'github' && ghMode === 'clone') {
      const r = repoName();
      info.textContent = r && parent.input.value.trim() ? `Will clone into ${parent.input.value.trim().replace(/[\\/]+$/, '')}\\${r}` : '';
    }
  }
  async function inspectInto(p) {
    try {
      const r = await api('projects.inspect', p);
      if (!r.exists) { info.textContent = 'That folder does not exist.'; return; }
      info.textContent = [r.repoUrl ? `GitHub: ${repoShort(r.repoUrl)}` : 'No GitHub remote', r.hasClaudeMd ? 'CLAUDE.md found, it will be imported' : 'No CLAUDE.md yet'].join(' · ');
      if (mode === 'local' && r.repoUrl) picked = { repoUrl: r.repoUrl };
      start.setSuggestions(r.startSuggestions);
    } catch { info.textContent = ''; }
  }
  url.addEventListener('input', updatePreview);

  const ghRadio = (v, label) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'ghmode', checked: ghMode === v, onchange: () => { ghMode = v; drawBody(); } }), label);
  const tabs = h('div', { class: 'tabs' });
  const pane = h('div', { class: 'add-pane' });
  function drawBody() {
    clear(tabs).append(...[['github', 'GitHub repo'], ['local', 'Local folder'], ['recent', 'Recent activity']]
      .map(([k, l]) => h('button', { type: 'button', class: mode === k ? 'active' : '', onclick: () => { mode = k; info.textContent = ''; picked = null; start.setSuggestions([]); drawBody(); } }, l)));
    clear(pane);
    if (mode === 'github') {
      pane.append(field('Repository', url),
        h('div', { class: 'row', style: { gap: '14px', margin: '4px 0 10px' } },
          ghRadio('clone', 'Clone it'), ghRadio('own', 'Link a copy I already have'), ghRadio('link', 'Just save the link')));
      if (ghMode === 'clone') pane.append(field('Clone into', parent.el, 'The repo goes in its own folder inside this one.'));
      if (ghMode === 'own') pane.append(field('Your local copy', own.el));
      if (ghMode === 'link') pane.append(h('p', { class: 'muted small' }, 'Nothing is downloaded. The card shows the repo; sessions and CLAUDE.md appear once you clone it or point it at a folder.'));
    } else if (mode === 'local') {
      pane.append(field('Folder', local.el));
    } else {
      if (!recentFolders.length) pane.append(h('div', { class: 'empty' }, 'No other folders with Claude Code activity.'));
      const list = h('div', { class: 'pick-list' });
      for (const r of recentFolders) {
        list.append(h('label', { class: 'pick-row' },
          h('input', { type: 'radio', name: 'recent', onchange: () => { picked = { path: r.cwd }; inspectInto(r.cwd); } }),
          h('div', { class: 'grow', style: { minWidth: 0 } }, h('div', null, f.projectName(r.cwd)), h('div', { class: 'muted small mono ellipsis' }, r.cwd)),
          h('span', { class: 'muted small' }, `${r.sessions} sessions · ${f.ago(r.last)}`)));
      }
      pane.append(list);
    }
    updatePreview();
  }
  drawBody();

  const body = h('div', null, tabs, pane, info,
    h('div', { class: 'grid cols-2', style: { gap: '10px', marginTop: '12px' } }, field('Name', name), field('Description', desc)),
    field('Start command', start.el, 'Optional. Adds a Start button that runs this in a terminal in the project folder.'),
    field('Color', color.el));

  return dialog({
    title: 'Add project', okLabel: 'Add project', busyLabel: 'Working…', body,
    onOk: async () => {
      const common = { name: name.value.trim(), description: desc.value.trim(), color: color.value, startCommand: start.input.value.trim() };
      if (mode === 'github') {
        const u = url.value.trim();
        if (!u) throw new Error('Paste a GitHub URL or owner/repo.');
        if (ghMode === 'clone') {
          if (!parent.input.value.trim()) throw new Error('Choose a folder to clone into.');
          return api('projects.clone', { url: u, parent: parent.input.value.trim(), ...common });
        }
        if (ghMode === 'own') {
          if (!own.input.value.trim()) throw new Error('Choose the folder with your copy of the repo.');
          return api('projects.add', { path: own.input.value.trim(), repoUrl: u, ...common });
        }
        return api('projects.add', { repoUrl: u, ...common });
      }
      if (mode === 'local') {
        if (!local.input.value.trim()) throw new Error('Choose a folder.');
        return api('projects.add', { path: local.input.value.trim(), ...(picked || {}), ...common });
      }
      if (!picked || !picked.path) throw new Error('Pick a folder from the list.');
      const r = await api('projects.inspect', picked.path);
      return api('projects.add', { path: picked.path, repoUrl: r.repoUrl, ...common });
    },
  });
}

function editDialog(p) {
  const name = h('input', { type: 'text', value: p.name });
  const desc = h('input', { type: 'text', value: p.description || '' });
  const repo = h('input', { type: 'text', value: p.repoUrl || '', placeholder: 'https://github.com/owner/repo' });
  const folder = folderInput(p.path || '');
  const color = colorPicker(p.color);
  const start = startField(p.startCommand || '', (p.local && p.local.startSuggestions) || []);
  const body = h('div', null,
    h('div', { class: 'grid cols-2', style: { gap: '10px' } }, field('Name', name), field('Description', desc)),
    field('Start command', start.el, 'Runs in a terminal in the project folder when you click Start. Join steps with &&.'),
    field('GitHub repo', repo), field('Folder', folder.el), field('Color', color.el));
  return dialog({
    title: `Edit ${p.name}`, okLabel: 'Save', body,
    onOk: async () => {
      const path = folder.input.value.trim() || null;
      if (path && path !== p.path) {
        const r = await api('projects.inspect', path);
        if (!r.exists) throw new Error(`Folder not found: ${path}`);
      }
      await api('projects.update', p.id, { name: name.value.trim(), description: desc.value.trim(), repoUrl: repo.value.trim() || null, path, color: color.value, startCommand: start.input.value.trim() });
      return true;
    },
  });
}

const STARTER = (p) => `# ${p.name}

${p.description || 'What this project is, in a sentence or two.'}

## Commands
- Install:
- Run:
- Test:

## Conventions
-

## Notes for Claude
-
`;

export async function render(el, param) {
  let [projects, sessions, inv] = await Promise.all([api('projects.list'), api('sessions.list'), api('inventory.get')]);

  el.append(h('h1', null, 'Projects'), h('p', { class: 'sub' }, 'Your projects. Add one from GitHub or a folder, then click it to open it on the side.'));

  let sortBy = localStorage.getItem('ccd.projects.sort') || 'last';
  let openKey = null;
  let tab = 'overview';
  let rows = [];

  const search = h('input', { type: 'search', placeholder: 'Search projects…', style: { width: '240px' } });
  const sort = h('select', { onchange: () => { sortBy = sort.value; localStorage.setItem('ccd.projects.sort', sortBy); drawGrid(); } },
    Object.entries(SORTS).map(([k, v]) => h('option', { value: k }, `Sort: ${v.label}`)));
  sort.value = SORTS[sortBy] ? sortBy : 'last';
  const count = h('span', { class: 'muted small' });
  const addBtn = h('button', { class: 'btn primary', onclick: () => addFlow() }, '+ Add project');
  const toolbar = h('div', { class: 'row', style: { marginBottom: '14px' } }, search, sort, h('div', { class: 'grow' }), count, addBtn);
  const gridBox = h('div');
  const panel = h('aside', { class: 'proj-panel' });
  const layout = h('div', { class: 'proj-layout' }, gridBox, panel);
  el.append(toolbar, layout);

  function recentFolders() {
    const by = new Map();
    const taken = new Set(projects.flatMap((p) => sessionsFor(p, sessions).map((x) => x.id)));
    for (const x of sessions) {
      if (!x.cwd || taken.has(x.id)) continue;
      const k = x.cwd.toLowerCase();
      const r = by.get(k) || { cwd: x.cwd, sessions: 0, last: 0 };
      r.sessions++; if (x.end > r.last) r.last = x.end;
      by.set(k, r);
    }
    return [...by.values()].sort((a, b) => b.last - a.last);
  }

  function rebuild() {
    rows = projects.map((p) => {
      const own = sessionsFor(p, sessions);
      return { ...p, key: projectKey(p), own, t: totals(own) };
    });
    prefs.prune(Object.fromEntries(rows.map((r) => [r.key, r.name])));
  }

  async function reload() {
    [projects, sessions] = await Promise.all([api('projects.list'), api('sessions.list')]);
    rebuild();
  }

  async function addFlow() {
    const added = await addDialog(recentFolders().slice(0, 30), projects.length);
    if (!added) return;
    toast(`Added ${added.name}`, 'good');
    await reload();
    openProject(projectKey(added), true);
  }

  const canStart = (p) => !!(p.startCommand && p.path && p.local && p.local.exists);
  const startProject = (p) => guarded(() => api('projects.start', p.id), `Started ${p.name} in a terminal`);

  function card(p) {
    const pinned = prefs.isPinned(p.key);
    const missing = p.path && p.local && !p.local.exists;
    const star = h('button', { class: `star ${pinned ? 'on' : ''}`, title: pinned ? 'Unpin' : 'Pin to top',
      onclick: (e) => { e.stopPropagation(); prefs.togglePin(p.key); drawGrid(); } }, pinned ? '★' : '☆');
    return h('div', { class: `card proj-card ${openKey === p.key ? 'open' : ''}`, tabindex: '0', style: { borderLeftColor: p.color },
      onclick: () => openProject(p.key, true), onkeydown: (e) => { if (e.key === 'Enter') openProject(p.key, true); } },
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' } }, h('div', { class: 'proj-name grow' }, p.name),
        canStart(p) ? h('button', { class: 'btn sm start-btn', title: `Start: ${p.startCommand}`, onclick: (e) => { e.stopPropagation(); startProject(p); } }, '▶ Start') : null, star),
      h('div', { class: 'muted small mono ellipsis', title: p.path || p.repoUrl }, p.repoUrl ? `⌥ ${repoShort(p.repoUrl)}` : p.path),
      p.description ? h('div', { class: 'small ellipsis proj-desc', title: p.description }, p.description) : null,
      h('div', { class: 'kpi-row', style: { gridTemplateColumns: 'repeat(3,1fr)', marginTop: '10px' } },
        h('div', null, h('div', { class: 'k' }, 'Sessions'), h('div', { class: 'v' }, f.int(p.t.sessions))),
        h('div', null, h('div', { class: 'k' }, 'Active'), h('div', { class: 'v' }, activeLabel(p.t.activeMs))),
        h('div', null, h('div', { class: 'k' }, 'Est. cost'), h('div', { class: 'v' }, f.usd(p.t.costUsd)))),
      sparkline(p.t.days),
      h('div', { class: 'row small', style: { marginTop: '6px', gap: '6px' } },
        h('span', { class: 'muted' }, p.t.last ? `Active ${f.ago(p.t.last)}` : `Added ${f.ago(p.addedAt)}`), h('div', { class: 'grow' }),
        !p.path ? h('span', { class: 'pill' }, 'Link only') : null,
        missing ? h('span', { class: 'pill bad' }, 'Folder missing') : null,
        p.local && p.local.hasClaudeMd ? h('span', { class: 'pill accent' }, 'CLAUDE.md') : null));
  }

  function emptyState() {
    const rec = recentFolders().slice(0, 6);
    return h('div', { class: 'card proj-empty' },
      h('h2', { style: { marginTop: 0 } }, 'Add your first project'),
      h('p', { class: 'muted' }, 'Clone a GitHub repo, pick a folder on your computer, or add one of the folders you have already used Claude Code in. Each project keeps its CLAUDE.md, notes, links and sessions together.'),
      h('button', { class: 'btn primary', onclick: () => addFlow() }, '+ Add project'),
      rec.length ? h('div', { class: 'section-label', style: { marginTop: '18px' } }, 'Recent folders') : null,
      rec.map((r) => h('div', { class: 'pick-row' },
        h('div', { class: 'grow', style: { minWidth: 0 } }, h('div', null, f.projectName(r.cwd)), h('div', { class: 'muted small mono ellipsis' }, r.cwd)),
        h('span', { class: 'muted small' }, `${r.sessions} sessions · ${f.ago(r.last)}`),
        h('button', { class: 'btn sm', onclick: () => guarded(async () => {
          const info = await api('projects.inspect', r.cwd);
          const p = await api('projects.add', { path: r.cwd, repoUrl: info.repoUrl });
          await reload(); drawGrid(); openProject(projectKey(p), true);
        }) }, 'Add'))));
  }

  function drawGrid() {
    clear(gridBox);
    toolbar.style.display = rows.length ? '' : 'none';
    if (!rows.length) { gridBox.append(emptyState()); return; }
    const q = search.value.trim().toLowerCase();
    const S = SORTS[sortBy] || SORTS.last;
    const shown = rows.filter((p) => !q || [p.name, p.path, p.repoUrl, p.description].some((x) => x && x.toLowerCase().includes(q)))
      .sort((a, b) => (S.asc ? (S.key(a) < S.key(b) ? -1 : 1) : S.key(b) - S.key(a)));
    const pinned = shown.filter((p) => prefs.isPinned(p.key));
    const rest = shown.filter((p) => !prefs.isPinned(p.key));
    count.textContent = `${shown.length} of ${rows.length} project${rows.length === 1 ? '' : 's'}`;
    if (!shown.length) { gridBox.append(h('div', { class: 'empty' }, 'No projects match your search')); return; }
    if (pinned.length) gridBox.append(h('div', { class: 'section-label' }, '★ Pinned'), h('div', { class: 'grid proj-grid' }, pinned.map(card)));
    if (rest.length && pinned.length) gridBox.append(h('div', { class: 'section-label' }, 'All projects'));
    if (rest.length) gridBox.append(h('div', { class: 'grid proj-grid' }, rest.map(card)));
  }

  function closeProject() {
    openKey = null;
    prefs.closed();
    layout.classList.remove('with-panel');
    clear(panel);
    history.replaceState(null, '', '#/projects');
    drawGrid();
  }

  function openProject(key, push) {
    const p = rows.find((r) => r.key === key);
    if (!p) return;
    if (openKey === key && push) return;
    if (openKey !== key) tab = 'overview';
    openKey = key;
    prefs.opened(key, p.name);
    const href = prefs.projectHref(key);
    if (location.hash !== href) history[push ? 'pushState' : 'replaceState'](null, '', href);
    layout.classList.add('with-panel');
    drawGrid();
    drawPanel();
  }

  async function afterChange(newKey) {
    await reload();
    drawGrid();
    if (newKey && rows.some((r) => r.key === newKey)) { openKey = null; openProject(newKey, false); } else closeProject();
  }

  async function drawPanel() {
    const p = rows.find((r) => r.key === openKey);
    if (!p) return;
    const hasDir = !!(p.path && p.local && p.local.exists);
    const keys = new Set(p.own.map((x) => x.projectKey));
    const mems = inv.memory.filter((m) => keys.has(m.project));
    const memFiles = mems.flatMap((m) => m.files);
    const tabs = h('div', { class: 'tabs' });
    const body = h('div', { class: 'panel-body' });
    clear(panel).append(...[
      h('div', { class: 'panel-head' },
        h('span', { class: 'color-dot', style: { background: p.color } }),
        h('div', { class: 'grow', style: { minWidth: 0 } },
          h('h2', { style: { margin: 0, fontSize: '18px' } }, p.name),
          p.repoUrl ? h('a', { class: 'small mono', href: p.repoUrl, target: '_blank' }, repoShort(p.repoUrl)) : null,
          p.path ? h('div', { class: 'muted small mono ellipsis', title: p.path }, p.path) : null),
        h('button', { class: 'btn sm', title: prefs.isPinned(p.key) ? 'Unpin' : 'Pin to top', onclick: () => { prefs.togglePin(p.key); drawGrid(); drawPanel(); } }, prefs.isPinned(p.key) ? '★' : '☆'),
        h('button', { class: 'btn sm', title: 'Edit name, repo, folder, color', onclick: async () => { if (await editDialog(p)) { const np = (await api('projects.list')).find((x) => x.id === p.id); afterChange(np && projectKey(np)); } } }, 'Edit'),
        h('button', { class: 'btn sm', title: 'Close (Esc)', onclick: closeProject }, '✕')),
      p.description ? h('p', { class: 'small', style: { margin: '8px 0 0' } }, p.description) : null,
      hasDir ? startRow(p) : null,
      h('div', { class: 'row', style: { margin: '10px 0 12px', gap: '6px' } },
        hasDir ? h('a', { class: 'btn sm', href: `#/run?cwd=${encodeURIComponent(p.path)}` }, 'New Claude run') : null,
        hasDir ? h('button', { class: 'btn sm', onclick: () => guarded(() => api('terminal.open', { cwd: p.path })) }, 'Open terminal') : null,
        hasDir ? h('button', { class: 'btn sm', onclick: () => guarded(() => api('shell.openPath', p.path)) }, 'Open folder') : null,
        p.repoUrl ? h('a', { class: 'btn sm', href: p.repoUrl, target: '_blank' }, 'Open on GitHub') : null),
      tabs, body].filter(Boolean));
    const TABS = [['overview', 'Overview'], ['sessions', `Sessions (${p.own.length})`], ['claudemd', 'CLAUDE.md'], ['notes', `Notes & links${p.links.length ? ` (${p.links.length})` : ''}`]];
    if (memFiles.length) TABS.push(['memory', `Memory (${memFiles.length})`]);
    if (!TABS.some(([k]) => k === tab)) tab = 'overview';
    tabs.append(...TABS.map(([k, l]) => h('button', { class: tab === k ? 'active' : '', onclick: () => { tab = k; drawPanel(); } }, l)));

    if (tab === 'overview') drawOverview(p, body, hasDir);
    else if (tab === 'sessions') drawSessions(p, body);
    else if (tab === 'claudemd') await drawClaudeMd(p, body, hasDir);
    else if (tab === 'notes') drawNotes(p, body);
    else if (tab === 'memory') {
      for (const file of memFiles) {
        const t = await api('file.read', file);
        body.append(h('details', { class: 'tool', style: { marginTop: '6px' } }, h('summary', null, h('span', { class: 'mono small' }, file.split(/[\\/]/).pop())),
          h('div', { class: 'tbody md', html: md(t || '') })));
      }
    }
  }

  /** Start button with its command, or one-click suggestions when the project has no command yet. */
  function startRow(p) {
    if (p.startCommand) {
      return h('div', { class: 'start-row' },
        h('button', { class: 'btn primary', onclick: () => startProject(p) }, '▶ Start'),
        h('code', { class: 'ellipsis grow', title: p.startCommand }, p.startCommand),
        h('button', { class: 'btn sm', title: 'Change the start command', onclick: () => editAndRefresh(p) }, 'Change'));
    }
    const sugg = (p.local && p.local.startSuggestions) || [];
    const save = (cmd) => guarded(async () => { await api('projects.update', p.id, { startCommand: cmd }); await afterChange(p.key); }, 'Start command saved');
    return h('div', { class: 'start-row muted small' },
      h('span', null, 'No start command.'),
      sugg.length ? h('span', null, 'Use:') : null,
      sugg.map((c) => h('button', { class: 'chip', onclick: () => save(c) }, c)),
      h('button', { class: 'btn sm', onclick: () => editAndRefresh(p) }, sugg.length ? 'Other…' : 'Set one…'));
  }

  async function editAndRefresh(p) {
    if (await editDialog(p)) { const np = (await api('projects.list')).find((x) => x.id === p.id); afterChange(np && projectKey(np)); }
  }

  function drawOverview(p, body, hasDir) {
    if (!p.path) {
      const parentIn = folderInput('');
      api('projects.defaults').then((d) => { parentIn.input.value = d.cloneParent; });
      const btn = h('button', { class: 'btn primary sm', onclick: () => guarded(async () => {
        btn.disabled = true; btn.textContent = 'Cloning…';
        try {
          const np = await api('projects.clone', { url: p.repoUrl, parent: parentIn.input.value.trim(), name: p.name, description: p.description, color: p.color });
          await api('projects.update', np.id, { notes: p.notes, links: p.links });
          await api('projects.remove', p.id);
          await afterChange(projectKey(np));
        } finally { btn.disabled = false; btn.textContent = 'Clone'; }
      }, 'Cloned') }, 'Clone');
      body.append(h('div', { class: 'card', style: { background: 'var(--surface-2)' } },
        h('div', { style: { marginBottom: '8px' } }, 'This project is only linked to GitHub. Clone it to see its sessions and CLAUDE.md, or use Edit to point it at a copy you already have.'),
        field('Clone into', parentIn.el), btn));
    } else if (!hasDir) {
      body.append(h('div', { class: 'banner' }, `The folder ${p.path} is missing. Use Edit to point the project at its new location.`));
    }
    const keys = dayKeys();
    const last30 = keys.reduce((a, k) => { const d = p.t.days[k]; return d ? { t: a.t + d.tokens, c: a.c + d.costUsd } : a; }, { t: 0, c: 0 });
    const chart = h('div');
    body.append(
      h('div', { class: 'grid cols-2', style: { gap: '8px', marginTop: p.path && hasDir ? 0 : '12px' } },
        kpiTile('Sessions', f.int(p.t.sessions)), kpiTile('Active time', activeLabel(p.t.activeMs)),
        kpiTile('Est. cost, all time', f.usd(p.t.costUsd)), kpiTile(`Est. cost, last ${DAYS} days`, f.usd(last30.c)),
        kpiTile('Tokens, all time', f.tokens(p.t.tokens)), kpiTile('Last active', p.t.last ? f.ago(p.t.last) : '—')),
      h('h2', { style: { marginTop: '16px' } }, `Tokens per day · last ${DAYS} days`), chart,
      h('div', { class: 'row', style: { marginTop: '18px' } }, h('span', { class: 'muted small grow' }, `Added ${f.date(p.addedAt)}`),
        h('button', { class: 'btn sm danger', onclick: async () => {
          if (!await confirm(`Remove ${p.name}?`, 'It is only removed from the dashboard. No files are deleted.', { danger: true, okLabel: 'Remove' })) return;
          await guarded(() => api('projects.remove', p.id));
          await afterChange(null);
        } }, 'Remove from dashboard')));
    requestAnimationFrame(() => stackedBars(chart, { height: 170, keys: ['tokens'], colorFor: () => p.color || 'var(--series-1)',
      days: keys.map((k) => ({ date: k, byModel: { tokens: (p.t.days[k] && p.t.days[k].tokens) || 0 } })) }));
  }

  function drawSessions(p, body) {
    if (!p.own.length) { body.append(h('div', { class: 'empty' }, p.path ? 'No Claude Code sessions in this folder yet.' : 'Clone the repo or point it at a folder to see sessions.')); return; }
    const own = [...p.own].sort((a, b) => (b.end || 0) - (a.end || 0));
    body.append(h('div', { class: 'row muted small', style: { margin: '2px 10px 6px' } },
      h('span', { class: 'grow' }, `${own.length} sessions`), h('span', null, `${activeLabel(p.t.activeMs)} active · ${f.usd(p.t.costUsd)}`)));
    for (const x of own.slice(0, 100)) {
      body.append(h('a', { class: 'sess-row', href: `#/session/${x.id}` },
        h('div', { class: 'ellipsis' }, x.title || x.id),
        h('div', { class: 'row muted small', style: { gap: '10px' } },
          h('span', { title: f.datetime(x.start) }, f.datetime(x.start)),
          x.gitBranch ? h('span', { class: 'mono' }, x.gitBranch) : null, h('div', { class: 'grow' }),
          h('span', { title: 'Active time' }, `⏱ ${activeLabel(x.activeMs)}`),
          h('span', null, `${f.tokens(f.totalTokens(x.tokens))} tok`), h('span', { class: 'sess-cost' }, f.usd(x.costUsd)))));
    }
    if (own.length > 100) body.append(h('div', { class: 'muted small', style: { margin: '8px 10px' } }, `Showing the latest 100 of ${own.length}.`));
  }

  async function drawClaudeMd(p, body, hasDir) {
    if (!hasDir) { body.append(h('div', { class: 'empty' }, 'CLAUDE.md lives in the project folder. Clone the repo or point the project at a folder first.')); return; }
    const file = p.local.claudeMdPath;
    const original = p.local.hasClaudeMd ? (await api('file.read', file)) || '' : null;
    const view = h('div');
    const showView = () => {
      clear(view);
      if (original == null) {
        view.append(h('div', { class: 'empty' }, 'No CLAUDE.md in this project yet. It tells Claude Code how to work here: commands, conventions and things to avoid.'),
          h('button', { class: 'btn primary sm', onclick: () => showEdit(STARTER(p), '') }, 'Create CLAUDE.md'));
        return;
      }
      view.append(h('div', { class: 'row' }, h('span', { class: 'muted small mono grow ellipsis', title: file }, file),
        h('button', { class: 'btn sm', onclick: () => showEdit(original, original) }, 'Edit')),
        h('div', { class: 'md', style: { marginTop: '8px' }, html: md(original) }));
    };
    const showEdit = (text, expected) => {
      const ta = h('textarea', { rows: 22 }); ta.value = text;
      clear(view).append(ta, h('div', { class: 'row', style: { marginTop: '8px', gap: '6px' } }, h('div', { class: 'grow' }),
        h('button', { class: 'btn sm', onclick: showView }, 'Cancel'),
        h('button', { class: 'btn sm primary', onclick: () => guarded(async () => {
          await api('config.write', file, ta.value, false, expected);
          await reload(); drawGrid(); drawPanel();
        }, 'CLAUDE.md saved') }, 'Save')));
      ta.focus();
    };
    showView();
    body.append(view);
  }

  function drawNotes(p, body) {
    const notes = h('textarea', { rows: 8, class: 'notes', placeholder: 'Anything worth remembering about this project: status, next steps, ideas…' });
    notes.value = p.notes || '';
    let links = p.links.map((l) => ({ ...l }));
    const list = h('div');
    const label = h('input', { type: 'text', placeholder: 'Label (optional)', style: { width: '140px' } });
    const url = h('input', { type: 'text', placeholder: 'https://…', style: { flex: '1' } });
    const status = h('span', { class: 'muted small' });
    const save = () => guarded(async () => {
      await api('projects.update', p.id, { notes: notes.value, links });
      const np = (await api('projects.list')).find((x) => x.id === p.id);
      if (np) { p.notes = np.notes; p.links = np.links; links = np.links.map((l) => ({ ...l })); const r = rows.find((x) => x.id === p.id); if (r) Object.assign(r, { notes: np.notes, links: np.links }); }
      status.textContent = 'Saved'; drawLinks();
    });
    const drawLinks = () => {
      clear(list);
      if (!links.length) list.append(h('div', { class: 'muted small', style: { margin: '4px 0' } }, 'No links yet: docs, the deployed site, a board, a design file…'));
      links.forEach((l, i) => list.append(h('div', { class: 'link-row' },
        h('a', { href: l.url, target: '_blank', class: 'grow ellipsis' }, l.label || l.url.replace(/^https?:\/\//, '')),
        h('button', { class: 'star', title: 'Remove link', onclick: () => { links.splice(i, 1); drawLinks(); save(); } }, '✕'))));
    };
    const addLink = () => {
      const u = url.value.trim();
      if (!/^https?:\/\//i.test(u)) { toast('Links need to start with http:// or https://', 'error'); return; }
      links.push({ label: label.value.trim(), url: u }); label.value = ''; url.value = '';
      drawLinks(); save();
    };
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter') addLink(); });
    notes.addEventListener('input', () => { status.textContent = 'Unsaved changes'; });
    drawLinks();
    body.append(h('h2', { style: { marginTop: '4px' } }, 'Notes'), notes,
      h('div', { class: 'row', style: { marginTop: '6px' } }, status, h('div', { class: 'grow' }), h('button', { class: 'btn sm primary', onclick: save }, 'Save notes')),
      h('h2', { style: { marginTop: '18px' } }, 'Links'), list,
      h('div', { class: 'row', style: { marginTop: '8px', gap: '6px', flexWrap: 'nowrap' } }, label, url, h('button', { class: 'btn sm', onclick: addLink }, 'Add')));
  }

  search.addEventListener('input', debounce(drawGrid, 100));
  const onKey = (e) => { if (e.key === 'Escape' && openKey && !document.querySelector('.modal-bg, .palette-bg')) closeProject(); };
  document.addEventListener('keydown', onKey);

  rebuild();
  drawGrid();
  // Open the project named in the link. (The sidebar's Projects link points at the last open
  // project, so returning to this page reopens it while Back to a bare #/projects still closes it.)
  if (param && rows.some((r) => r.key === param)) openProject(param, false);
  else if (param) history.replaceState(null, '', '#/projects');

  return () => document.removeEventListener('keydown', onKey);
}

function kpiTile(label, value) {
  return h('div', { class: 'mini-kpi' }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, value));
}
