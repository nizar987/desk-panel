// Desk panel on the phone: the page draws the panel, this side keeps the token and talks to the computer (link.rs).
mod link;
#[cfg(target_os = "android")]
mod notify;

use link::{Link, LinkError};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

// What the page may send to the computer; the computer has its own list too.
const SENDS: [&str; 4] = ["decide", "focus", "adzan", "media"];

const ANSWER: Duration = Duration::from_secs(15);

struct Current(Mutex<Option<Link>>);

impl Current {
    fn get(&self) -> Option<Link> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    // Saves the link (or its absence) in the app's private folder, then uses it.
    fn set(&self, app: &AppHandle, link: Option<Link>) -> Result<(), LinkError> {
        let file = file(app)?;
        match &link {
            Some(l) => l.save(&file)?,
            None if file.exists() => {
                std::fs::remove_file(&file).map_err(|e| LinkError::Failed(e.to_string()))?
            }
            None => {}
        }
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = link;
        Ok(())
    }
}

fn file(app: &AppHandle) -> Result<PathBuf, LinkError> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("computer.json"))
        .map_err(|e| LinkError::Failed(e.to_string()))
}

// The paired computer's name, or null.
#[tauri::command]
fn paired(cur: State<'_, Current>) -> Option<String> {
    cur.get().map(|l| l.computer)
}

// iOS asks about the local network at the first connection, and refuses every connection until the user has answered.
fn first_link(link: &str, name: &str) -> Result<Link, LinkError> {
    let started = Instant::now();
    loop {
        match link::pair(link, name) {
            Err(LinkError::Away) if cfg!(target_os = "ios") && started.elapsed() < ANSWER => {
                std::thread::sleep(Duration::from_secs(1))
            }
            done => return done,
        }
    }
}

#[tauri::command(async)]
fn pair(
    app: AppHandle,
    cur: State<'_, Current>,
    link: String,
    name: String,
) -> Result<String, LinkError> {
    let new = first_link(&link, &name)?;
    let computer = new.computer.clone();
    cur.set(&app, Some(new))?;
    Ok(computer)
}

// The panel's data, as panel.sh prints it on the computer. Looks for the computer again when it is not where it was.
#[tauri::command(async)]
fn panel(app: AppHandle, cur: State<'_, Current>) -> Result<String, LinkError> {
    let link = cur.get().ok_or(LinkError::Revoked)?;
    let got = link.get("panel").or_else(|e| match e {
        LinkError::Away => {
            let moved = link.find().ok_or(LinkError::Away)?;
            let text = moved.get("panel")?;
            cur.set(&app, Some(moved))?;
            Ok(text)
        }
        e => Err(e),
    });
    if matches!(got, Err(LinkError::Revoked)) {
        cur.set(&app, None)?;
    }
    got
}

#[tauri::command(async)]
fn send(cur: State<'_, Current>, path: String, body: Value) -> Result<(), LinkError> {
    if !SENDS.contains(&path.as_str()) {
        return Err(LinkError::Failed(format!("not allowed: {path}")));
    }
    cur.get()
        .ok_or(LinkError::Revoked)?
        .post(&path, &body)
        .map(|_| ())
}

// Forgets the computer here; it forgets this phone too when it can be reached (else the user removes it there).
#[tauri::command(async)]
fn forget(app: AppHandle, cur: State<'_, Current>) -> Result<(), LinkError> {
    if let Some(l) = cur.get() {
        let _ = l.post("forget", &serde_json::json!({}));
    }
    cur.set(&app, None)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default();
    #[cfg(mobile)]
    let app = app.plugin(tauri_plugin_barcode_scanner::init());
    app.setup(|app| {
        let saved = file(app.handle()).ok().and_then(|f| Link::load(&f));
        app.manage(Current(Mutex::new(saved)));
        Ok(())
    })
    .invoke_handler(tauri::generate_handler![paired, pair, panel, send, forget])
    .run(tauri::generate_context!())
    .expect("desk panel failed to start");
}
