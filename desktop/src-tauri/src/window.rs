// Where the panel window sits. It is always as big as the panel; what stays put is its anchor: the middle of the panel,
// and its top edge, or its bottom edge when it was dropped in the lower half of the screen (then it opens upward).
// Same rules as the Mac floater: top middle by default, dragged anywhere, double-click back to the middle,
// and the edge it opens from never leaves the screen, with room for the pill.
use crate::bridge;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

const EDGE: f64 = 8.0; // gap from the top of the screen, TOP in index.jsx
const PILL: f64 = 50.0; // the collapsed panel, kept in view at least this much
const HALF_PANEL: f64 = 170.0; // half of the 340 px panel

// Physical pixels: x of the panel's middle, y of the edge it opens from.
#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
struct Anchor {
    cx: f64,
    y: f64,
    up: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Area {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    scale: f64,
}

impl Area {
    fn of(m: &Monitor) -> Self {
        let wa = m.work_area();
        let (left, top) = (f64::from(wa.position.x), f64::from(wa.position.y));
        Area {
            left,
            top,
            right: left + f64::from(wa.size.width),
            bottom: top + f64::from(wa.size.height),
            scale: m.scale_factor(),
        }
    }

    fn default_anchor(&self) -> Anchor {
        Anchor {
            cx: (self.left + self.right) / 2.0,
            y: self.top + EDGE * self.scale,
            up: false,
        }
    }

    // `lo.max` before `.min` so a tiny screen gives a position, never a panic.
    fn keep(&self, a: Anchor) -> Anchor {
        let s = self.scale;
        let cx =
            a.cx.max(self.left + HALF_PANEL * s)
                .min(self.right - HALF_PANEL * s);
        let y = if a.up {
            a.y.max(self.top + (PILL + EDGE) * s).min(self.bottom)
        } else {
            a.y.max(self.top).min(self.bottom - (PILL + EDGE) * s)
        };
        Anchor { cx, y, up: a.up }
    }

    // After a drag: the window's rectangle -> its anchor, opening upward when its middle is in the lower half.
    fn dropped(&self, x: f64, y: f64, w: f64, h: f64) -> Anchor {
        let up = y + h / 2.0 > (self.top + self.bottom) / 2.0;
        self.keep(Anchor {
            cx: x + w / 2.0,
            y: if up { y + h } else { y },
            up,
        })
    }
}

#[derive(Default)]
pub struct Place {
    anchor: Mutex<Option<Anchor>>,
    size: Mutex<(f64, f64)>, // the panel in CSS pixels, from the last fit
    drag_from: Mutex<Option<PhysicalPosition<i32>>>,
}

fn file() -> std::path::PathBuf {
    bridge::dir().join("window.json")
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Place {
    pub fn load() -> Self {
        let anchor = std::fs::read_to_string(file())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok());
        Place {
            anchor: Mutex::new(anchor),
            ..Default::default()
        }
    }

    fn remember(&self, a: Option<Anchor>) {
        *lock(&self.anchor) = a;
        let _ = match a {
            Some(a) => std::fs::write(file(), serde_json::to_string(&a).unwrap_or_default()),
            None => std::fs::remove_file(file()),
        };
    }
}

fn area(win: &WebviewWindow, near: Option<Anchor>) -> Result<Area, String> {
    let m = near
        .and_then(|a| win.monitor_from_point(a.cx, a.y).ok().flatten())
        .or_else(|| win.current_monitor().ok().flatten())
        .or_else(|| win.primary_monitor().ok().flatten())
        .ok_or("no screen")?;
    Ok(Area::of(&m))
}

// Sizes the window to the panel (CSS pixels) around its anchor.
pub fn fit(win: &WebviewWindow, place: &Place, w: f64, h: f64) -> Result<(), String> {
    *lock(&place.size) = (w, h);
    let saved = *lock(&place.anchor);
    let area = area(win, saved)?;
    let a = area.keep(saved.unwrap_or_else(|| area.default_anchor()));
    let s = win.scale_factor().map_err(|e| e.to_string())?;
    let (pw, ph) = ((w * s).ceil(), (h * s).ceil());
    let y = if a.up { a.y - ph } else { a.y };
    win.set_size(PhysicalSize::new(pw as u32, ph as u32))
        .map_err(|e| e.to_string())?;
    win.set_position(PhysicalPosition::new(
        (a.cx - pw / 2.0).round() as i32,
        y.round() as i32,
    ))
    .map_err(|e| e.to_string())
}

pub fn drag_start(win: &WebviewWindow, place: &Place) -> Result<(), String> {
    *lock(&place.drag_from) = Some(win.outer_position().map_err(|e| e.to_string())?);
    Ok(())
}

// dx, dy: how far the pointer moved since the press, in CSS pixels.
pub fn drag_move(win: &WebviewWindow, place: &Place, dx: f64, dy: f64) -> Result<(), String> {
    let Some(from) = *lock(&place.drag_from) else {
        return Ok(());
    };
    let s = win.scale_factor().map_err(|e| e.to_string())?;
    let to = PhysicalPosition::new(
        from.x + (dx * s).round() as i32,
        from.y + (dy * s).round() as i32,
    );
    win.set_position(to).map_err(|e| e.to_string())
}

pub fn drag_end(win: &WebviewWindow, place: &Place) -> Result<(), String> {
    lock(&place.drag_from).take();
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;
    let (x, y, w, h) = (
        f64::from(pos.x),
        f64::from(pos.y),
        f64::from(size.width),
        f64::from(size.height),
    );
    let near = Anchor {
        cx: x + w / 2.0,
        y: y + h / 2.0,
        up: false,
    };
    place.remember(Some(area(win, Some(near))?.dropped(x, y, w, h)));
    let (cw, ch) = *lock(&place.size);
    fit(win, place, cw, ch)
}

pub fn reset(win: &WebviewWindow, place: &Place) -> Result<(), String> {
    place.remember(None);
    let (w, h) = *lock(&place.size);
    fit(win, place, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    // A 1920x1080 screen at 2x with a 50 px menu bar.
    const AREA: Area = Area {
        left: 0.0,
        top: 50.0,
        right: 1920.0,
        bottom: 1080.0,
        scale: 2.0,
    };

    #[test]
    fn default_is_the_top_middle() {
        assert_eq!(
            AREA.default_anchor(),
            Anchor {
                cx: 960.0,
                y: 66.0,
                up: false
            }
        );
    }

    #[test]
    fn a_panel_dropped_low_opens_upward_from_its_bottom_edge() {
        assert_eq!(
            AREA.dropped(500.0, 800.0, 400.0, 100.0),
            Anchor {
                cx: 700.0,
                y: 900.0,
                up: true
            }
        );
        assert_eq!(
            AREA.dropped(500.0, 200.0, 400.0, 100.0),
            Anchor {
                cx: 700.0,
                y: 200.0,
                up: false
            }
        );
    }

    #[test]
    fn the_edge_it_opens_from_stays_on_screen_with_room_for_the_pill() {
        let off = AREA.keep(Anchor {
            cx: -100.0,
            y: 2000.0,
            up: false,
        });
        assert_eq!(
            off,
            Anchor {
                cx: 340.0,
                y: 1080.0 - 116.0,
                up: false
            }
        );
        let up = AREA.keep(Anchor {
            cx: 5000.0,
            y: 0.0,
            up: true,
        });
        assert_eq!(
            up,
            Anchor {
                cx: 1920.0 - 340.0,
                y: 50.0 + 116.0,
                up: true
            }
        );
    }

    #[test]
    fn a_screen_smaller_than_the_panel_still_gives_a_place() {
        let tiny = Area {
            left: 0.0,
            top: 0.0,
            right: 200.0,
            bottom: 80.0,
            scale: 1.0,
        };
        let a = tiny.keep(Anchor {
            cx: 100.0,
            y: 10.0,
            up: false,
        });
        assert!(a.cx.is_finite() && a.y.is_finite());
    }
}
