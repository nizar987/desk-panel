#!/bin/bash
# settings.sh lang <id|en> | adzan <on|off> | pill <item,item,...> | stop | test [fajr] | focus <start|stop>:
# settings and actions from the panel to the bridge.
# The bridge checks the pill items against its own list; here only their shape: lowercase words, at most 7.
if [ "$1" = pill ]; then
  [[ "$2" =~ ^([a-z]+(,[a-z]+){0,6})?$ ]] || exit 1
  if [ -n "$2" ]; then items="\"${2//,/\",\"}\""; else items=""; fi
  set -- pill-ok
  path=settings body="{\"pill\":[$items]}"
fi
case "$1 $2" in
  "lang id" | "lang en") path=settings body="{\"lang\":\"$2\"}" ;;
  "adzan on") path=settings body='{"adzan":true}' ;;
  "adzan off") path=settings body='{"adzan":false}' ;;
  "stop " | "test ") path=adzan body="{\"action\":\"$1\"}" ;;
  "test fajr") path=adzan body='{"action":"test","prayer":"fajr"}' ;;
  "focus start" | "focus stop") path=focus body="{\"action\":\"$2\"}" ;;
  "pill-ok ") ;;
  *) exit 1 ;;
esac
curl -sf --noproxy '*' -m 2 -H "X-Desk-Token: $(cat "$HOME/.desk-panel/token")" -H 'Content-Type: application/json' \
  -d "$body" "http://127.0.0.1:${DESK_PANEL_PORT:-47821}/$path"
