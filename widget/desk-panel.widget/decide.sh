#!/bin/bash
# decide.sh <request-id> <allow|deny|terminal>: sends the answer from the panel to the bridge.
# decide.sh <request-id> answer <picks>: answers a question; picks are option indexes, "0;1,2" = question 1 option 1,
# question 2 options 2 and 3. Only digits and separators pass, so nothing from the agent reaches the shell.
[[ "$1" =~ ^[a-f0-9]{16}$ ]] || exit 1
case "$2" in
  allow | deny | terminal) body="{\"id\":\"$1\",\"decision\":\"$2\"}" ;;
  answer)
    [[ "$3" =~ ^[0-9](,[0-9])*(\;[0-9](,[0-9])*){0,3}$ ]] || exit 1
    body="{\"id\":\"$1\",\"decision\":\"answer\",\"answers\":[[${3//;/],[}]]}" ;;
  *) exit 1 ;;
esac
curl -sf --noproxy '*' -m 2 -H "X-Desk-Token: $(cat "$HOME/.desk-panel/token")" -H 'Content-Type: application/json' \
  -d "$body" "http://127.0.0.1:${DESK_PANEL_PORT:-47821}/decide"
