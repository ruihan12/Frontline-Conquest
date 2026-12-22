// Price rules copied from sim/rules.gd (Rules.build_cost, NUKE_COST, MIRV_COST_STEP); the server prices every order itself, these only label the buttons.
export const BUILDS = [ // [tool id, label, struct kind id (counts owned), glyph column]
  ["city", "City", 0, 0], ["port", "Port", 1, 1], ["factory", "Factory", 2, 2], ["defense", "Defense post", 3, 3], ["sam", "SAM", 4, 4], ["silo", "Missile silo", 5, 5],
  ["artillery", "Artillery", 10, 6], ["airfield", "Airfield", 14, 7], ["railgun", "Railgun", 15, 8], ["bunker", "Bunker", 17, 9], ["warship", "Warship", 6, -1]];
export const BOMBS = [["atom", "Atom bomb", 750000], ["hydrogen", "Hydrogen bomb", 5000000], ["mirv", "MIRV", 25000000], ["mega", "Mega nuke", 2500000], ["scatter", "Scattershot (MRV)", 3750000], ["emp", "EMP", 1500000]];
export const NUKE_IDS = new Set(BOMBS.map((b) => b[0]));
const MIRV_STEP = 15000000;

export function buildCost(tool, owned, capitals) {
  let n = Math.max(0, owned);
  if (tool === "city" && capitals) n = Math.max(0, n - 1); // the capital is the first city and is free of the price curve
  switch (tool) {
    case "city": case "port": case "factory": return Math.min(1e6, 125000 * 2 ** Math.min(n, 4));
    case "defense": return Math.min(250000, 50000 * (n + 1));
    case "sam": return Math.min(2250000, 1125000 * (n + 1));
    case "silo": return 1e6;
    case "warship": return Math.min(1e6, 250000 * (n + 1));
    case "artillery": return Math.min(750000, 150000 * (n + 1));
    case "airfield": return Math.min(1.5e6, 500000 * (n + 1));
    case "railgun": return Math.min(7.5e6, 2500000 * (n + 1));
    case "bunker": return Math.min(1.5e6, 500000 * (n + 1));
  }
  return -1;
}
export function bombCost(tool, mirvsLaunched) { const b = BOMBS.find((x) => x[0] === tool); if (!b) return -1; return tool === "mirv" ? b[2] + MIRV_STEP * Math.max(0, mirvsLaunched || 0) : b[2]; }

export function fmt(n) {
  n = Math.round(n); const a = Math.abs(n);
  if (a >= 1e12) return (n / 1e12).toFixed(a >= 1e13 ? 0 : 1) + "T"; if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M"; if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K"; return String(n);
}

// outer blast radius in tiles (Rules.NUKE_OUTER_FULL with k_lin 1), for the aim ring
export const BLAST = { atom: 30, hydrogen: 100, mirv: 0, mega: 60, scatter: 30, emp: 60 };

// net/quick_chat.gd PHRASES: [text, all, ping]
export const PHRASES = [["Help!", 0, 1], ["Attack here", 0, 1], ["Need troops", 0, 0], ["Nuke incoming!", 0, 1], ["Defend this spot", 0, 1], ["Target them", 0, 1], ["Retreat!", 0, 0], ["Hold the line", 0, 0], ["Wait for me", 0, 0],
  ["Thanks", 1, 0], ["Sorry", 1, 0], ["Ally?", 1, 0], ["Let's trade", 1, 0], ["Stop attacking me", 1, 0], ["Good game", 1, 0], ["Well played", 1, 0]];

// reach rings in tiles for level 1 (SAM 150-480/(l+5), defense post 30x that/70, artillery 45x2.5, airfield 156x2.5, warship 130); silos reach the whole map
export const REACH = { sam: 70, defense: 30, artillery: 112.5, airfield: 390, warship: 130 };
