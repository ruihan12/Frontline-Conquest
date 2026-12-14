// Loads an upstream map for the JS sim from the repo's files (node). The browser loads the same files with fetch.
import fs from "node:fs"; import zlib from "node:zlib";
const root = new URL("../../", import.meta.url).pathname;
export function loadMap(id = "world") {
  const meta = JSON.parse(fs.readFileSync(root + `maps/upstream/${id}.json`, "utf8"));
  const codes = new Uint8Array(zlib.inflateSync(fs.readFileSync(root + `maps/upstream/${id}.codes.bin`)));
  const index = JSON.parse(fs.readFileSync(root + "maps/upstream/index.json", "utf8"));
  const src = fs.readFileSync(root + "sim/real_maps.gd", "utf8"); const natColors = {};
  for (const m of src.matchAll(/"([a-z]+)": "(#[0-9a-f]{6})"/g)) natColors[m[1]] = m[2];
  return { meta, codes, tribeNames: index.tribe_names, natColors };
}
export function loadTrace(file = "sim_trace.txt") {
  const lines = fs.readFileSync(new URL("./" + file, import.meta.url), "utf8").split("\n").filter(Boolean);
  const t0 = JSON.parse(lines.find((l) => l.startsWith("TR0 ")).slice(4));
  const ticks = lines.filter((l) => l.startsWith("TR ")).map((l) => { const p = l.split(" "); return { tick: +p[1], hash: +p[2], rng: p[3], troops: p[4], gold: p[5], alive: +p[6], structs: +p[7], attacks: +p[8], boats: +p[9], traders: +p[10] }; });
  return { t0, ticks };
}
