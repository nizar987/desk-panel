#!/bin/bash
# Installs the desk panel: bridge (LaunchAgent), agent hooks (Claude Code, Codex, Gemini CLI), the Übersicht widget,
# and the floating window. Shows every change to an agent's config and asks before writing it. Undo with ./uninstall.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="$HOME/.desk-panel"
WIDGETS="$HOME/Library/Application Support/Übersicht/widgets"
PLIST="$HOME/Library/LaunchAgents/com.deskpanel.bridge.plist"
FLOAT_PLIST="$HOME/Library/LaunchAgents/com.deskpanel.float.plist"
NODE="$(command -v node)" || { echo "Node.js tidak ditemukan. Pasang dulu, misalnya: brew install node"; exit 1; }

# reload_agent <label> <plist>: stops the old copy and waits until launchd has let it go, else bootstrap fails with error 5.
reload_agent() {
  local target="gui/$(id -u)/$1" i
  launchctl bootout "$target" 2>/dev/null || true
  for i in $(seq 50); do launchctl print "$target" >/dev/null 2>&1 || break; sleep 0.1; done
  launchctl bootstrap "gui/$(id -u)" "$2"
}

echo "1/5 Menyiapkan $DIR"
mkdir -p "$DIR/backup"
chmod 700 "$DIR"
[ -s "$DIR/token" ] || (umask 077 && openssl rand -hex 32 > "$DIR/token")
chmod 600 "$DIR/token"
cp "$HERE/bridge/server.js" "$HERE/bridge/desk-hook" "$HERE/bridge/agent-config.js" "$HERE/bridge/prayer.js" "$HERE/bridge/settings.js" "$HERE/bridge/quota.js" "$HERE/bridge/ci.js" "$HERE/bridge/phone.js" "$HERE/bridge/cert.js" "$HERE/bridge/qr.js" "$DIR/"
chmod +x "$DIR/desk-hook"

# Adzan sounds may sit next to this script; the bridge only looks in $DIR.
for f in adzan.mp3 adzan-subuh.mp3; do [ -f "$HERE/$f" ] && cp "$HERE/$f" "$DIR/"; done
[ -f "$DIR/adzan.mp3" ] || echo "   Belum ada suara adzan: taruh file adzan.mp3 di $DIR supaya adzan diputar saat masuk waktu salat. Untuk Subuh yang berbeda, taruh juga adzan-subuh.mp3."

echo "2/5 Menjalankan bridge sebagai LaunchAgent"
mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.deskpanel.bridge</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/server.js</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$DIR/bridge.log</string>
</dict></plist>
PLIST
reload_agent com.deskpanel.bridge "$PLIST"

echo "3/5 Memasang hooks agent (Claude Code, Codex, Gemini CLI)"
# install_hooks <agent> <config file>: shows the diff, asks, backs up, then writes.
install_hooks() {
  local agent="$1" file="$2" new ok
  echo "   $agent: $file"
  mkdir -p "$(dirname "$file")"
  new="$("$NODE" "$DIR/agent-config.js" add "$file" "$DIR/desk-hook" "$agent")"
  if [ -f "$file" ]; then diff -u "$file" <(printf '%s\n' "$new") || true; else printf '%s\n' "$new"; fi
  read -r -p "   Tulis perubahan di atas ke $file? [y/N] " ok
  if [ "$ok" = y ] || [ "$ok" = Y ]; then
    if [ -f "$file" ]; then cp "$file" "$DIR/backup/$agent-config.$(date +%Y%m%d-%H%M%S).json"; else touch "$DIR/backup/$agent-config.created"; fi
    printf '%s\n' "$new" > "$file"
    echo "   Ditulis. Backup ada di $DIR/backup."
  else
    echo "   Dilewati."
  fi
}
install_hooks claude "$HOME/.claude/settings.json"
[ -d "$HOME/.codex" ] && install_hooks codex "$HOME/.codex/hooks.json"
[ -d "$HOME/.gemini" ] && install_hooks gemini "$HOME/.gemini/settings.json"
echo "   Sesi baru akan memakai hooks ini. Codex dan Gemini meminta kamu menyetujui hooks baru lewat /hooks."

echo "4/5 Menyalin widget ke Übersicht"
if [ -d "$WIDGETS" ]; then
  rm -rf "$WIDGETS/desk-panel.widget"
  cp -R "$HERE/widget/desk-panel.widget" "$WIDGETS/"
  echo "   Selesai. Widget muncul di bagian tengah atas desktop."
else
  echo "   Übersicht belum terpasang. Pasang dari https://tracesof.net/uebersicht/ lalu jalankan ./install.sh lagi."
fi

# Dia runs JavaScript from AppleScript (YouTube in the panel) only when started with this flag, so add a launcher.
if [ -d /Applications/Dia.app ]; then
  DIA_APP="$HOME/Applications/Dia Panel.app"
  mkdir -p "$HOME/Applications"
  rm -rf "$DIA_APP"
  osacompile -o "$DIA_APP" <<'DIA'
set flagged to "ps -axo args= | grep -c '[D]ia.app/Contents/MacOS/Dia .*--enable-applescript-javascript' || true"
if (do shell script flagged) is not "0" then
  tell application "Dia" to activate
  return
end if
if application "Dia" is running then
  display dialog "Dia perlu dibuka ulang supaya desk panel bisa membaca dan mengontrol YouTube. Tutup dan buka lagi sekarang?" buttons {"Batal", "Buka ulang"} default button 2 cancel button 1 with icon note
  tell application "Dia" to quit
end if
-- Dia can take many seconds to quit with lots of tabs, and open hands --args only to a fresh launch (-n).
do shell script "for i in $(seq 1 300); do pgrep -xq Dia || break; sleep 0.2; done; pgrep -xq Dia && exit 1; open -n -a Dia --args --enable-applescript-javascript"
delay 3
if (do shell script flagged) is "0" then display alert "Dia terbuka tanpa flag JavaScript, jadi YouTube belum bisa dibaca desk panel. Tutup Dia sepenuhnya (Cmd+Q) lalu buka Dia Panel lagi."
DIA
  cp /Applications/Dia.app/Contents/Resources/AppIcon.icns "$DIA_APP/Contents/Resources/applet.icns" 2>/dev/null || true
  touch "$DIA_APP"
  echo "   Dia: buka lewat ~/Applications/Dia Panel.app supaya YouTube di Dia terbaca panel."
fi

echo "5/5 Memasang jendela melayang (panel selalu di atas jendela lain)"
if xcrun --find swiftc >/dev/null 2>&1; then
  # An app bundle, not a bare binary: macOS asks for Location Services (prayer times) once per app.
  APP="$DIR/DeskPanelFloat.app"
  rm -rf "$APP" "$DIR/desk-panel-float"
  mkdir -p "$APP/Contents/MacOS"
  xcrun swiftc -O -suppress-warnings "$HERE/floater/DeskPanelFloat.swift" -o "$APP/Contents/MacOS/desk-panel-float"
  cat > "$APP/Contents/Info.plist" <<INFO
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.deskpanel.float</string>
  <key>CFBundleName</key><string>DeskPanelFloat</string>
  <key>CFBundleExecutable</key><string>desk-panel-float</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
  <key>NSLocationUsageDescription</key><string>Desk panel memakai lokasi Mac (sekitar 1 km) untuk menghitung jadwal salat.</string>
  <key>NSLocationWhenInUseUsageDescription</key><string>Desk panel memakai lokasi Mac (sekitar 1 km) untuk menghitung jadwal salat.</string>
  <key>NSCalendarsFullAccessUsageDescription</key><string>Desk panel menampilkan agenda berikutnya dari Kalender di panel.</string>
  <key>NSCalendarsUsageDescription</key><string>Desk panel menampilkan agenda berikutnya dari Kalender di panel.</string>
</dict></plist>
INFO
  codesign --force --sign - "$APP" >/dev/null 2>&1 || echo "   codesign gagal; izin lokasi mungkin tidak bisa diminta."
  cat > "$FLOAT_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.deskpanel.float</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/desk-panel-float</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
</dict></plist>
PLIST
  reload_agent com.deskpanel.float "$FLOAT_PLIST"
  echo "   Selesai. Pastikan Übersicht jalan (dan nyala saat login)."
  echo "   macOS akan bertanya apakah DeskPanelFloat boleh memakai lokasi: izinkan supaya jadwal salat mengikuti tempatmu."
  echo "   Kalau tidak muncul atau terlanjur ditolak: System Settings > Privacy & Security > Location Services > DeskPanelFloat."
  echo "   macOS juga bertanya soal Kalender: izinkan supaya agenda berikutnya tampil di panel (System Settings > Privacy & Security > Calendars)."
else
  echo "   swiftc tidak ada. Pasang dengan: xcode-select --install, lalu jalankan ./install.sh lagi."
  echo "   Sampai itu, set FLOAT = false di index.jsx supaya panel tampil di desktop."
fi
