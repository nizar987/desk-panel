// What is playing, and its prev / play-pause / next buttons. On the Mac panel.sh asks Music, Spotify and the browsers;
// here the system's own media list does it, which already holds every player and browser tab (YouTube included):
// Windows' media session manager (GSMTC) and Linux's MPRIS over D-Bus.
// now_playing gives { playing, app, ctl, title, artist } or null. ctl names the player, so the buttons reach the one shown.
// A playing player wins over a paused one, which stays for its buttons.
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CACHE_FOR: Duration = Duration::from_secs(2);
static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

pub fn now_playing() -> Value {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, v)) = cache.as_ref() {
        if at.elapsed() < CACHE_FOR {
            return v.clone();
        }
    }
    let v = imp::read().map(|p| p.json()).unwrap_or(Value::Null);
    *cache = Some((Instant::now(), v.clone()));
    v
}

pub fn control(ctl: &str, act: &str) -> Result<(), String> {
    if !matches!(act, "playpause" | "next" | "prev") {
        return Err(format!("unknown action {act}"));
    }
    let r = imp::control(ctl, act);
    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = None; // the panel reads the new state on its next tick
    r
}

#[allow(dead_code)] // unused where there is no media list (the Mac, which uses Übersicht)
struct Playing {
    playing: bool,
    app: String,
    ctl: String,
    title: String,
    artist: String,
}

#[allow(dead_code)]
impl Playing {
    fn json(&self) -> Value {
        serde_json::json!({ "playing": self.playing, "app": self.app, "ctl": self.ctl, "title": self.title, "artist": self.artist })
    }
}

// The playing one, else the first paused one; title required.
#[allow(dead_code)]
fn pick(all: Vec<Playing>) -> Option<Playing> {
    let mut all: Vec<_> = all
        .into_iter()
        .filter(|p| !p.title.trim().is_empty())
        .collect();
    let i = all.iter().position(|p| p.playing).unwrap_or(0);
    (!all.is_empty()).then(|| all.swap_remove(i))
}

#[allow(dead_code)]
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(windows)]
mod imp {
    use super::{one_line, pick, Playing};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    fn sessions() -> windows::core::Result<Vec<Session>> {
        let manager = Manager::RequestAsync()?.get()?;
        Ok(manager.GetSessions()?.into_iter().collect())
    }

    // "Spotify.exe" -> "Spotify"; a packaged app's "Publisher.App_hash!App" -> "App".
    fn app_name(id: &str) -> String {
        let id = id.rsplit('!').next().unwrap_or(id);
        id.strip_suffix(".exe").unwrap_or(id).to_string()
    }

    fn info(s: &Session) -> windows::core::Result<Playing> {
        let ctl = s.SourceAppUserModelId()?.to_string_lossy();
        let status = s.GetPlaybackInfo()?.PlaybackStatus()?;
        let props = s.TryGetMediaPropertiesAsync()?.get()?;
        Ok(Playing {
            playing: status == Status::Playing,
            app: app_name(&ctl),
            ctl,
            title: one_line(&props.Title()?.to_string_lossy()),
            artist: one_line(&props.Artist()?.to_string_lossy()),
        })
    }

    pub fn read() -> Option<Playing> {
        let all = sessions()
            .ok()?
            .iter()
            .filter_map(|s| info(s).ok())
            .collect();
        pick(all)
    }

    pub fn control(ctl: &str, act: &str) -> Result<(), String> {
        let all = sessions().map_err(|e| e.to_string())?;
        let s = all
            .iter()
            .find(|s| {
                s.SourceAppUserModelId()
                    .map(|id| id.to_string_lossy() == ctl)
                    .unwrap_or(false)
            })
            .ok_or("player not found")?;
        let done = match act {
            "playpause" => s.TryTogglePlayPauseAsync(),
            "next" => s.TrySkipNextAsync(),
            _ => s.TrySkipPreviousAsync(),
        };
        done.and_then(|op| op.get())
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::{one_line, pick, Playing};
    use std::collections::HashMap;
    use std::sync::OnceLock;
    use zbus::blocking::{fdo::DBusProxy, Connection, Proxy};
    use zbus::zvariant::OwnedValue;

    const PREFIX: &str = "org.mpris.MediaPlayer2.";
    const PATH: &str = "/org/mpris/MediaPlayer2";

    fn bus() -> Option<&'static Connection> {
        static BUS: OnceLock<Option<Connection>> = OnceLock::new();
        BUS.get_or_init(|| Connection::session().ok()).as_ref()
    }

    fn players(conn: &Connection) -> Vec<String> {
        let Ok(dbus) = DBusProxy::new(conn) else {
            return vec![];
        };
        dbus.list_names()
            .unwrap_or_default()
            .into_iter()
            .map(|n| n.to_string())
            .filter(|n| n.starts_with(PREFIX))
            .collect()
    }

    fn proxy<'a>(conn: &'a Connection, name: &'a str, iface: &'a str) -> zbus::Result<Proxy<'a>> {
        Proxy::new(conn, name, PATH, iface)
    }

    fn text(v: Option<&OwnedValue>) -> String {
        let Some(v) = v else { return String::new() };
        if let Ok(s) = <&str>::try_from(&**v) {
            return one_line(s);
        }
        // xesam:artist is a list of names
        Vec::<String>::try_from(v.try_clone().unwrap_or_else(|_| OwnedValue::from(0u8)))
            .map(|a| one_line(&a.join(", ")))
            .unwrap_or_default()
    }

    fn info(conn: &Connection, name: &str) -> zbus::Result<Playing> {
        let player = proxy(conn, name, "org.mpris.MediaPlayer2.Player")?;
        let status: String = player.get_property("PlaybackStatus")?;
        let meta: HashMap<String, OwnedValue> = player.get_property("Metadata")?;
        let identity: String = proxy(conn, name, "org.mpris.MediaPlayer2")?
            .get_property("Identity")
            .unwrap_or_else(|_| name.trim_start_matches(PREFIX).to_string());
        Ok(Playing {
            playing: status == "Playing",
            app: one_line(&identity),
            ctl: name.to_string(),
            title: text(meta.get("xesam:title")),
            artist: text(meta.get("xesam:artist")),
        })
    }

    pub fn read() -> Option<Playing> {
        let conn = bus()?;
        let all = players(conn)
            .iter()
            .filter_map(|n| info(conn, n).ok())
            .collect();
        pick(all)
    }

    pub fn control(ctl: &str, act: &str) -> Result<(), String> {
        let conn = bus().ok_or("no session bus")?;
        if !players(conn).iter().any(|n| n == ctl) {
            return Err("player not found".into());
        }
        let method = match act {
            "playpause" => "PlayPause",
            "next" => "Next",
            _ => "Previous",
        };
        proxy(conn, ctl, "org.mpris.MediaPlayer2.Player")
            .and_then(|p| p.call_method(method, &()).map(|_| ()))
            .map_err(|e| e.to_string())
    }
}

// The Mac runs the Übersicht widget, whose panel.sh reads Music, Spotify and the browsers; the app shows no player.
#[cfg(not(any(windows, target_os = "linux")))]
mod imp {
    use super::Playing;

    pub fn read() -> Option<Playing> {
        None
    }

    pub fn control(_ctl: &str, _act: &str) -> Result<(), String> {
        Err("media controls are not supported here".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(playing: bool, title: &str) -> Playing {
        Playing {
            playing,
            app: "A".into(),
            ctl: "a".into(),
            title: title.into(),
            artist: String::new(),
        }
    }

    #[test]
    fn playing_wins_over_paused_and_untitled_is_skipped() {
        let got = pick(vec![p(false, "paused"), p(true, ""), p(true, "on")]).map(|x| x.title);
        assert_eq!(got.as_deref(), Some("on"));
        assert_eq!(
            pick(vec![p(false, "a"), p(false, "b")])
                .map(|x| x.title)
                .as_deref(),
            Some("a")
        );
        assert!(pick(vec![p(true, " ")]).is_none());
    }

    #[test]
    fn titles_are_one_line() {
        assert_eq!(one_line(" a\n b\tc "), "a b c");
    }

    #[test]
    fn unknown_actions_are_refused() {
        assert!(control("x", "rm").is_err());
    }
}
