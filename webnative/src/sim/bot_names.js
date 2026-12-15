// Port of sim/bot_names.gd (BotNames): names for bot players built like ordinary handles. rand() returns a float in [0, 1).
export const FIRST = ['Iron', 'Nova', 'Shadow', 'Silent', 'Frost', 'Blaze', 'Storm', 'Lunar', 'Solar', 'Crimson', 'Echo', 'Rogue', 'Swift', 'Atlas', 'Ember', 'Onyx', 'Cobalt', 'Viper', 'Rapid', 'Quiet', 'Night', 'Golden', 'Wild', 'Bright', 'Dark', 'Lucky', 'Mighty', 'Neon', 'Pixel', 'Turbo', 'Arctic', 'Stealth', 'Hyper', 'Royal', 'Sly', 'Brave', 'Cosmic', 'Mystic', 'Rusty', 'Titan', 'Zen', 'Aqua', 'Lazy', 'Epic', 'Chill', 'Sonic', 'Venom', 'Ghost', 'Alpha', 'Omega', 'Red', 'Blue', 'Grey', 'Jade', 'Scarlet', 'Amber', 'Polar', 'Desert', 'Jungle', 'Coastal'];
export const SECOND = ['Falcon', 'Ryder', 'Wolf', 'Storm', 'Tide', 'Fox', 'Hawk', 'Knight', 'Raven', 'Tiger', 'Comet', 'Pilot', 'Ranger', 'Viking', 'Ninja', 'Dragon', 'Panther', 'Orbit', 'Arrow', 'Bolt', 'Blade', 'Spark', 'Rider', 'Hunter', 'Legend', 'Sniper', 'Warden', 'Captain', 'Baron', 'Rebel', 'Nomad', 'Phantom', 'Racer', 'Sparrow', 'Bear', 'Lynx', 'Cobra', 'Shark', 'Owl', 'Stag', 'Mage', 'Scout', 'Pirate', 'Samurai', 'Duke', 'General', 'Major', 'Titan', 'Golem', 'Kraken', 'Moose', 'Otter', 'Badger', 'Falcon', 'Jester', 'Maverick', 'Voyager', 'Spectre', 'Drifter', 'Ace'];
export const SINGLE = ['Kaizen', 'Morrow', 'Zephyr', 'Quill', 'Brixton', 'Marlow', 'Juniper', 'Oakley', 'Rowan', 'Sable', 'Tobias', 'Wren', 'Kestrel', 'Lachlan', 'Nico', 'Ezra', 'Milo', 'Jasper', 'Felix', 'Leo', 'Arlo', 'Silas', 'Theo', 'Ivy', 'Luna', 'Nova', 'Aria', 'Zara', 'Kira', 'Maya'];
const pick = (list, rand) => list[Math.floor(rand() * list.length)];
export function one(rand) {
  const style = rand();
  if (style < 0.35) return pick(FIRST, rand) + pick(SECOND, rand);
  if (style < 0.55) return pick(FIRST, rand).toLowerCase() + "_" + pick(SECOND, rand).toLowerCase();
  if (style < 0.75) { const a = pick(FIRST, rand), b = pick(SECOND, rand); return a + b + (Math.floor(rand() * 99) + 1); }
  if (style < 0.9) { const a = pick(SINGLE, rand); return a + (Math.floor(rand() * 900) + 100); }
  const a = pick(FIRST, rand); return a + "_" + pick(SINGLE, rand);
}
/** n distinct names not in `taken` (a Set, updated) */
export function many(n, rand, taken = new Set()) {
  const out = []; let guard = 0;
  while (out.length < n && guard < n * 50) { guard++; const nm = one(rand); if (!taken.has(nm)) { taken.add(nm); out.push(nm); } }
  while (out.length < n) { const nm = "Player" + (out.length + 1000); taken.add(nm); out.push(nm); }
  return out;
}
