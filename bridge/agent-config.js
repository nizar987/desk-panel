#!/usr/bin/env node
// Adds or removes the desk panel hooks in an agent's hook config, leaving every other setting and hook alone:
// Claude Code ~/.claude/settings.json, Codex ~/.codex/hooks.json, Gemini CLI ~/.gemini/settings.json.
// All three use the same { hooks: { Event: [{ matcher, hooks: [{ type, command, timeout }] }] } } shape.
// CLI: node agent-config.js add|remove <config.json> <desk-hook path> [claude|codex|gemini]
// A desk-hook.js path (Windows, Linux) is run with node: the command becomes `"node" "desk-hook.js" Event agent`.
// Claude Code also gets desk-hook as its status line, which carries the usage limits, unless one is already set.
// Prints the new JSON; install.sh and uninstall.sh show the diff and write it only after the user agrees.
'use strict';
const fs = require('fs');

// Per agent: event -> hook timeout, and the matcher that means "every tool". PermissionRequest waits for the panel,
// so its limit is a day. Gemini has no hook that can answer its permission prompt, so it is shown, not answered.
const AGENTS = {
  claude: { matcher: '*', events: { SessionStart: 5, UserPromptSubmit: 5, PreToolUse: 5, PermissionRequest: 86400, Notification: 5, Stop: 5, SessionEnd: 5 } },
  codex: { matcher: '', events: { SessionStart: 5, UserPromptSubmit: 5, PreToolUse: 5, PermissionRequest: 86400, Stop: 5, SessionEnd: 1 } }, // seconds; SessionEnd max 3
  gemini: { matcher: '.*', events: { SessionStart: 5000, BeforeAgent: 5000, BeforeTool: 5000, Notification: 5000, AfterAgent: 5000, SessionEnd: 5000 } }, // milliseconds
};
const EVENTS = AGENTS.claude.events;
const TOOL_EVENTS = new Set(['PreToolUse', 'PermissionRequest', 'BeforeTool']);
const isOurs = (h, hook) => h && typeof h.command === 'string' && h.command.includes(hook);

// shortcut: an event list that was already empty before install is dropped on remove; harmless for Claude.
function removeHooks(settings, hook) {
  const next = structuredClone(settings);
  if (isOurs(next.statusLine, hook)) delete next.statusLine;
  if (!next.hooks || typeof next.hooks !== 'object') return next;
  let changed = false;
  for (const [event, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) continue;
    const ours = groups.some(g => Array.isArray(g.hooks) && g.hooks.some(h => isOurs(h, hook)));
    if (!ours) continue;
    changed = true;
    const kept = groups.flatMap(g => {
      const hooks = Array.isArray(g.hooks) ? g.hooks : [];
      if (!hooks.some(h => isOurs(h, hook))) return [g];
      const rest = hooks.filter(h => !isOurs(h, hook));
      return rest.length ? [{ ...g, hooks: rest }] : [];
    });
    if (kept.length) next.hooks[event] = kept;
    else delete next.hooks[event];
  }
  if (changed && !Object.keys(next.hooks).length) delete next.hooks;
  return next;
}

// runner: the program that starts the hook (node for desk-hook.js), or none when the hook runs by itself.
function addHooks(settings, hook, agent = 'claude', runner = '') {
  const { matcher, events } = AGENTS[agent];
  const run = runner ? `"${runner}" "${hook}"` : `"${hook}"`;
  const base = removeHooks(settings, hook); // running install twice does not add the hooks twice
  const hooks = { ...(base.hooks || {}) };
  for (const [event, timeout] of Object.entries(events)) {
    const entry = { ...(TOOL_EVENTS.has(event) ? { matcher } : {}), hooks: [{ type: 'command', command: `${run} ${event} ${agent}`, timeout }] };
    hooks[event] = [...(hooks[event] || []), entry];
  }
  const statusLine = agent === 'claude' && !base.statusLine ? { statusLine: { type: 'command', command: `${run} StatusLine claude` } } : {};
  return { ...base, hooks, ...statusLine };
}

if (require.main === module) {
  const [mode, file, hook, agent = 'claude'] = process.argv.slice(2);
  if (!['add', 'remove'].includes(mode) || !file || !hook || !AGENTS[agent]) {
    console.error('usage: agent-config.js add|remove <config.json> <desk-hook path> [claude|codex|gemini]');
    process.exit(2);
  }
  const settings = JSON.parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}'); // bad JSON throws: nothing is written
  process.stdout.write(`${JSON.stringify((mode === 'add' ? addHooks(settings, hook, agent, hook.endsWith('.js') ? process.execPath : '') : removeHooks(settings, hook)), null, 2)}\n`);
}

module.exports = { addHooks, removeHooks, EVENTS, AGENTS };
