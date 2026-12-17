// Browser side of the match protocol (net/mp_host.gd, mp_client.gd): a plain WebSocket (no subprotocol), every message = 1 type byte + payload.
// Packets are handled strictly in arrival order even though inflating is async.
import { encode } from "./variant.js";
import { C } from "./rep.js";
import { inflateSync } from "./inflate.js";

// Synchronous (see inflate.js: DecompressionStream's task hops fell behind the host's tick on a busy page); callers still `await` it.
export function inflateRaw(u8) { return inflateSync(u8); }

export function connect(url, onPacket, onState) {
  const ws = new WebSocket(url); ws.binaryType = "arraybuffer";
  let chain = Promise.resolve();
  ws.onopen = () => onState && onState("open");
  ws.onclose = () => onState && onState("closed");
  ws.onerror = () => onState && onState("error");
  ws.onmessage = (e) => {
    const u8 = new Uint8Array(e.data);
    chain = chain.then(() => onPacket(u8[0], u8.subarray(1))).catch((err) => console.error("packet", u8[0], err));
  };
  const send = (type, d) => { const p = encode(d), out = new Uint8Array(p.length + 1); out[0] = type; out.set(p, 1); if (ws.readyState === 1) ws.send(out); };
  return {
    ws, send,
    join(name, extra = {}) { send(C.JOIN, Object.assign({ name, token: "", party: "", mode: "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: ["trainpos", "rails"] }, extra)); },
    ack(tick) { send(C.ACK, { t: tick }); },
    leave() { send(C.LEAVE, {}); },
    resync() { send(C.RESYNC, {}); },
    close() { try { ws.close(); } catch (e) { /* already closed */ } },
  };
}
