'use strict';
const { readJsonl } = require('./transcripts');

function readHistory(file) {
  return readJsonl(file).items
    .filter((e) => e && typeof e.display === 'string')
    .map((e) => ({ text: e.display, timestamp: e.timestamp || 0, project: e.project || '', sessionId: e.sessionId || null }))
    .sort((a, b) => b.timestamp - a.timestamp);
}

function searchHistory(items, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter((i) => i.text.toLowerCase().includes(q) || i.project.toLowerCase().includes(q));
}

module.exports = { readHistory, searchHistory };
