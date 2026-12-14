// sim/structures.gd (the Luau place_site path): upgrade a structure in reach, or find the nearest free tile on the builder's land.
import * as RULES from "./rules.js";
import { RULE_FIELDS } from "./sim_attacks.js";
const LMOD = "Core/SimStructures", SNAP = 5;
export const REASONS = { not_own: "Must be on your own land", no_room: "No room: buildings need 15 tiles of space", no_coast: "No free coast nearby for a Port", invalid: "Invalid tile" };
export class SimStructures {
  constructor(main, rules) { this.g = main; this.R = rules; }
  _sync(lu) {
    const g = this.g; if (!lu.flush(g)) return false; const f = new Float64Array(g.structs.length * SNAP); let j = 0;
    for (const st of g.structs) { f[j] = st.k ?? -1; f[j + 1] = st.tile; f[j + 2] = st.o ?? 0; f[j + 3] = st.level ?? 1; f[j + 4] = st.bt ?? 0.0; j += SNAP; }
    const rf = new Float64Array(RULE_FIELDS.length); RULE_FIELDS.forEach((k, i) => { rf[i] = Number(this.R[k]); });
    lu.call(LMOD, "setup", [new Int32Array(RULES.UPGRADABLE_K), rf]); lu.call(LMOD, "sync", [f]); return true;
  }
  place_site(id, k, tile) {
    const lu = this.g.luau_link; if (!this._sync(lu)) throw new Error("structures: no Luau link");
    const r = lu.call(LMOD, "place_site", [id, k, tile]), up = r.up | 0;
    return { tile: r.tile | 0, upgrade: up >= 0 ? this.g.structs[up] : null, reason: String(r.reason ?? "") };
  }
}
