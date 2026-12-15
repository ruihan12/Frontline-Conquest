// net.js's connect() for an offline match: same object (send, join, ack, leave, close), but the packets come from the worker's server.
import { encode } from "../variant.js";
import { C } from "../rep.js";

export function connectLocal(opts, onPacket, onState) {
  const w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  let chain = Promise.resolve(), open = false;
  w.onmessage = (e) => {
    const m = e.data;
    if (m.t === "ready") { open = true; onState && onState("open"); }
    else if (m.t === "err") { console.error("offline sim", m.msg); onState && onState("error", m.msg); }
    else if (m.t === "pkt") { const u8 = m.u8; chain = chain.then(() => onPacket(u8[0], u8.subarray(1))).catch((err) => console.error("packet", u8[0], err)); }
  };
  w.onerror = (e) => { console.error("offline worker", e.message); onState && onState("error"); };
  w.postMessage({ t: "init", maps: new URL(opts.maps, location.href).href.replace(/\/$/, ""), mapId: opts.mapId || "world", mapIndex: opts.mapIndex || 0, bots: opts.bots | 0, diff: opts.diff ?? 1, color: opts.color || "", seed: opts.seed ?? (Math.random() * 4294967296) >>> 0, diff: opts.diff ?? 1, attract: !!opts.attract });
  const send = (type, d) => { if (!open) return; const p = encode(d), out = new Uint8Array(p.length + 1); out[0] = type; out.set(p, 1); w.postMessage({ t: "pkt", u8: out }, [out.buffer]); };
  return {
    local: true, send,
    join(name, extra = {}) { send(C.JOIN, Object.assign({ name }, extra)); },
    ack() { /* a loopback never falls behind */ },
    leave() { send(C.LEAVE, {}); },
    speed(x) { w.postMessage({ t: "speed", x }); }, pause(on) { w.postMessage({ t: "pause", on }); },
    close() { w.terminate(); },
  };
}
