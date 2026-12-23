// Port of client/map/range_layer.gd (upstream RangeLayer.luau): range rings on the map, drawn on the overlay canvas.
// SAM cover and defense-post / artillery / airfield radius: own rings faint, fading out as the view pulls back; while
// aiming a nuke the hostile SAMs within NEAR_AIM x their range of the aim (red-tinted) and those covering it (hot:
// thicker, pulsing; aim_sams() counts them); a boat aim or "attack_aim": the target owner's posts; the hovered site;
// the build preview ring (and your rings of that kind at full strength); the warship's 130-tile ring on water.
// Modes "auto" (default), "nuke_aim", "attack_aim", "all", "none" as upstream.
import { samRange, defenseRangeMult, R } from "./ui/rules.js";

const WARSHIP_PATROL = 100, NEAR_AIM = 2, MAX_RINGS = 300, DIST_K = 0.0044, SAM_UPGRADE_TICKS = 45, FACTORY_RANGE = 110, WARSHIP_RANGE = 130;
const C_OWN_SAM = 0, C_OWN_DEF = 1, C_OWN_HI = 2, C_HOSTILE = 3, C_HOT = 4, C_FOCUS = 5, C_BUILD = 6, C_ALL = 7, C_PENDING = 8;
const RING_A = [0.62, 0.55, 0.92, 0.62, 1.0, 0.95, 1.0, 0.6, 0.7], WIDTH = [1.5, 1.5, 2.0, 2.0, 3.0, 2.2, 2.6, 1.5, 1.6];
const FILL_A = [0.045, 0.04, 0.075, 0.03, 0.055, 0.085, 0.2, 0.03, 0.0], PULSE = [false, false, false, false, true, false, true, false, false];
const OWN_SAM_FADE = [1.9, 2.5], OWN_DEF_FADE = [1.42, 1.72];
// the structure list's kinds (sim numbering): defense 3, SAM 4, factory 2, artillery 10, airfield 14
const K_DEF = 3, K_SAM = 4, K_FACTORY = 2, K_ART = 10, K_AIR = 14, RINGED = [K_SAM, K_DEF, K_ART, K_AIR];
const HOSTILE_TINT = [255, 51, 41], HOT_COLOR = [255, 67, 53], WHITE = [255, 255, 255];
const NUKE_INTERCEPT_P = [1, 1, 0, 1, 1, 1, 0, 0, 0, 1], NUKE_NAMES = ["atom", "hydrogen", "mirv", "warhead", "mega", "mrv", "shell", "airstrike", "slug", "emp"];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const samRangeAt = (lv, since) => { const r = samRange(lv); if (lv <= 1 || since >= SAM_UPGRADE_TICKS) return r; const r0 = samRange(lv - 1); return r0 + ((r - r0) * Math.max(since, 0)) / SAM_UPGRADE_TICKS; };
const defenseRange = (lv) => R.DEFENSE_RANGE * defenseRangeMult(lv), artilleryRange = (lv) => R.ARTILLERY_RANGE_FULL * defenseRangeMult(lv), airfieldRange = (lv) => R.AIRFIELD_RANGE_FULL * defenseRangeMult(lv);
/** ViewRules.range_d2: the sim's range metric (x shrinks with latitude, wraps east-west) */
export function rangeD2(c, t, w, h) { const cy = Math.floor(c / w), ty = Math.floor(t / w); let dx = Math.abs((c % w) - (t % w)); dx = Math.min(dx, w - dx); const xs = Math.max(Math.cos((0.5 - (ty + 0.5) / h) * Math.PI), 0.08), dy = cy - ty; return dx * xs * (dx * xs) + dy * dy; }

/** hooks: allies(a, b) -> bool, ownerAt(tile), isWater(tile), me() (the local owner, 1 online), k() -> k_lin */
export function createRanges(hooks) {
  let mode = "auto", sites = new Map(), lvl = new Map(), hot = new Set(), aimKind = "", aimTile = -1, aimDetail = "", aimLevel = 1, rangeOwner = 0, hoverOwner = 0, hoverFocus = -1, uiFocus = -1;
  let want = [], dirty = true, tick = 0, seen = null, W = 1, H = 1, unit = null, lastK = 1;
  const kl = () => Math.max((hooks.k && hooks.k()) || api.k || 1, 0.01);
  const hostile = (o) => o !== hooks.me() && !hooks.allies(o, hooks.me());
  const sid = (st) => st.tile; // (one structure per tile)
  function rangeOf(id, kind) {
    const l = lvl.get(id) || [1, 0, -1e5], k = kl();
    if (kind === K_ART) return artilleryRange(l[0]) / k; if (kind === K_AIR) return airfieldRange(l[0]) / k; if (kind !== K_SAM) return defenseRange(l[0]) / k;
    return samRangeAt(l[0], tick - l[2]) / k;
  }
  function reload(structs) {
    const live = new Set();
    for (const st of structs) {
      if (!RINGED.includes(st.k)) continue; const id = sid(st); live.add(id); sites.set(id, [st.k, st.o, st.tile]);
      const lv = st.level || 1, pend = (st.bt || 0) > 0, was = lvl.get(id);
      if (!was) lvl.set(id, [lv, pend, -1e5]); else if (was[0] !== lv || was[1] !== pend) lvl.set(id, [lv, pend, lv > was[0] ? tick : was[2]]);
    }
    for (const id of [...sites.keys()]) if (!live.has(id)) { sites.delete(id); lvl.delete(id); }
    dirty = true;
  }
  const buildKind = () => (aimKind === "build" ? { sam: K_SAM, defense: K_DEF, factory: K_FACTORY, artillery: K_ART, airfield: K_AIR }[aimDetail] ?? -1 : -1);
  function updateHot() {
    hot = new Set(); if (aimKind !== "nuke" || aimTile < 0) return;
    const nk = NUKE_NAMES.indexOf(aimDetail), mirv = nk === 2 || nk === 5; if (nk >= 0 && NUKE_INTERCEPT_P[mirv ? 3 : nk] <= 0) return;
    const tg = mirv ? hooks.ownerAt(aimTile) : 0, spread = (R.NUKE_OUTER_FULL[nk === 5 ? 5 : 2] || 0) / kl();
    for (const [id, s] of sites) {
      const l = lvl.get(id); if (s[0] !== K_SAM || !hostile(s[1]) || (l && l[1])) continue;
      const r = rangeOf(id, s[0]), d2 = rangeD2(s[2], aimTile, W, H);
      if (d2 <= r * r || (mirv && tg !== 0 && s[1] === tg && d2 <= (spread + r) * (spread + r))) hot.add(id);
    }
  }
  function rebuild() {
    want = []; const me = hooks.me(), auto = mode !== "none", aimingNuke = aimKind === "nuke" && aimTile >= 0, nukeAim = (aimingNuke && mode !== "none") || mode === "nuke_aim";
    let atk = 0; if (aimKind === "boat" && aimTile >= 0) atk = hooks.ownerAt(aimTile); else if (mode === "attack_aim") atk = rangeOwner || hoverOwner; if (atk === me) atk = 0;
    const bk = buildKind(), upgrading = bk >= 0 && aimTile >= 0 && aimLevel > 1, near2 = NEAR_AIM * NEAR_AIM;
    for (const [id, s] of sites) {
      if (want.length >= MAX_RINGS - 1) break; if (upgrading && s[2] === aimTile && s[0] === bk) continue;
      const l = lvl.get(id) || [1, false, -1e5], pending = l[1], r = rangeOf(id, s[0]), own = me !== 0 && s[1] === me, hos = !own && hostile(s[1]); let cls = -1;
      if (s[0] === K_SAM) { if (nukeAim && hos) { if (hot.has(id)) cls = C_HOT; else if (!aimingNuke || rangeD2(s[2], aimTile, W, H) <= near2 * r * r) cls = C_HOSTILE; } else if (own && bk === K_SAM) cls = C_OWN_HI; else if (own && auto) cls = C_OWN_SAM; }
      else if (s[0] === K_ART) { if (own && bk === K_ART) cls = C_OWN_HI; else if (own && auto) cls = C_OWN_DEF; }
      else if (s[0] === K_AIR) { if (own && (bk === K_AIR || (aimingNuke && aimDetail === "airstrike")) && !pending) cls = C_OWN_HI; }
      else { if (atk !== 0 && s[1] === atk) cls = C_HOSTILE; else if (own && bk === K_DEF) cls = C_OWN_HI; else if (own && auto) cls = C_OWN_DEF; }
      if ((cls < C_HOSTILE || cls === C_ALL) && ((auto && hoverFocus === id) || uiFocus === id)) cls = C_FOCUS;
      if (cls < 0 && mode === "all") cls = C_ALL; if (cls < 0) continue; if (pending) cls = C_PENDING;
      let col = hooks.color(s[1]);
      if (cls === C_OWN_SAM || cls === C_OWN_DEF || cls === C_OWN_HI) col = mix(col, WHITE, 0.4); else if (cls === C_HOSTILE) col = mix(col, HOSTILE_TINT, 0.62); else if (cls === C_HOT) col = HOT_COLOR;
      else if (cls === C_FOCUS) col = hos ? mix(col, HOSTILE_TINT, 0.55) : mix(col, WHITE, 0.3); else col = hos ? mix(col, HOSTILE_TINT, 0.35) : mix(col, WHITE, 0.3);
      want.push([s[2], r, cls, col, id]);
    }
    const k = kl();
    if (bk >= 0 && aimTile >= 0) want.push([aimTile, (bk === K_SAM ? samRange(aimLevel) : bk === K_FACTORY ? FACTORY_RANGE : bk === K_ART ? artilleryRange(aimLevel) : bk === K_AIR ? airfieldRange(aimLevel) : defenseRange(aimLevel)) / k, C_BUILD, WHITE, -1]);
    else if (aimTile >= 0 && aimDetail === "warship" && hooks.isWater(aimTile)) want.push([aimTile, WARSHIP_RANGE / k, C_BUILD, WHITE, -1]); // (no ring on land)
  }
  const api = {
    set_mode(m) { if (m !== mode) { mode = m; dirty = true; } },
    /** kind: "", "build", "nuke", "boat" or "warship"; detail: the build / nuke kind's name */
    set_aim(kind, tile, detail = "", level = 1) { const lv = Math.max(level, 1); if (kind !== aimKind || tile !== aimTile || detail !== aimDetail || lv !== aimLevel) { aimKind = kind; aimTile = tile; aimDetail = detail; aimLevel = lv; dirty = true; updateHot(); } return hot.size; },
    aim_sams: () => hot.size,
    set_range_owner(id) { if (id !== rangeOwner) { rangeOwner = id; dirty = true; } },
    set_hover_owner(id) { if (id !== hoverOwner) { hoverOwner = id; if (mode === "attack_aim" && !rangeOwner) dirty = true; } },
    /** _sites_near: the structure site nearest `tile` within pxTiles (at least 1.5) tiles, or -1 */
    sites_near(tile, pxTiles) {
      let f = -1; if (tile >= 0) { const tx = tile % W, ty = Math.floor(tile / W), rr = Math.max(pxTiles, 1.5); let best = rr * rr; for (const [id, s] of sites) { const dx = (s[2] % W) - tx, dy = Math.floor(s[2] / W) - ty, d = dx * dx + dy * dy; if (d <= best) { best = d; f = id; } } }
      return f;
    },
    set_hover_tile(tile, pxTiles) { const f = api.sites_near(tile, pxTiles); if (f !== hoverFocus) { hoverFocus = f; dirty = true; } },
    /** range_layer.gd set_focus_tile: the UI's focus (a structure tile the card or the aim names) lights its ring in any mode */
    set_focus_tile(tile, pxTiles) { const f = api.sites_near(tile, pxTiles); if (f !== uiFocus) { uiFocus = f; dirty = true; } },
    /** range_layer.gd set_unit_rings: the patrol ring (own ship; around its patrol point, patrol_r tiles, C_OWN_HI, 0.4 white) and the targeting ring (around the ship, target_r, C_FOCUS, 0.3 white); radii in full-size tiles */
    set_unit_rings(pu, pv, patrolR, au, av, targetR, col) { unit = { pu, pv, patrolR, au, av, targetR, patrolCol: mix(col, WHITE, 0.4), targetCol: mix(col, WHITE, 0.3) }; },
    warshipRanges: () => ({ patrol: WARSHIP_PATROL / kl(), target: WARSHIP_RANGE / kl() }),
    clear_unit_rings() { unit = null; },
    /** v: the territory view; structs: the S_LISTS structures; now: ms */
    draw(ctx, v, cw, ch, structs, mapW, mapH, curTick, now) {
      const kNow = kl(); if (kNow !== lastK) { lastK = kNow; dirty = true; }
      W = mapW; H = mapH; tick = curTick; if (structs !== seen) { seen = structs; reload(structs); }
      if (dirty) { dirty = false; updateHot(); rebuild(); }
      const ppt = v.zoom, dpr = v.dpr || 1, camD = 1 + (DIST_K * ch) / Math.max(ppt, 1e-3), kSam = 1 - smooth01(OWN_SAM_FADE[0], OWN_SAM_FADE[1], camD), kDef = 1 - smooth01(OWN_DEF_FADE[0], OWN_DEF_FADE[1], camD);
      const t = now / 1000, ring = (u, vv, radius, cls, col, k) => {
        const x = (u - v.cx) * ppt + cw / 2, y = (vv - v.cy) * ppt + ch / 2, d = radius * 2 * ppt, m = d / 2;
        if (d < 4 * dpr || k <= 0.01 || x < -m || y < -m || x > cw + m || y > ch + m) return;
        const pulse = PULSE[cls] ? 0.5 + 0.5 * Math.sin(t * 5) : 0, fa = FILL_A[cls] * k * (1 + 0.3 * pulse), rgb = col.map((c) => c | 0).join(",");
        ctx.beginPath(); ctx.arc(x, y, m, 0, 6.2832);
        if (fa > 0.001) { ctx.fillStyle = `rgba(${rgb},${fa})`; ctx.fill(); }
        ctx.lineWidth = WIDTH[cls] * (1 + 0.25 * pulse) * dpr; ctx.strokeStyle = `rgba(${rgb},${RING_A[cls] * k})`; ctx.stroke();
      };
      ctx.save();
      for (const wt of want) {
        const k = wt[2] === C_OWN_SAM ? kSam : wt[2] === C_OWN_DEF ? kDef : 1; let r = wt[1];
        if (wt[4] >= 0 && sites.has(wt[4]) && sites.get(wt[4])[0] === K_SAM) r = rangeOf(wt[4], K_SAM); // a SAM's range grows for a while after an upgrade
        ring((wt[0] % W) + 0.5, Math.floor(wt[0] / W) + 0.5, r, wt[2], wt[3], k);
      }
      if (unit) { if (unit.patrolR > 0) ring(unit.pu, unit.pv, unit.patrolR, C_OWN_HI, unit.patrolCol, 1); ring(unit.au, unit.av, unit.targetR, C_FOCUS, unit.targetCol, 1); }
      ctx.restore();
    },
  };
  return api;
}
