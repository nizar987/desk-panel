# Desk panel

A panel at the top center of your screen on Mac, Windows, and Linux. It shows the time, Tawar the bread cat, your Claude Code sessions, permission cards, and your computer's stats. On the Mac it is an [Übersicht](https://tracesof.net/uebersicht/) widget. A preview is in [preview/index.html](preview/index.html).

It works with Claude Code, Codex CLI, and Gemini CLI. Permission requests from Claude Code and Codex can be answered from the panel. Gemini CLI is only monitored, because its hooks cannot answer a permission prompt; you still answer those in the terminal.

<p align="center">
  <a href="docs/media/desk-panel-promo.mp4"><img src="docs/media/video.jpg" width="240" alt="Still from the desk panel demo video"></a>
  <br>
  <sub>Click the image to play the 30-second demo video (in Indonesian)</sub>
</p>

| AI sessions | Answer permissions | Usage limits | Prayer times | Computer stats |
|---|---|---|---|---|
| <img src="docs/media/sesi.jpg" width="150" alt="Panel with three sessions: Claude Code, Gemini CLI, and Codex"> | <img src="docs/media/izin.jpg" width="150" alt="Permission card with Deny and Allow buttons"> | <img src="docs/media/kuota.jpg" width="150" alt="Claude and Codex usage limits"> | <img src="docs/media/salat.jpg" width="150" alt="Today's prayer times for Jakarta"> | <img src="docs/media/mac.jpg" width="150" alt="CPU, RAM, disk, network, battery, and music"> |

The screenshots show the panel in Indonesian; English can be picked in the **Settings** tab.

Install guides: [Mac](#install-on-mac) · [Windows and Linux](#install-on-windows-and-linux)

## Install on Mac

1. Install Übersicht and Node.js. The floating window also needs the Swift compiler (`xcode-select --install`).

   ```bash
   brew install --cask ubersicht
   ```

   ```bash
   brew install node
   ```

2. Open Übersicht once so it creates its widget folder.
3. Run the installer from this folder:

   ```bash
   ./install.sh
   ```

   The installer shows its changes to `~/.claude/settings.json`, `~/.codex/hooks.json`, and `~/.gemini/settings.json` (the last two only if their folder exists), and writes each one only after you type `y`. Other hooks you already have are left alone, and a backup is kept in `~/.desk-panel/backup/`.
4. Open a new agent session. If the agent asks you to review changed hooks, approve them in `/hooks` (Codex always asks for new hooks).
5. To use the buttons and hover, turn on widget interaction in the Übersicht menu.

## Settings

Change the constants at the top of `widget/desk-panel.widget/index.jsx` (or its copy in the Übersicht widget folder):

| Constant | Meaning |
|---|---|
| `MODE` | `'minimal'` (default): a small pill that grows into the full panel when the pointer is over it. The – button in the top right corner, or a click anywhere outside the panel, shrinks it again right away. `'penuh'`: always the full panel |
| `NOTCH` | `true` for a black panel that hangs from the notch, above the menu bar. The floating window follows it automatically. Set `MENUBAR` to your screen's menu bar height |
| `FLOAT` | `true` (default): the panel is drawn by a floating window that stays above other windows. Press and drag to move it (its position is remembered), and double-click to put it back in the middle. Dropped in the lower half of the screen, the panel opens upward. `false`: the panel sits on the desktop, behind windows |
| `TOP` | Distance below the menu bar, in px |

### Language, prayer times, and the adhan

The language (Indonesian or English) and the adhan (on or off) are chosen in the **Settings** tab. Your choices are saved in `~/.desk-panel/settings.json`.

In the same place, **Minimal pill shows** picks what the small panel shows, grouped into **AI agents** (session status, usage limit), **Daily** (next prayer, next calendar event, focus timer, music), and **This Mac** (CPU, RAM, disk, network, battery). AI agents and Daily go on the pill's top line, the Mac numbers on the bottom line. Up to 7 at once; when 7 are on, the rest are greyed out until you turn one off.

The location for the prayer times is found automatically. The floating window (`DeskPanelFloat.app`) asks Location Services for the Mac's location to about 1 km. It checks at start, every 30 minutes, and 20 seconds after the Mac wakes from sleep, so the times follow you between home and the office.

- On first run, macOS asks whether DeskPanelFloat may use your location. If you decline, the times use the last place (Jakarta at first), and the panel shows how to allow it.
- Coordinates are rounded to about 1 km and only sent to the bridge on 127.0.0.1. The city name comes from Apple's geocoder.
- For a fixed location, fill it in yourself and turn off the automatic search:

  ```json
  { "lang": "id", "city": "Bandung", "lat": -6.9175, "lon": 107.6191, "autoLocation": false, "adzan": true }
  ```

  The bridge rereads this file as soon as it changes, so no restart is needed.
- The times are computed on the Mac without internet, with the parameters of Indonesia's Ministry of Religious Affairs (Kemenag): Fajr 20°, Isha 18°, Asr by the Shafi'i school, and a 2-minute ihtiyat. For Jakarta the result matches the Kemenag table exactly or is at most 1 minute off (see `tests/prayer.test.mjs`). The time zone follows the Mac's clock.
- When a prayer time comes in, the bridge sends a notification and plays `~/.desk-panel/adzan.mp3`. If there is an `adzan-subuh.mp3`, that one is used for Fajr. The adhan files are not included, so bring your own. Files placed in this project folder are copied to `~/.desk-panel` when `install.sh` runs. Without a file, the notification just plays its usual sound.
- While the adhan plays, the panel stays fully open with a **Stop** button. **Test sound** in Settings plays the adhan to check the file and its volume, and **Test Fajr** appears if there is an `adzan-subuh.mp3`.
- The adhan only plays if the Mac is on at the exact minute the prayer time starts. A Mac that wakes up later does not play it.
- The Hijri date shows below the regular date, computed offline with the Umm al-Qura calendar. Kemenag sets the official date by moon sighting, so it can be one day off.
- During Ramadan, the prayer times show a countdown to imsak (10 minutes before Fajr), then to iftar (Maghrib), then to tomorrow's imsak.

### Today: calendar and focus timer

- **Next event** is read from the Calendar app by `DeskPanelFloat.app`: the nearest event in the next 12 hours, leaving out all-day events, cancelled events, and invitations you declined. On the pill, the event turns yellow 10 minutes before it starts. On first run, macOS asks whether DeskPanelFloat may read your calendars. Event titles are only sent to the bridge on 127.0.0.1.
- **Focus timer**: press **Start focus** for 25 minutes of focus, then a 5-minute break. Each part ends with a notification. While you focus, Tawar focuses too. The timer lives in the bridge, so it survives a widget reload, but stops if the bridge restarts.

### Music and YouTube

The **This Mac** section shows the song from Music or Spotify, or the YouTube video (YouTube Music included) that is playing or paused, with previous, play/pause, and next buttons. What is playing comes before what is paused.

- YouTube is read from an open tab in Chrome, Arc, Brave, Dia, or Safari, including a video in the miniplayer. Firefox is not supported yet.
- The browser must allow JavaScript from Apple Events. In Chrome and Brave: **View › Developer › Allow JavaScript from Apple Events**. In Safari: turn on the Develop menu in Settings › Advanced, then **Develop › Allow JavaScript from Apple Events**. Dia only allows it when opened with a special flag, so `install.sh` creates `~/Applications/Dia Panel.app`: open Dia through that app (if Dia is already open, it offers to reopen it). Without this permission YouTube does not show up, and the reason is logged in `$TMPDIR/desk-panel/media-<browser>.err`.
- On first run, macOS asks whether Übersicht may control that browser. Choose OK.

### CI from GitHub and GitLab

The **CI** section shows the GitHub Actions runs and GitLab pipelines of your projects. Failed runs come first and list their jobs. Running ones come next, in blue with a turning ring, and passed ones come last. When a run you saw going finishes, you get a notification. The minimal pill can show CI too: pick **CI** under **AI agents** in Settings.

**Which repos are read**

- **Your own repos:** every repo you own or collaborate on that was pushed to in the last six months. Each is read on its default branch and gets one row, showing its worst workflow. Archived repos are skipped. The list is read again every 30 minutes, and at most the 40 most recently pushed repos are followed. Repos you only see as an organization member are not included; add those to `ciRepos`.
- **The repos your AI sessions work in:** read on the branch each one has checked out, with one row per workflow. The repo and branch come from the session folder's `.git` files, so `git` does not need to be on the bridge's path.
- **Anything listed in `ciRepos`** in `~/.desk-panel/settings.json`.

Only `github.com`, `gitlab.com`, and the GitLab host you set are read. A repo with no GitHub Actions workflows or GitLab pipelines gets no row.

**Connect GitHub.** Either way works:

- **With the GitHub CLI:** install the [GitHub CLI](https://cli.github.com) and run `gh auth login`. The bridge asks `gh` for its token by itself, and also looks for `gh` in `/opt/homebrew/bin` and `/usr/local/bin`. The scopes `gh` asks for by default can read both public and private repos.
- **With a token:** create a token on GitHub under Settings › Developer settings › Personal access tokens. A classic token needs the `repo` scope; a fine-grained one needs read access to Actions and Metadata on the repos you want. Then open the panel's **Settings** tab, paste it under **Connect CI › GitHub token**, and press **Save**.

**Connect GitLab:** first create a token.

- **GitLab 19 and later:** open your avatar › **Edit profile** › **Access** › **Personal access tokens**, then choose **Generate token** › **Fine-grained token**. Under **Group and project access**, pick the projects to follow. Then, in **Resource and permission selector**:
  1. On the **Group and project** tab, open **CI/CD** with its arrow (don't tick the whole group), tick **Pipeline**, and give it **Read**. This covers pipelines and their jobs.
  2. On the **User** tab, open **Projects**, tick **Project**, and give it **Read**. This lets the panel list your projects.

  Nothing else is needed.
- **Older GitLab:** create a personal access token with the `read_api` scope (**Preferences** › **Access tokens**).

Then paste it under **Connect CI › GitLab token** in the **Settings** tab. For a self-hosted GitLab, also fill in **GitLab host**: paste its link, such as `https://gitlab.example.com`, or `https://gitlab.example.com:8443` when it runs on its own port. Only the host and port are kept, and the API is always called over HTTPS. Your GitLab projects with activity in the last six months are then followed, like your GitHub repos.

CI shows up within a minute of saving. A saved token shows as **Saved** with a **Remove** button; the panel never shows the token again. A token from Settings is used before `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, and `gh`. Those variables still work, but on a Mac the bridge runs as a LaunchAgent and does not see variables exported in your shell.

**Follow other repos**

List them as `ciRepos`, optionally with a branch after `#`:

```json
{
  "ciRepos": ["https://github.com/some-org/api", "gitlab.com/group/project#main"]
}
```

**If the section says it is not connected**, the bridge found repos to follow but no token for them. Add a token in the Settings tab, or run `gh auth status` to check the GitHub CLI. On a Mac the bridge's log is at `~/.desk-panel/bridge.log`.

CI is read once a minute while the panel is open. An unchanged answer from GitHub does not count against its rate limit. Finished runs older than six months are left out. Tokens are saved in `~/.desk-panel/settings.json` (readable only by you), are only sent to their own API host, and are never logged or shown in the panel. Nothing here can start, stop, or re-run a job.

## How it works

```
Claude Code ── hook ──▶ ~/.desk-panel/desk-hook ──▶ bridge (127.0.0.1:47821) ◀── panel.sh ◀── widget
```

- `floater/DeskPanelFloat.swift` is a small app with no Dock icon. It loads the widget page from Übersicht's local server (`127.0.0.1:41416`) into a transparent window at the top center that stays above other windows. Clicks outside the panel pass through to the app below. Übersicht has to keep running.
- `bridge/server.js` runs as a LaunchAgent. It tracks sessions and holds permission requests until you answer in the panel.
- Only the **Allow** button can approve. If the panel has been inactive for more than 10 seconds, the bridge dies, you press **Answer in the terminal**, or you cancel in the terminal, the request goes back to the terminal prompt. It is never approved automatically.
- Multiple-choice questions from Claude Code (`AskUserQuestion`) can be answered in the panel: pick the options, then **Send answer**. For an answer outside the choices, press **Something else? Answer in the terminal**. Plan approval (`ExitPlanMode`) is still answered in the terminal.
- **Usage limits** show in the Overview tab. If any limit is 80% used or more, the pill warns you too, and above 90% Tawar gets dizzy. The Claude limit is read every 5 minutes from Anthropic's server (`api.anthropic.com/api/oauth/usage`) with the Claude Code sign-in token in the Keychain (`Claude Code-credentials`), so it also works with the desktop app. The token is never stored or logged, is only sent to api.anthropic.com, and is never refreshed by the bridge (an expired token waits until Claude Code refreshes it). Anthropic does not document this address, so if it changes, the Claude limit just disappears from the panel. The second source is the Claude Code status line: the installer sets `desk-hook StatusLine claude` as the `statusLine` (it prints nothing), but only if you have no status line of your own. If you do, pass its input on from your script: `input=$(cat); printf '%s' "$input" | ~/.desk-panel/desk-hook StatusLine claude`. This data only exists for Pro, Max, and Ultra plans, after the first reply in a CLI session. The Codex limit is read from its session files in `~/.codex/sessions`. Gemini CLI does not store limit data, so it is not shown.
- Every decision is logged in `~/.desk-panel/decisions.log`.
- The bridge only accepts requests from 127.0.0.1 that carry the token from `~/.desk-panel/token`, and rejects every request with an `Origin` header (from a browser).

## Install on Windows and Linux

On Windows and Linux the panel is a [Tauri v2](https://v2.tauri.app) app in the `desktop/` folder. The widget, bridge, and hooks are the same as on the Mac; the app replaces Übersicht, the floating window, and the LaunchAgent. There is no ready-made installer to download yet, so you build the app yourself once. The first build takes about 5 to 10 minutes.

### 1. Install the tools

**Windows 10 or 11.** Open PowerShell and install Node.js, Git, and Rust:

```powershell
winget install OpenJS.NodeJS.LTS
```

```powershell
winget install Git.Git
```

```powershell
winget install Rustlang.Rustup
```

Rust on Windows needs the C++ compiler from Visual Studio Build Tools:

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

WebView2 already comes with Windows 10 and 11. Close and reopen PowerShell so `node`, `git`, and `cargo` are found.

**Linux (Debian, Ubuntu, Mint).** Install the libraries Tauri and the media controls need:

```bash
sudo apt update
```

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev git
```

Install Rust:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Install Node.js 18 or newer from [nodejs.org](https://nodejs.org) or with [nvm](https://github.com/nvm-sh/nvm). The Node in Ubuntu 22.04's `apt` is too old. For Fedora, Arch, and other distros, the package list is in the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

### 2. Get the code and install the bridge and hooks

```bash
git clone https://github.com/nizar987/desk-panel.git
```

```bash
cd desk-panel
```

```bash
node desktop/install.mjs
```

The installer copies the bridge to `~/.desk-panel` (on Windows `%USERPROFILE%\.desk-panel`), then shows its changes to the Claude Code, Codex, and Gemini CLI configs. Each file is written only after you type `y`, and a backup is kept in `~/.desk-panel/backup/`.

### 3. Build the app

```bash
cd desktop
```

```bash
npm install
```

```bash
npm run tauri build
```

### 4. Install the app

The build output is in `desktop/src-tauri/target/release/bundle/`.

- **Windows:** run `nsis\Desk Panel_0.1.0_x64-setup.exe` (or `msi\Desk Panel_0.1.0_x64_en-US.msi`). The app is not signed yet, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.
- **Debian, Ubuntu, Mint:** from the `desktop` folder, run:

  ```bash
  sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
  ```

- **Fedora:** install the `.rpm` file in `bundle/rpm/` with `sudo dnf install`.
- **Other distros:** the `.AppImage` file in `bundle/appimage/` runs directly after `chmod +x`.

### 5. Turn it on

1. Open **Desk Panel** from the Start menu (Windows) or your app menu (Linux). The panel appears at the top center of the screen, with its icon in the tray. The app starts the bridge itself, so there is nothing to run in a terminal.
2. Open a new agent session. Sessions opened before the install do not use the hooks yet. If the agent asks you to review changed hooks, approve them in `/hooks` (Codex always asks for new hooks).
3. Try it: ask Claude Code to run a command that needs permission, such as `npm test`. A permission card appears in the panel; press **Allow** or **Deny**.
4. Set the city for the prayer times in `~/.desk-panel/settings.json`. No restart is needed, because the bridge rereads this file as soon as it changes:

   ```json
   { "city": "Bandung", "lat": -6.9175, "lon": 107.6191, "autoLocation": false }
   ```

5. For the adhan, put `adzan.mp3` (and `adzan-subuh.mp3` if you like) in `~/.desk-panel`. Files in the project folder are copied there when `install.mjs` runs.

The app opens at login; turn that off with **Open at login** in the tray menu. Drag the panel to move it, and double-click it or choose **Back to the middle** in the tray to bring it back. **Quit** in the tray closes the app. The tray menu uses the language picked in Settings, as of when the app started.

Differences from the Mac version:

- The prayer city is set by hand (step 5, item 4), because there is no automatic location. It defaults to Jakarta.
- The calendar is empty, and the button that opens a session's terminal does not appear.
- Music is read from the system media controls: GSMTC on Windows, MPRIS on Linux. So YouTube in any browser is picked up, with no JavaScript permission needed.
- On Wayland, the compositor may ignore the position and "always on top". Both work on X11 and Windows.

To remove the hooks, run `node desktop/install.mjs remove` from the project folder, then uninstall the app in Settings › Apps (Windows) or with your package manager (Linux). The `~/.desk-panel` folder is left in place.

## Tests

```bash
node --test tests/*.test.mjs
```

The bridge tests open a temporary local port and a temporary folder, without touching `~/.desk-panel` or the Claude config.

## Uninstall on Mac

```bash
./uninstall.sh
```

Removes the LaunchAgent, the desk panel hooks in the Claude, Codex, and Gemini configs (other hooks stay), and the widget. The `~/.desk-panel` folder is left in place.

## Not yet tested on a real Mac

- The widget inside Übersicht. The code has been rendered with React in a browser, but not in Übersicht itself.
- The hooks in real Claude Code. The `PermissionRequest` decision format follows the documentation, and it still needs checking whether the terminal prompt is held while the panel waits.
- The notch variant (`NOTCH = true`) on a real screen.
- The Codex and Gemini hooks in the real CLIs. The Codex `PermissionRequest` format follows its official documentation.
- YouTube controls in each browser. The scripts compile for Chrome, Arc, Brave, Dia, and Safari, but have not played a real video yet.
- The first click on a button in the floating window. If the first click only focuses the window, that needs fixing.

## Not yet tested on real Windows and Linux

- The Tauri app has only been built and run on the Mac. The first Windows and Linux builds run in the `desktop` workflow on GitHub Actions.
- The Claude Code, Codex, and Gemini CLI hooks on Windows, especially hook commands with quoted paths.
