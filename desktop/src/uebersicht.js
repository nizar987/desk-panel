// Stands in for Übersicht's `uebersicht` module, so the widget's JSX runs unchanged in the desktop app.
import React from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toAction } from './commands.js';

export { React };

// The widget's shell commands, done by the app (see commands.js). Rejects like Übersicht's run on a bad command.
export async function run(cmd) {
  const a = toAction(cmd);
  if (!a) throw new Error(`unknown command: ${cmd}`);
  if (a.bridge) return invoke('bridge_post', a.bridge);
  if (a.media) return invoke('media', a.media);
  if (a.focus) return invoke('focus_terminal', a.focus);
  return '';
}
