'use strict';
const { promptText } = require('./transcripts');

const fence = (lang, body) => '```' + lang + '\n' + body + '\n```';
const clip = (s, n = 4000) => (s.length > n ? s.slice(0, n) + '\n… (truncated)' : s);

function resultText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b) => (b && b.type === 'text' ? b.text : `[${b && b.type}]`)).join('\n');
  return JSON.stringify(c);
}

function exportMarkdown(session) {
  const out = [`# ${session.title || session.id}`, '',
    `- Session: \`${session.id}\``, `- Project: \`${session.cwd || session.projectKey}\``,
    session.gitBranch ? `- Branch: \`${session.gitBranch}\`` : null,
    session.start ? `- Started: ${new Date(session.start).toISOString()}` : null, ''].filter((x) => x !== null);
  let last = null;
  const header = (who) => { if (last !== who) { out.push(`## ${who}`, ''); last = who; } };
  for (const e of session.entries || []) {
    if (e.isSidechain) continue;
    if (e.type === 'user') {
      const p = promptText(e);
      if (p) { header('User'); out.push(p, ''); continue; }
      const c = e.message && Array.isArray(e.message.content) ? e.message.content : [];
      for (const b of c) if (b && b.type === 'tool_result') {
        header('Assistant');
        out.push(`<details><summary>Result${b.is_error ? ' (error)' : ''}</summary>`, '', fence('', clip(resultText(b.content))), '', '</details>', '');
      }
    } else if (e.type === 'assistant' && e.message && Array.isArray(e.message.content)) {
      for (const b of e.message.content) {
        if (!b) continue;
        if (b.type === 'text' && b.text) { header('Assistant'); out.push(b.text, ''); }
        else if (b.type === 'tool_use') { header('Assistant'); out.push(`**Tool: ${b.name}**`, '', fence('json', JSON.stringify(b.input, null, 2)), ''); }
      }
    }
  }
  return out.join('\n');
}

module.exports = { exportMarkdown };
