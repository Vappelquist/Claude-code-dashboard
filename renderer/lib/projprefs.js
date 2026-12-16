// Project pins, recently opened projects and the last open project, kept in localStorage
// (the app's own Electron profile, so they survive restarts). Changes fire 'projprefs-changed'.
// Projects are keyed by folder path (or repo URL for a link-only project): see projmatch.projectKey.
const KEY = 'ccd.projects';
const MAX_RECENT = 5;

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { pins: v.pins || [], recent: v.recent || [], last: v.last || null, names: v.names || {} };
  } catch { return { pins: [], recent: [], last: null, names: {} }; }
}
function write(v) {
  localStorage.setItem(KEY, JSON.stringify(v));
  window.dispatchEvent(new Event('projprefs-changed'));
}

export const pins = () => read().pins;
export const recent = () => read().recent;
export const lastOpen = () => read().last;
export const isPinned = (key) => read().pins.includes(key);
export const nameOf = (key) => read().names[key] || String(key).split(/[\\/]/).filter(Boolean).pop() || key;

export function togglePin(key) {
  const v = read();
  v.pins = v.pins.includes(key) ? v.pins.filter((p) => p !== key) : [...v.pins, key];
  write(v);
}

/** Record that a project was opened: it becomes the last open one and moves to the front of recent. */
export function opened(key, name) {
  const v = read();
  v.last = key;
  v.recent = [key, ...v.recent.filter((p) => p !== key)].slice(0, MAX_RECENT);
  if (name) v.names[key] = name;
  write(v);
}

export function closed() {
  const v = read();
  v.last = null;
  write(v);
}

/** Forget pins, recents and names of projects that are no longer on the dashboard. names: key -> current name. */
export function prune(names) {
  const v = read();
  const keep = (k) => Object.prototype.hasOwnProperty.call(names, k);
  const next = { pins: v.pins.filter(keep), recent: v.recent.filter(keep), last: v.last && keep(v.last) ? v.last : null, names: { ...names } };
  if (JSON.stringify(next) !== JSON.stringify(v)) write(next);
}

export const projectHref = (key) => `#/projects/${encodeURIComponent(key)}`;
