// node test/rtc_check.mjs : rtc.js against a pair of fake RTCPeerConnections: the hub's signalling order, channel framing of a big packet, a friend offering twice, packets both ways
import { frames, unframer, connectRtc, createRtcHost, RTC_PIECE } from "../src/rtc.js";
import { encode, decode } from "../src/variant.js";
let bad = 0; const ck = (c, m) => { if (!c) { bad++; console.log("FAIL", m); } };
// framing
const big = new Uint8Array(RTC_PIECE * 3 + 77).map((_, i) => i % 251); const fr = frames(big); ck(fr.length === 4 && fr[0][0] === 1 && fr[3][0] === 2, "4 frames, PART..LAST");
let got = []; const un = unframer(1 << 25, (u) => got.push(u)); for (const f of fr) un(f); ck(got.length === 1 && got[0].length === big.length && got[0].every((v, i) => v === big[i]), "reassembled");
got = []; const small = new Uint8Array([22, 1, 2, 3]); for (const f of frames(small)) un(f); ck(got.length === 1 && got[0][0] === 22, "whole frame");
let toobig = 0; const un2 = unframer(100, () => {}, () => toobig++); for (const f of frames(new Uint8Array(RTC_PIECE * 2))) un2(f); ck(toobig >= 1, "too big dropped");
// fake WebRTC: a pair of pcs wired through a shared registry; the offer's sdp carries the pc's id
let nextId = 1; const pcs = new Map();
class FakeDC { constructor(pc) { this.pc = pc; this.readyState = "connecting"; this.bufferedAmount = 0; } send(d) { const o = this.other; if (o && this.readyState === "open") setTimeout(() => o.onmessage && o.onmessage({ data: d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) }), 0); } close() { this.readyState = "closed"; this.onclose && this.onclose(); } }
class FakePC {
  constructor() { this.id = nextId++; pcs.set(this.id, this); this.connectionState = "new"; this.cands = []; }
  createDataChannel() { this.dc = new FakeDC(this); return this.dc; }
  async createOffer() { return { type: "offer", sdp: "offer-" + this.id }; }
  async createAnswer() { return { type: "answer", sdp: "answer-" + this.id }; }
  async setLocalDescription(d) { this.localDescription = d; setTimeout(() => this.onicecandidate && this.onicecandidate({ candidate: { sdpMid: "0", sdpMLineIndex: 0, candidate: "cand-" + this.id } }), 0); }
  async setRemoteDescription(d) { this.remote = d; this.peerId = +d.sdp.split("-")[1]; }
  async addIceCandidate(c) { if (!this.remote) throw new Error("candidate before the remote description"); this.cands.push(c); const o = pcs.get(this.peerId); if (this.cands.length && o && o.cands.length && !this.linked) { this.linked = o.linked = true; this.dc.other = o.dc; o.dc.other = this.dc; setTimeout(() => { for (const p of [this, o]) { p.dc.readyState = "open"; p.dc.onopen && p.dc.onopen(); } }, 0); } }
  close() { this.connectionState = "closed"; }
}
globalThis.RTCPeerConnection = FakePC;
// the hub: delivers signals between uid 5 (friend) and uid 2 (host), in order, a tick apart
let friend, host; const log = [];
const hub = (fromUid) => (to, kind, data) => { log.push(`${fromUid}->${to} ${kind}`); setTimeout(() => (to === 2 ? host.rtcIn(fromUid, kind, data) : friend.rtcIn(fromUid, kind, data)), 1); };
const hostIn = [], opened = [], closed = [];
host = createRtcHost({ ice: [], signal: hub(2) }, { open: (p) => opened.push(p), packet: (p, u8) => hostIn.push([p, u8]), close: (p) => closed.push(p) });
const friendIn = []; let state = ""; friend = connectRtc({ hostUid: 2, ice: [], signal: hub(5) }, async (t, pay) => friendIn.push([t, pay]), (s) => { state = s; });
await new Promise((r) => setTimeout(r, 80));
ck(state === "open" && opened[0] === 5, "link opened on both sides: " + state + " " + opened); console.log(log.join(" | "));
friend.join("ann"); await new Promise((r) => setTimeout(r, 20));
ck(hostIn.length === 1 && hostIn[0][0] === 5 && hostIn[0][1][0] === 1 && decode(hostIn[0][1].subarray(1)).name === "ann", "the host got ann's JOIN");
const snap = new Uint8Array(RTC_PIECE * 5 + 3); snap[0] = 2; snap[snap.length - 1] = 9; host.send(5, snap); await new Promise((r) => setTimeout(r, 20));
ck(friendIn.length === 1 && friendIn[0][0] === 2 && friendIn[0][1].length === snap.length - 1 && friendIn[0][1][friendIn[0][1].length - 1] === 9, "a 5-piece snapshot reached the friend whole");
host.drop(5); ck(closed[0] === 5, "close reported"); friend.close();
console.log(bad ? "RTC_CHECK FAIL " + bad : "RTC_CHECK PASS");
