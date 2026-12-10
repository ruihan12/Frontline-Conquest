// Background music: a shuffled playlist of the game's ogg tracks, one at a time, started after the first tap and silenced by the same Muted switch as the sounds.
const BASE = new URLSearchParams(location.search).get("music") || "../sounds/upstream/music";
const TRACKS = ["abandoned_fortress", "adventure_ahead", "a_moment_of_reflection", "ancient_conflict", "clashing_destiny", "corrupt_policies", "cultural_heritage", "culture_shock", "dance_of_fate", "defending_our_land", "diplomatic_exchange", "foreign_traditions", "forgotten_glories", "formidable_opponent", "friend_or_foe", "glorious_fortress", "glory_of_the_nation", "grandiose_court", "heroes_of_the_past", "hope_is_our_ally", "looking_for_answers", "march_of_war", "matters_of_the_court", "national_emblem", "path_to_greatness", "political_move", "revolutionary_thoughts", "state_of_peril", "stay_alert", "unavoidable_consequence", "uncertain_times", "uncovering_the_past", "war_declaration"];
let el = null, queue = [], on = false, vol = +(localStorage.getItem("fcmusicvol") ?? 0.3);
const next = () => { if (!queue.length) queue = TRACKS.slice().sort(() => Math.random() - 0.5); return queue.pop(); };
export function startMusic(muted) {
  if (el || muted) return; on = true; el = new Audio(); el.volume = vol; el.preload = "auto";
  el.onended = () => { if (on) { el.src = `${BASE}/${next()}.ogg`; el.play().catch(() => {}); } };
  el.onerror = () => { setTimeout(() => el && el.onended(), 3000); };
  el.src = `${BASE}/${next()}.ogg`; el.play().catch(() => {});
}
export function setMusicMuted(m) { if (m) { on = false; if (el) el.pause(); } else if (el) { on = true; el.play().catch(() => {}); } else startMusic(false); }
export const musicVolume = () => vol;
export function setMusicVolume(v) { vol = Math.max(0, Math.min(1, v)); localStorage.setItem("fcmusicvol", String(vol)); if (el) el.volume = vol; }
