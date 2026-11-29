#!/usr/bin/env python3
"""Port of upstream tools/assets/make_arsenal_maps.py (RoWorld, AGPL): the Arsenal previews' ground, pieces of
the World map drawn like a match, packed in one atlas. Upstream uploads the atlas to Roblox and only commits its
manifest (src/shared/Assets/ArsenalMaps.luau); this port builds the same atlas from the World tiles it already
has (maps/upstream/world.tiles.bin, the upstream tile bytes unchanged) into assets/rw/arsenal/maps.png. The
scenes, colours, noise and packing are upstream's, line for line; client/ui/arsenal_demo.gd MAPS holds the
manifest (upstream's, which this run prints to check).

Usage: python3 tools/make_arsenal_maps.py
"""
import json
import math
import os
import random
import zlib

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "rw", "arsenal", "maps.png")

CELL_W, CELL_H = 192, 88
GUTTER = 2

PLAYER = (150, 92, 226)
RED = (220, 68, 60)
ORANGE = (238, 132, 44)
TEAL = (40, 170, 170)

SCENES = {
    "mega": dict(map="world", at=(924, 176), flip=False, split=0.40, enemy=RED, far=0.84),
    "scatter": dict(map="world", at=(1002, 162), flip=False, split=0.38, enemy=ORANGE, far=0.86, third=TEAL),
    "reinforce": dict(map="world", at=(1053, 252), flip=False, split=0.44, enemy=RED, advance=22, frames=9),
    "artillery": dict(map="world", at=(1191, 257), flip=False, split=0.44, enemy=ORANGE, far=0.93, third=TEAL),
    "airfield": dict(map="world", at=(1148, 100), flip=False, split=0.40, enemy=RED, far=0.94),
    "railgun": dict(map="world", at=(1076, 304), flip=False, split=0.30, enemy=TEAL),
    "reload2x": dict(map="world", at=(1112, 157), flip=False, split=0.68, enemy=RED),
    "stars2x": dict(map="world", at=(924, 282), flip=False, split=None, enemy=None),
}

OCEAN = (0x47, 0x85, 0xB5)
SAND = (0xCC, 0xCB, 0x9E)
PLAINS = (0xBE, 0xDC, 0x8A)
HIGHLAND = (0xDC, 0xCB, 0x9E)
MOUNTAIN = (0xE6, 0xE6, 0xE6)
BACKGROUND = (0x3C, 0x3C, 0x3C)
ALPHA = 150 / 255
SATURATION = 0.85
BORDER_DARKEN = 0.125

_maps = {}


def load(mid):
    if mid not in _maps:
        meta = json.load(open(os.path.join(ROOT, "maps", "upstream", mid + ".json")))
        raw = zlib.decompress(open(os.path.join(ROOT, "maps", "upstream", mid + ".tiles.bin"), "rb").read())
        _maps[mid] = np.frombuffer(raw, np.uint8).reshape(meta["height"], meta["width"])
    return _maps[mid]


def terrain(tb):
    tb = tb.astype(np.int32)
    land, shore, mag = tb >= 128, (tb & 64) != 0, tb & 31
    out = np.zeros(tb.shape + (3,))
    m = np.minimum(mag, 10)
    for c in range(3):
        v = OCEAN[c] - m
        v = np.where(~land & shore, 0.7 * OCEAN[c] + 76.5, v)
        v = np.where(land & (mag < 10), PLAINS[c] - (2 * mag if c == 1 else 0), v)
        v = np.where(land & (mag >= 10) & (mag < 20), HIGHLAND[c] + 2 * (mag - 10), v)
        v = np.where(land & (mag >= 20) & (mag < 31), MOUNTAIN[c] + mag // 2, v)
        v = np.where(land & shore & (mag < 31), SAND[c], v)
        v = np.where(land & (mag == 31), BACKGROUND[c], v)
        out[..., c] = v
    return np.clip(np.floor(out + 0.5), 0, 255)


def hsl_darken(rgb, amount):
    import colorsys
    r, g, b = (x / 255 for x in rgb)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(h, max(0.0, l - amount), s)
    return (r * 255, g * 255, b * 255)


def fill_of(rgb):
    r, g, b = (x / 255 for x in rgb)
    luma = r * 0.299 + g * 0.587 + b * 0.114
    return tuple((luma + (x - luma) * SATURATION) * 255 for x in (r, g, b))


def border_cols(key, base_x, rows):
    rnd = random.Random(key)
    waves = [(rnd.uniform(0.035, 0.06), rnd.uniform(0, 6.28), rnd.uniform(5.0, 7.0)),
             (rnd.uniform(0.1, 0.16), rnd.uniform(0, 6.28), rnd.uniform(2.0, 3.0)),
             (rnd.uniform(0.3, 0.45), rnd.uniform(0, 6.28), rnd.uniform(0.8, 1.2))]
    walk, out = 0.0, []
    for y in range(rows):
        walk = max(-2.0, min(2.0, walk + rnd.choice((-1, 0, 0, 1))))
        v = sum(a * math.sin(f * y + p) for f, p, a in waves) + walk
        out.append(int(round(base_x + v)))
    return out


def owners(key, sc, land, base_x):
    h, w = land.shape
    own = np.zeros((h, w), np.int8)
    if sc["split"] is None:
        own[land] = 1
        return own
    xs = np.arange(w)[None, :]
    mine = xs < np.array(border_cols(key, base_x, h))[:, None]
    own[land & mine] = 1
    own[land & ~mine] = 2
    if sc.get("far") is not None:
        far = xs >= np.array(border_cols(key + "far", sc["far"] * CELL_W + 1, h))[:, None]
        own[land & far] = 3 if sc.get("third") is not None else 0
    return own


def compose(ter, own, colours):
    img = ter.copy()
    pad = np.pad(own, 1, mode="edge")
    nbr = [pad[1:-1, :-2], pad[1:-1, 2:], pad[:-2, 1:-1], pad[2:, 1:-1]]
    for o, rgb in colours.items():
        mask = own == o
        border = mask & np.logical_or.reduce([n != o for n in nbr])
        fill = fill_of(rgb)
        bc = hsl_darken(rgb, BORDER_DARKEN)
        for c in range(3):
            img[..., c] = np.where(mask & ~border, ter[..., c] * (1 - ALPHA) + fill[c] * ALPHA, img[..., c])
            img[..., c] = np.where(border, bc[c], img[..., c])
    return np.clip(np.floor(img[1:-1, 1:-1] + 0.5), 0, 255).astype(np.uint8)


def window(sc):
    tb = load(sc["map"])
    x, y = sc["at"]
    win = tb[y - 1:y + CELL_H + 1, x - 1:x + CELL_W + 1]
    assert win.shape == (CELL_H + 2, CELL_W + 2), "window off the map"
    if sc["flip"]:
        win = win[:, ::-1]
    return win


def scene_images(key, sc):
    win = window(sc)
    ter = terrain(win)
    land = win >= 128
    colours = {1: PLAYER} if sc["split"] is None else {1: PLAYER, 2: sc["enemy"]}
    if sc.get("third") is not None:
        colours[3] = sc["third"]
    base = (sc["split"] or 0.5) * CELL_W + 1
    n = sc.get("frames", 1)
    out = []
    for k in range(n):
        bx = base + (sc.get("advance", 0) * k / max(1, n - 1))
        out.append(compose(ter, owners(key, sc, land, bx), colours))
    return out


def build():
    cells = []
    for key, sc in SCENES.items():
        for k, im in enumerate(scene_images(key, sc)):
            cells.append((key, k, im))
    cols = max(1, (1024 - 2 * GUTTER) // (CELL_W + 2 * GUTTER))
    rows = math.ceil(len(cells) / cols)
    sw, sh = CELL_W + 2 * GUTTER, CELL_H + 2 * GUTTER
    atlas = np.zeros((rows * sh, cols * sw, 3), np.uint8)
    placed = {}
    for i, (key, k, im) in enumerate(cells):
        cx, cy = (i % cols) * sw, (i // cols) * sh
        atlas[cy:cy + sh, cx:cx + sw] = np.pad(im, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        placed.setdefault(key, []).append((cx + GUTTER, cy + GUTTER))
    Image.fromarray(atlas).save(OUT, optimize=True)
    print(f"atlas {atlas.shape[1]}x{atlas.shape[0]}, {len(cells)} cells -> {OUT}")
    for key, at in placed.items():
        print(key, at)


if __name__ == "__main__":
    build()
