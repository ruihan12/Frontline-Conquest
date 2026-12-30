// net.js's connect() for an offline match: same object (send, join, ack, leave, close), but the packets come from the worker's server.
import { encode } from "../variant.js";
import { C } from "../rep.js";

/** onPeer(peer, u8): in a match for friends (opts.multi) the packets for every person but this page's own; net.relay(peer, u8) / net.gone(peer) feed theirs back in */
/** Freeze recorder (owner report 2026-12-22, "sometimes the game just freezes"): the last 30 stalls go to localStorage.rf_freeze as JSON,
 * read it from the console after a freeze: JSON.parse(localStorage.rf_freeze). A main-thread long task over 300 ms, a worker frame over 250 ms,
 * or more than 40 sim packets waiting for the page. */
export function fcFreeze(kind, data) { try { const a = JSON.parse(localStorage.getItem("rf_freeze") || "[]"); a.push({ at: new Date().toISOString().slice(11, 19), up: Math.round(performance.now() / 1000), kind, ...data }); localStorage.setItem("rf_freeze", JSON.stringify(a.slice(-30))); } catch {} }
if (typeof PerformanceObserver === "function" && typeof document !== "undefined") try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 300) fcFreeze("main-thread", { ms: Math.round(e.duration) }); }).observe({ entryTypes: ["longtask"] }); } catch {}
export function connectLocal(opts, onPacket, onState, onPeer) {
  let w; try { w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" }); } catch (err) { console.error("offline worker", err); setTimeout(() => onState && onState("error", "worker: " + (err && err.message || err)), 0); return { local: true, send() {}, relay() {}, gone() {}, join() {}, ack() {}, leave() {}, speed() {}, pause() {}, close() {} }; }
  let chain = Promise.resolve(), open = false;
  let pending = 0, lastBack = 0; const now = () => Date.now();
  w.onmessage = (e) => {
    const m = e.data;
    if (m.t === "ready") { open = true; onState && onState("open"); }
    else if (m.t === "err") { console.error("offline sim", m.msg); try { fcFreeze("sim_error", { msg: String(m.msg).slice(0, 600) }); } catch {} onState && onState("error", m.msg); }
    else if (m.t === "pkt" && m.peer) { onPeer && onPeer(m.peer, m.u8); }
    else if (m.t === "slow") fcFreeze("worker-frame", { ms: m.ms, tick: m.tick, missiles: m.missiles, traders: m.traders, boats: m.boats, backlog: pending });
    else if (m.t === "pkt") { const u8 = m.u8; pending++; const at = performance.now();
      chain = chain.then(() => onPacket(u8[0], u8.subarray(1))).catch((err) => console.error("packet", u8[0], err)).then(() => { pending--; const d = performance.now() - at; if (pending > 40 && now() - lastBack > 5000) { lastBack = now(); fcFreeze("backlog", { packets: pending, type: u8[0], waited_ms: Math.round(d) }); } }); }
  };
  w.onerror = (e) => { console.error("offline worker", e.message, e.filename, e.lineno); onState && onState("error", "worker " + (e.message || "failed to load") + (e.filename ? " @" + String(e.filename).split("/").slice(-2).join("/") + ":" + e.lineno : "")); };
  w.onmessageerror = () => onState && onState("error", "worker message error");
  w.postMessage({ t: "init", maps: new URL(opts.maps, location.href).href.replace(/\/$/, ""), mapId: opts.mapId || "world", mapIndex: opts.mapIndex || 0, bots: opts.bots | 0, multi: !!opts.multi, maxHumans: opts.maxHumans | 0, diff: opts.diff ?? 1, color: opts.color || "", seed: opts.seed ?? (Math.random() * 4294967296) >>> 0, diff: opts.diff ?? 1, attract: !!opts.attract, capitals: opts.capitals });
  const send = (type, d) => { if (!open) return; const p = encode(d), out = new Uint8Array(p.length + 1); out[0] = type; out.set(p, 1); w.postMessage({ t: "pkt", u8: out }, [out.buffer]); };
  return {
    local: true, send,
    relay(peer, u8) { if (open) w.postMessage({ t: "pkt", peer, u8 }, [u8.buffer]); }, gone(peer) { w.postMessage({ t: "gone", peer }); },
    join(name, extra = {}) { send(C.JOIN, Object.assign({ name }, extra)); },
    ack() { /* a loopback never falls behind */ },
    leave() { send(C.LEAVE, {}); },
    speed(x) { w.postMessage({ t: "speed", x }); }, pause(on) { w.postMessage({ t: "pause", on }); },
    close() { w.terminate(); },
  };
}
