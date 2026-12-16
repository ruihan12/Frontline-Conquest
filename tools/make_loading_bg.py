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
OUT_W, OUT_H = 2000, 1000

HEX = lambda n: ((n >> 16) & 255, (n >> 8) & 255, n & 255)
# the in-game palette (sim/upstream_maps.gd PAL_*, owner 2026-12-11)
WATER = [HEX(v) for v in (0x517F9D, 0x4F7D9C, 0x4D7B9B, 0x4C799A, 0x4A7899, 0x487698, 0x477497, 0x457396, 0x437195, 0x426F94, 0x406D93, 0x3E6C92, 0x3D6A91, 0x3B6890)]
PLAINS = [HEX(v) for v in (0xC5D9AE, 0xC2D7AC, 0xBFD6AB, 0xBCD4A9, 0xB9D3A8, 0xB6D2A6, 0xB3D0A5, 0xB0CFA3, 0xADCEA2, 0xADCEA2)]
HIGH = [HEX(v) for v in (0xD6C2AD, 0xD8C5B0, 0xD9C7B3, 0xDACAB6, 0xDCCDB9, 0xDDCFBC, 0xDFD1BF, 0xE0D3C1, 0xE2D5C3, 0xE4D7C5)]
DEEP, SHORE, SAND, SNOW, BACKGROUND = HEX(0x3A678F), HEX(0x8AB7CE), HEX(0xE0D7BC), HEX(0xDEE4E9), HEX(0x3C3C3C)


def terrain_rgb(tb):
    land, shore, mag = tb >= 128, (tb & 64) != 0, tb & 31
    if land and mag == 31:
        return BACKGROUND
    if land and shore:
        return SAND
    if land:
        return PLAINS[mag] if mag < 10 else HIGH[mag - 10] if mag < 20 else SNOW
    if shore:
        return SHORE
    return WATER[0] if mag < 1 else WATER[mag - 1] if mag <= len(WATER) else DEEP


def main():
    raw = zlib.decompress(open(SRC, "rb").read())
    if len(raw) != W * H:
        raise SystemExit("world.tiles.bin: %d bytes, expected %d" % (len(raw), W * H))
    lut = np.array([terrain_rgb(b) for b in range(256)], dtype=np.uint8)
    rgb = lut[np.frombuffer(raw, dtype=np.uint8).reshape(H, W)]
    img = Image.fromarray(rgb, "RGB").resize((OUT_W, OUT_H), Image.LANCZOS)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT, "JPEG", quality=90, optimize=True, progressive=True)
    print(OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
