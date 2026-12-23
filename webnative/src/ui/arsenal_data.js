// Generated from client/data/arsenal.gd (Data/Arsenal.luau): the Arsenal's items, their Star prices and the kinds each opens.
export const ARSENAL_ITEMS = [
 {
  "key": "mega",
  "local_id": "mega",
  "title": "Mega Nuke",
  "kind": "nuke",
  "icon": "mega",
  "tagline": "4x the blast of an Atom Bomb",
  "blurb": "A warhead with twice an Atom Bomb's radius: four times the ground, gone. Launches from your Missile Silos.",
  "perks": [
   "4X BLAST AREA",
   "2.5M GOLD A LAUNCH"
  ],
  "plain": "A nuke that blows up 4 times the area of an Atom Bomb. Launch it from your Missile Silos.",
  "facts": [
   "4x blast",
   "Launch from silos"
  ],
  "stars": 20000,
  "opens": [
   "mega"
  ],
  "color": [
   "#e2483a",
   "#7a1420"
  ]
 },
 {
  "key": "mrv",
  "local_id": "mrv",
  "title": "MRV",
  "kind": "nuke",
  "icon": "mrv",
  "tagline": "A bus that drops 4 to 6 warheads on one spot",
  "blurb": "A bus that splits partway into 4 to 6 warheads that all come down on one target. SAMs can hit the warheads, not the bus, and one SAM can't stop them all. Not to be confused with MIRV.",
  "perks": [
   "4-6 WARHEADS, ONE TARGET",
   "BUS CAN'T BE SHOT DOWN"
  ],
  "plain": "One missile that splits into 4 to 6 warheads on a single target. A single SAM can't stop them all.",
  "facts": [
   "4-6 warheads",
   "One target"
  ],
  "stars": 40000,
  "opens": [
   "mrv"
  ],
  "color": [
   "#f08a24",
   "#8a3a0c"
  ]
 },
 {
  "key": "emp",
  "local_id": "emp",
  "title": "EMP",
  "kind": "nuke",
  "icon": "emp",
  "tagline": "Switches enemy structures off for 30 s",
  "blurb": "A pulse that kills nobody and takes no land: every port, factory, SAM, silo, airfield, railgun and battery in 60 tiles goes dark for 30 seconds. Only SAMs of level 2 or higher can shoot it down, and not for 10 s after one shot down another bomb. Bunkers shield what is near them. Launches from your Missile Silos.",
  "perks": [
   "30 S BLACKOUT",
   "1.5M GOLD A LAUNCH"
  ],
  "plain": "Switches off enemy buildings in a wide circle for 30 seconds. Nobody dies and no land changes hands. Launch it from your Missile Silos.",
  "facts": [
   "30 s blackout",
   "Launch from silos"
  ],
  "stars": 30000,
  "opens": [
   "emp"
  ],
  "color": [
   "#2fb8d8",
   "#0b4a63"
  ]
 },
 {
  "key": "reinforce",
  "local_id": "reinf",
  "title": "Reinforcements",
  "kind": "call",
  "icon": "reinforce",
  "tagline": "Troops for gold, on call",
  "blurb": "Call in a fifth of your troop cap at once for 100K gold. Ready again every 30 seconds.",
  "perks": [
   "+20% ARMY AT ONCE",
   "EVERY 30 SECONDS"
  ],
  "plain": "Pay gold to get 20% more troops at once. Ready again every 30 seconds.",
  "facts": [
   "+20% troops",
   "Every 30 s"
  ],
  "stars": 40000,
  "opens": [
   "reinforce"
  ],
  "color": [
   "#35b86b",
   "#0e5a34"
  ]
 },
 {
  "key": "artillery",
  "local_id": "art",
  "title": "Artillery",
  "kind": "structure",
  "icon": "artillery",
  "tagline": "Shells every enemy in range",
  "blurb": "A battery that fires on its own at every enemy within 113 tiles: their troops, and the structures it can reach.",
  "perks": [
   "FIRES ON ITS OWN",
   "+5,000 STARS"
  ],
  "plain": "Build cannons that fire by themselves at every enemy within 113 tiles.",
  "facts": [
   "Fires by itself",
   "+5,000 free Stars"
  ],
  "stars": 50000,
  "bonus": 5000,
  "opens": [
   "artillery"
  ],
  "color": [
   "#4c8df0",
   "#1a3a8a"
  ]
 },
 {
  "key": "airfield",
  "local_id": "air",
  "title": "Air Strike",
  "kind": "structure",
  "icon": "airfield",
  "tagline": "Build Airfields that bomb 390 tiles away",
  "blurb": "Build Airfields and call air strikes: a 38-tile carpet that kills troops and wrecks structures. No SAM can stop one. Rearms in 30 seconds.",
  "perks": [
   "BUILD AIRFIELDS",
   "+5,000 STARS"
  ],
  "plain": "Build airfields and bomb anything up to 390 tiles away. SAMs can't stop it.",
  "facts": [
   "390-tile range",
   "+5,000 free Stars"
  ],
  "stars": 200000,
  "bonus": 5000,
  "opens": [
   "airfield",
   "airstrike"
  ],
  "color": [
   "#2fb7c9",
   "#0d5670"
  ]
 },
 {
  "key": "railgun",
  "local_id": "rail",
  "title": "Railgun",
  "kind": "structure",
  "icon": "railgun",
  "tagline": "Snipe anything, anywhere on the map",
  "blurb": "No range limit. One slug takes a level off every structure it hits and razes the small ones. Nothing intercepts it. Reloads in 25 seconds.",
  "perks": [
   "NO RANGE LIMIT",
   "CAN'T BE INTERCEPTED"
  ],
  "plain": "Hit any building anywhere on the map. Nothing can stop the shot.",
  "facts": [
   "No range limit",
   "Unstoppable"
  ],
  "stars": 500000,
  "opens": [
   "railgun",
   "slug"
  ],
  "color": [
   "#a35bff",
   "#3d1a8a"
  ]
 },
 {
  "key": "stars2x",
  "local_id": "x2",
  "title": "2x Stars",
  "kind": "boost",
  "icon": "star",
  "tagline": "Every match pays double, forever",
  "blurb": "Doubles the Stars every match pays you, for good.",
  "perks": [
   "DOUBLE STARS",
   "EVERY MATCH"
  ],
  "plain": "Every match pays you double Stars, forever.",
  "facts": [
   "2x Stars",
   "Every match"
  ],
  "opens": [],
  "color": [
   "#ffc83d",
   "#9a6200"
  ]
 },
 {
  "key": "reload2x",
  "local_id": "reload",
  "title": "Rapid Reload",
  "kind": "boost",
  "icon": "reload",
  "tagline": "Everything you own reloads twice as fast",
  "blurb": "Your Missile Silos, SAMs, Artillery, Airfields and Railguns all reload in half the time.",
  "perks": [
   "2X RELOAD SPEED",
   "ALL STRUCTURES"
  ],
  "plain": "Your silos, SAMs, cannons, airfields and railguns reload twice as fast.",
  "facts": [
   "2x reload",
   "Everything you build"
  ],
  "opens": [],
  "color": [
   "#e85bb0",
   "#7a1a5a"
  ]
 }
];
export const arsenalByKey = (k) => ARSENAL_ITEMS.find((i) => i.key === k) || null;
export const arsenalItem = (kind) => ARSENAL_ITEMS.find((i) => (i.opens || []).includes(kind)) || null;
