#!/usr/bin/env python3
"""Redraws the land of maps/upstream/of_warshipwarship (OpenFront "Warship Warship", 1500x698) as two copies of
the port's current warship sprite: cell COL_WARSHIP (2) of assets/rw/map_sprites/units_one.png, the atlas
client/map/unit_layer.gd draws warships from (owner custom 2026-11-29; OpenFront drew its old ring-and-cross icon).

Usage: python3 tools/make_warship_map.py

Each opaque sprite pixel becomes an S x S block of land (nearest-neighbour): the sprite's light pixels plains
(magnitude 2, the old map's only land value), its dark pixels (outline and inner ring) highland, so the
two tones of the sprite show on the map. The copies are centred where OpenFront's two icons were (their land
bounding boxes). Tile bytes follow OpenFront's map format, checked against the old file: bit7 land, bit6
shore (land: a 4-neighbour is water; water: a 4-neighbour is land; the map edge counts as neither), bit5
ocean (every water tile here), bits0-4 magnitude (water: min(31, 4-neighbour distance to land // 2)).
codes.bin, land_tiles and the card thumbnail come from tools/import_openfront.py's own helpers.
id, name, categories, scale (the card's 400 tribes), default_tribes and the nations stay; a nation whose spot
is now water moves to the nearest land tile (Euclidean)."""
import json, os, sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_openfront as io  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OID = "of_warshipwarship"
SPRITE = os.path.join(ROOT, "assets", "rw", "map_sprites", "units_one.png")
CELL, COL_WARSHIP = 13, 2           # client/map/unit_layer.gd CELL, COL_WARSHIP
S = 47                              # tiles per sprite pixel: 13 px -> 611 tiles (OpenFront's icons were 614 wide)
CENTRES = ((369.5, 341.5), (1119.5, 344.0))  # centres of OpenFront's two icons (land bboxes 63-676 x 35-648, 813-1426 x 38-650)
PLAINS, HIGHLAND = 2, 12
LAND, SHORE, OCEAN = 0x80, 0x40, 0x20


def sprite_mask():
    """(opaque, light) boolean arrays of the warship cell, cropped to its opaque pixels."""
    im = np.asarray(Image.open(SPRITE).convert("RGBA"))[:CELL, COL_WARSHIP * CELL:(COL_WARSHIP + 1) * CELL]
    op = im[..., 3] > 0
    light = op & (im[..., :3].min(-1) > 230)
    ys, xs = np.nonzero(op)
    sl = (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1))
    return op[sl], light[sl]


def nb4(m, edge):
    p = np.pad(m, 1, constant_values=edge)
    return p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]


def tiles(W, H):
    op, light = sprite_mask()
    big_op = np.kron(op, np.ones((S, S), bool)); big_light = np.kron(light, np.ones((S, S), bool))
    h, w = big_op.shape
    land = np.zeros((H, W), bool); mag = np.zeros((H, W), np.uint8)
    for cx, cy in CENTRES:
        x0, y0 = int(round(cx - w / 2)), int(round(cy - h / 2))
        land[y0:y0 + h, x0:x0 + w] |= big_op
        mag[y0:y0 + h, x0:x0 + w][big_op] = np.where(big_light[big_op], PLAINS, HIGHLAND)
    # water magnitude: 4-neighbour (taxicab) distance to land, halved, capped at 31
    dist = np.zeros((H, W), np.int32); cur = land.copy(); k = 0
    while k < 63 and not cur.all():
        k += 1; nxt = cur | nb4(cur, False); dist[nxt & ~cur] = k; cur = nxt
    dist[~cur] = 63
    water = ~land
    t = np.where(land, LAND | mag, OCEAN | np.minimum(31, dist // 2)).astype(np.uint8)
    t[land & nb4(water, False)] |= SHORE         # land next to water (the edge is not water)
    t[water & nb4(land, False)] |= SHORE         # water next to land
    return t, (x0, y0, w, h)


def main():
    path = os.path.join(io.DST, OID + ".json")
    old = json.load(open(path))
    W, H = old["width"], old["height"]
    t, _ = tiles(W, H)
    raw = bytearray(t.tobytes())
    codes, land = io.classify(raw)
    cm = np.frombuffer(bytes(codes), np.uint8).reshape(H, W)
    ly, lx = np.nonzero(cm)
    nations = []
    for n in old["nations"]:
        n = dict(n); x, y = n["x"], n["y"]
        if not (0 <= x < W and 0 <= y < H and cm[y, x]):
            k = int(np.argmin((lx - x) ** 2 + (ly - y) ** 2))
            n["x"], n["y"] = int(lx[k]), int(ly[k])
            print("moved %s %d,%d -> %d,%d" % (n["name"], x, y, n["x"], n["y"]))
        nations.append(n)
    meta = {k: old[k] for k in ("id", "name", "categories", "forced_modifiers", "k_lin", "scale", "width", "height")}
    meta.update({"land_tiles": land, "default_tribes": old["default_tribes"], "nations": nations,
                 "source": "OpenFront warshipwarship; land redrawn from the port's warship sprite (tools/make_warship_map.py)"})
    io.write_map(OID, meta, raw, codes)
    print("land_tiles %d -> %d, codes %s" % (old["land_tiles"], land, np.bincount(cm.ravel(), minlength=4).tolist()))


if __name__ == "__main__":
    main()
