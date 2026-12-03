#!/usr/bin/env python3
"""The web loading page's backdrop: the World map in the in-game terrain palette (re-runnable).

Reads maps/upstream/world.tiles.bin (zlib, 2000 x 1000 upstream WorldMap tile bytes, the port's own copy with
its map fixes) and draws it with Map/MapSurface.luau terrain_pixel, as upstream tools/assets/make_map_thumbs.py
does (same colours and ramps; open water keeps darkening a little past the game's cap so coasts read at
this size). Averaged down to 1600 x 800 and saved as release/loading/world.jpg, which tools/build_web.sh copies
next to index.html; release/loading_shell.html dims it behind the wordmark like the title screen.

Usage: python3 tools/make_loading_bg.py
"""
import os
import zlib

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "maps", "upstream", "world.tiles.bin")
OUT = os.path.join(ROOT, "release", "loading", "world.jpg")
W, H = 2000, 1000
OUT_W, OUT_H = 1600, 800
DEEP_RAMP = 0.6

OCEAN = (0x47, 0x85, 0xB5)
SAND = (0xCC, 0xCB, 0x9E)
PLAINS = (0xBE, 0xDC, 0x8A)
HIGHLAND = (0xDC, 0xCB, 0x9E)
MOUNTAIN = (0xE6, 0xE6, 0xE6)
BACKGROUND = (0x3C, 0x3C, 0x3C)


def terrain_rgb(tb):
    land, shore, mag = tb >= 128, (tb & 64) != 0, tb & 31
    if land and mag == 31:
        c = BACKGROUND
    elif land and shore:
        c = SAND
    elif land:
        if mag < 10:
            c = (PLAINS[0], PLAINS[1] - 2 * mag, PLAINS[2])
        elif mag < 20:
            m = mag - 10
            c = (HIGHLAND[0] + 2 * m, HIGHLAND[1] + 2 * m, HIGHLAND[2] + 2 * m)
        else:
            m = mag // 2
            c = (MOUNTAIN[0] + m, MOUNTAIN[1] + m, MOUNTAIN[2] + m)
    elif shore:
        c = tuple(0.7 * v + 76.5 for v in OCEAN)
    else:
        m = min(mag, 10) + DEEP_RAMP * max(0, mag - 10)
        c = (OCEAN[0] - m, OCEAN[1] - m, OCEAN[2] - m)
    return tuple(min(255, max(0, int(v + 0.5))) for v in c)


def main():
    raw = zlib.decompress(open(SRC, "rb").read())
    if len(raw) != W * H:
        raise SystemExit("world.tiles.bin: %d bytes, expected %d" % (len(raw), W * H))
    lut = np.array([terrain_rgb(b) for b in range(256)], dtype=np.uint8)
    rgb = lut[np.frombuffer(raw, dtype=np.uint8).reshape(H, W)]
    img = Image.fromarray(rgb, "RGB").resize((OUT_W, OUT_H), Image.LANCZOS)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT, "JPEG", quality=82, optimize=True, progressive=True)
    print(OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
