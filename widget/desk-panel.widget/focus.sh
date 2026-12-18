#!/bin/bash
# focus.sh <app bundle id> [ttysNNN]: brings the terminal tab of an AI session to the front.
# Terminal and iTerm2 are matched by tty; any other app (Ghostty, VS Code, …) is only brought to the front.
export PATH=/usr/bin:/bin
[[ "$1" =~ ^[A-Za-z0-9.-]{1,80}$ ]] || exit 1
[ -z "$2" ] || [[ "$2" =~ ^ttys[0-9]{1,4}$ ]] || exit 1

if [ -n "$2" ]; then
  case "$1" in
    com.apple.Terminal)
      osascript - "/dev/$2" >/dev/null 2>&1 <<'AS' && exit 0
on run argv
  tell application id "com.apple.Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if tty of t is (item 1 of argv) then
          set selected of t to true
          set index of w to 1
          activate
          return
        end if
      end repeat
    end repeat
  end tell
  error "tab not found"
end run
AS
      ;;
    com.googlecode.iterm2)
      osascript - "/dev/$2" >/dev/null 2>&1 <<'AS' && exit 0
on run argv
  tell application id "com.googlecode.iterm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is (item 1 of argv) then
            tell w to select
            tell t to select
            tell s to select
            activate
            return
          end if
        end repeat
      end repeat
    end repeat
  end tell
  error "tab not found"
end run
AS
      ;;
  esac
fi
open -b "$1"
