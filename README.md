# Desk panel

A panel at the top center of your screen on Mac, Windows, and Linux. It shows your AI coding sessions, usage limits, CI runs, prayer times, next calendar event, focus timer, music, and computer stats, along with Tawar the bread cat.

Permission requests from Claude Code and Codex CLI can be answered from the panel. Gemini CLI is only monitored.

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

There is no ready-made installer yet, so you build the [Tauri](https://v2.tauri.app) app once. It has not been tested on a real Windows or Linux computer yet.

1. Install Git, Node.js 18 or newer, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system. On Debian and Ubuntu, also install `libdbus-1-dev`.
2. Get the code and install the bridge and hooks:

   ```bash
   git clone https://github.com/nizar987/desk-panel.git
   ```

   ```bash
   cd desk-panel
   ```

   ```bash
   node desktop/install.mjs
   ```

3. Build the app:

   ```bash
   cd desktop
   ```

   ```bash
   npm install
   ```

   ```bash
   npm run tauri build
   ```

4. Install the result from `desktop/src-tauri/target/release/bundle/`, open **Desk Panel**, and start a new agent session. The app is not signed, so Windows may ask you to choose **More info**, then **Run anyway**.

There is no calendar or automatic location here, and on Wayland the panel may not stay on top.

To uninstall, run `node desktop/install.mjs remove` from the project folder, then remove the app.

## Settings

Language, adhan, CI tokens, and what the small pill shows are in the panel's **Settings** tab. The rest goes in `~/.desk-panel/settings.json`, which is reread when it changes:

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
- **Panel layout on Mac:** change `MODE`, `NOTCH`, `FLOAT`, and `TOP` at the top of `widget/desk-panel.widget/index.jsx`, then run `./install.sh` again.

## Privacy and safety

- Nothing is approved automatically. If the panel does not answer, the request goes back to the terminal.
- The local bridge only listens on `127.0.0.1` and requires a token.
- To show the Claude usage limit, the bridge reads Claude Code's sign-in token. It is only sent to `api.anthropic.com`, and never stored or logged.
- CI tokens are saved in `~/.desk-panel/settings.json`, readable only by you, and only sent to their own host.

## Tests

```bash
node --test tests/*.test.mjs
```
