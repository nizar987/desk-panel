// Runs the Übersicht widget in the desktop app's window, the way Übersicht and the Mac floating window do:
// the widget's command (panel data from the app) every refreshFrequency ms, its updateState and render as they are.
// The window is only as big as the panel and follows its size; outside it, clicks reach the apps below.
import React, { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import * as W from '../../widget/desk-panel.widget/index.jsx';

const WIDGET_ID = 'desk-panel-widget-index-jsx'; // the id Übersicht gives the widget, as the Mac floater expects
const DRAG_PX = 4; // a press that moves less than this stays a click
const ADZAN_FILE = /^adzan(-subuh)?\.mp3$/;

// The panel's 40vh would follow the window, which follows the panel: pin it to 40% of the screen instead.
document.documentElement.style.setProperty('--dp-max', `${Math.round(window.screen.availHeight * 0.4)}px`);

const reduce = (state, ev) => W.updateState(ev, state);

// The widget's command, once at a time: the app's `panel` gives what panel.sh prints on the Mac.
function usePanelData(dispatch) {
  useEffect(() => {
    let busy = false;
    const tick = () => {
      if (busy) return;
      busy = true;
      invoke('panel')
        .then(output => dispatch({ type: 'UB/COMMAND_RAN', output }))
        .catch(error => dispatch({ type: 'UB/COMMAND_RAN', error: String(error) }))
        .finally(() => { busy = false; });
    };
    tick();
    const id = setInterval(tick, W.refreshFrequency);
    return () => clearInterval(id);
  }, [dispatch]);
}

// Keeps the window the size of the panel; the app keeps its top (or bottom) edge and its middle in place.
function useFitWindow(root) {
  useLayoutEffect(() => {
    let watched = null;
    let shown = false;
    const fit = el => invoke('fit', { w: el.offsetWidth, h: el.offsetHeight }) // offset sizes skip the grow animation's scale
      .then(() => { if (!shown) { shown = true; return getCurrentWindow().show(); } })
      .catch(e => console.error('fit failed:', e));
    const ro = new ResizeObserver(entries => entries.forEach(e => fit(e.target)));
    // The panel element can be replaced (first data, a reload): watch whichever one is on the page.
    const mo = new MutationObserver(() => {
      const el = root.current && root.current.querySelector('.panel');
      if (el === watched) return;
      if (watched) ro.unobserve(watched);
      watched = el;
      if (el) ro.observe(el);
    });
    mo.observe(root.current, { childList: true, subtree: true });
    return () => { mo.disconnect(); ro.disconnect(); };
  }, [root]);
}

// Press and move to drag the panel; a press without moving stays a click. Double-click puts it back at the top middle.
// A click outside the panel (the window loses focus) shrinks it, like the Mac floater; the – button does the same.
function useWindowGestures(root) {
  useEffect(() => {
    const el = root.current;
    let press = null; // { x, y, dragging }
    let swallowClick = false;
    const down = e => {
      if (e.button !== 0 || e.target.closest('button, pre, input')) return;
      press = { x: e.screenX, y: e.screenY, dragging: false, id: e.pointerId };
    };
    const move = e => {
      if (!press || e.pointerId !== press.id) return;
      const dx = e.screenX - press.x, dy = e.screenY - press.y;
      if (!press.dragging) {
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        press.dragging = true;
        el.setPointerCapture(e.pointerId);
        invoke('drag_start');
      }
      invoke('drag_move', { dx, dy });
    };
    const up = e => {
      if (!press || e.pointerId !== press.id) return;
      if (press.dragging) { swallowClick = true; invoke('drag_end'); }
      press = null;
    };
    const click = e => { if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); } };
    const dbl = e => { if (!e.target.closest('button, input')) invoke('reset_position'); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    el.addEventListener('dblclick', dbl);
    const unlisten = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) document.querySelector(`#${WIDGET_ID} .panel:not(.hold) .shrink`)?.click();
    });
    return () => {
      ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'dblclick'].forEach((t, i) => el.removeEventListener(t, [down, move, up, up, dbl][i]));
      el.removeEventListener('click', click, true);
      unlisten.then(f => f());
    };
  }, [root]);
}

// The adzan, which the Mac bridge plays with afplay: here the bridge names the file and the window plays it.
// When it ends, the bridge hears so, as it would from afplay exiting.
function useAdzan(sound) {
  const audio = useRef(null);
  const key = sound ? `${sound.file}@${sound.at}` : '';
  useEffect(() => {
    if (!sound || !ADZAN_FILE.test(sound.file)) return undefined;
    let el;
    let stopped = false;
    const done = () => { if (!stopped) invoke('bridge_post', { path: 'adzan', body: { action: 'stop' } }).catch(() => {}); };
    invoke('adzan_path', { file: sound.file }).then(file => {
      if (stopped) return;
      el = new Audio(convertFileSrc(file));
      audio.current = el;
      el.addEventListener('ended', done);
      el.addEventListener('error', done);
      el.play().catch(e => { console.error('adzan failed:', e); done(); });
    });
    return () => { stopped = true; if (el) el.pause(); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

function Host() {
  const [state, dispatch] = useReducer(reduce, W.initialState);
  const root = useRef(null);
  usePanelData(dispatch);
  useFitWindow(root);
  useWindowGestures(root);
  const prayer = state.data && state.data.bridge ? state.data.bridge.prayer : null;
  useAdzan(prayer && prayer.sound);
  return <div id={WIDGET_ID} className="widget" ref={root}>{W.render(state, dispatch)}</div>;
}

createRoot(document.getElementById('root')).render(<Host />);
