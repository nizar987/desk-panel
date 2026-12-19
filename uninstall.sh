#!/bin/bash
# Removes what install.sh added: the LaunchAgents, the desk panel hooks in each agent's config, and the widget.
# Other settings and hooks stay as they are. ~/.desk-panel (token, decisions log, backups) is kept.
set -euo pipefail
DIR="$HOME/.desk-panel"
WIDGETS="$HOME/Library/Application Support/Übersicht/widgets"
PLIST="$HOME/Library/LaunchAgents/com.deskpanel.bridge.plist"

FLOAT_PLIST="$HOME/Library/LaunchAgents/com.deskpanel.float.plist"
for p in "$PLIST" "$FLOAT_PLIST"; do
  launchctl bootout "gui/$(id -u)" "$p" 2>/dev/null || true
  rm -f "$p"
done
echo "Bridge dan jendela melayang dimatikan."

# remove_hooks <agent> <config file>: shows the diff and removes only the desk panel hooks after the user agrees.
remove_hooks() {
  local agent="$1" file="$2" new ok
  [ -f "$file" ] || return 0
  new="$(node "$DIR/agent-config.js" remove "$file" "$DIR/desk-hook")"
  if diff -u "$file" <(printf '%s\n' "$new"); then echo "Tidak ada hooks desk panel di $file."; return 0; fi
  read -r -p "Tulis perubahan di atas ke $file? [y/N] " ok
  if [ "$ok" = y ] || [ "$ok" = Y ]; then
    if [ -f "$DIR/backup/$agent-config.created" ] && [ "$new" = "{}" ]; then rm "$file"; else printf '%s\n' "$new" > "$file"; fi
    rm -f "$DIR/backup/$agent-config.created"
    echo "Hooks desk panel dihapus dari $file."
  fi
}
if [ -f "$DIR/agent-config.js" ]; then
  remove_hooks claude "$HOME/.claude/settings.json"
  remove_hooks codex "$HOME/.codex/hooks.json"
  remove_hooks gemini "$HOME/.gemini/settings.json"
fi

rm -rf "$WIDGETS/desk-panel.widget" "$HOME/Applications/Dia Panel.app"
echo "Widget dihapus. Folder $DIR dibiarkan; hapus sendiri kalau tidak perlu: rm -rf ~/.desk-panel"
