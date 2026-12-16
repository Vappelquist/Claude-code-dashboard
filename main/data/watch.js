'use strict';
const fs = require('fs');

/** Watch a directory recursively; calls onChange (debounced). Returns a close() function. */
function watchDir(dir, onChange, debounceMs = 500) {
  let timer = null;
  let watcher = null;
  const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, debounceMs); };
  try {
    watcher = fs.watch(dir, { recursive: true }, fire);
    watcher.on('error', () => {});
  } catch {
    // Directory may not exist yet; fall back to polling.
    const iv = setInterval(fire, 5000);
    return () => clearInterval(iv);
  }
  return () => { clearTimeout(timer); if (watcher) watcher.close(); };
}

module.exports = { watchDir };
