// Stands in for Übersicht's `uebersicht` module on the phone: the widget's shell commands become requests to the computer.
import React from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toAction } from '../../desktop/src/commands.js';

export { React };

export async function run(cmd) {
  const a = toAction(cmd);
  const post = a && (a.bridge || (a.media && { path: 'media', body: { act: a.media.act } }));
  if (!post) throw new Error(`unknown command: ${cmd}`);
  try {
    return await invoke('send', post);
  } catch (e) {
    window.dispatchEvent(new Event('not-sent')); // the widget drops errors; the phone says so (main.jsx)
    throw e;
  }
}
