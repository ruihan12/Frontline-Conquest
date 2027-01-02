#!/bin/sh
# Frontline Conquest for Windows as an Electron app (no wine needed: the official Electron zip plus resources/app).
# Usage: tools/electron/build_win.sh <electron-win32-x64.zip> <wn tree (the site's /wn)> <out zip>
set -e
EZIP="${1:?electron win32-x64 zip}"; WN="${2:?wn tree}"; OUT="${3:?out zip}"
HERE="$(cd "$(dirname "$0")" && pwd)"; T="$(mktemp -d)"; D="$T/FrontlineConquest"
mkdir -p "$D" && unzip -q "$EZIP" -d "$D"
mv "$D/electron.exe" "$D/FrontlineConquest.exe"
rm -f "$D/resources/default_app.asar"
mkdir -p "$D/resources/app" && cp "$HERE/package.json" "$HERE/main.js" "$D/resources/app/" && cp -r "$WN" "$D/resources/app/wn"
cat > "$D/README.txt" <<'EOT'
Frontline Conquest for Windows (64-bit, Electron edition)

Run FrontlineConquest.exe. No install needed. F11 toggles full screen.

Windows may say "Windows protected your PC" because the file is not signed.
Click "More info", then "Run anyway".

Online play connects to frontline.henrymc.org by itself. Play Solo works offline.
The biggest maps (World 8K and 16K) need a lot of free memory (estimate: 16K about 8 GB or more).

Source: https://github.com/ruihan12/Frontline-Conquest
Licence: GNU AGPL v3 (based on RoWorld / OpenFront). Music: Rodrigo Flores. Electron: MIT.
EOT
rm -f "$OUT"; (cd "$T" && zip -q -r -9 "$OUT" FrontlineConquest)
rm -rf "$T"; ls -l "$OUT"
