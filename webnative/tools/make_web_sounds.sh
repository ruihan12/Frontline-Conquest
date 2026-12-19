#!/bin/sh
# sounds/upstream/*.wav (+ variants) -> sounds/web/*.mp3 at 192 kbps (lameenc on the VM, no ffmpeg) (what src/audio.js loads)
cd "$(dirname "$0")/../../sounds" || exit 1
mkdir -p web web/variants
for f in upstream/*.wav; do ffmpeg -loglevel error -y -i "$f" -b:a 192k "web/$(basename "${f%.wav}").mp3"; done
for f in upstream/variants/*.wav; do [ -f "$f" ] && ffmpeg -loglevel error -y -i "$f" -b:a 192k "web/variants/$(basename "${f%.wav}").mp3"; done
