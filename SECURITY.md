# Security policy

Desk panel can approve actions for AI coding agents, so a bug in it can let something run on your computer that you did not agree to. Reports of such bugs are very welcome.

## Supported versions

Desk panel is young and has no long-term releases. Only the latest release and the `main` branch get security fixes.

| Version | Supported |
|---|---|
| `main` and the latest release | Yes |
| Anything older | No |

## Reporting a vulnerability

Please do not open a public issue, pull request, or discussion for a security problem.

Report it privately on GitHub instead: open the repository's **Security** tab and choose **Report a vulnerability**. This uses [GitHub private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability), so only you and the maintainer can see the report.

Please include:

- what an attacker can do, and what they need first (same computer, same WiFi, a paired phone, a malicious repo, and so on)
- the steps to reproduce it, or a proof of concept
- your operating system, how you installed desk panel (`install.sh`, `.exe`, `.deb`, `.rpm`, `.AppImage`, Android `.apk`, or iPhone build), and the version or commit
- whether you want to be credited, and under which name

Never include a real token from `~/.desk-panel`, a Claude Code sign-in token, or a CI token in a report.

## What to expect

This is a project maintained by one person in their spare time, so these are aims, not promises:

- a first reply within 7 days
- an assessment, and a plan or a fix for confirmed problems, within 30 days
- a GitHub security advisory once a fix is released, crediting you if you want

Please keep the problem private until a fix is released, or until we agree on a date to publish it.

## In scope

These are the parts where a bug matters most.

### Local bridge (`bridge/server.js`)

The bridge holds permission requests from Claude Code and Codex CLI until the panel or a paired phone answers. It is meant to:

- listen on `127.0.0.1` only (port `47821` by default)
- refuse any request without the token in `~/.desk-panel/token`, which is readable only by you
- refuse any request that has an `Origin` header or a `Host` other than `127.0.0.1` or `localhost`, so web pages and DNS rebinding cannot reach it
- never approve anything by itself: if the panel does not answer, the request goes back to the terminal

Anything that breaks one of these is in scope, for example a way to approve or answer a permission request without the token, a way for a web page or another user on the computer to reach the bridge, or a fallback that approves instead of returning to the terminal.

### Phone listener and pairing (`bridge/phone.js`, `bridge/cert.js`, `bridge/qr.js`)

When phone access is turned on, the bridge opens a second, HTTPS-only listener on the local network (port `47822` by default). It is meant to:

- stay closed until the user turns phone access on
- pair a phone only with the one-time code from the QR code on the computer's screen, which expires after 2 minutes and stops working after 5 wrong tries
- give each phone its own token, keep only the token's hash, and let the user revoke it
- let the phone pin the computer's self-signed certificate by the fingerprint in the QR code
- let a paired phone only read the panel, answer requests, and use the focus timer, adhan, and music controls, never change settings, tokens, or hooks

In scope: pairing without the code shown on screen, using or guessing a phone token, getting past certificate pinning, reaching anything beyond the phone routes, and attacks from another device on the same WiFi.

### Hooks and installers (`install.sh`, `uninstall.sh`, `desktop/install.mjs`, `bridge/agent-config.js`, `bridge/desk-hook`, `bridge/desk-hook.js`)

The installers add hooks to Claude Code, Codex CLI, and Gemini CLI configs, only after asking, and keep a backup. In scope: changes to a config the user did not agree to, a hook that can be made to approve a request, unsafe file permissions on `~/.desk-panel`, and command injection through hook input, file names, or settings.

### Permission and question flow

In scope: a request shown in the panel or on the phone that differs from what the agent will actually run (for example a hidden command, a misleading diff, or a spoofed tool name), and an answer that is sent to the wrong session or request.

### Secrets

The bridge reads Claude Code's sign-in token to show usage limits, and keeps CI tokens in `~/.desk-panel/settings.json`. In scope: any way these tokens are logged, stored somewhere else, shown to a phone, or sent to a host other than `api.anthropic.com` (Claude) or the CI token's own host (GitHub or GitLab).

### Apps and release builds

The Tauri desktop app (`desktop/`), the phone app (`mobile/`), the Übersicht widget (`widget/`), the floater (`floater/`), and the GitHub Actions workflow that builds the releases.

## Out of scope

- attacks that already need your user account on the computer, such as reading files in `~/.desk-panel` as you or editing your agent configs yourself
- an attacker who can see or photograph the QR code during the 2 minutes it is valid, or who has your unlocked, paired phone
- denial of service from the local network, such as keeping the phone listener busy
- the installers not being signed, which the README already explains
- problems in Claude Code, Codex CLI, Gemini CLI, Übersicht, Tauri, Node.js, or the operating system, unless desk panel makes them worse; please report those to their own projects
- reports from automated scanners with no working example of the problem
- social engineering, and physical access to an unlocked computer
