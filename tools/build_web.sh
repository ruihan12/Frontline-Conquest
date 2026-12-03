#!/bin/sh
# Web export plus the lazy files the pack leaves out (music tracks and the OpenFront maps' terrain).
# Usage: tools/build_web.sh <out dir>   (the Web preset excludes them from the pack; index.html loads them on demand)
set -e
OUT="${1:?out dir}"
mkdir -p "$OUT/lazy/music" "$OUT/lazy/maps" "$OUT/loading"
godot --headless --path "$(dirname "$0")/.." --export-release "Web" "$OUT/index.html"
cp "$(dirname "$0")"/../sounds/upstream/music/*.ogg "$OUT/lazy/music/"
cp "$(dirname "$0")"/../maps/upstream/of_*.codes.bin "$(dirname "$0")"/../maps/upstream/of_*.tiles.bin "$OUT/lazy/maps/"
# the loading page's backdrop and font (release/loading_shell.html; tools/make_loading_bg.py makes world.jpg)
cp "$(dirname "$0")"/../release/loading/world.jpg "$OUT/loading/"
cp "$(dirname "$0")"/../assets/fonts/Rubik-VariableFont_wght.ttf "$OUT/loading/Rubik.ttf"
cp "$(dirname "$0")"/../assets/fonts/OFL-Rubik.txt "$OUT/loading/"
# the loading page shows the version too (bottom right, inside its cover so it leaves with it), read from net/build_info.gd
VER=$(sed -n 's/^const VERSION := "\(.*\)"/\1/p' "$(dirname "$0")"/../net/build_info.gd)
sed -i "s|<div id=\"fc-foot\">|<div style=\"position:fixed;right:5px;bottom:2px;z-index:2147483647;pointer-events:none;font:600 11px sans-serif;color:rgba(255,255,255,.6)\" id=\"fc-version\">$VER</div><div id=\"fc-foot\">|" "$OUT/index.html"
cp "$(dirname "$0")"/../release/serve.py "$(dirname "$0")"/../release/serve.bat "$OUT/"
du -sh "$OUT/index.pck" "$OUT/lazy"
