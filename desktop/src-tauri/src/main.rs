// Desk panel for Windows and Linux: the Übersicht widget in a small window that stays above the others, with the data
// panel.sh gives on the Mac, the bridge kept running, notifications, a tray menu and start at login.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod media;
mod setup;
mod stats;
mod terminal;
mod window;

use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewWindow};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

// Only these bridge calls come from the panel; the rest of the bridge is for hooks and the app itself.
const PANEL_POSTS: [&str; 5] = ["decide", "settings", "adzan", "focus", "phone"];
const ADZAN_FILES: [&str; 2] = ["adzan.mp3", "adzan-subuh.mp3"];

static KEEPER: bridge::Keeper = bridge::Keeper(Mutex::new(None));

struct Panel {
    stats: Mutex<stats::Stats>,
    seen_notice: Mutex<Option<u64>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// The widget's command: what panel.sh prints on the Mac, as one JSON line. The /alive call tells the bridge the
// panel is on screen, so it holds permission requests for it (the floater's heartbeat on the Mac).
#[tauri::command(async)]
fn panel(app: AppHandle, st: State<'_, Panel>) -> String {
    let _ = bridge::post("alive", &json!({}), 300);
    let state: Value = bridge::get("state?float=1", 500)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    show_notices(&app, &state, &st.seen_notice);
    let mut data = lock(&st.stats).sample();
    data["music"] = media::now_playing();
    if state["phone"]["on"] == true {
        feed_phones(&data);
    }
    data["mediaHint"] = Value::Null;
    data["bridge"] = state;
    data.to_string()
}

// Phones get this computer's numbers through the bridge, which answers "<act> <player>" when a music button was pressed on one.
fn feed_phones(data: &Value) {
    let answer = bridge::post("computer", data, 500).unwrap_or_default();
    if let Some((act, ctl)) = answer.split_once(' ') {
        if let Err(e) = media::control(ctl, act) {
            eprintln!("desk panel: music button from a phone failed: {e}");
        }
    }
}

// The bridge's notifications (it cannot show them itself here). Ones already there when the app starts are skipped.
fn show_notices(app: &AppHandle, state: &Value, seen: &Mutex<Option<u64>>) {
    let Some(list) = state.get("notices").and_then(Value::as_array) else {
        return;
    };
    let newest = list
        .iter()
        .filter_map(|n| n["id"].as_u64())
        .max()
        .unwrap_or(0);
    let mut seen = lock(seen);
    if let Some(last) = *seen {
        for n in list
            .iter()
            .filter(|n| n["id"].as_u64().is_some_and(|id| id > last))
        {
            let (title, body) = (
                n["title"].as_str().unwrap_or("Desk panel"),
                n["msg"].as_str().unwrap_or(""),
            );
            if let Err(e) = app.notification().builder().title(title).body(body).show() {
                eprintln!("desk panel: notification failed: {e}");
            }
        }
    }
    *seen = Some(newest); // also after a bridge restart, when the ids start again from 1
}

#[tauri::command(async)]
fn bridge_post(path: String, body: Value) -> Result<Value, String> {
    if !PANEL_POSTS.contains(&path.as_str()) {
        return Err(format!("not allowed: {path}"));
    }
    let text = bridge::post(&path, &body, 2000)?;
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

#[tauri::command(async)]
fn media(ctl: String, act: String) -> Result<(), String> {
    media::control(&ctl, &act)
}

// A click on a session row: brings the terminal that session runs in to the front.
#[tauri::command(async)]
fn focus_terminal(pids: Vec<u32>) -> Result<(), String> {
    terminal::focus(&pids)
}

// The adzan file for the window to play; only the two names the bridge may give.
#[tauri::command]
fn adzan_path(file: String) -> Result<String, String> {
    if !ADZAN_FILES.contains(&file.as_str()) {
        return Err(format!("not an adzan file: {file}"));
    }
    Ok(bridge::dir().join(file).to_string_lossy().into_owned())
}

#[tauri::command]
fn fit(win: WebviewWindow, place: State<'_, window::Place>, w: f64, h: f64) -> Result<(), String> {
    if !(w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0) {
        return Err("bad size".into());
    }
    window::fit(&win, &place, w, h)
}

#[tauri::command]
fn drag_start(win: WebviewWindow, place: State<'_, window::Place>) -> Result<(), String> {
    window::drag_start(&win, &place)
}

#[tauri::command]
fn drag_move(
    win: WebviewWindow,
    place: State<'_, window::Place>,
    dx: f64,
    dy: f64,
) -> Result<(), String> {
    window::drag_move(&win, &place, dx, dy)
}

#[tauri::command]
fn drag_end(win: WebviewWindow, place: State<'_, window::Place>) -> Result<(), String> {
    window::drag_end(&win, &place)
}

#[tauri::command]
fn reset_position(win: WebviewWindow, place: State<'_, window::Place>) -> Result<(), String> {
    window::reset(&win, &place)
}

// The panel's language for the tray menu, from the bridge's settings file.
pub fn english() -> bool {
    std::fs::read_to_string(bridge::dir().join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .is_some_and(|v| v["lang"] == "en")
}

fn tray(app: &tauri::App) -> tauri::Result<()> {
    let en = english();
    let center = MenuItem::with_id(
        app,
        "center",
        if en {
            "Back to the middle"
        } else {
            "Kembalikan ke tengah"
        },
        true,
        None::<&str>,
    )?;
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    let login = CheckMenuItem::with_id(
        app,
        "login",
        if en {
            "Open at login"
        } else {
            "Buka saat login"
        },
        true,
        on,
        None::<&str>,
    )?;
    let hooks = MenuItem::with_id(
        app,
        "hooks",
        if en {
            "Agent hooks…"
        } else {
            "Hook agent…"
        },
        setup::BUNDLED,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "quit",
        if en { "Quit" } else { "Keluar" },
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&center, &login, &hooks, &quit])?;
    let toggle = login.clone();
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Desk panel")
        .menu(&menu)
        .on_menu_event(move |app, ev| match ev.id().as_ref() {
            "center" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = window::reset(&w, &app.state::<window::Place>());
                }
            }
            "login" => {
                let al = app.autolaunch();
                let was = al.is_enabled().unwrap_or(false);
                if let Err(e) = if was { al.disable() } else { al.enable() } {
                    eprintln!("desk panel: start at login not changed: {e}");
                }
                let _ = toggle.set_checked(al.is_enabled().unwrap_or(was));
            }
            "hooks" => setup::from_tray(app),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

// Like the Mac's LaunchAgent, the panel opens at login; the first run turns that on, the tray menu turns it off.
fn first_run(app: &tauri::App) {
    if cfg!(debug_assertions) {
        return; // a dev build never adds itself to the login items
    }
    let Ok(data) = app.path().app_data_dir() else {
        return;
    };
    let mark = data.join("first-run-done");
    if mark.exists() {
        return;
    }
    if let Err(e) = app.autolaunch().enable() {
        eprintln!("desk panel: start at login not set: {e}");
    }
    let _ = std::fs::create_dir_all(&data).and_then(|_| std::fs::write(mark, b""));
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {})) // a second copy just exits
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Panel {
            stats: Mutex::new(stats::Stats::new()),
            seen_notice: Mutex::new(None),
        })
        .manage(window::Place::load())
        .invoke_handler(tauri::generate_handler![
            panel,
            bridge_post,
            media,
            focus_terminal,
            adzan_path,
            fit,
            drag_start,
            drag_move,
            drag_end,
            reset_position
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // no Dock icon
            setup::at_start(app.handle(), &KEEPER);
            first_run(app);
            tray(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("desk panel failed to start")
        .run(|_, ev| {
            if let RunEvent::Exit = ev {
                KEEPER.stop();
            }
        });
}
