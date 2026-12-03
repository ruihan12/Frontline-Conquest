# Upstream RoWorld maps

Converter: `python3 tools/convert_upstream_maps.py [/workspace/roworld_upstream_maps]`. It needs numpy, Pillow and zstandard, and its output is deterministic. Loader: `sim/upstream_maps.gd`. Test: `godot --headless --path . -s res://tests/test_upstream_maps.gd`.

Maps are decoded **1:1** from RoWorld `@ c422466` `MapList` (10 playable maps). There is no crop, uniform scale, letterbox padding into a 1792×1600 canvas, or Antarctica recolour. `tiles.bin` is the upstream byte grid except for the owner's geography fixes (Suez and Panama canals, Hainan, Hawaii; section Geography fixes below, listed per map under `mapfix` in `<id>.json`); `k_lin` is 1.0; tribe count is 400 (`Rules.DEFAULT_TRIBES`). The camera uses each map's native `width`×`height`, so World land reaches the bottom row (Antarctica) and is not surrounded by invented ocean.

World check: 2000×1000, land 689017 (upstream 689018; the mapfix edits), first land row 25, last land row 999, bottom row all land, top row all water, 71 nations including 3 `aq` spawns, 400 tribes.

## Decoding

The upstream codec (src/shared/Core/MapCodec.luau) stores `terrain = base64(zstd(W*H bytes))` with codec "zstd+base64". The tile byte format (src/shared/Core/WorldMap.luau:17-25) is:

- bit 7 land
- bit 6 shoreline
- bit 5 ocean
- bits 0-4 magnitude (land elevation 0-30; water `ceil(dist to coast / 2)`, cap 31)
- 0x9F impassable (ice cap)

The converter is a Python port of the codec. All 8 maps decode to exactly W*H bytes, and each decoded land count equals the module's `land_tiles` (World 689,018, Africa 963,230, Asia 1,202,586, Europe 831,821, North America 738,172, South America 587,124, Pangaea 308,767, Onion 159,270). None of the maps contains 0x9F.

## Maps found

| id | name | source size | crop | scale | placed (x,y w x h) | k_lin | land tiles | nations | resample |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| world | World | 2000x1000 | [0, 17, 2000, 1000] | 0.896 | 0,359 1792x881 | 1.116 | 553514 | 71 | nearest |
| africa | Africa | 1489x1332 | [0, 0, 1489, 1319] | 1.203 | 0,6 1792x1587 | 0.831 | 1394759 | 45 | nearest |
| asia | Asia | 1536x1350 | [0, 0, 1536, 1350] | 1.167 | 0,12 1792x1575 | 0.857 | 1636701 | 64 | nearest |
| europe | Europe | 1422x1254 | [0, 0, 1422, 1254] | 1.260 | 0,10 1792x1580 | 0.793 | 1320759 | 48 | nearest |
| northamerica | North America | 1655x1224 | [0, 0, 1655, 1224] | 1.083 | 0,137 1792x1325 | 0.923 | 865266 | 50 | nearest |
| southamerica | South America | 1165x1420 | [0, 0, 1083, 1406] | 1.138 | 280,0 1232x1600 | 0.879 | 760036 | 36 | nearest |
| pangaea | Pangaea (test fixture) | 1000x1000 | [0, 21, 1000, 794] | 1.792 | 0,107 1792x1385 | 0.558 | 991102 | 29 | nearest + edge smoothing |
| onion | Onion (test fixture) | 512x512 | [12, 4, 506, 498] | 3.239 | 96,0 1600x1600 | 0.309 | 1670962 | 3 | nearest + edge smoothing |

Sources:
- src/shared/Data/Maps/World.luau
- src/server/MapData/{Africa,Asia,Europe,NorthAmerica,SouthAmerica}.luau
- tests/fixtures/maps/{Pangaea,Onion}.luau
- The registry is src/shared/Data/MapList.luau.

Pangaea and Onion are upstream test fixtures, not part of the game's map list. To hide them, edit `ORDER` in sim/upstream_maps.gd.

## Scaling

1. Crop to the land bounding box plus 8 tiles.
2. Apply one uniform scale `min(1792/cw, 1600/ch)`, so aspect is kept.
3. Centre the result in a 1792x1600 ocean grid.
4. Sample with upstream's own `WorldMap._resample` rule, where each new tile takes the source tile under its centre (WorldMap.luau:224).
5. Above 1.5x only (Pangaea, Onion), smooth the land/water edge with a bilinear land fraction ≥ 0.5 test. Bytes still come from the nearest tile.
6. Recompute water bodies, shore bits and water depth with a numpy port of make_maps.postprocess.

`k_lin` is the upstream k_lin divided by the scale. It is in the same sense as sim/real_maps.gd, i.e. full-size upstream tiles per our tile.

## Constraints

- World is stored at its native 2000×1000 size. Antarctica is ordinary source land on the bottom rows (last land row 999); it is not recoloured as snow and is not padded with ocean below. The three `aq` spawns stay where upstream placed them.
- Game side: docs/HOOKS.md section Snow (docs/hooks_snow.patch, or tools/apply_snow_hooks.py). Without it, current main.gd treats code 4 as mountain (still white and conquerable, but slower).
- Any 0x9F would also become water, but none exists.
- No capitals: upstream maps only carry spawn points `{name, flag, x, y}`, kept as `[name, flag, x, y]` in this project's format. Every spawn was verified on land.

## Output (maps/upstream/)

- `<id>.codes.bin`: zlib, 1792*1600 u8 (0 water, 1 plains, 2 highland, 3 mountain). This is the same payload as the real_maps.gd b64 strings.
- `<id>.tiles.bin`: zlib, full upstream byte (elevation 0-30, lake vs ocean, water depth) for richer terrain use.
- `<id>.json`: name, categories, crop/scale/k_lin, nations (with source x/y), notes.
- `index.json`: map list, the upstream nation colour table (87 rows, Data/Nations.luau) and the 480 tribe names (Data/Tribes.luau).
- `previews/<id>_small.png`: 448x400, upstream MapSurface palette, terrain only (no spawn markers, labels or captions); snow drawn white. There is a `.gdignore`, so Godot doesn't import them.
- Full-size previews: /workspace/shots/upstream_maps/previews_full/<id>.png
- Contact sheet: /workspace/shots/upstream_maps/contact_sheet.png
- In-game match renders through the hook: /workspace/shots/upstream_maps/31_match_tab2_map0{0,2,5,7}.png

## Not converted

- Map thumbnails (Assets/MapThumbs) are Roblox asset ids only. The previews here replace them.
- The globe (assets/globe/*.glb + PNG) belongs to the old 3D view.
- ArsenalMaps is an image atlas of shop-demo map pieces, Roblox id only.
- The raw Natural Earth / ETOPO inputs are not in the repo (make_maps.py downloads them at build time), so higher-res rebuilds would need /workspace/geo as before.
- sim/real_maps.gd already contained a bicubic re-render of the same 6 game maps. These upstream files are the faithful byte decode, offered as a separate tab, not a replacement.

Contact sheet: `python3 tools/contact_sheet_upstream.py` -> /workspace/shots/upstream_maps/contact_sheet.png (4x2, no captions).

## Geography fixes (tools/mapfix.py; owner custom, redone on the native grids 2026-11-29)

Owner's notes: "Map fixes on all RoWorld maps: Hainan is joined to the mainland; the Suez and Panama canals do not exist; Hawaii has only one island." First done 2026-11-09 on the old 1792×1600 grids, dropped by the 1:1 decode (46a49a9), redone on the native grids. Only the 10 MapList maps, never the `of_*` OpenFront maps. `python3 tools/mapfix.py` fixes every map whose `<id>.json` has no `mapfix` entry yet (re-running is a no-op); `tools/convert_upstream_maps.py` applies the same `fix_map()` to each freshly decoded map (`NO_MAPFIX=1` writes the plain decode). Each fix runs on every map whose window shows the place, through the map's own projection (upstream make_maps.py MAPS: equirectangular, `ppd` tiles per degree of latitude, `ppd·cos(lat_std)` per degree of longitude, from `lon0` / `lat_top`).

- Suez Canal: a 2-tile channel Port Said to Suez. It cuts the Africa–Sinai land link. Bab-el-Mandeb was already open on every map. On World (~5.6 tiles a degree; the Gulf of Suez is land there) the cheapest crossing near the real line is cut instead of the line itself.
- Panama Canal: a 2-tile channel Colón to Balboa, done the same way.
- Both canals are then checked as one continuous 4-connected channel at least 2 tiles wide from sea to sea, with no diagonal-only links or 1-tile pinches. Every tile on it sits in an all-water 2x2 block. Where that fails, the cheapest path of 2x2 blocks is cut.
- Hawaii, World: upstream shows one 31-tile blob (the Big Island; at ~5.6 tiles a degree the others are a few tiles each, under make_maps' 21-tile island cleanup). The chain is redrawn from Natural Earth 10m outlines (simplified, embedded in the script: Hawaiʻi, Maui, Molokaʻi, Lānaʻi, Oʻahu, Kauaʻi), scaled ×1.25 about its centre (−157.3, 20.6) (owner pick 2026-11-29; at real scale they would be Hawaiʻi 31, Maui 5, Kauaʻi 5, Oʻahu 4, Molokaʻi 3, Lānaʻi 1 tiles), with ≥ 1 water tile between islands. All six are kept: Hawaiʻi 45, Maui 9, Oʻahu 8, Kauaʻi 7, Molokaʻi 4, Lānaʻi 2 tiles. Elevation comes from the coast distance (coast plains, inland highland, the Big Island's core mountains). No other data was used and nothing was downloaded.
- Hawaii, North America: the four main islands were already separate. Molokaʻi and Lānaʻi, which upstream's 21-tile cleanup had dropped, are added at real scale.
- Hainan: the Qiongzhou Strait is opened to at least 2 water tiles (chessboard distance ≥ 3) where World joined Hainan to Leizhou. Asia was already separate (logged with 0 tiles).
- Then water bodies, shore bits and water depth are recomputed with a numpy port of make_maps.postprocess (on an unedited map it gives back the upstream bytes exactly), and codes.bin follows from the tile bytes. The `.pop.bin` files (1792×1600, unused) are not touched.
- No spawn sat on new water (each map's nations keep upstream's x/y).

| map | fixes (tiles turned to water / to land) | land tiles (upstream → now) | tile bytes changed |
| --- | --- | --- | --- |
| world | Suez 34, Panama 6, Hainan 5, Hawaii −14 / +58 (×1.25) | 689018 → 689017 | 10456 (mostly water depth round the new islands) |
| northamerica | Panama 27, Hawaii +23 (Molokaʻi, Lānaʻi) | 738172 → 738168 | 795 |
| southamerica | Panama 31 | 587124 → 587093 | 53 |
| asia | Suez 49, Hainan already separate | 1202586 → 1202537 | 127 |
| africa | Suez 59 | 963230 → 963171 | 186 |
| mediterranean | Suez 110 (joins the Great Bitter Lake) | 847177 → 847067 | 476 |
| middleeast | Suez 102 | 811134 → 811032 | 370 |
| europe, unitedstates, oceania | none (their windows show none of the four places) | unchanged | 0 |

- Check: `godot --headless --path . -s res://tests/test_mapfix.gd`. Ships route Med→Red Sea through Suez and Caribbean→Pacific through Panama on every map that has them (GDScript nav and the game's nav, Luau when loaded), both canals are 2-wide sea to sea, the islands are separate land components, each json lists its fixes, and every nation start is on land at upstream's x/y. Cases come from `python3 tools/mapfix_cases.py`.
