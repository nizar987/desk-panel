#!/bin/bash
# settings.sh lang <id|en> | adzan <on|off> | stop | test [fajr]: language and adzan controls from the panel to the bridge.
case "$1 $2" in
  "lang id" | "lang en") path=settings body="{\"lang\":\"$2\"}" ;;
  "adzan on") path=settings body='{"adzan":true}' ;;
  "adzan off") path=settings body='{"adzan":false}' ;;
  "stop " | "test ") path=adzan body="{\"action\":\"$1\"}" ;;
  "test fajr") path=adzan body='{"action":"test","prayer":"fajr"}' ;;
  *) exit 1 ;;
esac
curl -sf --noproxy '*' -m 2 -H "X-Desk-Token: $(cat "$HOME/.desk-panel/token")" -H 'Content-Type: application/json' \
  -d "$body" "http://127.0.0.1:${DESK_PANEL_PORT:-47821}/$path"
