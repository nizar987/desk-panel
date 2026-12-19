#!/bin/bash
# media.sh read <browser>: prints "playing|paused<TAB>YouTube<TAB>browser<TAB>title<TAB>channel" for the YouTube tab there.
# media.sh <Music|Spotify|browser> <playpause|next|prev>: controls that player, or the YouTube tab the panel shows.
# The tab picked is the first one playing, else the first paused one. Browsers need JavaScript from Apple Events
# turned on (Chrome, Brave: View > Developer; Arc, Dia: settings; Safari: Develop menu); without it this prints nothing.
export PATH=/usr/bin:/bin
if [ "$1" = read ]; then app=$2 act=read; else app=$1 act=$2; fi
case "$act" in read | playpause | next | prev) ;; *) exit 1 ;; esac

case "$app" in
  Music | Spotify)
    [ "$act" = read ] && exit 1
    case "$act" in playpause) cmd=playpause ;; next) cmd='next track' ;; prev) cmd='previous track' ;; esac
    osascript -e "tell application \"$app\" to $cmd" >/dev/null 2>&1 ;;
  Safari) js() { printf 'do JavaScript %s in %s' "$2" "$1"; } ;;
  "Google Chrome" | Arc | "Brave Browser" | Dia) js() { printf 'execute %s javascript %s' "$1" "$2"; } ;;
  *) exit 1 ;;
esac

if [ "$app" != Music ] && [ "$app" != Spotify ]; then
  # The main player only (#movie_player), not hover previews; an untouched player off a watch page does not count.
  video='const v=document.querySelector("#movie_player video");if(!v||!v.src||v.paused&&!v.currentTime&&!location.pathname.startsWith("/watch"))return"";'
  wrap() { printf '(()=>{%s%s})()' "$video" "$1"; }
  probe=$(wrap 'return v.paused?"paused":"playing"')
  case "$act" in
    read) code=$(wrap 'const m=navigator.mediaSession.metadata,c=s=>String(s||"").replace(/\s+/g," ").trim();return[v.paused?"paused":"playing","YouTube",c(m?m.title:document.title.replace(/ - YouTube$/,"")),c(m&&m.artist)].join("\t")') ;;
    playpause) code=$(wrap 'v.paused?v.play():v.pause()') ;;
    next) code=$(wrap 'document.querySelector(".ytp-next-button,.next-button")?.click()') ;;
    # Restarts the video unless it just began and a playlist has a previous one, like a music player.
    prev) code=$(wrap 'const b=document.querySelector(".ytp-prev-button,.previous-button");if(v.currentTime>3||!b||!b.offsetParent)v.currentTime=0;else b.click()') ;;
  esac
  # The last AppleScript error per browser stays in the cache folder, to see why YouTube is missing.
  err="${TMPDIR:-/tmp}/desk-panel/media-${app// /-}.err"
  out=$(osascript - "$probe" "$code" 2>"$err" <<AS
on run argv
  set probe to item 1 of argv
  set code to item 2 of argv
  set pick to missing value
  set found to false
  set failure to ""
  tell application "$app"
    repeat with w in windows
      try
        set us to URL of tabs of w
        repeat with i from 1 to count us
          set u to item i of us
          -- Any YouTube page, since the miniplayer keeps playing on the home page; Studio has no player.
          if u contains "www.youtube.com/" or u contains "music.youtube.com" then
            set t to tab i of w
            try
              set s to ($(js t probe))
            on error e
              set s to ""
              set failure to e
            end try
            if s is "playing" then
              set pick to t
              set found to true
              exit repeat
            end if
            if s is "paused" and pick is missing value then set pick to t
          end if
        end repeat
      end try
      if found then exit repeat
    end repeat
    -- A JavaScript error (turned off in the browser) goes to stderr, so the .err file says why YouTube is missing.
    if pick is missing value and failure is not "" then error failure
    if pick is missing value then return ""
    return ($(js pick code))
  end tell
end run
AS
)
  # Read keeps the browser so the panel's buttons know where to send the control.
  if [ "$act" = read ]; then
    [[ "$out" == playing$'\t'* || "$out" == paused$'\t'* ]] || exit 0
    IFS=$'\t' read -r state label title artist <<<"$out"
    printf '%s\t%s\t%s\t%s\t%s' "$state" "$label" "$app" "$title" "$artist"
    exit 0
  fi
fi
# The panel reads the new state on its next tick instead of after its 5 s cache.
rm -f "${TMPDIR:-/tmp}/desk-panel/music"
