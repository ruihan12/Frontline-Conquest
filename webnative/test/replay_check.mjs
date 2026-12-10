// node test/replay_check.mjs <file.fcr> : parses a replay with src/replay.js and counts packet types
import fs from "node:fs"; import { parseReplay } from "../src/replay.js"; import { S } from "../src/rep.js";
const names = Object.fromEntries(Object.entries(S).map(([k, v]) => [v, k])), n = {};
const pk = parseReplay(fs.readFileSync(process.argv[2])); for (const p of pk) n[names[p[0]] || p[0]] = (n[names[p[0]] || p[0]] || 0) + 1;
console.log("packets", pk.length, JSON.stringify(n));
