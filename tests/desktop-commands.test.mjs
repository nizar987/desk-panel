// The desktop app's stand-in for the widget's shell scripts (desktop/src/commands.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { toAction, words } from '../desktop/src/commands.js';

const ID = '0123456789abcdef';

test('words keeps quoted parts together', () => {
  assert.deepEqual(words(`desk-panel.widget/media.sh 'Google Chrome' next`), ['desk-panel.widget/media.sh', 'Google Chrome', 'next']);
  assert.deepEqual(words(`open "$HOME/Applications/Dia Panel.app"`), ['open', '$HOME/Applications/Dia Panel.app']);
});

test('decide: allow, deny, terminal and answers, like decide.sh', () => {
  assert.deepEqual(toAction(`desk-panel.widget/decide.sh ${ID} allow`), { bridge: { path: 'decide', body: { id: ID, decision: 'allow' } } });
  assert.deepEqual(toAction(`desk-panel.widget/decide.sh ${ID} answer '0;1,2'`),
    { bridge: { path: 'decide', body: { id: ID, decision: 'answer', answers: [[0], [1, 2]] } } });
  assert.equal(toAction(`desk-panel.widget/decide.sh nothex allow`), null);
  assert.equal(toAction(`desk-panel.widget/decide.sh ${ID} approve`), null);
  assert.equal(toAction(`desk-panel.widget/decide.sh ${ID} answer '0;1;2;3;4'`), null); // at most 4 questions
  assert.equal(toAction(`desk-panel.widget/decide.sh ${ID} answer '$(id)'`), null);
});

test('settings: every action settings.sh knows, nothing else', () => {
  const s = args => toAction(`desk-panel.widget/settings.sh ${args}`);
  assert.deepEqual(s('lang en'), { bridge: { path: 'settings', body: { lang: 'en' } } });
  assert.deepEqual(s('adzan off'), { bridge: { path: 'settings', body: { adzan: false } } });
  assert.deepEqual(s('pill status,cpu'), { bridge: { path: 'settings', body: { pill: ['status', 'cpu'] } } });
  assert.deepEqual(s('pill'), { bridge: { path: 'settings', body: { pill: [] } } });
  assert.deepEqual(s('stop'), { bridge: { path: 'adzan', body: { action: 'stop' } } });
  assert.deepEqual(s('test fajr'), { bridge: { path: 'adzan', body: { action: 'test', prayer: 'fajr' } } });
  assert.deepEqual(s('focus start'), { bridge: { path: 'focus', body: { action: 'start' } } });
  assert.equal(s('lang fr'), null);
  assert.equal(s('pill a,b,c,d,e,f,g,h'), null); // more than 7
  assert.equal(s('pill CPU'), null);
  assert.deepEqual(s('token github gho_abc12345'), { bridge: { path: 'settings', body: { githubToken: 'gho_abc12345' } } });
  assert.deepEqual(s('token gitlab clear'), { bridge: { path: 'settings', body: { gitlabToken: '' } } });
  assert.deepEqual(s('gitlabhost git.acme.io'), { bridge: { path: 'settings', body: { gitlabHost: 'git.acme.io' } } });
  assert.equal(s('token github short'), null);
  assert.equal(s('token bitbucket gho_abc12345'), null);
  assert.deepEqual(s('gitlabhost git.acme.io:8443'), { bridge: { path: 'settings', body: { gitlabHost: 'git.acme.io:8443' } } });
  assert.equal(s('gitlabhost Evil/Host'), null);
});

test('media goes to the app; Mac-only commands do nothing', () => {
  assert.deepEqual(toAction(`desk-panel.widget/media.sh 'Spotify.exe' playpause`), { media: { ctl: 'Spotify.exe', act: 'playpause' } });
  assert.equal(toAction(`desk-panel.widget/media.sh 'Spotify' stop`), null);
  assert.deepEqual(toAction('desk-panel.widget/focus.sh com.apple.Terminal ttys001'), { none: true });
  assert.equal(toAction('rm -rf /'), null);
});

test('every command the widget sends is one the desktop app knows', async () => {
  const fs = await import('node:fs');
  const dir = new URL('../widget/desk-panel.widget/', import.meta.url);
  const files = ['index.jsx', ...fs.readdirSync(new URL('lib/', dir)).filter(f => f.endsWith('.jsx')).map(f => `lib/${f}`)];
  const heads = new Set();
  for (const f of files) {
    for (const m of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/run\(\s*[`'"]([^\s`'"$]+)/g)) heads.add(m[1]);
  }
  // A new script here needs a case in desktop/src/commands.js, or the button does nothing on Windows and Linux.
  assert.deepEqual([...heads].sort(), ['desk-panel.widget/decide.sh', 'desk-panel.widget/focus.sh', 'desk-panel.widget/media.sh',
    'desk-panel.widget/settings.sh', 'open']);
});

test('the rest of settings.sh and the players Windows and Linux report', () => {
  const s = args => toAction(`desk-panel.widget/settings.sh ${args}`);
  assert.deepEqual(s('lang id'), { bridge: { path: 'settings', body: { lang: 'id' } } });
  assert.deepEqual(s('adzan on'), { bridge: { path: 'settings', body: { adzan: true } } });
  assert.deepEqual(s('test'), { bridge: { path: 'adzan', body: { action: 'test' } } });
  assert.deepEqual(s('focus stop'), { bridge: { path: 'focus', body: { action: 'stop' } } });
  for (const ctl of ['Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', 'org.mpris.MediaPlayer2.firefox.instance_1_42']) {
    assert.deepEqual(toAction(`desk-panel.widget/media.sh '${ctl}' next`), { media: { ctl, act: 'next' } });
  }
  assert.deepEqual(toAction(`desk-panel.widget/decide.sh ${ID} terminal`), { bridge: { path: 'decide', body: { id: ID, decision: 'terminal' } } });
});
