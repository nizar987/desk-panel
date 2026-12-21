#!/usr/bin/env node
// Desk panel installer for Windows and Linux (the Mac uses ../install.sh). Run it with Node from the repository:
//   node desktop/install.mjs          puts the bridge in ~/.desk-panel and adds the agent hooks
//   node desktop/install.mjs remove   takes the agent hooks out again (~/.desk-panel stays)
// The desktop app starts the bridge itself, so nothing here runs at login. Every agent config change is shown first
// and written only after the user agrees, with a backup in ~/.desk-panel/backup.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { addHooks, removeHooks } = createRequire(import.meta.url)(path.join(ROOT, 'bridge/agent-config.js'));
const DIR = process.env.DESK_PANEL_DIR || path.join(os.homedir(), '.desk-panel');
const BRIDGE_FILES = ['server.js', 'agent-config.js', 'prayer.js', 'settings.js', 'quota.js', 'ci.js', 'desk-hook.js'];
const SOUNDS = ['adzan.mp3', 'adzan-subuh.mp3'];
// Forward slashes: the hook command is run by bash (Git Bash), cmd or PowerShell, and all of them take these.
const slash = p => p.split(path.sep).join('/');
const HOOK = slash(path.join(DIR, 'desk-hook.js'));
const NODE = slash(process.execPath);
const AGENTS = [
  ['claude', path.join(os.homedir(), '.claude', 'settings.json'), true],
  ['codex', path.join(os.homedir(), '.codex', 'hooks.json'), fs.existsSync(path.join(os.homedir(), '.codex'))],
  ['gemini', path.join(os.homedir(), '.gemini', 'settings.json'), fs.existsSync(path.join(os.homedir(), '.gemini'))],
];

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const yes = async q => /^y$/i.test((await rl.question(`${q} [y/N] `)).trim());
const readConfig = file => JSON.parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}'); // bad JSON throws: nothing written

function setupDir() {
  console.log(`1/3 Menyiapkan ${DIR}`);
  fs.mkdirSync(path.join(DIR, 'backup'), { recursive: true, mode: 0o700 });
  const token = path.join(DIR, 'token');
  if (!fs.existsSync(token) || !fs.readFileSync(token, 'utf8').trim()) {
    fs.writeFileSync(token, `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  }
  BRIDGE_FILES.forEach(f => fs.copyFileSync(path.join(ROOT, 'bridge', f), path.join(DIR, f)));
  fs.writeFileSync(path.join(DIR, 'node-path'), `${process.execPath}\n`); // the app starts the bridge with this Node
  SOUNDS.filter(f => fs.existsSync(path.join(ROOT, f))).forEach(f => fs.copyFileSync(path.join(ROOT, f), path.join(DIR, f)));
  if (!fs.existsSync(path.join(DIR, 'adzan.mp3'))) console.log(`   Belum ada suara adzan: taruh adzan.mp3 (dan adzan-subuh.mp3 kalau mau) di ${DIR}.`);
  // No Location Services here: the place for the prayer times is set by hand.
  const settings = path.join(DIR, 'settings.json');
  if (!fs.existsSync(settings)) {
    fs.writeFileSync(settings, `${JSON.stringify({ city: 'Jakarta', lat: -6.2088, lon: 106.8456, autoLocation: false }, null, 2)}\n`, { mode: 0o600 });
  }
  console.log(`   Jadwal salat memakai kota di ${settings} (awalnya Jakarta). Ubah city, lat, dan lon di sana.`);
}

// Shows which hook commands change in an agent's config, then writes it after a yes.
async function updateHooks(agent, file, next) {
  const before = readConfig(file);
  const after = next(before);
  if (JSON.stringify(before) === JSON.stringify(after)) return console.log(`   ${agent}: ${file} tidak berubah.`);
  const commands = o => new Set(Object.values(o.hooks || {}).flat().flatMap(g => (g.hooks || []).map(h => h.command)).concat(o.statusLine ? [o.statusLine.command] : []));
  const [a, b] = [commands(before), commands(after)];
  console.log(`   ${agent}: ${file}`);
  [...b].filter(c => !a.has(c)).forEach(c => console.log(`     + ${c}`));
  [...a].filter(c => !b.has(c)).forEach(c => console.log(`     - ${c}`));
  if (!(await yes(`   Tulis perubahan di atas ke ${file}?`))) return console.log('   Dilewati.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(DIR, 'backup', `${agent}-config.${stamp}.json`));
  fs.writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`);
  console.log(`   Ditulis. Backup ada di ${path.join(DIR, 'backup')}.`);
}

async function install() {
  setupDir();
  console.log('2/3 Memasang hooks agent (Claude Code, Codex, Gemini CLI)');
  for (const [agent, file, present] of AGENTS) if (present) await updateHooks(agent, file, c => addHooks(c, HOOK, agent, NODE));
  console.log('   Sesi baru akan memakai hooks ini. Codex dan Gemini meminta kamu menyetujui hooks baru lewat /hooks.');
  console.log('3/3 Aplikasi panel');
  console.log('   Pasang Desk Panel dari hasil build (desktop/src-tauri/target/release/bundle), lalu buka. Aplikasi itu menjalankan bridge sendiri.');
}

async function remove() {
  console.log('Melepas hooks desk panel');
  for (const [agent, file] of AGENTS) if (fs.existsSync(file)) await updateHooks(agent, file, c => removeHooks(c, HOOK));
  console.log(`Folder ${DIR} dibiarkan.`);
}

try {
  await (process.argv[2] === 'remove' ? remove() : install());
} catch (e) {
  console.error(`Gagal: ${e.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
