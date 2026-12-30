// node test/placement_crammed_check.mjs : the build preview refuses a tile within 15 tiles of another structure (the host's place_site spacing), upgrades a same-kind one of yours, and refuses a structure at the level cap
globalThis.location = globalThis.location || { search: "", href: "http://x/", hostname: "x" }; globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {} };
globalThis.document = globalThis.document || { createElement: () => ({ style: {}, getContext: () => null, classList: { add() {}, toggle() {} }, append() {}, addEventListener() {} }), addEventListener() {}, fonts: { load: () => Promise.resolve() }, documentElement: { style: {} }, head: { append() {} }, body: { append() {} } };
globalThis.navigator = globalThis.navigator || { userAgent: "node", maxTouchPoints: 0, hardwareConcurrency: 4 };
globalThis.window = globalThis.window || globalThis; globalThis.addEventListener = globalThis.addEventListener || (() => {}); globalThis.innerWidth = 1600; globalThis.innerHeight = 900;
const { createRules, createMapInfo } = await import("../src/ui/rules.js");
let bad = 0; const ck = (ok, msg) => { if (!ok) { bad++; console.log("FAIL", msg); } };
const W = 200, H = 100, codes = new Uint8Array(W * H).fill(1), owner = new Int32Array(W * H).fill(1);
const structs = [{ k: 0, tile: 50 * W + 100, o: 1, level: 1, bt: 0 }];
const st = { map: createMapInfo(codes, W, H, 1), structures: () => structs, tile_owner: (t) => owner[t], raw: {}, phase: 1, are_allies: () => false };
const ctx = { state: st, me: () => 1, setting: () => null, alive_player: () => true };
const rules = createRules(ctx), at = (dx, dy = 0) => (50 + dy) * W + 100 + dx;
let pl = rules.placement("factory", at(6)); ck(!pl.ok && /No room/.test(pl.reason), "a factory 6 tiles from the city is refused (" + pl.reason + ")");
pl = rules.placement("factory", at(20)); ck(pl.ok && !pl.upgrade, "a factory 20 tiles away is fine");
pl = rules.placement("city", at(6)); ck(pl.ok && pl.upgrade && pl.level === 2, "a second city in reach upgrades the first (level " + pl.level + ")");
structs[0].level = 999; pl = rules.placement("city", at(6)); ck(!pl.ok && /top level/.test(pl.reason), "a city at the cap is refused (" + pl.reason + ")");
structs[0].level = 1; structs[0].bt = 2; pl = rules.placement("city", at(6)); ck(!pl.ok && /No room/.test(pl.reason), "a city still under construction blocks, no upgrade (" + pl.reason + ")");
console.log(bad ? "FAIL" : "PASS", "placement_crammed_check"); process.exit(bad ? 1 : 0);
