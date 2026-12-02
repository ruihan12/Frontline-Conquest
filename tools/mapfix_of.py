#!/usr/bin/env python3
"""Geography fixes on the imported OpenFront maps (maps/upstream/of_*; owner ask 2026-12-02, "fixing stuff along the
way (like missing canals)"). The OpenFront maps have no known projection, so each fix is given in tile coordinates of
the map itself: a canal centre line and a water seed at each end (the two seas it must join). The channel is cut
with tools/mapfix.py's canal carving (cheapest crossing near the line, then made a continuous 4-connected channel at
least 2 tiles wide), and only the tiles the cut changes are re-derived (shore bit, water depth): the OpenFront
tile bytes are not reproduced by mapfix.postprocess as a whole, so it is applied as a difference.

  python3 tools/mapfix_of.py            apply every fix whose map has no "mapfix_of" entry for it yet (idempotent)
  python3 tools/mapfix_of.py --check    only report whether each canal joins its two seas (local 4-connected water)

Needs numpy, scipy and Pillow. Writes <id>.tiles.bin, .codes.bin, .thumb.bin and .json.
"""
import json, os, sys, zlib
import numpy as np
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mapfix as mf
import import_openfront as imp

OUT = mf.OUT
FOUR = mf.FOUR

# map id -> list of fixes: name, line [(x, y)] in tiles (first point on one sea, last on the other), seeds [(x, y), (x, y)]
# (one water tile in each sea, outside the cut), and what it is.
FIXES = {
    "of_centralamerica": [
        {"name": "panama", "what": "Panama Canal: Colon (Caribbean) to Balboa (Gulf of Panama)",
         "line": [(986, 664), (990, 676), (994, 686), (997, 692)], "seeds": [(986, 650), (997, 705)]},
    ],
}


def load(mid):
    meta = json.load(open(os.path.join(OUT, mid + ".json"), encoding="utf-8"))
    w, h = int(meta["width"]), int(meta["height"])
    tb = np.frombuffer(zlib.decompress(open(os.path.join(OUT, mid + ".tiles.bin"), "rb").read()), np.uint8).reshape(h, w).copy()
    return meta, tb


def window(fix, w, h, pad=24):
    pts = list(fix["line"]) + list(fix["seeds"])
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    return max(0, min(xs) - pad), min(w, max(xs) + pad + 1), max(0, min(ys) - pad), min(h, max(ys) + pad + 1)


def joined(tb, fix):
    """True when the two seas meet through 2-wide (wide_water), 4-connected water near the canal (mapfix.canal_ok)"""
    h, w = tb.shape
    mf.W, mf.H = w, h
    land = (tb & mf.LAND) != 0
    mf.CANALS["_of"] = {"line": [tuple(p) for p in fix["line"]], "seeds": [tuple(s) for s in fix["seeds"]]}
    try:
        return bool(mf.canal_ok(land, land, lambda x, y: (x, y), "_of"))
    finally:
        mf.CANALS.pop("_of", None)


def carve(tb, fix):
    h, w = tb.shape
    mf.W, mf.H = w, h
    land = (tb & mf.LAND) != 0
    geo = lambda x, y: (x, y)  # tile coordinates (coarse: carve_canal then takes the cheapest crossing near the line)
    mf.CANALS["_of"] = {"line": [tuple(p) for p in fix["line"]], "seeds": [tuple(s) for s in fix["seeds"]]}
    try:
        r = mf.carve_canal(land, geo, "_of")
    finally:
        mf.CANALS.pop("_of", None)
    if r is None:
        return None
    new, rem = r
    return new, rem


def apply_map(mid, fixes, check_only=False):
    meta, tb = load(mid)
    log = []
    cur = tb.copy()
    for fx in fixes:
        before = joined(cur, fx)
        if before:
            log.append({"fix": fx["name"], "note": "already joins its two seas"})
            continue
        if check_only:
            log.append({"fix": fx["name"], "joined": False})
            continue
        r = carve(cur, fx)
        if r is None:
            log.append({"fix": fx["name"], "error": "no crossing found"})
            continue
        new, rem = r
        nb = cur.copy(); nb[rem] = 0
        # re-derive only what the cut changes: shore bits and water depth next to / along the channel
        d = mf.postprocess(nb) != mf.postprocess(cur)
        d |= rem
        nb[d] = mf.postprocess(nb)[d]
        ys, xs = np.nonzero(rem)
        log.append({"fix": fx["name"], "what": fx["what"], "to_water": int(rem.sum()),
                    "box_x0y0x1y1": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None,
                    "joined_after": joined(nb, fx)})
        cur = nb
    if check_only:
        return mid, log
    if np.array_equal(cur, tb):
        return mid, log
    # spawns that fell on new water move to the nearest land
    moved = []
    for n in meta.get("nations", []):
        x, y = int(n["x"]), int(n["y"])
        if not cur[y, x] & mf.LAND:
            yy, xx = np.nonzero(cur & mf.LAND)
            k = int(np.argmin((yy - y) ** 2 + (xx - x) ** 2))
            n["x"], n["y"] = int(xx[k]), int(yy[k]); n["moved_by_mapfix"] = [x, y]; moved.append(n["name"])
    if moved:
        log.append({"fix": "spawns_moved", "names": moved})
    codes = mf.codes_of(cur)
    isl = (cur & mf.LAND) != 0
    meta["land_tiles"] = int((isl & (cur != 0x9F)).sum())
    meta["mapfix_of"] = log
    imp.write_map(mid, meta, bytearray(cur.tobytes()), bytearray(codes.tobytes()))
    return mid, log


def main():
    check = "--check" in sys.argv
    for mid, fixes in FIXES.items():
        meta = json.load(open(os.path.join(OUT, mid + ".json"), encoding="utf-8"))
        done = {e.get("fix") for e in meta.get("mapfix_of", [])}
        todo = [f for f in fixes if check or f["name"] not in done]
        if not todo:
            print(mid, "already fixed")
            continue
        print(json.dumps(apply_map(mid, todo, check), indent=1))


if __name__ == "__main__":
    main()
