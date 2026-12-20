#!/usr/bin/env bash
# Cloud test desktop for end-to-end runs on Linux (never on friends' PCs):
# a virtual X display with a window manager, and a recording playing in a
# window titled "Pixel 8" that stands in for the phone mirror.
#   test/e2e/desktop.sh start <recording.mp4> [width] [height]   -> prints DISPLAY and the window id
#   (LENS_SEEK=257 starts the recording 257 s in, at a board)
#   test/e2e/desktop.sh stop
# Then run Lens against it:  DISPLAY=:91 LENS_NATIVE=x11 npx electron --no-sandbox .
# Needs: Xvfb, openbox, xcompmgr, ffplay, xdotool, xwininfo (apt-get install xvfb openbox xcompmgr ffmpeg xdotool x11-utils).
# Notes: Chromium lists windows only when a window manager runs; a capture page
# must be a file:// (secure) page: from data: URLs getUserMedia never resolves.
set -euo pipefail
DISPLAY_NUM="${LENS_DISPLAY:-:91}"
case "${1:-}" in
  start)
    video="${2:?recording.mp4}"; w="${3:-400}"; h="${4:-757}"
    pgrep -f "Xvfb $DISPLAY_NUM" >/dev/null || { Xvfb "$DISPLAY_NUM" -screen 0 1600x1200x24 >/dev/null 2>&1 & sleep 1; }
    pgrep -x openbox >/dev/null || { DISPLAY="$DISPLAY_NUM" openbox >/dev/null 2>&1 & sleep 1; }
    # A compositor: without one the transparent overlay paints black and X11
    # window capture reads whatever covers the window.
    pgrep -x xcompmgr >/dev/null || { DISPLAY="$DISPLAY_NUM" xcompmgr >/dev/null 2>&1 & sleep 0.5; }
    DISPLAY="$DISPLAY_NUM" ffplay -loglevel quiet -window_title "Pixel 8" -x "$w" -y "$h" -ss "${LENS_SEEK:-0}" -loop 0 "$video" >/dev/null 2>&1 &
    for _ in $(seq 20); do id=$(DISPLAY="$DISPLAY_NUM" xdotool search --name '^Pixel 8$' 2>/dev/null | head -1 || true); [ -n "$id" ] && break; sleep 0.3; done
    echo "DISPLAY=$DISPLAY_NUM window=${id:-none}"
    ;;
  stop)
    pkill -f 'ffplay -loglevel quiet -window_title Pixel 8' || true
    ;;
  *) echo "usage: $0 start <recording.mp4> [width height] | stop" >&2; exit 2 ;;
esac
