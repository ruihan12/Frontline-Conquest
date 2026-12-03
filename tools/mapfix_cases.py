#!/usr/bin/env python3
"""Writes tests/mapfix_cases.json for tests/test_mapfix.gd from the fixed maps in maps/upstream: per map
(its index k in sim/upstream_maps.gd ORDER), a ship route through each canal it shows (Mediterranean ->
Red Sea via Suez, Caribbean -> Pacific via Panama) as two water tiles, the canal's middle tile and how close
the route must pass, the window and one wide-water tile in each sea for the 2-wide check; plus the Hainan /
Hawaii island probes (land tiles that must lie on different land components) and the fixes the map's json
must list.  python3 tools/mapfix_cases.py"""
import json, os, sys, zlib
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mapfix
ROOT = mapfix.ROOT
ORDER = ["world", "europe", "northamerica", "southamerica", "asia", "africa", "mediterranean", "middleeast",
         "oceania", "unitedstates"]  # sim/upstream_maps.gd ORDER
# (src sea, dst sea) candidates: the first pair inside the map is used
ROUTES = {"suez": [((30.5, 33.2), (34.6, 27.4)), ((30.5, 33.2), (32.9, 28.7))],
          "panama": [((-79.0, 11.0), (-79.6, 7.2))]}
MID = {"suez": (32.33, 30.4), "panama": (-79.7, 9.1)}
# main islands (must each be there, on separate components) and the small ones drawn only where big enough
ISLANDS = {"hainan": [(109.8, 19.1), (110.1, 21.0)],
           "hawaii": [(-155.5, 19.6), (-156.3, 20.8), (-158.0, 21.45), (-159.5, 22.05)]}
HAWAII_SMALL = [(-157.02, 21.13), (-156.92, 20.83)]  # Moloka'i, Lana'i


def main():
    cases = []
    for k, mid in enumerate(ORDER):
        meta = json.load(open(os.path.join(mapfix.OUT, mid + ".json"), encoding="utf-8"))
        W, H = int(meta["width"]), int(meta["height"])
        mapfix.W, mapfix.H = W, H
        c = np.frombuffer(zlib.decompress(open(os.path.join(mapfix.OUT, mid + ".codes.bin"), "rb").read()), np.uint8).reshape(H, W)
        geo = mapfix.geo_native(mid)
        tpd = abs(geo(10.0, 0.0)[0] - geo(11.0, 0.0)[0])
        inside = lambda p, pad=0: pad <= p[0] < W - pad and pad <= p[1] < H - pad
        def nearest(mask, x, y):
            yy, xx = np.nonzero(mask); i = int(np.argmin((yy - y) ** 2 + (xx - x) ** 2)); return int(yy[i]) * W + int(xx[i])
        e = {"k": k, "map": mid, "fixes": [f["fix"] for f in meta.get("mapfix", []) if f["fix"] != "spawns_moved"],
             "routes": [], "islands": []}
        for nm, cands in ROUTES.items():
            if not all(inside(geo(*p), 2) for p in mapfix.CANALS[nm]["line"]): continue
            pair = next(((a, b) for a, b in cands if inside(geo(*a)) and inside(geo(*b))), None)
            assert pair is not None, (mid, nm)
            pts = [geo(*pair[0]), geo(*pair[1]), geo(*MID[nm])]
            ln = mapfix.CANALS[nm]["line"]
            half = max(abs(geo(*ln[0])[1] - geo(*ln[-1])[1]), abs(geo(*ln[0])[0] - geo(*ln[-1])[0])) / 2
            # 2-wide check window and one wide-water tile in each sea (tools/mapfix.py canal_ok window)
            cp = [geo(*q) for q in ln]; sd = [geo(*q) for q in mapfix.CANALS[nm]["seeds"]]
            win = mapfix._grow(mapfix._window(cp, 8 if tpd < 8 else int(tpd * 0.4) + 4, sd), 8)
            x0, x1, y0, y1 = win
            ww = mapfix.wide_water(c[y0:y1, x0:x1] == 0)
            ends = []
            for sx, sy in sd:
                q = mapfix._nearest(ww, sx - x0, sy - y0); ends.append((q[1] + y0) * W + q[0] + x0)
            e["routes"].append({"name": nm, "src": nearest(c == 0, *pts[0]), "dst": nearest(c == 0, *pts[1]),
                                "mid": int(pts[2][1]) * W + int(pts[2][0]), "max_d": round(half + 4 + tpd * 0.05, 1),
                                "win": [int(x0), int(x1), int(y0), int(y1)], "sea_a": ends[0], "sea_b": ends[1]})
        for nm, ps in ISLANDS.items():
            ps = list(ps)
            f = 1.0
            if nm == "hawaii":
                lo0, lo1, la0, la1 = mapfix.HAWAII_BOX
                if not (inside(geo(lo0, la1), 4) and inside(geo(lo1, la0), 4)): continue
                if any(x.get("scale") for x in meta.get("mapfix", []) if x["fix"] == "hawaii"):
                    f = mapfix.hawaii_scale(geo)  # chain redrawn x scale about its centre (tools/mapfix.py)
                cx, cy = mapfix.HAWAII_CENTRE
                sc = lambda p: (cx + (p[0] - cx) * f, cy + (p[1] - cy) * f)
                ps = [sc(p) for p in ps]
                for p in HAWAII_SMALL:  # Moloka'i / Lana'i: only where the map has land right there
                    x, y = geo(*sc(p))
                    if c[max(0, int(y) - 1):int(y) + 2, max(0, int(x) - 1):int(x) + 2].any(): ps.append(sc(p))
            q = [geo(*p) for p in ps]
            if not all(inside(p) for p in q): continue
            e["islands"].append({"name": nm, "tiles": [nearest(c > 0, x, y) for x, y in q]})
        cases.append(e)
    json.dump(cases, open(os.path.join(ROOT, "tests", "mapfix_cases.json"), "w"), indent=1)
    print(len(cases), "maps:", ", ".join("%s %s %s" % (e["map"], [r["name"] for r in e["routes"]],
                                                       [(i["name"], len(i["tiles"])) for i in e["islands"]]) for e in cases))


if __name__ == "__main__":
    main()
