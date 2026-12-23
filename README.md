# Desk panel

A panel at the top center of your screen on Mac, Windows, and Linux. It shows your AI coding sessions, usage limits, CI runs, prayer times, next calendar event, focus timer, music, and computer stats, along with Tawar the bread cat.

Permission requests from Claude Code and Codex CLI can be answered from the panel. Questions from Claude Code can be answered there too, with an option or in your own words. Gemini CLI is only monitored, because its hooks cannot approve a request.

<p align="center">
  <a href="docs/media/desk-panel-promo.mp4"><img src="docs/media/video.jpg" width="240" alt="Still from the desk panel demo video"></a>
  <br>
  <sub>Click the image to play the 30-second demo video (in Indonesian)</sub>
</p>

| AI sessions | Answer permissions | Usage limits | Prayer times | Computer stats |
|---|---|---|---|---|
| <img src="docs/media/sesi.jpg" width="150" alt="Panel with three sessions: Claude Code, Gemini CLI, and Codex"> | <img src="docs/media/izin.jpg" width="150" alt="Permission card with Deny and Allow buttons"> | <img src="docs/media/kuota.jpg" width="150" alt="Claude and Codex usage limits"> | <img src="docs/media/salat.jpg" width="150" alt="Today's prayer times for Jakarta"> | <img src="docs/media/mac.jpg" width="150" alt="CPU, RAM, disk, network, battery, and music"> |

## Install on Mac

1. Install [Übersicht](https://tracesof.net/uebersicht/), Node.js, and the Swift compiler:

   ```bash
   brew install --cask ubersicht
   ```

   ```bash
   brew install node
   ```

   ```bash
   xcode-select --install
   ```

2. Open Übersicht once, and turn on widget interaction in its menu.
3. Run the installer from this folder. It asks before changing any Claude Code, Codex, or Gemini config, and keeps a backup.

   ```bash
   ./install.sh
   ```

4. Open a new agent session. If it asks you to review the new hooks, approve them in `/hooks`.

To uninstall, run `./uninstall.sh`.

## Install on Windows and Linux

It has not been tested by hand on a real Windows or Linux computer yet.

1. Install [Node.js](https://nodejs.org) 18 or newer.
2. Download the installer for a 64-bit Intel or AMD computer from the [releases page](https://github.com/nizar987/desk-panel/releases):

   | System | File |
   |---|---|
   | Windows 10 and 11 | ends in `-setup.exe` |
   | Debian, Ubuntu | ends in `.deb` |
   | Fedora, openSUSE | ends in `.rpm` |
   | Other Linux | ends in `.AppImage`; make it executable first |

   The installer is not signed, so Windows may ask you to choose **More info**, then **Run anyway**.
3. Open **Desk Panel**. It asks before adding its hooks to your Claude Code, Codex, or Gemini config, and keeps a backup.
4. Open a new agent session. If it asks you to review the new hooks, approve them in `/hooks`.

There is no calendar or automatic location here. On Wayland the panel may not stay on top, and clicking a session cannot open its terminal.

To uninstall, choose **Agent hooks…** in the tray menu to remove the hooks, then remove the app. If you installed another agent later, the same menu item adds its hooks.

<details>
<summary>Build it yourself</summary>

Install Git, Node.js, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian and Ubuntu, also install `libdbus-1-dev`. Then, in the project's `desktop` folder:

```bash
npm install
```

```bash
npm run tauri build
```

The installers are in `desktop/src-tauri/target/release/bundle/`.

</details>

## Install on an Android phone

The phone app shows the panel as Tawar's room while it is open, and can answer permission requests. The things in the room are the menu: the clock opens the day, the jar your usage limits, and the computer its CI and stats.

You need a 64-bit phone with Android 8 or newer, and the panel already installed on a computer on the same WiFi. There is no iPhone app yet. It has been tried on one phone, with Android 13.

1. On the phone, open the [releases page](https://github.com/nizar987/desk-panel/releases) and download the file that ends in `.apk`.
2. Open the file. Android asks you to allow installs from your browser: allow it, go back, and choose **Install**. The app is not on Google Play, so Play Protect may ask you to confirm.
3. On the computer, open the panel's **Settings** tab. Under **Phone**, turn on phone access and choose **Connect a phone**. If the system asks whether Node may accept incoming connections, allow it.
4. Open **Desk Panel** on the phone, choose **Scan the QR code**, allow the camera, and scan the code on the computer. It works for one phone and expires after 2 minutes.

To update, install the newer `.apk` over the old one; the phone stays connected. To disconnect, touch the computer in the room and choose **Disconnect**, or remove the phone in the panel's Settings tab.

If the phone cannot find the computer, check that the computer is awake. Office, café, and guest WiFi often block devices from reaching each other.

<details>
<summary>Build it yourself</summary>

Install the [Tauri prerequisites for Android](https://v2.tauri.app/start/prerequisites/#android) and turn on USB debugging on the phone. Then, in the project's `mobile` folder:

```bash
npm install
```

```bash
npm run tauri android build -- --debug --apk --target aarch64
```

```bash
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

This test build is signed with your own debug key, so remove it before you install one from the releases page.

</details>

## Settings

Language, adhan, CI tokens, what the small pill shows, and joining the panel to the notch (Mac) are in the panel's **Settings** tab. The rest goes in `~/.desk-panel/settings.json`, which is reread when it changes:

```json
{
  "city": "Bandung",
  "lat": -6.9175,
  "lon": 107.6191,
  "autoLocation": false,
  "ciRepos": ["https://github.com/some-org/api", "gitlab.com/group/project#main"]
}
```

- **Prayer times:** the Mac finds your location by itself. On Windows and Linux, set it as above; the default is Jakarta.
- **Adhan:** put your own `adzan.mp3` (and `adzan-subuh.mp3` for Fajr) in `~/.desk-panel`.
- **CI:** GitHub works right away if you are signed in with `gh`. Otherwise, and for GitLab, paste a token in the Settings tab. Your own repos are followed automatically; add others to `ciRepos`.
- **YouTube on Mac:** turn on **Allow JavaScript from Apple Events** in the browser's developer menu. For Dia, open it through `~/Applications/Dia Panel.app`.
- **Panel layout on Mac:** change `MODE`, `FLOAT`, and `TOP` at the top of `widget/desk-panel.widget/index.jsx`, then run `./install.sh` again.

## Privacy and safety

- Nothing is approved automatically. If the panel does not answer, the request goes back to the terminal.
- The local bridge only listens on `127.0.0.1` and requires a token.
- Phone access is off until you turn it on. It uses a separate encrypted port, each phone gets its own access that you can revoke in the Settings tab, and decisions made on a phone are logged with its name.
- To show the Claude usage limit, the bridge reads Claude Code's sign-in token. It is only sent to `api.anthropic.com`, and never stored or logged.
- CI tokens are saved in `~/.desk-panel/settings.json`, readable only by you, and only sent to their own host.

## Tests

```bash
node --test tests/*.test.mjs
```

## Make a release

Once, create the key that signs the phone app. Keep the file and its password somewhere safe: without them, people must remove the app before they can install a newer one.

```bash
keytool -genkeypair -keystore ~/desk-panel-release.jks -alias desk-panel -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Desk Panel"
```

```bash
base64 -i ~/desk-panel-release.jks | gh secret set ANDROID_KEYSTORE_BASE64
```

```bash
gh secret set ANDROID_KEYSTORE_PASSWORD
```

For each release, set the new version in `desktop/src-tauri/tauri.conf.json` and `mobile/src-tauri/tauri.conf.json`, then push a tag such as `v0.1.0`. GitHub Actions builds the installers and the phone app, and puts them in a draft release for you to try and publish.
