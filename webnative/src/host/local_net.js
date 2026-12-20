// net.js's connect() for an offline match: same object (send, join, ack, leave, close), but the packets come from the worker's server.
import { encode } from "../variant.js";
import { C } from "../rep.js";

/** onPeer(peer, u8): in a match for friends (opts.multi) the packets for every person but this page's own; net.relay(peer, u8) / net.gone(peer) feed theirs back in */
export function connectLocal(opts, onPacket, onState, onPeer) {
  let w; try { w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" }); } catch (err) { console.error("offline worker", err); setTimeout(() => onState && onState("error", "worker: " + (err && err.message || err)), 0); return { local: true, send() {}, relay() {}, gone() {}, join() {}, ack() {}, leave() {}, speed() {}, pause() {}, close() {} }; }
  let chain = Promise.resolve(), open = false;
  w.onmessage = (e) => {
    const m = e.data;
    if (m.t === "ready") { open = true; onState && onState("open"); }
    else if (m.t === "err") { console.error("offline sim", m.msg); onState && onState("error", m.msg); }
    else if (m.t === "pkt" && m.peer) { onPeer && onPeer(m.peer, m.u8); }
    else if (m.t === "pkt") { const u8 = m.u8; chain = chain.then(() => onPacket(u8[0], u8.subarray(1))).catch((err) => console.error("packet", u8[0], err)); }
  };
  w.onerror = (e) => { console.error("offline worker", e.message, e.filename, e.lineno); onState && onState("error", "worker " + (e.message || "failed to load") + (e.filename ? " @" + String(e.filename).split("/").slice(-2).join("/") + ":" + e.lineno : "")); };
  w.onmessageerror = () => onState && onState("error", "worker message error");
  w.postMessage({ t: "init", maps: new URL(opts.maps, location.href).href.replace(/\/$/, ""), mapId: opts.mapId || "world", mapIndex: opts.mapIndex || 0, bots: opts.bots | 0, multi: !!opts.multi, maxHumans: opts.maxHumans | 0, diff: opts.diff ?? 1, color: opts.color || "", seed: opts.seed ?? (Math.random() * 4294967296) >>> 0, diff: opts.diff ?? 1, attract: !!opts.attract });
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
