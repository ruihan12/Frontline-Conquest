#!/usr/bin/env python3
"""Imports OpenFront maps (resources/maps/<id>/map*.bin + manifest.json) into maps/upstream/ as of_<id>.
Usage: import_openfront.py <openfront resources/maps dir>. Picks the largest of map/map4x/map16x with <= MAXT tiles.
The helpers (classify, snap, default_tribes, thumb, write_map) are also used by tools/make_warship_map.py."""
import json, sys, zlib, os
DST = os.path.join(os.path.dirname(__file__), "..", "maps", "upstream")
MAXT = 2_400_000
SKIP = {"world","europe","northamerica","southamerica","asia","africa","oceania","unitedstates","middleeast",
        "tutorial","onion","pangaea","world10000","tourney1","tourney2","tourney3","tourney4",
        "didier","didierfrance"}  # removed on owner request 2026-11-28
# Real-world categories (OpenFront Maps.gen.ts): such a map is grouped under its region tabs; the others (cosmic,
# fictional, arcade, tournament) stay in the Others tab (owner 2026-12-02, "just group IRL maps").
REAL = {"world", "continental", "europe", "asia", "north_america", "africa", "south_america", "oceania", "antarctica", "countries"}
# Owner moves (category lists that replace OpenFront's): Baikal Nuke Wars is Lake Baikal, so Asia (2026-12-02, "sure move it").
CATS = {"baikalnukewars": ["asia"]}
TW, TH = 296, 164  # card thumbnail source (nearest sample of the tile bytes; the web build keeps only this in the pack)


def classify(raw):
    """In place: 0x9F impassable -> deep-ocean byte. Returns (codes, land): 0 water 1 plains 2 highland 3 mountain."""
    codes = bytearray(len(raw)); land = 0
    for i, b in enumerate(raw):
        if b == 0x9F:  # impassable (upstream codec: src_impassable_tiles) -> deep-ocean byte, water code
            raw[i] = 0x20
        elif b >= 128:
            land += 1; mg = b & 31
            codes[i] = 1 if mg < 10 else 2 if mg < 20 else 3
    return codes, land


def snap(codes, W, H, x, y, rmax=40):
    for r in range(0, rmax + 1):
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                if max(abs(dx), abs(dy)) != r: continue
                px, py = x + dx, y + dy
                if 0 <= px < W and 0 <= py < H and codes[py * W + px]: return px, py
    return None


def default_tribes(land):
    return max(40, min(400, round(400 * land / 689018)))


def thumb(raw, W, H):
    th = bytearray(TW * TH)
    for y in range(TH):
        sy = min(H - 1, int((y + 0.5) * H / TH))
        for x in range(TW):
            th[y * TW + x] = raw[sy * W + min(W - 1, int((x + 0.5) * W / TW))]
    return th


def write_map(oid, meta, raw, codes):
    """Writes of_<id>.thumb.bin / .json / .codes.bin / .tiles.bin (sets meta["thumb"])."""
    W, H = meta["width"], meta["height"]
    meta["thumb"] = [TW, TH]
    open(os.path.join(DST, oid + ".thumb.bin"), "wb").write(zlib.compress(bytes(thumb(raw, W, H)), 9))
    json.dump(meta, open(os.path.join(DST, oid + ".json"), "w"))
    open(os.path.join(DST, oid + ".codes.bin"), "wb").write(zlib.compress(bytes(codes), 9))
    open(os.path.join(DST, oid + ".tiles.bin"), "wb").write(zlib.compress(bytes(raw), 9))


def main():
    SRC = sys.argv[1]
    ids = []
    for d in sorted(os.listdir(SRC)):
        p = os.path.join(SRC, d, "manifest.json")
        if d.lower() in SKIP or not os.path.exists(p): continue
        m = json.load(open(p))
        for key, fn in (("map", "map.bin"), ("map4x", "map4x.bin"), ("map16x", "map16x.bin")):
            W, H = m[key]["width"], m[key]["height"]
            if W * H <= MAXT: break
        raw = open(os.path.join(SRC, d, fn), "rb").read()
        if len(raw) != W * H: print("skip size mismatch", d); continue
        ratio = W / m["map"]["width"]
        raw = bytearray(raw)
        codes, land = classify(raw)
        if land < 200: print("skip tiny", d); continue
        oid = "of_" + d.lower()
        nations = [{"name": n["name"], "flag": n.get("flag", ""), "x": int(n["coordinates"][0] * ratio), "y": int(n["coordinates"][1] * ratio)} for n in m.get("nations", []) if "coordinates" in n]
        nn = []
        for n in nations:
            q = snap(codes, W, H, min(max(n["x"], 0), W - 1), min(max(n["y"], 0), H - 1))
            if q: n["x"], n["y"] = q; nn.append(n)
        nations = nn
        cats = CATS.get(d.lower()) or ([] if set(m.get("categories", [])) & REAL else ["others"]) + [c for c in m.get("categories", []) if c != "featured"]
        meta = {"id": oid, "name": m["name"], "categories": cats,
                "forced_modifiers": [], "k_lin": 1.0, "scale": 1.0, "width": W, "height": H, "land_tiles": land,
                "default_tribes": default_tribes(land), "nations": nations, "source": "OpenFront " + d}
        write_map(oid, meta, raw, codes)
        ids.append(oid)
    ix = json.load(open(os.path.join(DST, "index.json"))); ix["others"] = ids
    json.dump(ix, open(os.path.join(DST, "index.json"), "w"), indent=1)
    print(len(ids), "maps")


if __name__ == "__main__":
    main()
