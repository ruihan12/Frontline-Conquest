// Sound effects: files from ../sounds/<key with _ as ->.mp3, fetched and decoded the first time they play. The context starts on the first tap (browsers require a gesture).
const BASE = new URLSearchParams(location.search).get("sounds") || "../sounds";
let ctx = null; const bufs = new Map(); let muted = localStorage.getItem("fcmute") === "1", last = new Map();
export function unlock() { startMusic(muted);  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; } } if (ctx && ctx.state === "suspended") ctx.resume(); }
addEventListener("pointerdown", unlock, { once: false });
async function load(name) {
  if (bufs.has(name)) return bufs.get(name);
  const p = fetch(`${BASE}/${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(name)))).then((b) => ctx.decodeAudioData(b)).catch(() => null);
  bufs.set(name, p); return p;
}
export const isMuted = () => muted;
import { startMusic, setMusicMuted } from "./music.js";
export function setMuted(m) { muted = m; setMusicMuted(m); localStorage.setItem("fcmute", m ? "1" : "0"); }
/** key as the host names it (atom_hit); volDb is its gain in dB, rate its pitch */
export async function play(key, volDb = 0, rate = 1) {
  if (muted || !ctx || ctx.state !== "running") return;
  const name = String(key).replace(/_/g, "-").replace(/[^a-z0-9-]/gi, ""); const now = performance.now();
  if (now - (last.get(name) || 0) < 60) return; last.set(name, now); // a bulk launch must not stack fifty copies in one frame
  const b = await load(name); if (!b) return;
  const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; s.playbackRate.value = rate > 0 ? rate : 1; g.gain.value = Math.min(2, Math.pow(10, Math.max(-40, Math.min(6, volDb)) / 20));
  s.connect(g).connect(ctx.destination); s.start();
}
