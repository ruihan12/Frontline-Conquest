// node test/rules_parity.mjs : the client's copy of the game numbers (src/ui/rules.js R, buildCost, samRange, defenseRangeMult)
// against the sim's own: luau/sim/Core/Rules.luau and its GDScript twin sim/rules.gd (game/state.gd for port-only UI
// numbers). No Godot needed: the constants are read from the source and the small Luau functions are turned into JS.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const luau = fs.readFileSync(path.join(ROOT, "luau/sim/Core/Rules.luau"), "utf8");
const gd = fs.readFileSync(path.join(ROOT, "sim/rules.gd"), "utf8") + "\n" + fs.readFileSync(path.join(ROOT, "game/state.gd"), "utf8");
globalThis.location = globalThis.location || { search: "" };
if (!globalThis.navigator) Object.defineProperty(globalThis, "navigator", { value: { maxTouchPoints: 0 }, configurable: true });
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false }));
globalThis.document = globalThis.document || { createElement: () => ({ getContext: () => null, style: {} }), fonts: null };
const { R, buildCost, samRange, defenseRangeMult } = await import("../src/ui/rules.js");

let fails = 0, checks = 0;
const eq = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => eq(x, b[i])) : Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)));
const check = (what, got, want) => { checks++; if (!eq(got, want)) { fails++; console.log("MISMATCH", what, "client", JSON.stringify(got), "sim", JSON.stringify(want)); } };
const num = (s) => Number(s.replace(/_/g, ""));

// Rules.X = 1.5 | { [0] = 1, 2 } ; const X := 1.5 | [1, 2]
function luauConst(name) {
  const m = luau.match(new RegExp(`^Rules\\.${name}\\s*=\\s*([^\\n]+)`, "m")); if (!m) return undefined;
  const v = m[1].replace(/--.*$/, "").trim();
  if (v.startsWith("{")) return v.slice(1, v.lastIndexOf("}")).replace(/\[0\]\s*=/, "").split(",").map((x) => x.trim()).filter(Boolean).map(num);
  return /^[-\d.]/.test(v) ? num(v) : undefined;
}
function gdConst(name) {
  const m = gd.match(new RegExp(`^const ${name}\\s*(?::\\s*[A-Za-z\\[\\]]+)?\\s*:?=\\s*([^\\n#]+)`, "m")); if (!m) return undefined;
  const v = m[1].trim();
  if (v.startsWith("[")) return v.slice(1, v.lastIndexOf("]")).split(",").map((x) => x.trim()).filter(Boolean).map(num);
  return /^[-\d.]/.test(v) ? num(v) : undefined;
}

const unknown = [];
for (const k of Object.keys(R)) {
  const l = luauConst(k), g = gdConst(k);
  if (l === undefined && g === undefined) { unknown.push(k); continue; }
  if (l !== undefined) check("Rules.luau " + k, R[k], l);
  if (g !== undefined) check("GDScript " + k, R[k], g);
}
// fields of the rules instance (set per map in Rules.new / set_k; the client divides by k_lin itself)
const field = (name) => { const m = luau.match(new RegExp(`self\\.${name}\\s*=\\s*([\\d.]+)\\s*\\n`)); return m ? num(m[1]) : undefined; };
if (unknown.includes("DEFENSE_RANGE")) { check("Rules.luau defense_range (k 1)", R.DEFENSE_RANGE, field("defense_range")); unknown.splice(unknown.indexOf("DEFENSE_RANGE"), 1); }

// a Luau function (simple: if / elseif / else / return / local) as JS
function luauFn(name) {
  const m = luau.match(new RegExp(`function Rules[.:]${name}\\(([^)]*)\\)[^\\n]*\\n([\\s\\S]*?)\\nend\\n`)); if (!m) throw new Error("no Rules." + name);
  const args = m[1].split(",").map((a) => a.split(":")[0].trim()).filter((a) => a && a !== "self");
  let body = m[2].replace(/--[^\n]*/g, "");
  body = body.replace(/\belseif\b([\s\S]*?)\bthen\b/g, "} else if ($1) {").replace(/\bif\b([\s\S]*?)\bthen\b/g, "if ($1) {").replace(/\belse\b(?! if)/g, "} else {").replace(/\bend\b/g, "}")
    .replace(/~=/g, "!==").replace(/==/g, "===").replace(/\band\b/g, "&&").replace(/\bor\b/g, "||").replace(/\bnot\b/g, "!").replace(/\blocal\b/g, "let")
    .replace(/\^/g, "**").replace(/\bmath\./g, "Math.").replace(/\bminf\b/g, "Math.min").replace(/\bmaxf\b/g, "Math.max").replace(/\bRules\./g, "Rules.").replace(/self\.k_lin/g, "1");
  const Rules = { SAM_RADIUS_MULT: luauConst("SAM_RADIUS_MULT") ?? 1 };
  return new Function("Rules", ...args, body).bind(null, Rules);
}

const costOf = luauFn("build_cost");
for (const kind of ["city", "port", "factory", "defense", "sam", "silo", "warship", "artillery", "airfield", "railgun", "bunker"])
  for (let n = 0; n <= 8; n++) check(`build_cost(${kind}, ${n})`, buildCost(kind, n), costOf(kind, n));
const sam = luauFn("sam_range"), dmul = luauFn("defense_range_mult");
for (let lv = 1; lv <= 12; lv++) { check(`sam_range(${lv})`, samRange(lv), sam(lv)); check(`defense_range_mult(${lv})`, defenseRangeMult(lv), dmul(lv)); }

if (unknown.length) console.log("not found in the sim (check by hand):", unknown.join(", "));
console.log(`${checks} checks, ${fails} mismatches`);
console.log(fails ? "RULES_PARITY FAIL" : "RULES_PARITY PASS");
process.exit(fails ? 1 : 0);
