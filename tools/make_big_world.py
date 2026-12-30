#!/usr/bin/env python3
"""Large 2:1 world maps (owner request 2026-12-30: "make a 16000x16000 world map and a 8000x8000 and a 4000x4000 one",
then "2:1 on all"): World 4K 4000x2000, World 8K 8000x4000, World 16K 16000x8000, in maps/upstream as of_world4k / of_world8k /
of_world16k and listed under index.json "others".

  python3 tools/make_big_world.py 4000 [8000 16000]

The same window as the upstream World map (tools/mapfix.py SPEC["world"]: equirectangular, 360 degrees wide, lon0 -168.3,
lat_top 88.2), at Wn / 2000 times its resolution:
  - coast: Natural Earth 10m land (public domain) minus 10m lakes, rasterised at the target size (PIL polygons, holes by ring
    orientation; the antimeridian wrap drawn twice);
  - elevation: the upstream World map's tile magnitude (bits 0-4), smoothly resampled (nearest land filled in first so coasts
    do not darken), so mountains sit where upstream's are, just smoother;
  - water bodies, shore bits and depth: mapfix.postprocess; Suez, Panama and Hainan canals and the Hawaii chain: mapfix
    (at these sizes the six Hawaiian islands come out of the coastline data separate and kept as they are);
  - nations: upstream World's 71 starts, scaled and moved to land; tribes scaled with the size.
k_lin stays 1.0 (every range and speed is in tiles as on any other map; the world is simply bigger).
"""
import json, os, sys, zlib, urllib.request, zipfile, io
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
import shapefile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mapfix as MF

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "maps", "upstream")
NE = "/tmp/ne"
URLS = {"land": "https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip",
        "lakes": "https://naciscdn.org/naturalearth/10m/physical/ne_10m_lakes.zip"}
SPECW = MF.SPEC["world"]
LAND, SHORE, OCEAN = MF.LAND, MF.SHORE, MF.OCEAN
SIZES = {4000: ("of_world4k", "World 4K", 800), 8000: ("of_world8k", "World 8K", 1200), 16000: ("of_world16k", "World 16K", 1600)}


def fetch(name):
    os.makedirs(NE, exist_ok=True)
    p = os.path.join(NE, f"ne_10m_{name}")
    if not os.path.exists(p + ".shp"):
        data = urllib.request.urlopen(URLS[name], timeout=120).read()
        zipfile.ZipFile(io.BytesIO(data)).extractall(NE)
    return shapefile.Reader(p)


def rasterise(reader, W, H, ppd, lon0, lat_top, fill_outer=255, mask=None):
    img = mask if mask is not None else Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(img)
    for sh in reader.iterShapes():
        pts = sh.points; parts = list(sh.parts) + [len(pts)]
        rings = []
        for a, b in zip(parts[:-1], parts[1:]):
            r = pts[a:b]
            if len(r) < 3: continue
            area = sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1))  # shoelace: < 0 is clockwise (an outer ring)
            rings.append((area < 0, r))
        for hole in (False, True):  # outer rings first, then their holes
            for is_outer, r in rings:
                if is_outer == hole: continue
                for off in (0.0, 360.0):  # the antimeridian: the window runs lon0 .. lon0 + 360
                    xy = [((lo + off - lon0) * ppd, (lat_top - la) * ppd) for lo, la in r]
                    xs = [p[0] for p in xy]
                    if max(xs) < 0 or min(xs) > W: continue
                    d.polygon(xy, fill=(fill_outer if not hole else 0 if fill_outer else 255))
    return img


def build(Wn):
    mid, name, tribes = SIZES[Wn]
    Hn = Wn // 2; s = Wn / 2000.0; ppd = Wn / 360.0  # s: the size ratio to World (the json "scale" is set after: it only drives the tribe count, 400 x scale^2)
    lon0, lat_top = SPECW["lon0"], SPECW["lat_top"]
    print(f"== {mid} {Wn}x{Hn} ({Wn * Hn / 1e6:.0f}M tiles)", flush=True)
    land_img = rasterise(fetch("land"), Wn, Hn, ppd, lon0, lat_top)
    # lakes: drawn as water (fill 0 for outer rings, 255 for their islands)
    rasterise(fetch("lakes"), Wn, Hn, ppd, lon0, lat_top, fill_outer=0, mask=land_img)
    land = np.array(land_img, dtype=bool); del land_img
    print("  land tiles", int(land.sum()), flush=True)
    # elevation from upstream's World: magnitude on land, the nearest land's value filled into the sea, resampled
    old = np.frombuffer(zlib.decompress(open(os.path.join(OUT, "world.tiles.bin"), "rb").read()), np.uint8).reshape(1000, 2000)
    oland = (old & LAND) != 0
    mag0 = np.where(oland, old & 0x1F, 0).astype(np.uint8)
    idx = ndimage.distance_transform_edt(~oland, return_distances=False, return_indices=True)
    mag0 = mag0[idx[0], idx[1]]
    mag = ndimage.zoom(mag0, s, order=1, grid_mode=True, mode="nearest").astype(np.uint8)
    assert mag.shape == (Hn, Wn), mag.shape
    tb = np.zeros((Hn, Wn), np.uint8)
    tb[land] = LAND | np.minimum(mag[land], 30)
    del mag
    # mapfix (canals, Hainan, Hawaii) through this map's own window
    MF.SPEC[mid] = dict(lon0=lon0, lat_top=lat_top, ppd=ppd, lat_std=0.0)
    new, log, _ = MF.fix_map(mid, tb, [])
    if not log:  # (nothing to fix: still needs the water bytes)
        new = MF.postprocess(tb)
    del tb
    print("  mapfix:", [e["fix"] for e in log], flush=True)
    # nations: upstream World's starts, scaled, moved to land
    meta = json.load(open(os.path.join(OUT, "world.json")))
    nat = []
    nl = (new & LAND) != 0
    for n in meta["nations"]:
        x, y = int(round(n["x"] * s)), int(round(n["y"] * s)); x = min(max(x, 0), Wn - 1); y = min(max(y, 0), Hn - 1)
        e = dict(n); e["src_x"], e["src_y"] = n["x"], n["y"]
        if not nl[y, x]:
            for r in range(1, int(8 * s) + 40):
                y0, y1, x0, x1 = max(0, y - r), min(Hn, y + r + 1), max(0, x - r), min(Wn, x + r + 1)
                win = nl[y0:y1, x0:x1]
                if win.any():
                    yy, xx = np.nonzero(win); k = int(np.argmin((yy + y0 - y) ** 2 + (xx + x0 - x) ** 2)); x, y = int(xx[k] + x0), int(yy[k] + y0); break
        e["x"], e["y"] = x, y
        nat.append(e)
    j = dict(meta)
    for k in ("source_file", "source_header", "src_k_lin", "src_land_tiles", "src_land_tiles_decoded", "src_impassable_tiles", "crop", "placed", "resample", "mapfix"): j.pop(k, None)
    j.update(id=mid, name=name, module="World", categories=["others", "world"], width=Wn, height=Hn, k_lin=1.0, scale=(tribes / 400.0) ** 0.5, default_tribes=tribes,
             nations=nat, notes=[f"generated by tools/make_big_world.py: Natural Earth 10m coast at {Wn}x{Hn}, elevation from upstream World, k_lin 1.0"],
             source_kind="generated-ne10m")
    j.pop("multiplayer_frequency", None); j.pop("forced_modifiers", None)
    codes = MF.update_meta(j, new, log)
    f = max(1, Wn // 500)
    thumb = new[f // 2::f, f // 2::f]
    j["thumb"] = [int(thumb.shape[1]), int(thumb.shape[0])]
    z = lambda b: zlib.compress(b, 6)
    open(os.path.join(OUT, mid + ".tiles.bin"), "wb").write(z(new.tobytes()))
    open(os.path.join(OUT, mid + ".codes.bin"), "wb").write(z(codes.tobytes()))
    open(os.path.join(OUT, mid + ".thumb.bin"), "wb").write(z(np.ascontiguousarray(thumb).tobytes()))
    json.dump(j, open(os.path.join(OUT, mid + ".json"), "w"), indent=1, ensure_ascii=False)
    ip = os.path.join(OUT, "index.json"); idx_ = json.load(open(ip))
    if mid not in idx_["others"]: idx_["others"].append(mid)
    json.dump(idx_, open(ip, "w"), indent=1, ensure_ascii=False)
    print(f"  wrote {mid}: land {j['land_tiles']}, tiles.bin {os.path.getsize(os.path.join(OUT, mid + '.tiles.bin')) // 1024} KB", flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        build(int(a))
