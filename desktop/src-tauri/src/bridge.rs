// Talks to the desk panel bridge (bridge/server.js) on 127.0.0.1 with the token from ~/.desk-panel/token,
// and keeps it running: on the Mac launchd does that, here the app starts `node server.js` when nothing answers.
use std::fs::{self, OpenOptions};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

const DEFAULT_PORT: u16 = 47821;
const CHECK_EVERY: Duration = Duration::from_secs(10);

// The folder Node's os.homedir() gives, so the app and the bridge use the same ~/.desk-panel.
pub fn home() -> PathBuf {
    let (first, then) = if cfg!(windows) {
        ("USERPROFILE", "HOME")
    } else {
        ("HOME", "USERPROFILE")
    };
    std::env::var_os(first)
        .or_else(|| std::env::var_os(then))
        .map(PathBuf::from)
        .unwrap_or_default()
}

pub fn dir() -> PathBuf {
    std::env::var_os("DESK_PANEL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".desk-panel"))
}

fn port() -> u16 {
    std::env::var("DESK_PANEL_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

fn token() -> Result<String, String> {
    fs::read_to_string(dir().join("token"))
        .map(|t| t.trim().to_string())
        .map_err(|_| "no token: run desktop/install.mjs first".to_string())
}

fn agent(timeout_ms: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
}

fn url(path: &str) -> String {
    format!("http://127.0.0.1:{}/{}", port(), path)
}

pub fn get(path: &str, timeout_ms: u64) -> Result<String, String> {
    agent(timeout_ms)
        .get(&url(path))
        .set("X-Desk-Token", &token()?)
        .call()
        .map_err(|e| e.to_string())?
        .into_string()
        .map_err(|e| e.to_string())
}

pub fn post(path: &str, body: &serde_json::Value, timeout_ms: u64) -> Result<String, String> {
    agent(timeout_ms)
        .post(&url(path))
        .set("X-Desk-Token", &token()?)
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
        .map_err(|e| e.to_string())?
        .into_string()
        .map_err(|e| e.to_string())
}

fn answering() -> bool {
    TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port())),
        Duration::from_millis(300),
    )
    .is_ok()
}

// Node from the installer (it writes the path it ran with), else whatever `node` the login session finds.
fn node() -> PathBuf {
    fs::read_to_string(dir().join("node-path"))
        .ok()
        .map(|p| PathBuf::from(p.trim()))
        .filter(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("node"))
}

fn start() -> Option<Child> {
    let server = dir().join("server.js");
    if !server.exists() || token().is_err() {
        return None; // not installed yet; the panel says the bridge is not running
    }
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir().join("bridge.log"))
        .ok()?;
    let mut cmd = Command::new(node());
    cmd.arg(&server)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| eprintln!("desk panel: bridge not started: {e}"))
        .ok()
}

// The bridge this app started, so it can stop it on quit. None when another one (launchd on the Mac) runs it.
pub struct Keeper(pub Mutex<Option<Child>>);

impl Keeper {
    // Every few seconds: start the bridge when nothing answers and our own copy is not still starting.
    pub fn watch(&'static self) {
        std::thread::spawn(move || loop {
            if !answering() {
                let mut child = self.0.lock().unwrap_or_else(|e| e.into_inner());
                let alive = child
                    .as_mut()
                    .is_some_and(|c| matches!(c.try_wait(), Ok(None)));
                if !alive {
                    *child = start();
                }
            }
            std::thread::sleep(CHECK_EVERY);
        });
    }

    pub fn stop(&self) {
        if let Some(mut c) = self.0.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}
