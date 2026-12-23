// The phone app: pairs with the computer by QR code, then shows its panel as Tawar's room (room.jsx).
// The Rust side (src-tauri/src/link.rs) keeps the token and talks to the computer; this page never sees either.
import '@fontsource-variable/baloo-2/wght.css';
import React, { useCallback, useEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { cancel, Format, requestPermissions, scan } from '@tauri-apps/plugin-barcode-scanner';
import * as W from '../../widget/desk-panel.widget/index.jsx';
import { PanelRoom, Room } from './room.jsx';
import { words } from './text.js';

const AWAY_AFTER_MS = 4000; // a hiccup this short keeps the panel up
const SURE_MS = 4000;
const NOTE_MS = 4000;
const ERRORS = ['link', 'expired', 'away', 'camera', 'revoked'];
const errorKey = e => `e_${ERRORS.includes(e) ? e : 'failed'}`;
const phoneLang = navigator.language.toLowerCase().startsWith('id') ? 'id' : 'en';
// "... (Linux; Android 16; Pixel 9 Build/...)" -> "Pixel 9"
const phoneName = () => (/iPhone|iPad/.exec(navigator.userAgent) || [])[0] || (/Android [^;]+; ([^;)]+?)(?: Build\/|\))/.exec(navigator.userAgent) || [])[1] || 'HP';

function Connect({ error, onPaired }) {
  const s = words(phoneLang);
  const [step, setStep] = useState('idle'); // idle | scan | pair
  const [problem, setProblem] = useState(error);
  useEffect(() => {
    document.documentElement.classList.toggle('scanning', step === 'scan');
    return () => document.documentElement.classList.remove('scanning');
  }, [step]);
  const start = async () => {
    setProblem('');
    try {
      if ((await requestPermissions()) !== 'granted') throw 'camera';
      setStep('scan');
      const { content } = await scan({ windowed: true, formats: [Format.QRCode] });
      setStep('pair');
      onPaired(await invoke('pair', { link: content, name: phoneName() }));
    } catch (e) {
      setStep(was => { if (was !== 'cancelled') setProblem(errorKey(e)); return 'idle'; });
    }
  };
  const stop = () => { setStep('cancelled'); cancel().catch(() => {}).finally(() => setStep('idle')); };
  if (step === 'scan') {
    return (
      <div className="dp scan"><style>{W.CSS}</style><div className="hole" /><p>{s.aim}</p><button className="btn" onClick={stop}>{s.cancel}</button></div>
    );
  }
  return (
    <Room mood="lambai">
      <h1>{s.title}</h1>
      <ol>{s.steps.map(x => <li key={x}>{x}</li>)}</ol>
      {problem && <div className="note" role="alert">{s[problem]}</div>}
      <button className="btn yes wide" disabled={step !== 'idle'} onClick={start}>{step === 'pair' ? s.connecting : s.scan}</button>
    </Room>
  );
}

function Disconnect({ s, onDone }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return undefined;
    const id = setTimeout(() => setSure(false), SURE_MS);
    return () => clearTimeout(id);
  }, [sure]);
  return <button className="more" onClick={() => (sure ? invoke('forget').finally(onDone) : setSure(true))}>{sure ? s.sure : s.disconnect}</button>;
}

const reduce = (state, ev) => W.updateState(ev, state);

// Asks the computer once a second, only while the app is on screen: the computer holds permission requests for a phone
// that asks, so one in a pocket must not.
function usePanel(dispatch, onRevoked) {
  const [okAt, setOkAt] = useState(0);
  const [away, setAway] = useState(false);
  useEffect(() => {
    let busy = false;
    let since = Date.now();
    let live = true;
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const output = await invoke('panel');
        if (!live) return;
        since = Date.now();
        dispatch({ type: 'UB/COMMAND_RAN', output });
        setOkAt(since);
        setAway(false);
      } catch (e) {
        if (live && e === 'revoked') onRevoked();
        else if (live && Date.now() - since > AWAY_AFTER_MS) setAway(true);
      } finally { busy = false; }
    };
    const shown = () => { since = Date.now(); tick(); };
    tick();
    const id = setInterval(tick, W.refreshFrequency);
    document.addEventListener('visibilitychange', shown);
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', shown); };
  }, [dispatch, onRevoked]);
  return { ready: okAt > 0 && !away };
}

function Panel({ computer, onLeave }) {
  const [state, dispatch] = useReducer(reduce, { ...W.initialState, lang: phoneLang });
  const revoked = useCallback(() => onLeave('e_revoked'), [onLeave]);
  const { ready } = usePanel(dispatch, revoked);
  const [note, setNote] = useState(0);
  const s = words(state.lang);
  useEffect(() => {
    const failed = () => setNote(Date.now());
    window.addEventListener('not-sent', failed);
    return () => window.removeEventListener('not-sent', failed);
  }, []);
  useEffect(() => { document.documentElement.lang = state.lang; }, [state.lang]);
  const leave = <Disconnect s={s} onDone={() => onLeave('')} />;
  if (!ready || !state.data) {
    return (
      <Room mood="ngantuk" dim>
        <h1 role="status">{s.looking(computer)}</h1>
        <p>{s.lookingWhy}</p>
        {leave}
      </Room>
    );
  }
  return (
    <PanelRoom state={state} dispatch={dispatch} note={Date.now() - note < NOTE_MS && s.notSent}
      foot={<div className="kv"><span className="mute">{s.connected(computer)}</span>{leave}</div>} />
  );
}

function App() {
  const [link, setLink] = useState(null); // null: not known yet | { computer, error }
  useEffect(() => { invoke('paired').then(computer => setLink({ computer, error: '' }), () => setLink({ computer: null, error: '' })); }, []);
  const leave = useCallback(error => setLink({ computer: null, error }), []);
  if (!link) return null;
  return link.computer === null
    ? <Connect error={link.error} onPaired={computer => setLink({ computer, error: '' })} />
    : <Panel computer={link.computer} onLeave={leave} />;
}

createRoot(document.getElementById('root')).render(<App />);
