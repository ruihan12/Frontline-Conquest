// Sound: a port of audio_upstream/audio_director.gd (UIAdvisor-style events -> canonical names -> files, with the director's
// throttles, cooldown stings with fallbacks, voice limits and priorities, auto-ducking of the music, the border pops) and of its soundtrack
// (MusicMood + Playlist: title / wait / calm / war / victory / defeat, crossfaded tracks). The context starts on the first tap.
// Files: ../sounds/web/<event>.mp3 (the 62 RoWorld renders, encoded from sounds/upstream/*.wav), stand-ins ../sounds/<file>.mp3,
// music ../sounds/upstream/music/<track>.ogg.
const Q = new URLSearchParams(location.search);
const WEB = Q.get("sounds") ? Q.get("sounds") + "/web" : "../sounds/web", OLD = Q.get("sounds") || "../sounds", MUSIC = Q.get("music") || "../sounds/upstream/music";
const UPSTREAM = new Set("alliance ally_request attack_launch betrayal boat_launch build buy_spend card_flip card_whoosh conquer countdown_gamestart countdown_tick_1 countdown_tick_2 countdown_tick_3 countdown_tick_4 countdown_tick_5 countdown_tick crate_drop crate_land crate_open crate_preview_common crate_preview_epic crate_preview_legendary crate_preview_rare crate_rattle crate_shimmer defeat eliminate expand_pop expand game_start nuke_alarm nuke_explosion nuke_launch order_ack queue_start reveal_common reveal_epic reveal_legendary reveal_rare sam_intercept sam_launch shell_fire shell_hit shell_splash ship_sink spawn_confirm spectate_switch star_get star_tick ui_back ui_click ui_confirm ui_error ui_hover ui_locked ui_open ui_tab under_attack unlock victory warship".split(" "));
const ALIASES = { hover: "ui_hover", click: "ui_click", open: "ui_open", close: "ui_back", deny: "ui_error", toast: "ui_tab", confirm: "ui_confirm", tab: "ui_tab", locked: "ui_locked", buy: "buy_spend", attack: "attack_launch",
  boat: "boat_launch", transport: "boat_launch", explosion: "nuke_explosion", intercept: "sam_intercept", alarm: "nuke_alarm", nuke_warning: "nuke_alarm", tick: "countdown_tick", start: "game_start", spawn: "spawn_confirm",
  ship_lost: "ship_sink", warship_lost: "ship_sink", ally_suggest: "ally_request", ally_accept: "alliance", ally_broken: "betrayal", order: "order_ack", ka_ching: "buy_spend", conquered: "conquer", sam_shoot: "sam_launch",
  sam_hit: "sam_intercept", atom_launch: "nuke_launch", hydrogen_launch: "nuke_launch", mirv_launch: "nuke_launch", atom_hit: "nuke_explosion", hydrogen_hit: "nuke_explosion",
  build_warship: "warship", ship_kill: "shell_fire", warship_shot: "shell_fire", icbm_launch: "nuke_launch", ally_decline: "ui_error", slider: "ui_tab", shell: "shell_fire" };
const REPLACE = { attack_launch: "order_ack" }, TRIM_DB = { conquer: -6, eliminate: -3 };
const STANDIN = { // events with no RoWorld render: the port's own files (sounds/<name>.mp3)
  build_city: ["build-city"], build_port: ["build-port"], build_factory: ["build-factory"], build_silo: ["silo-built"], build_sam: ["sam-built"],
  build_defense: ["build-defense-post"], build_station: ["build-train-station"] };
const COOLDOWNS = { attack_launch: [1200, "order_ack"], boat_launch: [1500, "order_ack"], warship: [2000, "order_ack"], spawn_confirm: [700, "ui_click"], conquer: [2500, ""], eliminate: [2500, ""], betrayal: [3000, ""], alliance: [2500, ""],
  ally_request: [1500, ""], ally_decline: [1500, ""], under_attack: [4000, ""], nuke_alarm: [2500, ""], game_start: [3000, ""], victory: [10000, ""], defeat: [10000, ""] };
const THROTTLE = { expand: 150, ui_hover: 45, ui_click: 30, ui_open: 60, ui_error: 120, countdown_tick: 250, order_ack: 80, build: 90, sam_intercept: 90, nuke_launch: 150, nuke_explosion: 180, sam_launch: 100, shell_fire: 120,
  shell_hit: 90, shell_splash: 90, ship_sink: 400, spectate_switch: 150, crate_rattle: 90, ui_confirm: 60, ui_back: 60, ui_tab: 40, ui_locked: 150, expand_pop: 38, eliminate: 250, star_tick: 28, star_get: 120, buy_spend: 150,
  unlock: 800, slider: 40, warship_shot: 90, build_city: 90, build_port: 90, build_factory: 90, build_defense: 90, build_sam: 90, build_silo: 90, build_station: 90, atom_launch: 150, hydrogen_launch: 150, mirv_launch: 150,
  icbm_launch: 150, atom_hit: 180, hydrogen_hit: 180 };
const MAX_SAME = { expand: 2, ui_hover: 1, ui_click: 2, order_ack: 2, nuke_alarm: 1, attack_launch: 2, boat_launch: 2, warship: 2, sam_launch: 3, shell_fire: 3, shell_hit: 3, shell_splash: 2, ship_sink: 2, under_attack: 1,
  ally_request: 1, victory: 1, defeat: 1, game_start: 1, countdown_tick: 1, countdown_gamestart: 1, queue_start: 1, spectate_switch: 1, crate_drop: 1, crate_land: 1, crate_rattle: 2, crate_open: 1, crate_shimmer: 1, card_whoosh: 1,
  card_flip: 1, ui_confirm: 2, ui_back: 2, ui_tab: 2, ui_locked: 1, expand_pop: 6, eliminate: 2, star_tick: 4, star_get: 2, buy_spend: 1, unlock: 1 };
const PRIORITY = { ui_hover: 0, ui_click: 0, order_ack: 0, expand: 0, expand_pop: 0, eliminate: 2, ui_tab: 0, star_tick: 0, unlock: 2, shell_fire: 0, shell_hit: 0, shell_splash: 0, victory: 2, defeat: 2, game_start: 2, nuke_alarm: 2,
  nuke_explosion: 2, under_attack: 2, betrayal: 2, conquer: 2, alliance: 2, crate_open: 2 };
const AUTO_DUCK = { nuke_explosion: [8, 2.5], nuke_alarm: [4, 1.8], game_start: [5, 4], countdown_gamestart: [5, 2.5], under_attack: [3, 1], victory: [14, 9], defeat: [14, 6], betrayal: [3, 1.5], conquer: [3, 1.2],
  crate_preview_epic: [3, 1.8], crate_preview_legendary: [4, 2], crate_open: [4, 1.5], reveal_epic: [4, 2.5], reveal_legendary: [6, 4], unlock: [5, 3], atom_hit: [8, 2.5], hydrogen_hit: [8, 2.5] };
const POP = { SLOW: 40, FAST: 600, RATE_MIN: 2, RATE_MAX: 20, CURVE: 2, SMOOTH: 0.45, PER_BATCH: 2, SECOND: 0.05, PITCH_MIN: 0.8, PITCH_MAX: 1.1, WARM: 15, COOL: 6, RUN_GAP: 0.7, JITTER: 0.012, LIFT: 0.05, DB_MIN: -9, DB_MAX: -3, BIG: 60 };
const VOICE_COUNT = 18, MATCH_START_HUSH_MS = 3000, HUSH_EVENTS = new Set(["boat_launch", "conquer", "eliminate", "transport"]);
const CROSSFADE = 2.0, OVERLAP = 2.0, MOOD_FADE = 3.0, WAR_FADE = 2.0, TOGGLE_FADE = 0.6, WAR_HOLD = 40, MUSIC_DB = -6;
const TRACKS = { a_moment_of_reflection: 130.66, abandoned_fortress: 137.77, adventure_ahead: 123.73, ancient_conflict: 151.04, clashing_destiny: 128.13, corrupt_policies: 123.52, cultural_heritage: 128.71, culture_shock: 130.6, dance_of_fate: 143.4,
  defending_our_land: 130.89, diplomatic_exchange: 122.91, foreign_traditions: 114.62, forgotten_glories: 144.1, formidable_opponent: 134.7, friend_or_foe: 125.3, glorious_fortress: 120.68, glory_of_the_nation: 135.22, grandiose_court: 104.8,
  heroes_of_the_past: 124.12, hope_is_our_ally: 148.39, looking_for_answers: 102.14, march_of_war: 131.66, matters_of_the_court: 122.47, national_emblem: 122.84, path_to_greatness: 138.61, political_move: 131.93, revolutionary_thoughts: 114.46,
  state_of_peril: 152.4, stay_alert: 97.85, unavoidable_consequence: 83.61, uncertain_times: 127.2, uncovering_the_past: 136.23, war_declaration: 141.1 };
const MOODS = {
  title: ["glory_of_the_nation", "hope_is_our_ally", "national_emblem", "grandiose_court", "cultural_heritage"], wait: ["uncertain_times", "political_move", "friend_or_foe"],
  calm: ["uncovering_the_past", "diplomatic_exchange", "uncertain_times", "revolutionary_thoughts", "political_move", "dance_of_fate", "culture_shock", "adventure_ahead", "friend_or_foe", "forgotten_glories", "foreign_traditions", "heroes_of_the_past", "looking_for_answers", "matters_of_the_court", "corrupt_policies"],
  war: ["war_declaration", "march_of_war", "clashing_destiny", "formidable_opponent", "ancient_conflict", "defending_our_land", "stay_alert", "path_to_greatness", "unavoidable_consequence", "state_of_peril", "abandoned_fortress"], victory: ["glorious_fortress"], defeat: ["a_moment_of_reflection"] };
const FALLBACK = { wait: "calm", calm: "title", war: "calm", victory: "title", defeat: "calm" }, AFTER = { victory: "title", defeat: "calm" };

let ctx = null, sfxBus = null, muted = localStorage.getItem("fcmute") === "1", unlocked = false;
const blobs = {}, bufs = new Map(), lastStart = new Map(), lastFull = new Map(), voices = []; let matchT0 = -1, now = () => performance.now();
export const isMuted = () => muted;
const db2g = (db) => Math.pow(10, db / 20);

// ---- sfx -------------------------------------------------------------------------------------------------------------------------------
async function load(url) {
  if (bufs.has(url)) return bufs.get(url);
  const p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(url)))).then((b) => ctx.decodeAudioData(b)).catch(() => null);
  bufs.set(url, p); return p;
}
export function resolve(name) { let n = ALIASES[name] || name; return REPLACE[n] || n; }
const EVENT_FILES = { // CUSTOM (owner 2026-12-23, "just use the godot sfx"): audio_director.gd EVENT_FILES, the port's own sounds (../sounds/<file>.mp3; order.wav), not the RoWorld renders in sounds/web
  ui_click: ["click", "click-1", "click-2", "click-3"], ui_hover: ["slider"], ui_open: ["click-2"],
  ui_error: ["alliance-declined"], countdown_tick: ["slider"], countdown_tick_5: ["slider"],
  countdown_tick_4: ["slider"], countdown_tick_3: ["slider"], countdown_tick_2: ["slider"],
  countdown_tick_1: ["click-1"], countdown_gamestart: ["game-start"], queue_start: ["game-start"],
  spectate_switch: ["click-3"], order_ack: ["order"], crate_drop: ["build-port"],
  crate_land: ["build-defense-post"], crate_rattle: ["slider"], crate_preview_common: ["ka-ching"],
  crate_preview_rare: ["ka-ching"], crate_preview_epic: ["ka-ching"], crate_preview_legendary: ["ka-ching"],
  crate_open: ["ka-ching"], crate_shimmer: ["alliance-accepted"], card_whoosh: ["slider"],
  card_flip: ["click-2"], reveal_common: ["ka-ching"], reveal_rare: ["ka-ching"],
  reveal_epic: ["ka-ching"], reveal_legendary: ["ka-ching"], expand: ["spawn"],
  spawn_confirm: ["spawn"], attack_launch: ["order"], boat_launch: ["transport-ship"],
  build: ["build-city"], warship: ["build-warship"], nuke_launch: ["atom-launch"],
  nuke_alarm: ["nuke-warning"], nuke_explosion: ["atom-hit"], sam_launch: ["sam-shoot"],
  sam_intercept: ["sam-hit"], shell_fire: ["warship-shot"], shell_hit: ["warship-shot"],
  shell_splash: ["sam-hit"], ship_sink: ["warship-lost"], under_attack: ["alliance-broken"],
  ally_request: ["alliance-suggested"], alliance: ["alliance-accepted"], betrayal: ["alliance-broken"],
  conquer: ["conquered"], victory: ["victory"], defeat: ["defeat"],
  game_start: ["game-start"], ui_confirm: ["click-3"], ui_back: ["click-2"],
  ui_tab: ["click-1"], ui_locked: ["alliance-declined"], expand_pop: ["slider"],
  eliminate: ["conquered"], star_tick: ["slider"], star_get: ["ka-ching"],
  buy_spend: ["ka-ching"], unlock: ["alliance-accepted"], ally_decline: ["alliance-declined"],
  slider: ["slider"], warship_shot: ["warship-shot"], build_city: ["build-city"],
  build_port: ["build-port"], build_factory: ["build-factory"], build_silo: ["silo-built"],
  build_sam: ["sam-built"], build_defense: ["build-defense-post"], build_station: ["build-train-station"],
  icbm_launch: ["hydrogen-launch"] };
const LAUNCH_BY_KIND = { atom: "atom-launch", mega: "atom-launch", mrv: "atom-launch", hydrogen: "hydrogen-launch", h: "hydrogen-launch", mirv: "mirv-launch", icbm: "hydrogen-launch" };
const IMPACT_BY_KIND = { atom: "atom-hit", mega: "atom-hit", mrv: "atom-hit", warhead: "atom-hit", hydrogen: "hydrogen-hit", h: "hydrogen-hit", mirv: "atom-hit", icbm: "hydrogen-hit" };
const fileUrl = (f) => `${OLD}/${f}.${f === "order" ? "wav" : "mp3"}`;
function filesFor(raw, n, kind) {
  let k = String(kind || "").toLowerCase(); if (k === "" && ["atom_launch", "hydrogen_launch", "mirv_launch", "icbm_launch", "atom_hit", "hydrogen_hit"].includes(raw)) k = raw.split("_")[0];
  if (n === "nuke_launch" && LAUNCH_BY_KIND[k]) return [fileUrl(LAUNCH_BY_KIND[k])];
  if (n === "nuke_explosion" && IMPACT_BY_KIND[k]) return [fileUrl(IMPACT_BY_KIND[k])];
  return (EVENT_FILES[n] || STANDIN[n] || []).map(fileUrl);
}
/** sfx(key, volDb, pitchJitter, who, hitsPlayer, button, kind, pitch): the director's play_sfx; the host only sends what this player should hear. */
export async function sfx(key, volDb = 0, pitchJitter = 0.04, pitch = -1, kind = "") {
  if (muted || !ctx) return false;
  if (ctx.state !== "running") { try { await ctx.resume(); } catch {} if (ctx.state !== "running") return false; } // (a sound asked for in the very click that unlocks audio waits for the resume instead of being dropped)
  const raw = String(key); let n = resolve(raw);
  if (n === "nuke_launch" && kind === "warhead") return false;
  if (matchT0 >= 0 && now() - matchT0 < MATCH_START_HUSH_MS && HUSH_EVENTS.has(n)) return false;
  const t = now();
  if (COOLDOWNS[n]) { const [ms, fb] = COOLDOWNS[n]; if (t - (lastFull.get(n) ?? -1e9) < ms) return fb && fb !== n ? sfx(fb, volDb, pitchJitter, pitch, kind) : false; lastFull.set(n, t); }
  else if (t - (lastStart.get(n) ?? -1e9) < (THROTTLE[n] ?? 50)) return false;
  lastStart.set(n, t);
  const files = filesFor(raw, n, kind); if (!files.length) return false;
  const url = files[(Math.random() * files.length) | 0], same = voices.filter((v) => v.name === n), limit = MAX_SAME[n] ?? 3, prio = PRIORITY[n] ?? 1;
  if (same.length >= limit) same.sort((a, b) => a.t - b.t)[0].stop();
  else if (voices.length >= VOICE_COUNT) { let victim = null; for (const v of voices) if (!victim || v.prio < victim.prio || (v.prio === victim.prio && v.t < victim.t)) victim = v; if (victim.prio > prio) return false; victim.stop(); }
  const b = await load(url); if (!b || muted) return false;
  const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b;
  s.playbackRate.value = pitch > 0 ? Math.max(0.25, Math.min(4, pitch)) : Math.max(0.25, 1 + (Math.random() * 2 - 1) * pitchJitter);
  g.gain.value = db2g(Math.max(-60, Math.min(12, volDb + (TRIM_DB[n] || 0)))); s.connect(g).connect(sfxBus);
  const v = { name: n, prio, t, stop() { try { s.stop(); } catch {} const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); } }; voices.push(v); s.onended = () => { const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); };
  s.start();
  if (AUTO_DUCK[n]) duck(AUTO_DUCK[n][0], AUTO_DUCK[n][1]);
  return true;
}
/** compat: play(key, volDb, rate) as the host and the HUD name it */
export const play = (key, volDb = 0, rate = 1) => sfx(key, volDb, 0.04, rate > 0 && rate !== 1 ? rate : -1);
export function beginMatch() { matchT0 = now(); for (const e of HUSH_EVENTS) { lastFull.delete(e); lastStart.delete(e); } }
export function endMatch() { matchT0 = -1; }

// ---- border pops (AudioDirector.pop) ----------------------------------------------------------------------------------------------------
let popDebt = 0, popSpeed = 0, popLast = -1e9, popRunLast = -1e9, popHeat = 0, popOn = localStorage.getItem("fcpops") !== "0", pendingSecond = -1, pend = [1, POP.DB_MAX];
const popRate = (s) => (s <= POP.SLOW ? (POP.RATE_MIN * Math.max(s, 0)) / POP.SLOW : POP.RATE_MIN + (POP.RATE_MAX - POP.RATE_MIN) * Math.pow(Math.min(Math.log(s / POP.SLOW) / Math.log(POP.FAST / POP.SLOW), 1), POP.CURVE));
const strikePop = (db, pitch) => sfx("expand_pop", db, 0, pitch * (1 + (Math.random() * 2 - 1) * POP.JITTER));
export function setPops(on) { popOn = !!on; localStorage.setItem("fcpops", on ? "1" : "0"); if (!on) { popDebt = popSpeed = popHeat = 0; } }
export function pop(tiles, progress = 0) {
  if (tiles <= 0 || !popOn || muted) return 0;
  const t = now() / 1000, dt = Math.max(0.1, Math.min(3, t - popLast)); popLast = t;
  popSpeed += (tiles / dt - popSpeed) * (1 - Math.exp(-dt / POP.SMOOTH));
  const per = popSpeed <= POP.SLOW ? POP.SLOW / POP.RATE_MIN : popSpeed / popRate(popSpeed);
  popDebt = Math.min(popDebt + tiles, Math.max(POP.BIG, per * 2)); if (popDebt < per) return 0;
  const n = Math.min(Math.floor(popDebt / per), POP.PER_BATCH), bite = popDebt; popDebt = Math.min(popDebt - n * per, per);
  const quiet = t - popRunLast; popRunLast = t; popHeat = quiet <= POP.RUN_GAP ? Math.min(1, popHeat + quiet / POP.WARM) : Math.max(0, popHeat - (quiet - POP.RUN_GAP) / POP.COOL);
  const pitch = (POP.PITCH_MIN + (POP.PITCH_MAX - POP.PITCH_MIN) * popHeat) * (1 + POP.LIFT * Math.max(0, Math.min(1, progress)));
  const db = POP.DB_MIN + (POP.DB_MAX - POP.DB_MIN) * Math.sqrt(Math.max(0, Math.min(1, bite / POP.BIG)));
  strikePop(db, pitch); if (n >= 2) { pendingSecond = POP.SECOND; pend = [pitch, db]; } return n;
}

// ---- music -----------------------------------------------------------------------------------------------------------------------------
let level = +(localStorage.getItem("fcmusicvol") ?? 0.5), duckDb = 0, duckTarget = 0, duckHold = 0, masterGain = muted ? 0 : 1, fadeT = 1, fadeLen = CROSSFADE;
let curEl = null, outEl = null, track = "", pool_mood = "", requested = "", nextKey = "", nextMood = "", warUntil = -1e18, opened = {}; const history = []; let elA = null, elB = null, elC = null, trackAt = -1e18, want = "";
export const musicVolume = () => level;
export function setMusicVolume(v) { level = Math.max(0, Math.min(1, v)); localStorage.setItem("fcmusicvol", String(level)); applyMusicVol(); }
// Godot (game/audio.gd _apply_volumes): Master 0.8, SFX bus 0.8 and Music bus = the slider (0.5), all linear gains, so sfx sit at -3.9 dB and the default music at -6 -1.9 dB below the director's own -6
const MASTER = 0.8, SFX_BUS = 0.8, levelGain = (v) => v;
const gainDb = (g) => (g <= 0.0005 ? -80 : 20 * Math.log10(g) + 20 * Math.log10(MASTER) + MUSIC_DB + duckDb + 20 * Math.log10(Math.max(0.0001, levelGain(level))));
function applyMusicVol() {
  const gin = Math.sin(fadeT * Math.PI * 0.5) * masterGain, gout = Math.cos(fadeT * Math.PI * 0.5) * masterGain, v = (g) => Math.max(0, Math.min(1, db2g(gainDb(g)) * (g > 0.0005 ? 1 : 0)));
  if (curEl) curEl.volume = v(gin); if (outEl) outEl.volume = v(gout);
}
export function duck(db, sec) { const t = -Math.abs(db); if (duckHold > 0) { duckTarget = Math.min(duckTarget, t); duckHold = Math.max(duckHold, sec); } else { duckTarget = t; duckHold = sec; } }
function pool(mood) { const seen = new Set(); let m = mood; while (m && !seen.has(m)) { seen.add(m); const out = (MOODS[m] || []).filter((k) => TRACKS[k]); if (out.length) return out; m = FALLBACK[m] || ""; } return []; }
function nextTrack(mood) {
  const p = pool(mood); if (!p.length) return ""; let pick;
  if (mood === "title" && !opened[mood]) { opened[mood] = true; pick = p[0]; }
  else { const keep = Math.min(6, p.length >> 1), recent = new Set(history.slice(-keep)), fresh = p.filter((k) => !recent.has(k)); const pl = fresh.length ? fresh : p; pick = pl[(Math.random() * pl.length) | 0]; }
  history.push(pick); if (history.length > 32) history.shift(); return pick;
}
function mkEl() { const e = new Audio(); e.preload = "auto"; e.volume = 0; return e; }
function crossfadeTo(key, fade) {
  if (!elA) { elA = mkEl(); elB = mkEl(); elC = mkEl(); }
  const prev = curEl, incoming = [elA, elB, elC].find((e) => e !== curEl && e !== outEl); // (three elements: a fade still running is never cut by the next track, which used to reuse it)
  incoming.pause(); outEl = curEl && !curEl.paused ? curEl : null; curEl = incoming; trackAt = now() / 1000; void prev;
  incoming.src = blobs[key] || `${MUSIC}/${key}.ogg`; incoming.currentTime = 0; incoming.volume = 0; incoming.onerror = () => { if (curEl === incoming) { delete TRACKS[key]; startTrack(nextTrack(pool_mood), 1); } };
  if (masterGain > 0 || !muted) incoming.play().catch(() => {}); fadeLen = Math.max(0.01, fade); fadeT = 0; applyMusicVol();
}
function startTrack(key, fade) {
  if (!key || !TRACKS[key]) return; track = key; crossfadeTo(key, fade);
  const m = AFTER[pool_mood] || pool_mood, nk = nextTrack(m); nextMood = m; nextKey = nk; // (the next one is chosen now so the end of this one can overlap into it)
}
function advance() { pool_mood = AFTER[pool_mood] || pool_mood; const key = nextKey && nextMood === pool_mood ? nextKey : nextTrack(pool_mood); nextKey = ""; if (key) startTrack(key, OVERLAP); else track = ""; }
const MIN_DWELL = 30; // seconds a track plays before a calm / title / waiting-room mood change may replace it (clicking through the menus changed the music every few seconds)
export function setMood(mood) {
  want = mood; if (mood === requested || !unlocked) return;
  if (track && curEl && !curEl.paused && !(mood === "war" || mood === "victory" || mood === "defeat") && now() / 1000 - trackAt < MIN_DWELL) return; // (tick() applies it once the track has had its time)
  applyMood(mood);
}
function applyMood(mood) {
  if (mood === requested || !unlocked) return; const old = requested; requested = mood; if (!pool(mood).length) return;
  pool_mood = mood; nextKey = ""; if (old === "war" && mood === "calm" && track) return; // the battle track plays out; the next one is calm
  const key = nextTrack(mood); if (key) startTrack(key, mood === "war" ? WAR_FADE : MOOD_FADE);
}
/** MusicMood.mood + AudioDirector.update_mood: input {screen: title|play|over, waiting, me, alive, winner, fighting} */
export function updateMood(inp) {
  const t = now() / 1000; let m;
  if (inp.screen === "title") { warUntil = -1e18; m = inp.waiting ? "wait" : "title"; }
  else if (!inp.me) m = "calm";
  else if (inp.screen === "over" || inp.alive === false) m = inp.winner && inp.winner === inp.me ? "victory" : "defeat";
  else { if (inp.fighting) warUntil = t + WAR_HOLD; m = t < warUntil ? "war" : "calm"; }
  setMood(m); return m;
}
export function setMuted(m) {
  muted = m; localStorage.setItem("fcmute", m ? "1" : "0");
  if (m) for (const v of voices.slice()) v.stop();
  if (!m && ctx && !requested) setMood("title");
}
function tick(dt) {
  if (pendingSecond >= 0) { pendingSecond -= dt; if (pendingSecond <= 0) { pendingSecond = -1; strikePop(pend[1], pend[0]); } }
  if (fadeT < 1) { fadeT = Math.min(1, fadeT + dt / fadeLen); if (fadeT >= 1 && outEl) { outEl.pause(); outEl = null; } }
  if (duckHold > 0) { duckHold -= dt; duckDb = Math.max(duckTarget, duckDb - 60 * dt); } else { duckTarget = 0; duckDb = Math.min(0, duckDb + 6 * dt); }
  const target = muted ? 0 : 1; masterGain += Math.sign(target - masterGain) * Math.min(Math.abs(target - masterGain), dt / TOGGLE_FADE);
  applyMusicVol();
  if (want && want !== requested && unlocked && now() / 1000 - trackAt >= MIN_DWELL) applyMood(want);
  if (curEl) { if (masterGain <= 0 && !curEl.paused) curEl.pause(); else if (masterGain > 0 && curEl.paused && curEl.src && fadeT <= 1 && unlocked) curEl.play().catch(() => {}); }
  if (track && curEl && !curEl.paused) { const len = curEl.duration > 0 ? curEl.duration : TRACKS[track]; if (len > OVERLAP && curEl.currentTime >= len - OVERLAP) advance(); else if (curEl.ended) advance(); }
}
let lastTick = performance.now(); setInterval(() => { const t = performance.now(); tick(Math.min(0.25, (t - lastTick) / 1000)); lastTick = t; }, 50);

function ensureCtx() { if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); sfxBus = ctx.createGain(); sfxBus.gain.value = MASTER * SFX_BUS; sfxBus.connect(ctx.destination); } catch { ctx = null; } } return ctx; }
/** Loads everything the first minutes need while the loading screen is up (a suspended context decodes fine): all the sfx and the title opener,
 *  so the menu opens with sound ready instead of fetching each file at its first play. onProgress(0..1); gives up waiting after budgetMs. */
export async function preload(onProgress = () => {}, budgetMs = 15000) {
  if (!ensureCtx()) return false;
  const jobs = [...new Set(Object.values(EVENT_FILES).flat())].map((f) => load(fileUrl(f))), key = pool("title")[0];
  if (key) jobs.push(fetch(`${MUSIC}/${key}.ogg`).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) blobs[key] = URL.createObjectURL(b); }).catch(() => {}));
  let n = 0; const all = jobs.map((j) => Promise.resolve(j).catch(() => null).then(() => { try { onProgress(++n / jobs.length); } catch {} }));
  await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, budgetMs))]);
  return n >= jobs.length;
}
/** Resolves once the browser lets sound start (a click, tap or key; at once where autoplay is allowed). The loading page waits on it so the menu opens with music. */
export function whenSoundAllowed() {
  if (unlocked || (ctx && ctx.state === "running")) { unlock(); return Promise.resolve(false); }
  return new Promise((res) => { const go = () => { for (const ev of EVS) removeEventListener(ev, go, true); res(true); }; for (const ev of EVS) addEventListener(ev, go, true); });
}
const EVS = ["pointerdown", "touchstart", "mousedown", "click", "keydown"];
export function unlock() {
  ensureCtx();
  if (ctx && ctx.state === "suspended") ctx.resume();
  if (!unlocked) { unlocked = true; if (!muted) setMood(requested || "title"); else requested = requested || "title"; }
}
// (capture phase: the title's buttons stop pointerdown from bubbling, so a bubbling listener never saw the first click on them and the whole opening was silent)
for (const ev of EVS) addEventListener(ev, unlock, true);
