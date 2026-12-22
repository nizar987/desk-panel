// Brings the terminal of an AI session to the front. desk-hook.js sends the processes above the agent, nearest first;
// the first one that owns a window is the terminal. Tabs cannot be told apart, only windows.
// shortcut: a console that Windows Terminal adopted (opened from Start or Explorer) has no process link to its window
// and is not found; pass the console's own window from the hook if that turns out to matter.

// The window of the nearest process that has one. windows: (owner pid, window).
#[cfg(any(windows, target_os = "linux", test))]
fn nearest<W: Copy>(pids: &[u32], windows: &[(u32, W)]) -> Option<W> {
    pids.iter()
        .find_map(|p| windows.iter().find(|(owner, _)| owner == p).map(|w| w.1))
}

#[cfg(windows)]
pub fn focus(pids: &[u32]) -> Result<(), String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    unsafe extern "system" fn collect(hwnd: HWND, out: LPARAM) -> BOOL {
        // SAFETY: out is the Vec below, which outlives the EnumWindows call.
        let out = unsafe { &mut *(out.0 as *mut Vec<(u32, HWND)>) };
        let mut pid = 0;
        unsafe {
            if IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                out.push((pid, hwnd));
            }
        }
        true.into()
    }

    let mut windows: Vec<(u32, HWND)> = Vec::new();
    unsafe {
        EnumWindows(Some(collect), LPARAM(&mut windows as *mut _ as isize))
            .map_err(|e| e.to_string())?;
        let hwnd = nearest(pids, &windows).ok_or("terminal window not found")?;
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        // Allowed because the click on the panel just made this app the foreground one.
        if !SetForegroundWindow(hwnd).as_bool() {
            return Err("Windows did not bring the terminal forward".into());
        }
    }
    Ok(())
}

// X11, through the window manager's own list. Wayland has no such list, and the hook sends nothing there.
#[cfg(target_os = "linux")]
pub fn focus(pids: &[u32]) -> Result<(), String> {
    raise(pids).map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn raise(pids: &[u32]) -> Result<(), Box<dyn std::error::Error>> {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt, EventMask};

    let (conn, screen) = x11rb::connect(None)?;
    let root = conn.setup().roots[screen].root;
    let atom = |name: &str| -> Result<u32, Box<dyn std::error::Error>> {
        Ok(conn.intern_atom(false, name.as_bytes())?.reply()?.atom)
    };
    let (list, pid_atom, active) = (
        atom("_NET_CLIENT_LIST")?,
        atom("_NET_WM_PID")?,
        atom("_NET_ACTIVE_WINDOW")?,
    );
    let values =
        |win: u32, prop: u32, kind: AtomEnum| -> Result<Vec<u32>, Box<dyn std::error::Error>> {
            let reply = conn
                .get_property(false, win, prop, kind, 0, 4096)?
                .reply()?;
            Ok(reply.value32().map(Iterator::collect).unwrap_or_default())
        };
    let windows: Vec<(u32, u32)> = values(root, list, AtomEnum::WINDOW)?
        .into_iter()
        .filter_map(|w| {
            // A window may close meanwhile: skip it.
            let pid = values(w, pid_atom, AtomEnum::CARDINAL).ok()?;
            Some((*pid.first()?, w))
        })
        .collect();
    let win = nearest(pids, &windows).ok_or("terminal window not found")?;
    // 2: the request comes from the user, through a pager-like tool.
    let ask = ClientMessageEvent::new(32, win, active, [2, x11rb::CURRENT_TIME, 0, 0, 0]);
    conn.send_event(
        false,
        root,
        EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY,
        ask,
    )?;
    conn.flush()?;
    Ok(())
}

// On the Mac focus.sh does this; the desktop app only runs there in development.
#[cfg(not(any(windows, target_os = "linux")))]
pub fn focus(_pids: &[u32]) -> Result<(), String> {
    Err("not on this system".into())
}

#[cfg(test)]
mod tests {
    use super::nearest;

    #[test]
    fn the_nearest_process_with_a_window_wins() {
        let windows = [(10, 'a'), (30, 'b'), (30, 'c')];
        assert_eq!(nearest(&[99, 30, 10], &windows), Some('b'));
        assert_eq!(nearest(&[99], &windows), None);
    }
}
