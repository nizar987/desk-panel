#!/bin/bash
# settings.sh lang <id|en> | prayer <on|off> | adzan <on|off> | notch <on|off> | pill <item,item,...> | stop | test [fajr] | focus <start|stop>
#   | token <github|gitlab> <token|clear> | gitlabhost <host|clear> | phone <on|off|pair|cancel> | phone revoke <id>:
# settings and actions from the panel to the bridge.
# The bridge checks the pill items against its own list; here only their shape: lowercase words, at most 7.
if [ "$1" = pill ]; then
  [[ "$2" =~ ^([a-z]+(,[a-z]+){0,6})?$ ]] || exit 1
  if [ -n "$2" ]; then items="\"${2//,/\",\"}\""; else items=""; fi
  set -- pill-ok
  path=settings body="{\"pill\":[$items]}"
fi
# Tokens and the host may hold only characters that need no quoting, so nothing here can break out of the JSON.
if [ "$1" = token ] && { [ "$2" = github ] || [ "$2" = gitlab ]; }; then
  # The Mac's bash 3.2 takes no {8,512} in a regex, so the length is checked on its own.
  if [ "$3" = clear ]; then value=""; else [[ "$3" =~ ^[A-Za-z0-9_.+=:/-]+$ ]] && [ ${#3} -ge 8 ] && [ ${#3} -le 512 ] || exit 1; value="$3"; fi
  path=settings body="{\"${2}Token\":\"$value\"}"
  set -- setting-ok
fi
if [ "$1" = gitlabhost ]; then
  if [ "$2" = clear ]; then value=""; else [[ "$2" =~ ^[a-z0-9.-]{1,253}(:[0-9]{1,5})?$ ]] || exit 1; value="$2"; fi
  path=settings body="{\"gitlabHost\":\"$value\"}"
  set -- setting-ok
fi
if [ "$1 $2" = "phone revoke" ]; then
  [[ "$3" =~ ^[A-Za-z0-9_-]+$ ]] && [ ${#3} -eq 8 ] || exit 1
  path=phone body="{\"action\":\"revoke\",\"id\":\"$3\"}"
  set -- setting-ok
fi
case "$1 $2" in
  "lang id" | "lang en") path=settings body="{\"lang\":\"$2\"}" ;;
  "prayer on") path=settings body='{"prayer":true}' ;;
  "prayer off") path=settings body='{"prayer":false}' ;;
  "adzan on") path=settings body='{"adzan":true}' ;;
  "adzan off") path=settings body='{"adzan":false}' ;;
  "notch on") path=settings body='{"notch":true}' ;;
  "notch off") path=settings body='{"notch":false}' ;;
  "phone on") path=settings body='{"phone":true}' ;;
  "phone off") path=settings body='{"phone":false}' ;;
  "phone pair" | "phone cancel") path=phone body="{\"action\":\"$2\"}" ;;
  "stop " | "test ") path=adzan body="{\"action\":\"$1\"}" ;;
  "test fajr") path=adzan body='{"action":"test","prayer":"fajr"}' ;;
  "focus start" | "focus stop") path=focus body="{\"action\":\"$2\"}" ;;
  "pill-ok " | "setting-ok ") ;;
  *) exit 1 ;;
esac
# The body goes in on stdin, so a token is not in curl's arguments; the bridge's answer leaves the tokens out.
printf '%s' "$body" | curl -sf --noproxy '*' -m 2 -H "X-Desk-Token: $(cat "$HOME/.desk-panel/token")" -H 'Content-Type: application/json' \
  --data-binary @- "http://127.0.0.1:${DESK_PANEL_PORT:-47821}/$path"
