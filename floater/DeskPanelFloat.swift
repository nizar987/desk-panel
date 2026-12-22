// Desk panel floating window: shows the Übersicht desk panel widget above all other windows.
// It loads Übersicht's own local page in a transparent, non-activating panel at the top center of the main screen,
// hides every other widget, and lets clicks pass through everywhere except on the desk panel itself.
// It also finds where the Mac is for the prayer times (Locator, below) and the next calendar event (Agenda), and tells
// the bridge.
// Build: install.sh compiles it into DeskPanelFloat.app, because macOS asks for Location Services per app bundle.
import AppKit
import CoreLocation
import EventKit
import WebKit

let pageURL = URL(string: "http://127.0.0.1:41416/")!
let widgetID = "desk-panel-widget-index-jsx"
let columnWidth: CGFloat = 400 // window width around the 340 px panel
let columnHeightRatio: CGFloat = 0.6 // the panel is at most 40% of the screen, plus its offset from the top
let offsetKey = "panelOffset" // how far the user dragged the panel from its default spot, [dx, dy]
let upKey = "panelUp" // true when the panel was dropped in the lower half of the screen, so it opens upward
let edge: CGFloat = 8 // gap between the panel and the window edge it hangs from, same as TOP in index.jsx
let pillHeight: CGFloat = 50 // the collapsed panel, kept in view at least this much
let panelHalfWidth: CGFloat = 170 // half of the 340 px panel

final class FloatPanel: NSPanel {
    override var canBecomeKey: Bool { true }

    // The app has no Edit menu (no Dock icon, no menu bar), so ⌘V and friends would do nothing in the token fields.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let edits: [String: Selector] = [
            "v": #selector(NSText.paste(_:)), "c": #selector(NSText.copy(_:)),
            "x": #selector(NSText.cut(_:)), "a": #selector(NSText.selectAll(_:)),
        ]
        if event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
           let action = edits[event.charactersIgnoringModifiers ?? ""],
           NSApp.sendAction(action, to: nil, from: self) {
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
}

@MainActor
final class Floater: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private var panel: FloatPanel!
    private var web: WKWebView!
    private var overPanel = false
    private var outTicks = 0 // trackMouse ticks since the last mouseout, for the once-a-second repeat
    private var notch = false // the widget's notch look (Settings tab): the panel hangs from the very top, over the menu bar
    private let locator = Locator()
    private let agenda = Agenda()

    // Where the page's top edge sits: below the menu bar like Übersicht, or at the screen's top edge for the notch.
    private var pageTop: CGFloat { notch ? screen.frame.maxY : screen.visibleFrame.maxY }

    // The screen with the menu bar, where Übersicht draws the widget.
    private var screen: NSScreen { NSScreen.screens.first ?? NSScreen.main! }

    func applicationDidFinishLaunching(_ note: Notification) {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "DeskPanelFloat" // the widget checks this to know it is the floating copy
        let css = "#uebersicht > .widget:not(#\(widgetID)) { display: none !important; } html, body { background: transparent !important; } html.dp-up #\(widgetID) { top: auto !important; bottom: \(edge)px !important; }"
        let script = "const s = document.createElement('style'); s.textContent = \(jsString(css)); document.documentElement.appendChild(s);"
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))

        web = WKWebView(frame: .zero, configuration: config)
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self

        panel = FloatPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        panel.contentView = NSView()
        panel.contentView?.addSubview(web)
        layout()
        panel.orderFrontRegardless()
        web.load(URLRequest(url: pageURL))

        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.layout() }
        }
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.trackMouse() }
        }
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkPanel() }
        }
        NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            nonisolated(unsafe) let down = event // local monitors run on the main thread
            nonisolated(unsafe) var result: NSEvent? = down
            MainActor.assumeIsolated { result = self?.dragOrClick(down) ?? down }
            return result
        }
        // A click anywhere outside the panel lands in another app (the panel lets it through), so a global
        // monitor sees it: shrink the panel at once. Mouse monitors need no Accessibility permission.
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            MainActor.assumeIsolated { self?.minimize() }
        }
        locator.start()
        agenda.start()
    }

    // Presses the widget's own minimize button, so the shrink goes through one path. No button: already small.
    // A panel on hold (a permission request waits, or an adzan plays) keeps its buttons in view; only – shrinks it.
    private func minimize() {
        web.evaluateJavaScript("document.querySelector('#\(widgetID) .panel:not(.hold) .shrink')?.click()")
    }

    // Press and move more than a few points to drag the panel somewhere else; a press without moving stays a click,
    // and a double-click puts the panel back in the middle.
    // The press is held back until we know which it is, then handed to the page if it was a click.
    private func dragOrClick(_ down: NSEvent) -> NSEvent? {
        guard down.window === panel, !notch else { return down }
        if down.clickCount == 2 { // double-click: back to the default spot at the top center
            UserDefaults.standard.removeObject(forKey: offsetKey)
            UserDefaults.standard.removeObject(forKey: upKey)
            layout()
            return down
        }
        let start = NSEvent.mouseLocation
        let origin = panel.frame.origin
        var dragging = false
        while let e = NSApp.nextEvent(matching: [.leftMouseDragged, .leftMouseUp], until: .distantFuture, inMode: .eventTracking, dequeue: true) {
            let m = NSEvent.mouseLocation
            let dx = m.x - start.x, dy = m.y - start.y
            if !dragging && hypot(dx, dy) < 4 {
                if e.type == .leftMouseUp { panel.sendEvent(down); return e } // a click: the page gets down, then up
                continue
            }
            dragging = true
            panel.setFrameOrigin(NSPoint(x: origin.x + dx, y: origin.y + dy))
            if e.type == .leftMouseUp { break }
        }
        settle()
        return nil
    }

    // After a drag: dropped in the lower half of the screen the panel opens upward, in the upper half downward.
    // The edge it opens from stays where the user dropped it, so the panel does not jump.
    private func settle() {
        let js = "(() => { const r = document.querySelector('#\(widgetID) .panel')?.getBoundingClientRect(); return r ? [r.top, r.bottom] : null })()"
        web.evaluateJavaScript(js) { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                var f = self.panel.frame
                if let r = result as? [Double], r.count == 2 {
                    let pageTopY = f.minY + self.web.frame.maxY // page y 0 on screen
                    let top = pageTopY - CGFloat(r[0]), bottom = pageTopY - CGFloat(r[1])
                    let up = (top + bottom) / 2 < self.screen.visibleFrame.midY
                    UserDefaults.standard.set(up, forKey: upKey)
                    f.origin.y = up ? bottom - edge : top + edge - f.height
                }
                let d = self.defaultFrame
                UserDefaults.standard.set([f.minX - d.minX, f.minY - d.minY], forKey: offsetKey)
                self.layout()
            }
        }
    }

    // Opening upward: the page's bottom is pinned to the window's bottom and the widget to the page's bottom.
    private var up: Bool { !notch && UserDefaults.standard.bool(forKey: upKey) }

    // A narrow column at the top center. The web view inside is as big as the screen below the menu bar and is
    // shifted left, so the widget sits exactly where Übersicht puts it on the desktop.
    // The panel moves by the offset the user dragged it, kept between launches; the notch variant always hangs centered.
    private func layout() {
        let full = screen.frame
        let pageHeight = pageTop - full.minY
        var frame = defaultFrame
        if !notch, let o = UserDefaults.standard.array(forKey: offsetKey) as? [CGFloat], o.count == 2 {
            frame.origin.x += o[0]
            frame.origin.y += o[1]
            frame = onScreen(frame)
        }
        panel.setFrame(frame, display: true)
        web.frame = NSRect(x: -(full.width - frame.width) / 2, y: up ? 0 : frame.height - pageHeight, width: full.width, height: pageHeight)
        // The height the notch look keeps free at its top: the menu bar, or the notch where the menu bar hides itself.
        let bar = max(full.maxY - screen.visibleFrame.maxY, screen.safeAreaInsets.top)
        web.evaluateJavaScript("document.documentElement.classList.toggle('dp-up', \(up)); document.documentElement.style.setProperty('--dp-bar', '\(bar)px')")
    }

    // Keeps the panel in view: the edge it opens from stays inside the visible screen with room for the pill, and
    // the panel stays inside left to right. Without this a panel dropped while open, its bottom below the screen,
    // would shrink to a pill out of sight.
    private func onScreen(_ f: NSRect) -> NSRect {
        let vf = screen.visibleFrame
        var f = f
        f.origin.x = min(max(f.midX, vf.minX + panelHalfWidth), vf.maxX - panelHalfWidth) - f.width / 2
        if up { // panel bottom = window bottom + edge
            f.origin.y = min(max(f.minY, vf.minY), vf.maxY - pillHeight - edge)
        } else { // panel top = window top - edge
            f.origin.y = min(max(f.maxY, vf.minY + pillHeight + edge), vf.maxY) - f.height
        }
        return f
    }

    private var defaultFrame: NSRect {
        let full = screen.frame
        let h = ((pageTop - full.minY) * columnHeightRatio).rounded()
        let w = min(columnWidth, full.width)
        return NSRect(x: full.midX - w / 2, y: pageTop - h, width: w, height: h)
    }

    // Clicks reach the panel only while the pointer is over it; everywhere else they fall through to the app below.
    private func trackMouse() {
        let m = NSEvent.mouseLocation
        guard panel.frame.contains(m) else { return setOver(false) }
        // The pointer in page coordinates: relative to the web view, which moves with the panel.
        let x = m.x - panel.frame.minX - web.frame.minX
        let y = web.frame.maxY - (m.y - panel.frame.minY)
        // Hit-test the panel and, while over it, feed it the pointer position: a window that is not key gets no
        // mouse-move events from WebKit, and the widget needs them for hover (minimal mode) and Tawar's eyes.
        let js = """
        (() => {
          const p = document.querySelector('#\(widgetID) .panel');
          const e = document.elementFromPoint(\(x), \(y));
          const hit = !!(p && e && p.contains(e));
          if (hit) p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: \(x), clientY: \(y) }));
          return hit;
        })()
        """
        web.evaluateJavaScript(js) { [weak self] result, _ in
            MainActor.assumeIsolated { self?.setOver((result as? Bool) ?? false) }
        }
    }

    // Once a second: tells the bridge the panel is on screen (so it holds permission requests only while someone
    // can answer them), and follows the notch look the widget shows, picked in its Settings tab.
    private func checkPanel() {
        web.evaluateJavaScript("document.querySelector('#\(widgetID) .panel')?.classList.contains('notch') ?? null") { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self, let on = result as? Bool else { return } // no panel on the page: say nothing
                postToBridge("alive", [:], quiet: true)
                guard on != self.notch else { return }
                self.notch = on
                self.panel.level = on ? .statusBar : .floating // above the menu bar only when it must cover it
                self.layout()
            }
        }
    }

    private func setOver(_ over: Bool) {
        // Off the panel, repeat the mouseout once a second: one lost event (a race with the hit test, a page
        // reload) would otherwise leave the panel stuck open. The widget ignores a repeat it does not need.
        if !over && !overPanel {
            outTicks += 1
            if outTicks % 10 == 0 { sendHover(false) }
            return
        }
        guard over != overPanel else { return }
        outTicks = 0
        overPanel = over
        panel.ignoresMouseEvents = !over
        sendHover(over)
    }

    // Tell the widget the pointer entered or left; React turns these into onMouseEnter / onMouseLeave.
    // No relatedTarget: Übersicht's React 16 ignores any mouseover that has one.
    private func sendHover(_ over: Bool) {
        let type = over ? "mouseover" : "mouseout"
        web.evaluateJavaScript("document.querySelector('#\(widgetID) .panel')?.dispatchEvent(new MouseEvent('\(type)', { bubbles: true }))")
    }

    // Übersicht not started yet, or restarted: try again.
    private func retry() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            MainActor.assumeIsolated { _ = self?.web.load(URLRequest(url: pageURL)) }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { layout() } // a fresh page needs dp-up again
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { retry() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { retry() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { retry() }
}

// The next event in the Mac's calendars within 12 hours, for the panel: all-day, cancelled and declined events left out.
// Read every minute and whenever a calendar changes. Only the bridge on 127.0.0.1 gets it.
@MainActor
final class Agenda: NSObject {
    private let store = EKEventStore()

    func start() {
        let done: @Sendable (Bool, Error?) -> Void = { [weak self] _, _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.refresh() } }
        }
        if #available(macOS 14, *) { store.requestFullAccessToEvents(completion: done) } else { store.requestAccess(to: .event, completion: done) }
        Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
        NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
    }

    private func refresh() {
        let status = EKEventStore.authorizationStatus(for: .event)
        let allowed: Bool
        if #available(macOS 14, *) { allowed = status == .fullAccess } else { allowed = status == .authorized }
        guard allowed else { return postToBridge("calendar", ["status": status == .notDetermined ? "waiting" : "denied"]) }
        let now = Date()
        let events = store.events(matching: store.predicateForEvents(withStart: now, end: now.addingTimeInterval(12 * 3600), calendars: nil))
        let next = events.filter { !$0.isAllDay && $0.startDate > now && $0.status != .canceled && !declined($0) }
            .min { $0.startDate < $1.startDate }
        var body: [String: Any] = ["status": "ok"]
        if let e = next {
            let ms = { (d: Date) in (d.timeIntervalSince1970 * 1000).rounded() }
            body["next"] = ["title": e.title ?? "", "start": ms(e.startDate), "end": ms(e.endDate)]
        }
        postToBridge("calendar", body)
    }

    private func declined(_ e: EKEvent) -> Bool {
        e.attendees?.first(where: { $0.isCurrentUser })?.participantStatus == .declined
    }
}

// Where the Mac is, to about 1 km, for the prayer times. Asked at start, every 30 minutes and after the Mac wakes,
// so a laptop carried between home and office follows along. Only the bridge on 127.0.0.1 gets the place; Apple's
// geocoder turns it into a city name.
@MainActor
final class Locator: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let geocoder = CLGeocoder()

    func start() {
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        refresh()
        Timer.scheduledTimer(withTimeInterval: 30 * 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            // Wi-Fi, which Location Services needs, takes a moment to come back after sleep.
            DispatchQueue.main.asyncAfter(deadline: .now() + 20) { MainActor.assumeIsolated { self?.refresh() } }
        }
    }

    private func refresh() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization() // the answer arrives in the delegate below
        case .denied, .restricted: send(["status": "denied"])
        default: manager.requestLocation()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { if manager.authorizationStatus != .notDetermined { refresh() } }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        MainActor.assumeIsolated {
            guard let place = locations.last else { return }
            let c = place.coordinate
            geocoder.reverseGeocodeLocation(place) { [weak self] marks, _ in
                MainActor.assumeIsolated {
                    let m = marks?.first
                    let city = m?.locality ?? m?.subAdministrativeArea ?? m?.administrativeArea ?? ""
                    self?.send(["status": "ok", "lat": c.latitude, "lon": c.longitude, "city": city])
                }
            }
        }
    }

    // No Wi-Fi, or no fix yet: the bridge keeps the last place.
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated { send(["status": "unavailable"]) }
    }

    private func send(_ body: [String: Any]) { postToBridge("location", body) }
}

// POSTs JSON to the bridge on 127.0.0.1 with the token from ~/.desk-panel/token. quiet: no log when the bridge is
// down, for the once-a-second heartbeat.
private func postToBridge(_ path: String, _ body: [String: Any], quiet: Bool = false) {
    let port = ProcessInfo.processInfo.environment["DESK_PANEL_PORT"] ?? "47821"
    let tokenFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".desk-panel/token")
    guard let url = URL(string: "http://127.0.0.1:\(port)/\(path)"),
          let token = try? String(contentsOf: tokenFile, encoding: .utf8),
          let data = try? JSONSerialization.data(withJSONObject: body) else { return }
    var req = URLRequest(url: url, timeoutInterval: 5)
    req.httpMethod = "POST"
    req.setValue(token.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Desk-Token")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = data
    URLSession.shared.dataTask(with: req) { _, _, error in
        if let error, !quiet { NSLog("desk panel: \(path) not sent: \(error.localizedDescription)") }
    }.resume()
}

private func jsString(_ s: String) -> String {
    let data = try? JSONSerialization.data(withJSONObject: [s])
    let array = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
    return "\(array)[0]"
}

// Top-level code runs on the main thread; saying so lets it compile in Swift 5 mode too (the installer's default).
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let floater = Floater()
    app.delegate = floater
    app.setActivationPolicy(.accessory) // no Dock icon
    app.run()
}
