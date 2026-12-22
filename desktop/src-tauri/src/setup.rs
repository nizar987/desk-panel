// What `node desktop/install.mjs` does from the repository, for people who only have the installer: the app carries
// bridge/ and install.mjs as resources, puts the bridge in ~/.desk-panel on every start (so an update brings its own
// bridge), and asks before the agent hooks are written, until the user
// adds them or says not to ask again for this version. The tray menu asks again, or removes them.
use crate::bridge::{dir, node_command, Keeper};
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

// Off on the Mac, where install.sh owns ~/.desk-panel, and in a dev build.
pub const BUNDLED: bool = !cfg!(any(target_os = "macos", debug_assertions));

#[derive(Deserialize)]
struct Change {
    agent: String,
    file: String,
    add: Vec<String>,
    remove: Vec<String>,
}

#[derive(Deserialize)]
struct Plan {
    add: Vec<Change>,
    remove: Vec<Change>,
}

fn say(id: &'static str, en: &'static str) -> &'static str {
    if crate::english() {
        en
    } else {
        id
    }
}

// Node cannot open a script by the \\?\C:\ form of a Windows path.
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(p) if !p.starts_with("UNC") => PathBuf::from(p),
        _ => path,
    }
}

fn run(app: &AppHandle, mode: &str) -> Result<String, String> {
    let res = app.path().resource_dir().map_err(|e| e.to_string())?;
    let script = plain(res.join("desktop").join("install.mjs"));
    let out = node_command(&script)
        .arg(mode)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("node: {e}"))?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

fn plan(app: &AppHandle) -> Result<Plan, String> {
    serde_json::from_str(&run(app, "app-plan")?).map_err(|e| e.to_string())
}

fn failed(app: &AppHandle, why: &str) {
    eprintln!("desk panel: setup failed: {why}");
    let head = say(
        "Desk panel belum bisa disiapkan. App ini butuh Node.js 18 atau lebih baru (nodejs.org). Kalau belum ada, pasang lalu buka Desk Panel lagi.",
        "Desk panel could not be set up. It needs Node.js 18 or newer (nodejs.org). If that is missing, install it and open Desk Panel again.",
    );
    let why: String = why.chars().take(600).collect();
    app.dialog()
        .message(format!("{head}\n\n{why}"))
        .title("Desk Panel")
        .kind(MessageDialogKind::Error)
        .blocking_show();
}

// "PreToolUse" from `"node" "desk-hook.js" PreToolUse claude`
fn event(command: &str) -> &str {
    command.rsplit(' ').nth(1).unwrap_or(command)
}

fn describe(changes: &[Change]) -> String {
    let events = |sign: &str, list: &[String]| match list {
        [] => String::new(),
        _ => {
            let names: Vec<&str> = list.iter().map(|c| event(c)).collect();
            format!("\n{sign} {}", names.join(", "))
        }
    };
    changes
        .iter()
        .map(|c| {
            let (add, remove) = (events("+", &c.add), events("−", &c.remove));
            format!("{}: {}{add}{remove}", c.agent, c.file)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

// Shows the changes and has install.mjs write them after a yes. At start the dialog opens by itself, maybe while the
// user is typing, so its first button, the one Enter presses, is "Not now". True when it need not be asked again.
fn ask(app: &AppHandle, mode: &str, changes: &[Change], at_start: bool) -> bool {
    let (question, yes) = if mode == "app-add" {
        (
            say(
                "Hubungkan agent AI ke desk panel? Hook ini akan ditambahkan ke config agent supaya sesi dan permintaan izin muncul di panel:",
                "Connect your AI agents to the desk panel? These hooks will be added to the agents' config, so sessions and permission requests show in the panel:",
            ),
            say("Pasang", "Add"),
        )
    } else {
        (
            say(
                "Lepas hook desk panel dari config agent? Lakukan ini sebelum menghapus app.",
                "Remove the desk panel hooks from the agents' config? Do this before you uninstall the app.",
            ),
            say("Lepas", "Remove"),
        )
    };
    let backup = say("Config lama disimpan di", "The old config is kept in");
    let text = format!(
        "{question}\n\n{}\n\n{backup} {}",
        describe(changes),
        dir().join("backup").display()
    );
    let never = say("Jangan tanya lagi", "Don't ask again");
    let buttons = if at_start {
        let later = say("Nanti", "Not now");
        MessageDialogButtons::YesNoCancelCustom(later.into(), yes.into(), never.into())
    } else {
        MessageDialogButtons::OkCancelCustom(yes.into(), say("Batal", "Cancel").into())
    };
    let answer = app
        .dialog()
        .message(text)
        .title("Desk Panel")
        .buttons(buttons)
        .blocking_show_with_result();
    let pressed = |label: &str| matches!(&answer, MessageDialogResult::Custom(s) if s == label);
    if !pressed(yes) {
        return pressed(never);
    }
    if let Err(e) = run(app, mode) {
        failed(app, &e);
        return false;
    }
    let done = if mode == "app-add" {
        say(
            "Selesai. Buka sesi agent baru. Codex dan Gemini meminta kamu menyetujui hook baru lewat /hooks.",
            "Done. Open a new agent session. Codex and Gemini ask you to approve the new hooks in /hooks.",
        )
    } else {
        say(
            "Selesai. Hook sudah dilepas.",
            "Done. The hooks are removed.",
        )
    };
    app.dialog()
        .message(done)
        .title("Desk Panel")
        .blocking_show();
    true
}

// Bridge files first, then the bridge, then the question; on its own thread because the dialogs wait for an answer.
pub fn at_start(app: &AppHandle, keeper: &'static Keeper) {
    if !BUNDLED {
        return keeper.watch();
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let plan = plan(&app);
        keeper.watch();
        let plan = match plan {
            Ok(p) => p,
            Err(e) => return failed(&app, &e),
        };
        let mark = dir().join("hooks-asked");
        let version = app.package_info().version.to_string();
        let asked = fs::read_to_string(&mark).is_ok_and(|v| v.trim() == version);
        if asked || plan.add.is_empty() {
            return;
        }
        if ask(&app, "app-add", &plan.add, true) {
            if let Err(e) = fs::write(&mark, version) {
                eprintln!("desk panel: {} not written: {e}", mark.display());
            }
        }
    });
}

// Offers to add what is missing, or to remove the hooks when they are all there.
pub fn from_tray(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        match plan(&app) {
            Ok(p) if !p.add.is_empty() => ask(&app, "app-add", &p.add, false),
            Ok(p) => ask(&app, "app-remove", &p.remove, false),
            Err(e) => {
                failed(&app, &e);
                false
            }
        };
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_the_events_per_agent() {
        let c = Change {
            agent: "claude".into(),
            file: "/h/.claude/settings.json".into(),
            add: vec![
                r#""/n/node" "/h/a b/desk-hook.js" Stop claude"#.into(),
                r#""/n/node" "/h/a b/desk-hook.js" PreToolUse claude"#.into(),
            ],
            remove: vec![],
        };
        assert_eq!(
            describe(&[c]),
            "claude: /h/.claude/settings.json\n+ Stop, PreToolUse"
        );
    }

    #[test]
    fn drops_the_verbatim_prefix() {
        assert_eq!(plain(r"\\?\C:\a".into()), PathBuf::from(r"C:\a"));
        assert_eq!(plain("/usr/lib".into()), PathBuf::from("/usr/lib"));
    }
}
