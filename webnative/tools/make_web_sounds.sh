#!/bin/sh
# sounds/upstream/*.wav (+ variants) -> sounds/web/*.mp3 at 80 kbps (what src/audio.js loads)
cd "$(dirname "$0")/../../sounds" || exit 1
mkdir -p web web/variants
for f in upstream/*.wav; do ffmpeg -loglevel error -y -i "$f" -b:a 80k "web/$(basename "${f%.wav}").mp3"; done
for f in upstream/variants/*.wav; do [ -f "$f" ] && ffmpeg -loglevel error -y -i "$f" -b:a 80k "web/variants/$(basename "${f%.wav}").mp3"; done
