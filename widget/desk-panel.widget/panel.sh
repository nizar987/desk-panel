#!/bin/bash
# Desk panel data: prints one JSON line with Mac stats and the bridge state. Übersicht runs it every second.
# Every field falls back to null, so the output stays valid JSON even when a source fails.
export LC_ALL=C PATH=/usr/bin:/bin:/usr/sbin:/sbin
DIR="$HOME/.desk-panel"
PORT="${DESK_PANEL_PORT:-47821}"
CACHE="${TMPDIR:-/tmp}/desk-panel"
mkdir -p "$CACHE"

num() { [[ "$1" =~ ^[0-9]+(\.[0-9]+)?$ ]] && printf '%s' "$1" || printf null; }
str() { printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037' | sed 's/\\/\\\\/g; s/"/\\"/g')"; }

ncpu=$(sysctl -n hw.ncpu)
procs=$(LC_ALL=en_US.UTF-8 ps -axo %cpu=,rss=,comm= 2>/dev/null)
cpu=$(printf '%s\n' "$procs" | awk -v n="$ncpu" '{s+=$1} END {v=s/n; printf "%.0f", (v>100?100:v)}')
# Running apps: processes grouped by their .app bundle in an Applications folder, helpers included.
# CPU is divided by the core count so the apps add up to the CPU chart, unlike Activity Monitor's per-core %.
apps=$(printf '%s\n' "$procs" | awk -v n="$ncpu" '
  match($0, /\/Applications\/([^\/]+\/)?[^\/]+\.app\//) {
    a = substr($0, RSTART, RLENGTH - 5); sub(/.*\//, "", a); gsub(/[[:cntrl:]"\\]/, "", a)
    c[a] += $1; m[a] += $2 * 1024
  }
  END { for (a in c) printf "%s{\"name\":\"%s\",\"cpu\":%.1f,\"mem\":%.0f}", (i++ ? "," : ""), a, c[a] / n, m[a] }')
mem_total=$(sysctl -n hw.memsize)
mem_used=$(vm_stat | awk -v p="$(sysctl -n hw.pagesize)" '/^Pages active/{a=$3} /^Pages wired/{w=$4} /occupied by compressor/{c=$5} END{printf "%.0f", (a+w+c)*p}')
read -r disk_total disk_free < <(df -k / | awk 'NR==2 {printf "%.0f %.0f", $2*1024, $4*1024}')

# Cumulative bytes on the default interface; the widget turns them into a speed.
net=null
iface=$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}')
if [ -n "$iface" ]; then
  read -r rx tx < <(netstat -ibn -I "$iface" | awk '$3 ~ /^<Link/ {print $(NF-4), $(NF-1); exit}')
  [ -n "$rx" ] && net="{\"iface\":$(str "$iface"),\"rx\":$(num "$rx"),\"tx\":$(num "$tx")}"
fi

batt=null
b=$(pmset -g batt)
pct=$(printf '%s' "$b" | grep -Eo '[0-9]+%' | head -1 | tr -d %)
if [ -n "$pct" ]; then
  charging=false
  case "$b" in *"AC Power"*) charging=true ;; esac
  batt="{\"pct\":$(num "$pct"),\"charging\":$charging}"
fi

# Now playing, refreshed every 5 s. Only asks apps that are already running, so it never launches them.
music_cache="$CACHE/music"
if [ ! -f "$music_cache" ] || [ $(( $(date +%s) - $(stat -f %m "$music_cache") )) -ge 5 ]; then
  m=""
  for app in Music Spotify; do
    pgrep -xq "$app" 2>/dev/null || continue
    m=$(osascript -e "tell application \"$app\" to if player state is playing then return \"$app\" & tab & (name of current track) & tab & (artist of current track)" 2>/dev/null)
    [ -n "$m" ] && break
  done
  printf '%s' "$m" > "$music_cache"
fi
music=null
IFS=$'\t' read -r m_app m_title m_artist < "$music_cache"
[ -n "$m_title" ] && music="{\"app\":$(str "$m_app"),\"title\":$(str "$m_title"),\"artist\":$(str "$m_artist")}"

bridge=$(curl -sf --noproxy '*' -m 0.5 -H "X-Desk-Token: $(cat "$DIR/token" 2>/dev/null)" "http://127.0.0.1:$PORT/state" 2>/dev/null)
[ -n "$bridge" ] || bridge=null

printf '{"cpu":%s,"mem":{"used":%s,"total":%s},"disk":{"total":%s,"free":%s},"net":%s,"batt":%s,"music":%s,"apps":[%s],"bridge":%s}\n' \
  "$(num "$cpu")" "$(num "$mem_used")" "$(num "$mem_total")" "$(num "$disk_total")" "$(num "$disk_free")" "$net" "$batt" "$music" "$apps" "$bridge"
