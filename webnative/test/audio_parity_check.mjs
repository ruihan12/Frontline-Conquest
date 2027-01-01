// wn audio tables == Godot's audio_director.gd (owner 2027-01-01: Godot's music and sfx are the reference, wn follows).
// Compares aliases, replaces, trims, cooldowns, throttles, voice limits, priorities, ducks and which file each event plays
// (sounds/upstream/<event> when it exists, else the stand-in), plus the music moods. Run from the repo root: node webnative/test/audio_parity_check.mjs
import fs from "fs";
const gd = fs.readFileSync("audio_upstream/audio_director.gd", "utf8"), js = fs.readFileSync("webnative/src/audio.js", "utf8");
const grab = (name) => { const m = new RegExp("const " + name + "\\s*:?=\\s*\\{").exec(gd); let i = m.index + m[0].length - 1, d = 0, j = i;
  for (; j < gd.length; j++) { if (gd[j] === "{") d++; else if (gd[j] === "}" && --d === 0) break; }
  return new Function("return " + gd.slice(i, j + 1).replace(/#[^\n]*/g, ""))(); };
const a = js.indexOf("const UPSTREAM"), b = js.indexOf("let ctx = null");
const wn = new Function(js.slice(a, b) + "\nreturn {UPSTREAM, ALIASES, OLD_FILES, REPLACE, STANDIN, TRIM_DB, COOLDOWNS, THROTTLE, MAX_SAME, PRIORITY, AUTO_DUCK, MOODS};")();
let bad = 0; const fail = (...x) => { bad++; console.log("DIFF", ...x); };
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const tables = [["REPLACE", "REPLACE"], ["TRIM_DB", "TRIM_DB"], ["COOLDOWNS", "COOLDOWNS"], ["THROTTLE", "THROTTLE_MS"], ["MAX_SAME", "MAX_SAME"], ["PRIORITY", "PRIORITY"], ["AUTO_DUCK", "AUTO_DUCK"], ["MOODS", "SOUNDTRACK_MOODS"]];
for (const [w, g] of tables) { const x = wn[w], y = grab(g); for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[k], y[k])) fail(w, k, JSON.stringify(x[k]), "godot", JSON.stringify(y[k])); }
const AL = grab("ALIASES"), EF = grab("EVENT_FILES"), RP = grab("REPLACE");
const gres = (k) => { const n = AL[k] || k; return RP[n] || n; }, wres = (k) => { const n = wn.ALIASES[k] || k; return wn.REPLACE[n] || n; };
const gfiles = (n) => fs.existsSync(`sounds/upstream/${n}.wav`) ? ["upstream/" + n] : (EF[n] || []).map((f) => "play/" + f.replace(/\.wav$/, ""));
const wfiles = (n) => wn.OLD_FILES.has(n) ? wn.STANDIN[n].map((f) => "play/" + f) : wn.UPSTREAM.has(n) ? ["upstream/" + n] : (wn.STANDIN[n] || []).map((f) => "play/" + f);
const keys = new Set([...Object.keys(AL), ...Object.keys(wn.ALIASES), ...wn.UPSTREAM, ...Object.keys(wn.STANDIN), ...Object.keys(EF)]);
for (const k of keys) { if (gres(k) !== wres(k)) fail("alias", k, wres(k), "godot", gres(k)); else if (!same(wfiles(wres(k)).sort(), gfiles(gres(k)).sort())) fail("file", k, wfiles(wres(k)), "godot", gfiles(gres(k))); }
console.log(bad ? `FAIL ${bad} differences` : `PASS ${keys.size} events and ${tables.length} tables match Godot`); process.exit(bad ? 1 : 0);
