// WebRTC links for a match a friend's browser hosts (net/transport.gd listen_rtc / connect_rtc): the party hub only carries the offers, answers and
// ICE candidates (C_RTC 5 / S_RTC 21, {to|from, k: offer|answer|cand, d}); the game packets go over one ordered reliable data channel per friend
// (negotiated, id 1, as Godot's WebRTCMultiplayerPeer opens its reliable channel). Every channel message has a frame byte: RTC_WHOLE, or RTC_PART for a piece
// of a packet and RTC_LAST for its last piece (a snapshot is bigger than one message takes; 16 kB a piece).
import { encode } from "./variant.js";
import { C } from "./rep.js";

export const RTC_WHOLE = 0, RTC_PART = 1, RTC_LAST = 2, RTC_PIECE = 16000, MAX_IN_HOST = 1 << 16, MAX_IN_CLIENT = 1 << 25, MAX_PEERS = 8, MAX_BUFFERED = 16 << 20;
export const rtcAvailable = () => typeof RTCPeerConnection === "function";

/** one packet (type byte + payload) as channel messages */
export function frames(data) {
  if (data.length <= RTC_PIECE) { const w = new Uint8Array(data.length + 1); w[0] = RTC_WHOLE; w.set(data, 1); return [w]; }
  const out = []; for (let at = 0; at < data.length; at += RTC_PIECE) { const end = Math.min(at + RTC_PIECE, data.length), p = new Uint8Array(end - at + 1); p[0] = end === data.length ? RTC_LAST : RTC_PART; p.set(data.subarray(at, end), 1); out.push(p); }
  return out;
}
/** channel messages back into packets; onPacket(u8); a packet over `max` bytes is skipped (onTooBig, once) */
export function unframer(max, onPacket, onTooBig) {
  let parts = [], size = 0, drop = false;
  return (data) => {
    if (!data.length) return; const f = data[0];
    if (drop) { if (f !== RTC_PART) drop = false; return; }
    if (f === RTC_WHOLE && !parts.length) { onPacket(data.subarray(1)); return; }
    if (f !== RTC_PART && f !== RTC_LAST) { parts = []; size = 0; return; }
    size += data.length - 1; if (size > max) { parts = []; size = 0; if (f === RTC_PART) drop = true; onTooBig && onTooBig(); return; }
    parts.push(data.subarray(1));
    if (f === RTC_LAST) { const out = new Uint8Array(size); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } parts = []; size = 0; onPacket(out); }
  };
}
const candOf = (c) => [c.sdpMid || "", c.sdpMLineIndex | 0, c.candidate || ""];
const candOk = (d) => Array.isArray(d) && d.length === 3 && typeof d[0] === "string" && Number.isInteger(d[1]) && typeof d[2] === "string";
const asU8 = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
const wrap = (type, d) => { const p = encode(d), out = new Uint8Array(p.length + 1); out[0] = type; out.set(p, 1); return out; };

/** a friend's side: the same object net.js connect() gives (send, join, ack, leave, resync, close) plus rtcIn(from, kind, data) for the hub's S_RTC.
 * o = {hostUid, ice, signal(to, kind, data)}; onState: "open" when the channel opens, "closed" / "error" after. */
export function connectRtc(o, onPacket, onState) {
  const pc = new RTCPeerConnection({ iceServers: o.ice || [] }), dc = pc.createDataChannel("fc", { negotiated: true, id: 1, ordered: true }); dc.binaryType = "arraybuffer";
  let chain = Promise.resolve(), done = false, open = false, remote = null; /* remote: set once the answer is applied (candidates wait for it) */ const fin = (s) => { if (done) return; done = true; onState && onState(s); };
  const rx = unframer(MAX_IN_CLIENT, (u8) => { chain = chain.then(() => onPacket(u8[0], u8.subarray(1))).catch((err) => console.error("packet", u8[0], err)); }, () => fin("error"));
  pc.onicecandidate = (e) => { if (e.candidate) o.signal(o.hostUid, "cand", candOf(e.candidate)); };
  pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") fin(open ? "closed" : "error"); else if (pc.connectionState === "closed" || pc.connectionState === "disconnected") { if (open) fin("closed"); } };
  dc.onopen = () => { open = true; onState && onState("open"); }; dc.onclose = () => fin(open ? "closed" : "error"); dc.onmessage = (e) => rx(asU8(e.data));
  pc.createOffer().then((of) => pc.setLocalDescription(of)).then(() => o.signal(o.hostUid, "offer", pc.localDescription.sdp)).catch(() => fin("error"));
  const send = (type, d) => { if (dc.readyState !== "open") return; for (const f of frames(wrap(type, d))) dc.send(f); };
  return {
    rtc: pc, send,
    join(name, extra = {}) { send(C.JOIN, Object.assign({ name, token: "", party: "", mode: "", ranked: false, build: "webnative", flag: "", skin: "", unlocked: [], caps: ["trainpos", "rails"] }, extra)); },
    ack(tick) { send(C.ACK, { t: tick }); }, leave() { send(C.LEAVE, {}); }, resync() { send(C.RESYNC, {}); },
    close() { done = true; try { dc.close(); pc.close(); } catch (e) { /* closed */ } },
    rtcIn(from, kind, data) {
      if (from !== o.hostUid) return;
      if (kind === "answer" && typeof data === "string") remote = pc.setRemoteDescription({ type: "answer", sdp: data }).catch(() => fin("error"));
      else if (kind === "cand" && candOk(data)) (remote || Promise.resolve()).then(() => pc.addIceCandidate({ sdpMid: data[0], sdpMLineIndex: data[1], candidate: data[2] })).catch(() => {});
    },
  };
}

/** the host's side: every friend that offers gets a link; handlers.open(peer), handlers.packet(peer, u8), handlers.close(peer); peer = the friend's hub uid.
 * o = {ice, signal(to, kind, data)} */
export function createRtcHost(o, handlers) {
  const links = new Map();
  function drop(peer) { const l = links.get(peer); if (!l) return; links.delete(peer); try { l.dc.close(); l.pc.close(); } catch (e) { /* closed */ } if (l.open) handlers.close(peer); }
  function make(peer) {
    const pc = new RTCPeerConnection({ iceServers: o.ice || [] }), dc = pc.createDataChannel("fc", { negotiated: true, id: 1, ordered: true }); dc.binaryType = "arraybuffer";
    const l = { pc, dc, open: false, rx: null, remote: Promise.resolve() }; links.set(peer, l);
    l.rx = unframer(MAX_IN_HOST, (u8) => handlers.packet(peer, u8), () => drop(peer)); // (a friend's client never sends this much)
    pc.onicecandidate = (e) => { if (e.candidate) o.signal(peer, "cand", candOf(e.candidate)); };
    pc.onconnectionstatechange = () => { if (["failed", "closed", "disconnected"].includes(pc.connectionState) && links.get(peer) === l) drop(peer); };
    dc.onopen = () => { l.open = true; handlers.open(peer); }; dc.onclose = () => { if (links.get(peer) === l) drop(peer); }; dc.onmessage = (e) => l.rx(asU8(e.data));
    return l;
  }
  return {
    peers: () => [...links.keys()],
    /** a packet for one friend */
    send(peer, u8) { const l = links.get(peer); if (!l || !l.open || l.dc.readyState !== "open") return; if (l.dc.bufferedAmount > MAX_BUFFERED) { drop(peer); return; } for (const f of frames(u8)) l.dc.send(f); },
    drop,
    /** the hub's S_RTC from a friend */
    rtcIn(from, kind, data) {
      if (!Number.isInteger(from) || from < 2) return;
      if (kind === "offer" && typeof data === "string") {
        if (links.has(from)) drop(from); // (an offer again: its first try failed, start that link over)
        if (links.size >= MAX_PEERS) return; const l = make(from);
        l.remote = l.pc.setRemoteDescription({ type: "offer", sdp: data }).then(() => l.pc.createAnswer()).then((a) => l.pc.setLocalDescription(a)).then(() => o.signal(from, "answer", l.pc.localDescription.sdp)).catch(() => drop(from));
        return;
      }
      const l = links.get(from); if (!l) return;
      if (kind === "cand" && candOk(data)) l.remote.then(() => l.pc.addIceCandidate({ sdpMid: data[0], sdpMLineIndex: data[1], candidate: data[2] })).catch(() => {});
    },
    close() { for (const p of [...links.keys()]) drop(p); },
  };
}
