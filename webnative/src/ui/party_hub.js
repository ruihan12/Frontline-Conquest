// Port of net/party_net_model.gd (PartyNetModel, the title screen's hub connection) and net/quick_play.gd (QuickPlay):
// one WebSocket to the game server's party hub: hello / ping every 5 s, the party state (S_PARTY), the public match list
// (S_LOBBIES), the leader's go (S_GO), notices; reconnects after 20 s of silence; RETRY at most once per 5 s.
import { connect } from "../net.js";
import { decode } from "../variant.js";
import { C } from "../rep.js";
import { rtcAvailable } from "../rtc.js";

const S_PARTY = 13, S_GO = 14, S_NOTICE = 15, S_LOBBIES = 17, S_RTC = 21, MANUAL_RETRY_MS = 5000, SILENT_MS = 20000;

/** onGo(key, mode, ranked), onNotice(text), nameOf() -> the name to list under; onP2pGo(hostUid, ice, mode, key) when the leader hosts in their browser, onRtc(from, kind, data) for the link's signalling */
export function createHub(wsUrl, { onGo, onNotice, nameOf, onChange, onP2pGo, onRtc }) {
  const dev = localStorage.getItem("fcdev") || (localStorage.setItem("fcdev", Math.random().toString(36).slice(2, 12)), localStorage.getItem("fcdev"));
  let sock = null, ping = 0, heard = 0, manualAt = -1e9, waiting = false, closed = false, sentName = null;
  const m = {
    online: false, me: 0, state: { members: [], invites: [], leader: false, max: 8 }, players: [], code: "", hub_name: "", top_commander: {},
    lobbies: null, kind_rooms: {}, kinds: null, ranked_kinds: [], lobbies_at: 0, changed: null,
    hub_status: () => (m.online ? "connected" : sock || waiting ? "connecting" : "offline"),
    retry_wait: () => Math.max(0, (MANUAL_RETRY_MS - (performance.now() - manualAt)) / 1000),
    retry_now() { if (m.online || m.retry_wait() > 0) return false; manualAt = performance.now(); open(); return true; },
    in_party: () => m.online && (m.state.members || []).length >= 2,
    is_leader: () => !!m.state.leader,
    online_players() { return [...m.players].filter((p) => p.uid !== m.me).sort((a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase())); },
    send(d) { if (sock && m.online) sock.send(C.PARTY, d); },
    act(action, uid = 0) { if (!m.online) return "Can't reach the server."; if (action === "leave") m.send({ op: "leave" }); else m.send({ op: action, uid }); return ""; },
    join_code(c) { m.send({ op: "join_code", code: String(c).trim().toUpperCase() }); },
    request_go(ranked, mode = "ffa") { m.send({ op: "go", ranked, mode }); },
    /** HOST IN MY BROWSER (party_net_model.gd request_p2p): the hub tells every member to connect, this page included */
    request_p2p(mode = "ffa") { m.send({ op: "p2p", mode }); },
    can_host_p2p: () => rtcAvailable() && !(navigator.maxTouchPoints > 0 && matchMedia("(pointer:coarse)").matches) && m.in_party() && m.is_leader(),
    /** one signalling message to a party member through the hub (C_RTC) */
    signal(to, kind, data) { if (sock && m.online) sock.send(C.RTC, { to, k: kind, d: data }); },
    close() { closed = true; clearInterval(ping); if (sock) sock.close(); sock = null; m.online = false; },
  };
  function onPacket(type, pay) {
    let d; try { d = decode(pay); } catch { return; } if (!d || typeof d !== "object") return; heard = performance.now();
    if (type === S_PARTY && d.state) { m.me = d.me | 0; m.state = d.state; m.players = Array.isArray(d.players) ? d.players : []; m.code = String(d.code || ""); m.hub_name = String(d.name || ""); m.top_commander = d.top_commander || {}; m.online = true; waiting = false; m.changed && m.changed(); onChange && onChange(); }
    else if (type === S_GO) { if (d.p2p) { if (Number.isInteger(d.p2p) && d.p2p > 0 && onP2pGo) onP2pGo(d.p2p, Array.isArray(d.ice) ? d.ice.filter((e) => e && typeof e === "object") : [], String(d.mode || "ffa"), String(d.key || "")); else onNotice && onNotice("This browser cannot join a match a friend hosts."); return; } onGo && onGo(String(d.key || ""), String(d.mode || "ffa"), !!d.ranked); }
    else if (type === S_RTC) { if (Number.isInteger(d.from) && onRtc) onRtc(d.from, String(d.k || ""), d.d); }
    else if (type === S_NOTICE) onNotice && onNotice(String(d.text || ""));
    else if (type === S_LOBBIES) { m.lobbies = Array.isArray(d.lobbies) ? d.lobbies.slice(0, 8).filter((e) => e && typeof e === "object") : []; m.kinds = Array.isArray(d.kinds) ? d.kinds.filter((k) => ["ffa", "team", "world"].includes(k)) : null; m.kind_rooms = {}; if (d.rooms && typeof d.rooms === "object") for (const k of ["ffa", "world", "team"]) if (Number.isInteger(d.rooms[k]) && d.rooms[k] >= 1) m.kind_rooms[k] = d.rooms[k]; m.ranked_kinds = Array.isArray(d.ranked_kinds) ? d.ranked_kinds.filter((k) => ["ffa", "world", "team"].includes(k)) : []; m.lobbies_at = performance.now(); m.changed && m.changed(); }
  }
  function open() {
    if (closed) return; if (sock) { try { sock.close(); } catch {} } m.online = false; waiting = true; clearInterval(ping);
    const me = (sock = connect(wsUrl, onPacket, (st) => {
      if (sock !== me) return;
      if (st === "open") { heard = performance.now(); sentName = nameOf(); me.send(C.PARTY, { op: "hello", name: sentName, dev }); ping = setInterval(() => { if (sock !== me) return; me.send(C.PARTY, { op: "ping" }); const n = nameOf(); if (n !== sentName) { sentName = n; me.send(C.PARTY, { op: "rename", name: n }); } if (performance.now() - heard > SILENT_MS) open(); }, 5000); }
      else if (st === "closed" || st === "error") { m.online = false; sock = null; waiting = false; clearInterval(ping); if (!closed) setTimeout(() => { if (!sock && !closed) open(); }, 4000); }
    }));
  }
  open();
  return m;
}

/** QuickPlay (client/net/quick_play.gd): JOIN takes an open room of the kind at once, else waits in line for the next one;
 * a join the server refuses with "not now" puts the player back in line, any other refusal ends it. */
const LINE_REASONS = ["match_started", "match_full", "mode_unavailable", "party_too_big", "skill_range"];
const GOING_TIMEOUT_MS = 20000; // a seat that never turns into a match goes back to idle (upstream: 20 s with no teleport)
const kindOf = (lb) => { const m = lb.mode || "ffa"; if (lb.ranked) return m === "team" ? "ranked_team" : m === "world" ? "ranked_world" : "ranked"; return m === "team" || m === "world" ? m : "ffa"; };
export function createQuickPlay(hub, startJoin) {
  const q = { state: "idle", mode: "", since: 0, info: null, refusedAt: -1e9,
    join(kind) { q.mode = kind; q.since = performance.now(); q.state = "line"; q.tick(); },
    leave() { q.state = "idle"; q.mode = ""; q.info = null; },
    /** the server refused the join: back in line when it only means "not now" (true), else idle */
    refused(reason) {
      if (q.state !== "going") return false;
      q.refusedAt = performance.now();
      if (LINE_REASONS.includes(reason)) { q.state = "line"; q.info = null; q.since = performance.now(); return true; }
      q.leave(); return false;
    },
    tick() {
      const now = performance.now();
      if (q.state === "going") { if (now - q.since > GOING_TIMEOUT_MS) q.leave(); return; }
      if (q.state !== "line" || !Array.isArray(hub.lobbies) || now - q.refusedAt < 1500) return;
      const want = q.mode;
      const room = hub.lobbies.find((lb) => { if (!lb || lb.live || lb.joinable === false || (lb.max > 0 && lb.players >= lb.max)) return false; const k = kindOf(lb); return k === want || (want === "ffa" && k === "world" && !Object.keys(hub.kind_rooms || {}).length); });
      if (room) { q.state = "going"; q.since = now; q.info = { map: room.map, map_name: room.map_name }; startJoin(want); }
    },
  };
  return q;
}
