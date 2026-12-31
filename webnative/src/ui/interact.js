// Port of client/ui/ui_interact.gd (UIInteract.luau) + float_text.gd: what the map's clicks, taps, holds and keys do:
// the hover card, the primary order for a tile (spawn, expand, attack, boat), the target card (touch: select first), the
// placement of builds and bombs (desktop: click, nukes lock then fire; touch: a ghost with confirm buttons), warship
// steering, the action ring and its orders, donations, retreats and the floating confirmations.
import { T, css, lerp, h, label, icon } from "./theme.js";
import { fmtTroops, fmtCost } from "./theme.js";
import { ACTIONS, TITLES, SHORT, isNuke, isStrike } from "./rules.js";
import { PHASE_SPAWN, PHASE_PLAYING, KIND_HUMAN, STRUCT_TITLES, S_OF } from "./ctx.js";

const CROWD_FULL_TILES = 88, DUP_MS = 180, PICK_TOUCH_PX = 22, PICK_MOUSE_PX = 6, UNIT_PICK_TOUCH = 26, UNIT_PICK_MOUSE = 12;
const REPEAT_DELAY = 0.35, REPEAT_RATE = 0.07;
const HOTKEY_INDEX = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Digit6: 5, Digit7: 6, Digit8: 7, Digit9: 8, Digit0: 9 };

/** FloatText: a pill that rises and fades over the map, kept inside `bounds` */
export function floatText(parent, pos, text, iconName, col, bounds) {
  if (!parent || !text) return;
  const pill = h("div.row", { style: `position:absolute;left:0;top:0;gap:7px;padding:5px 12px;border-radius:999px;background:rgba(8,11,26,.92);border:1px solid ${css(col, 0.55)};pointer-events:none;white-space:nowrap;opacity:0;z-index:20` });
  if (iconName) pill.append(icon(iconName, 14, col));
  pill.append(label(text, 13, 700, lerp(col, [1, 1, 1, 1], 0.35)));
  parent.append(pill);
  const w = pill.offsetWidth || text.length * 7 + 40, hh = pill.offsetHeight || 26, x0 = pos[0] - w / 2, y0 = pos[1] - hh - 22, t0 = performance.now();
  const step = () => {
    const t = (performance.now() - t0) / 1000; if (t > 1.5) { pill.remove(); return; }
    const b = bounds ? bounds() : { x: 0, y: 0, w: 1600, h: 900 }, rise = 26 * (1 - Math.pow(1 - Math.min(1, t / 1.5), 3));
    const x = Math.min(Math.max(x0, b.x + 8), Math.max(b.x + 8, b.x + b.w - w - 8)), y = Math.min(Math.max(y0 - rise, b.y + 8), Math.max(b.y + 8, b.y + b.h - hh - 8));
    const k = Math.min(1, t / 0.25), sc = 0.85 + 0.15 * (1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2));
    pill.style.transform = `translate(${x}px,${y}px) scale(${sc})`; pill.style.opacity = t < 0.12 ? t / 0.12 : t > 1.05 ? Math.max(0, 1 - (t - 1.05) / 0.45) : 1;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function createInteract(ctx, parts, hooks) {
  const s = ctx.state, rules = ctx.rules;
  const ix = { aim_kind: "", hover_tile: -1, enabled: false, last_pick: -1, selected_unit: 0, unit_dest: -1 };
  let lastClickTile = -1, lastClickAt = -1e9, lastCtxAt = -1e9, confirmTile = -1, confirmAt = 0, tipWait = 0, tipDirty = false, tipAcc = 0;
  let ghostTile = -1, ghostRaw = -1, ghostHit = -1, ghostAnchor = null;
  const held = new Map();
  const { tooltip, radial, bar, targetCard, placeConfirm, floatLayer } = parts;
  const now = () => performance.now();
  const W = () => s.W;
  const tileDist = (a, b) => Math.hypot((a % W()) - (b % W()), Math.floor(a / W()) - Math.floor(b / W()));
  const fl = (text, ic, col, pos) => floatText(floatLayer, pos || ctx.mouse_pos(), text, ic, col, ix.float_bounds);
  ix.float = fl;
  ix.float_bounds = () => { const a = ctx.clear_rect(), bottom = bar && bar.visible ? bar.top_edge() : a.y + a.h; return { x: a.x, y: a.y, w: a.w, h: Math.min(a.y + a.h, bottom) - a.y }; };
  const world = (name, ...a) => hooks.world && hooks.world(name, ...a);
  const tileAt = (pos) => (hooks.tileAt ? hooks.tileAt(pos) : -1);

  // ---- hover card
  function crowding(tile) {
    const w = W(), r2 = CROWD_FULL_TILES * CROWD_FULL_TILES, hx = tile % w, hy = Math.floor(tile / w); let n = 0;
    for (const o of s.owners()) { if (!o.alive || o.id === ctx.me()) continue; const t = hooks.labelTile ? hooks.labelTile(o.id) : -1; if (t < 0) continue; const dx = (t % w) - hx, dy = Math.floor(t / w) - hy; if (dx * dx + dy * dy <= r2) n++; }
    return n;
  }
  ix.hover_spec = (tile, pinned = false) => {
    if (tile < 0 || !s.map) return null;
    if (ix.aim_kind && !pinned) return aimSpec(tile);
    const own = s.tile_owner(tile), terrain = ctx.terrain_title(tile); let spec = {};
    if (own) {
      const o = s.get_owner(own); if (!o) return null; const rel = ctx.relation(own);
      spec = { title: o.name, swatch: o.color, badge: rel, badge_color: ctx.relation_color(rel), sub: `${ctx.kind_title(o.kind)}  ·  ${terrain}` };
      const rows = [["Troops", fmtTroops(o.troops), T.TEXT], ["Land", (100 * s.land_share(own)).toFixed(1) + "%", T.TEXT]];
      if (own === ctx.me() || pinned) rows.push(["Gold", Math.floor(o.gold).toLocaleString("en-US"), T.GOLD]);
      const st = rules.structure_at(tile, 1);
      if (st && st.o === own) {
        const lv = (st.level || 1) > 1 ? ` · Lv ${st.level}` : "", cap = s.capital_of(own), isCap = !!cap && cap.tile === st.tile;
        rows.push(["Structure", (isCap ? "Capital" : STRUCT_TITLES[S_OF[st.k]] || "Structure") + lv, T.TEXT]);
        if (isCap) rows.push(["Nuke shield", cap.shield ? "Ready" : "Spent", cap.shield ? T.GOLD : T.TEXT_2]);
        if ((st.bt || 0) > 0) rows.push(["Building…", `${Math.ceil(st.bt)}s`, T.ORANGE]);
      }
      if (s.is_traitor(own)) rows.push(["Traitor", `${Math.ceil(s.traitor_left(own))}s left`, T.RED]);
      const ai = own !== ctx.me() ? s.alliance_info(ctx.me(), own) : null;
      if (ai && ai.until >= 0) { const secs = Math.ceil(Math.max(0, ai.until - s.tick) / 10); rows.push(["Alliance ends", `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`, secs <= 30 ? T.RED : secs <= 60 ? T.AMBER : T.GREEN]); if (ai.me_asked || ai.other_asked) rows.push(["Renewal", ai.me_asked ? "asked, waiting for them" : "they asked", T.VIOLET]); }
      spec.rows = rows;
    } else if (s.map.is_land(tile)) {
      const fall = s.has_fallout(tile); spec = { title: fall ? "Fallout zone" : "Unclaimed  ·  " + terrain, title_color: fall ? T.ORANGE : T.TEXT_2 };
      const st2 = rules.structure_at(tile, 0); if (st2 && S_OF[st2.k] != null) spec.sub = STRUCT_TITLES[S_OF[st2.k]];
    } else { if (!pinned) return null; spec = { title: terrain, title_color: T.TEXT_2 }; }
    if (pinned) return spec;
    const act = rules.primary(tile), verb = ctx.touch ? "Tap" : "Click", ty = act.type;
    if (ty === "spawn") {
      Object.assign(spec, { hint: verb + (ctx.capitals_on() ? " to start here with a free capital City" : " to start here"), hint_color: T.AMBER, hint_icon: "target" });
      const crowd = crowding(tile), rows2 = spec.rows || [];
      rows2.push(crowd >= 6 ? ["Neighbours", `${crowd} nearby · crowded, tough start`, T.ORANGE] : crowd >= 3 ? ["Neighbours", `${crowd} nearby · contested`, T.AMBER] : ["Neighbours", `${crowd} nearby · open land, safer start`, T.GREEN]); spec.rows = rows2;
    } else if ((ty === "expand" || ty === "attack") && act.ok) Object.assign(spec, { hint: `${verb}: ${ty === "expand" ? "expand" : "attack"} with ${fmtTroops(act.troops)}`, hint_color: ty === "expand" ? T.GREEN : T.AMBER, hint_icon: "attack" });
    else if (ty === "boat") Object.assign(spec, act.ok ? { hint: `${verb}: boat invasion with ${fmtTroops(act.troops)}`, hint_color: T.CYAN, hint_icon: "boat" } : { hint: String(act.reason || ""), hint_color: T.TEXT_3, hint_icon: "boat" });
    else if (ty === "none" && act.reason) Object.assign(spec, { hint: String(act.reason), hint_color: T.TEXT_3, hint_icon: "info" });
    if (s.phase === PHASE_PLAYING && ctx.alive_player()) spec.footer = "Right-click for more actions";
    return spec;
  };
  function aimSpec(tile) {
    const k = ix.aim_kind, nuke = isNuke(k), title = TITLES[k] || k, spec = { title: (nuke ? "Launch " : "Build ") + title, title_color: nuke ? T.RED : T.TEXT };
    const av = rules.availability(k), pl = rules.placement(k, tile), upgrade = pl.ok && pl.upgrade && !nuke;
    if (upgrade) spec.title = `Upgrade ${title} -> Lv ${pl.level || 2}`;
    const rows = [["Cost", fmtCost(av.cost) + " gold", T.GOLD]];
    if (nuke && ["atom", "hydrogen", "mirv", "mega", "mrv"].includes(k) && ctx.icbm) rows.push(["ICBM", "+10% cost, 20% evade", T.AMBER], ["", "+20% speed, -20% cooldown", T.AMBER]);
    if (nuke) {
      rows.push(["Blast radius", rules.blast_text(k), T.TEXT]);
      if (tile >= 0 && s.tile_owner(tile)) rows.push(["Target", s.owner_name(s.tile_owner(tile)), T.TEXT]);
      const nSam = hooks.aimSams ? hooks.aimSams(tile, k) : 0; if (nSam > 0 && k !== "mirv" && !isStrike(k)) rows.push(["SAM cover", `${nSam} SAM${nSam === 1 ? "" : "s"} cover this target`, T.RED]);
    }
    spec.rows = rows; const verb = ctx.touch ? "Tap" : "Click";
    if (!pl.ok) Object.assign(spec, { hint: String(pl.reason || ""), hint_color: T.RED, hint_icon: "info" });
    else { Object.assign(spec, { hint: nuke ? verb + " to target" : upgrade ? verb + " to upgrade" : verb + " to build here", hint_color: T.GREEN, hint_icon: "target" }); if (pl.warn) spec.body = String(pl.warn); }
    spec.footer = ctx.touch ? "Long-press to cancel" : "Right-click or Esc to cancel";
    return spec;
  }
  function updateTooltip() {
    if (tooltip.is_shown() && (tooltipPlace() === 2 || tooltipPlace() === 1)) return;
    if (ctx.touch || radial.is_open || !ix.enabled) { if (tooltipPlace() === 0) tooltip.hide(); return; }
    const spec = ix.hover_spec(ix.hover_tile); if (!spec) tooltip.hide(); else tooltip.show_follow(spec);
  }
  let tipPlace = 0; const tooltipPlace = () => tipPlace;
  const _sf = tooltip.show_follow, _sa = tooltip.show_anchor, _sp = tooltip.show_pinned;
  tooltip.show_follow = (sp) => { tipPlace = 0; _sf(sp); }; tooltip.show_anchor = (sp, a) => { tipPlace = 1; _sa(sp, a); }; tooltip.show_pinned = (sp, r) => { tipPlace = 2; _sp(sp, r); };
  ix.on_hover = (tile) => {
    ix.hover_tile = tile;
    if (!ix.enabled) { world("hoverOwner", 0); if (tipPlace === 0) tooltip.hide(); return; }
    world("hoverOwner", tile >= 0 ? s.tile_owner(tile) : 0);
    tipDirty = true; if (tipWait <= 0) { tipWait = 0.06; tipDirty = false; updateTooltip(); }
    if (ix.aim_kind) showAim(tile, rules.placement(aimFor(tile), tile));
  };

  // ---- clicks
  ix.on_click = (tile, pos) => {
    if (!ix.enabled) return;
    const t0 = now(); if (tile === lastClickTile && t0 - lastClickAt < DUP_MS) return; lastClickTile = tile; lastClickAt = t0;
    if (radial.is_open) { radial.close(); return; }
    pos = pos || tapPos(tile);
    if (!ix.aim_kind) {
      const onLand = tile >= 0 && s.map.is_land(tile), mine = selOwn(), steering = ix.selected_unit && mine && !onLand; // (ui_interact.gd: any warship can be picked; only your own steers)
      const uid = unitAt(pos, onLand || steering ? 12 : -1);
      if (uid && !(steering && uid === ix.selected_unit)) { selectUnit(uid); return; }
      if (ix.selected_unit) { if (mine && tile >= 0 && s.map.is_water(tile)) moveSelected(tile, pos); else deselectUnit(); return; }
    }
    tile = pick(tile, pos); ix.last_pick = tile;
    if (ix.aim_kind) { place(tile, pos); return; }
    const act = rules.primary(tile), kind = act.type, selectable = (kind === "attack" || kind === "boat") && act.ok, allyOwn = ctx.touch ? allyAt(tile) : 0;
    if (targetCard.is_open) {
      if (selectable && targetCard.matches(tile, kind)) { fireSelected(pos); return; }
      const sameAlly = allyOwn && targetCard.kind === "ally" && targetCard.owner_id === allyOwn;
      targetCard.hide_card();
      if (allyOwn && !sameAlly) select(tile, "ally", act); else if (selectable && confirmOrders()) select(tile, kind, act);
      return;
    }
    if (allyOwn) { tooltip.hide(); select(tile, "ally", act); return; }
    if (tipPlace === 2 && tooltip.is_shown()) { tooltip.hide(); if (ctx.touch) return; }
    if (selectable && confirmOrders()) { select(tile, kind, act); return; }
    if (kind === "inspect") { const own = s.tile_owner(tile); world("selectedOwner", own); if (ctx.touch && own) ix.show_inspect(tile); return; }
    if (kind === "none" || !act.ok) { if (act.reason) { ctx.sfx("deny", -4); fl(String(act.reason), "info", T.TEXT_2, pos); } if (act.floor) ctx.emit("floor_held"); return; }
    const intent = rules.primary_intent(tile, act); if (!intent) return;
    ctx.send(intent); ctx.emit("order", kind);
    if (kind === "spawn") ctx.sfx("spawn");
    else if (kind === "expand") fl(rules.confirm_text(act), "attack", T.GREEN, pos);
    else if (kind === "attack") fl(rules.confirm_text(act), "attack", T.AMBER, pos);
    else if (kind === "boat") fl(rules.confirm_text(act), "boat", T.CYAN, pos);
  };
  const confirmOrders = () => (ctx.touch ? ctx.setting("confirm_orders", true) : ctx.setting("confirm_orders_desktop", false));
  function select(tile, kind, act) { targetCard.show_target(tile, kind, act); const own = s.tile_owner(tile); world("selectedOwner", own);
    if (own !== 0 && kind !== "ally") { world("rangeOwner", own); world("rangeMode", "attack_aim"); } world("rangeFocus", tile); ctx.emit("select"); } // (ui_interact.gd _select: that owner's defences and the tile's ring)
  function fireSelected(pos) {
    const t = targetCard.tile, k = targetCard.kind; targetCard.hide_card(); world("selectedOwner", 0);
    const act = Object.assign({}, rules.primary(t));
    if (act.type === "none" || !act.ok) { ctx.sfx("deny", -4); fl(act.reason ? String(act.reason) : "Target out of reach", "info", T.TEXT_2, pos); if (act.floor) ctx.emit("floor_held"); return; }
    if (act.type !== k && !(k === "attack" && act.type === "expand")) act.type = k;
    const intent = rules.primary_intent(t, act); if (!intent) return; ctx.send(intent); ctx.emit("order", k);
    fl(rules.confirm_text(act), k === "attack" ? "attack" : "boat", k === "attack" ? T.AMBER : T.CYAN, pos);
  }
  ix.fire_from_card = () => { if (!targetCard.is_open) return; const p = ctx.tile_screen_pos(targetCard.tile); fireSelected(p[0] >= 0 ? p : ctx.mouse_pos()); };
  function allyAt(tile) { if (tile < 0 || s.phase !== PHASE_PLAYING || !ctx.alive_player()) return 0; const own = s.tile_owner(tile); return own && own !== ctx.me() && s.are_allies(ctx.me(), own) ? own : 0; }
  ix.betray_from_card = (attack) => {
    if (!targetCard.is_open || !targetCard.owner_id) return; const own = targetCard.owner_id, t = targetCard.tile, p = ctx.tile_screen_pos(t);
    targetCard.hide_card(); world("selectedOwner", 0); ctx.send({ type: "ally_break", target: own }); ctx.sfx("deny", -2); const at = p[0] >= 0 ? p : ctx.mouse_pos();
    if (attack && ctx.troops_for_ratio() >= 1) {
      let land = s.borders_owner(ctx.me(), own), landing = rules.boat_landing(t);
      if (land && landing >= 0 && s.region_touches_me(t) === 0) land = false; if (land) landing = -1;
      ctx.send({ type: land ? "attack" : "boat", tile: landing >= 0 ? landing : t, ratio: ctx.ratio });
      fl(`You betrayed ${s.owner_name(own)} · attacking with ${fmtTroops(ctx.troops_for_ratio())}`, "betray", T.RED, at);
    } else fl("You broke your alliance with " + s.owner_name(own), "betray", T.RED, at);
  };
  ix.donate_from_card = () => { if (!targetCard.is_open || !targetCard.owner_id) return; const p = ctx.tile_screen_pos(targetCard.tile); if (ix.donate_to(targetCard.owner_id, p[0] >= 0 ? p : ctx.mouse_pos())) { targetCard.hide_card(); world("selectedOwner", 0); } };
  ix.ally_from_card = () => { if (!targetCard.is_open || !targetCard.owner_id) return; const own = targetCard.owner_id; targetCard.hide_card(); world("selectedOwner", 0); ctx.send({ type: "ally_request", target: own }); fl("Alliance proposed to " + s.owner_name(own), "alliance", T.VIOLET, ctx.mouse_pos()); };
  ix.primary_at_hover = () => { if (ix.hover_tile >= 0) { lastClickTile = -1; ix.on_click(ix.hover_tile); } };

  // ---- choosing what to place, and keys
  ix.select_action = (kind) => {
    if (!ix.enabled || !ctx.alive_player()) return;
    const b = bar.button(kind), av = rules.availability(kind);
    if (av.arsenal != null) { ctx.sfx("locked"); hooks.openArsenal && hooks.openArsenal(av.arsenal, "locked"); return; }
    if (!av.ok) { if (b) b.deny(); ctx.sfx("deny"); fl(String(av.reason), "info", T.RED, anchorPos(b)); return; }
    if (kind === "reinforce") { ix.cancel_aim(false); ctx.send({ type: "reinforce" }); ctx.sfx("spawn"); ctx.sfx("confirm"); return; } // CUSTOM: game/economy.gd _net_try_build plays "spawn" for the order too
    if (ix.aim_kind === kind) { ix.cancel_aim(); return; }
    ix.aim_kind = kind; confirmTile = -1; clearGhost();
    targetCard.hide_card(); bar.set_placing(kind); ctx.hide_hint(); ctx.sfx("click");
    world("rangeMode", isNuke(kind) ? "nuke_aim" : "auto"); ix.on_hover(ix.hover_tile);
  };
  function anchorPos(b) { if (b && b.el && b.el.offsetParent) { const r = ctx.rect_of(b.el); return [r.x + r.w / 2, r.y - 6]; } return ctx.mouse_pos(); }
  ix.on_key = (e, echo = false) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (hooks.pauseOpen && hooks.pauseOpen())) return false;
    const code = e.code; if (echo && code !== "KeyQ" && code !== "KeyE") return false;
    const scr = hooks.screen ? hooks.screen() : "play"; const ars = bar.arsenal_kind_for_key(e.key || "");
    if (ars && scr === "play" && ix.enabled) { ix.select_action(ars); return true; }
    switch (code) {
      case "KeyX": return ix.escape();
      case "KeyH": hooks.toggleHelp && hooks.toggleHelp(); return true;
      case "KeyT": if (scr === "play" || scr === "spawn") { hooks.toggleQuickChat && hooks.toggleQuickChat(); return true; } return false;
      case "KeyI": if (scr === "play") { ctx.set_icbm(!ctx.icbm); fl(ctx.icbm ? "ICBM mode on" : "ICBM mode off", "target", T.AMBER, anchorPos(bar.icbm)); return true; } return false;
      case "KeyR": if (scr === "play" && ix.enabled) { ix.select_action("reinforce"); return true; } return false;
      case "Tab": if (scr === "title") return false; hooks.toggleLeaderboard && hooks.toggleLeaderboard(); return true;
      case "Space": if (scr === "play" || scr === "spawn") { ix.primary_at_hover(); return true; } return false;
      case "Backspace": return scr === "play" && ix.enabled && ix.retreat_latest();
      case "KeyQ": case "KeyE": if (scr === "play" && ix.enabled) { ctx.step_ratio(code === "KeyE" ? 1 : -1); if (!echo) held.set(code, { t: 0, next: REPEAT_DELAY }); return true; } return false;
    }
    if (code in HOTKEY_INDEX && scr === "play" && ix.enabled) { ix.select_action(ACTIONS[HOTKEY_INDEX[code]]); return true; }
    return false;
  };
  ix.key_up = (e) => held.delete(e.code);
  ix.escape = () => {
    if (radial.is_open) { radial.close(); return true; }
    if (ix.selected_unit) { deselectUnit(); return true; }
    if (targetCard.is_open) { targetCard.hide_card(true); return true; }
    if (ix.aim_kind) { ix.cancel_aim(); return true; }
    if (hooks.closeOverlays && hooks.closeOverlays()) return true;
    if (tooltip.is_shown() && tipPlace === 2) { tooltip.hide(); return true; }
    return false;
  };

  // ---- placement
  ix.cancel_aim = (sound = true) => {
    if (!ix.aim_kind) return; const wasMirv = ix.aim_kind === "mirv"; ix.aim_kind = ""; confirmTile = -1; clearGhost(); bar.set_placing("");
    world("aim", null); world("rangeMode", "auto"); if (wasMirv) world("selectedOwner", 0); if (sound) ctx.sfx("close", -6); ix.on_hover(ix.hover_tile);
  };
  function aimFor(tile) { if ((ix.aim_kind === "airfield" || ix.aim_kind === "railgun") && tile >= 0 && s.tile_owner(tile) !== ctx.me()) return ix.aim_kind === "airfield" ? "airstrike" : "slug"; return ix.aim_kind; }
  const confirmRadius = () => Math.max(6, 14 / Math.max(0.01, hooks.pxPerTile ? hooks.pxPerTile() : 1));
  function place(tile, pos) {
    const kind = aimFor(tile), av = rules.availability(kind);
    if (!av.ok) { ctx.sfx("deny"); fl(String(av.reason), "info", T.RED, pos); ix.cancel_aim(false); return; }
    if (ctx.touch) { moveGhost(tile, pos); return; }
    const pl = rules.placement(kind, tile);
    if (!pl.ok) { ctx.sfx("deny", -4); fl(String(pl.reason), "info", T.RED, pos); return; }
    if (pl.tile != null) tile = pl.tile;
    if (isNuke(kind)) {
      let confirmed = confirmTile >= 0 && now() - confirmAt < 6000 && tileDist(confirmTile, tile) <= confirmRadius();
      if (isStrike(kind)) { confirmed = true; confirmTile = tile; }
      if (!confirmed) {
        confirmTile = tile; confirmAt = now(); ctx.sfx("click"); ix.on_hover(tile); showAim(tile, pl, true);
        const nSam = hooks.aimSams ? hooks.aimSams(tile, kind) : 0, verb = ctx.touch ? "Tap" : "Click";
        if (nSam > 0 && kind !== "mirv") fl(`Target inside ${nSam} enemy SAM${nSam === 1 ? "" : "s"}: the ${TITLES[kind]} may be shot down. ${verb} again to launch`, "sam", T.RED, pos);
        else fl(`Target locked. ${verb} again to launch the ${TITLES[kind]}`, "target", T.RED, pos);
        return;
      }
      sendNuke(kind, confirmTile, 1); fl(TITLES[kind] + " launched", kind, T.RED, pos); ix.cancel_aim(false); return;
    }
    sendBuild(kind, tile, pl, pos); if (!(hooks.shiftDown && hooks.shiftDown())) ix.cancel_aim(false);
  }
  function sendNuke(kind, tile, amount) { ctx.send({ type: "nuke", kind, tile, amount, icbm: !!ctx.icbm }); ctx.emit("order", "nuke"); }
  function sendBuild(kind, tile, pl, pos) {
    const av = rules.availability(kind); ctx.send({ type: "build", kind, tile, amount: 1 }); ctx.emit("order", "build:" + kind);
    ctx.sfx(kind === "warship" ? "build_warship" : "build"); // CUSTOM: the host never sends "build" / "build_warship" (net/mp_host.gd SOUND_SKIP: the viewer plays them on its own order, game/economy.gd _net_try_build); this client played nothing when you built
    // the host's list brings the new level a round trip later: until then the level counts as already raised (so a second click reads Lv 3, not Lv 2 again); put back after 2 s if the host did not take it
    const up = pl.upgrade ? rules.structure_at(pl.tile != null ? pl.tile : tile, 1) : null;
    if (up && av.ok !== false) { const was = up.level || 1, now = was + 1; up.level = now; setTimeout(() => { if (up.level === now) up.level = was; }, 2000); }
    fl(pl.upgrade ? `${TITLES[kind]} upgraded to Lv ${pl.level || 2}  ·  ${fmtCost(av.cost)} gold` : `${TITLES[kind]}  ·  ${fmtCost(av.cost)} gold`, kind, T.GOLD, pos);
  }
  function showAim(t, pl, locked = false) {
    const k = ix.aim_kind; if (!k) return; const nuke = isNuke(k), ok = locked || !!pl.ok, at = ok && pl.tile != null ? pl.tile : t;
    let radius = nuke ? rules.nuke_radius(aimFor(t)) : 0; if (k === "mirv") { radius = 0; world("selectedOwner", ok ? s.tile_owner(at) : 0); }
    world("aim", { mode: nuke ? "nuke" : "build", tile: at, radius, ok, kind: k, level: pl.level || 1, locked });
  }
  function moveGhost(tile, pos, quiet = false) {
    const kind = aimFor(tile), pl = rules.placement(kind, tile); ghostAnchor = pos; ghostRaw = tile; ghostHit = tileAt(pos);
    const ok = !!pl.ok, to = ok && pl.tile != null ? pl.tile : tile, changed = to !== ghostTile; ghostTile = to;
    showAim(ghostTile, pl); placeConfirm.show_for(ghostTile, ghostCaption(kind, pl), isNuke(kind), ok);
    if (!quiet || changed) ctx.sfx(ok ? "click" : "deny", -8);
  }
  function ghostCaption(kind, pl) {
    if (!pl.ok) return pl.reason ? String(pl.reason) : "Can't place here";
    const cost = fmtCost(rules.availability(kind).cost);
    if (pl.upgrade) return `Upgrade ${SHORT[kind]} -> Lv ${pl.level || 2} · ${cost}`;
    if (kind === "warship") return "Warship patrols here · " + cost;
    if (isNuke(kind)) { const n = hooks.aimSams ? hooks.aimSams(ghostTile, kind) : 0; if (n > 0 && kind !== "mirv") return `${n} SAM${n === 1 ? "" : "s"} cover this target`; return `Launch ${SHORT[kind]} · ${cost}`; }
    return `${TITLES[kind]} · ${cost}`;
  }
  ix.confirm_ghost = () => {
    if (!ix.aim_kind || ghostTile < 0) return; const kind = aimFor(ghostTile), p = ctx.tile_screen_pos(ghostTile), at = p[0] >= 0 ? p : ctx.mouse_pos(), av = rules.availability(kind);
    if (!av.ok) { ctx.sfx("deny"); fl(String(av.reason), "info", T.RED, at); return; }
    const pl = rules.placement(kind, isNuke(kind) ? ghostTile : ghostRaw);
    if (!pl.ok) { ctx.sfx("deny", -4); fl(String(pl.reason), "info", T.RED, at); moveGhost(ghostRaw, ghostAnchor); return; }
    if (isNuke(kind)) { sendNuke(kind, ghostTile, 1); fl(TITLES[kind] + " launched", kind, T.RED, at); } else sendBuild(kind, pl.tile != null ? pl.tile : ghostTile, pl, at);
    ix.cancel_aim(false);
  };
  function clearGhost() { ghostTile = ghostRaw = -1; ghostAnchor = null; placeConfirm.hide_confirm(); }
  ix.follow_ghost = () => { if (ghostTile < 0 || !ix.aim_kind || !ghostAnchor) return; const t = tileAt(ghostAnchor); if (t < 0 || t === ghostHit) return; moveGhost(pick(t, ghostAnchor), ghostAnchor, true); };

  // ---- warships
  function unitAt(pos, radius = -1) {
    const r = radius > 0 ? radius : ctx.touch ? UNIT_PICK_TOUCH : UNIT_PICK_MOUSE, ws = (s.raw.units && s.raw.units.warships) || []; let best = 0, bd = r * r;
    for (const w of ws) { if (!w.pos) continue; const p = hooks.worldToUi ? hooks.worldToUi(w.pos[0], w.pos[1]) : null; if (!p) continue; const d = (p[0] - pos[0]) ** 2 + (p[1] - pos[1]) ** 2; if (d <= bd && (d < bd || !best || w.uid < best)) { bd = d; best = w.uid; } }
    return best;
  }
  function selOwn() { const ws = (s.raw.units && s.raw.units.warships) || [], w = ix.selected_unit ? ws.find((x) => x.uid === ix.selected_unit) : null; return !!w && w.o === ctx.me() && ctx.me() !== 0; }
  function selectUnit(uid) { targetCard.hide_card(); tooltip.hide(); ix.selected_unit = uid; world("selectedUnit", uid); }
  function deselectUnit() { ix.selected_unit = 0; world("selectedUnit", -1); }
  function moveSelected(tile, pos) { ctx.send({ type: "move_warship", uid: ix.selected_unit, tile }); ix.unit_dest = tile; ctx.sfx("click", -4); fl("Warship moving", "warship", T.CYAN, pos); }

  function tapPos(tile) { const pos = ctx.mouse_pos(); if (tileAt(pos) === tile) return pos; const c = ctx.tile_screen_pos(tile); return c[0] >= 0 ? c : pos; }
  function pick(tile, pos) {
    const m = s.map; if (!m) return tile; if (ix.aim_kind && (isNuke(ix.aim_kind) || ix.aim_kind === "warship")) return tile;
    if (tileAt(pos) !== tile) { const c = ctx.tile_screen_pos(tile); if (c[0] >= 0) pos = c; }
    const own = !!ix.aim_kind, me = ctx.me(), good = (t) => t >= 0 && (own ? s.tile_owner(t) === me && m.is_land(t) : m.is_contestable(t));
    if (good(tile)) return tile;
    const rMax = ctx.touch ? PICK_TOUCH_PX : PICK_MOUSE_PX, prefer = tile >= 0 && m.is_land(tile) ? s.tile_owner(tile) : -1; let best = -1, bs = Infinity;
    for (const r of ctx.touch ? [rMax * 0.35, rMax * 0.7, rMax] : [rMax]) {
      const n = r < 10 ? 8 : r < 18 ? 12 : 16;
      for (let i = 0; i < n; i++) { const a = (6.2832 * i) / n, t = tileAt([pos[0] + Math.cos(a) * r, pos[1] + Math.sin(a) * r]); if (!good(t)) continue; let sc = r; if (prefer >= 0 && s.tile_owner(t) !== prefer) sc += rMax / 2; if (sc < bs) { bs = sc; best = t; } }
    }
    if (best >= 0) return best;
    const a = tileAt(pos), b = tileAt([pos[0] + rMax, pos[1]]), w = m.W; const span = a < 0 || b < 0 ? 1 : Math.min(6, Math.max(1, Math.max(Math.abs((a % w) - (b % w)), Math.abs(Math.floor(a / w) - Math.floor(b / w)))));
    if (tile >= 0) { const cx = tile % w, cy = Math.floor(tile / w); let bd = Infinity; for (let dy = -span; dy <= span; dy++) { const y = cy + dy; if (y < 0 || y >= m.H) continue; for (let dx = -span; dx <= span; dx++) { const x = cx + dx; if (x < 0 || x >= w) continue; const t2 = y * w + x; if (good(t2)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = t2; } } } } }
    return best >= 0 ? best : tile;
  }

  // ---- the action ring
  ix.on_context = (tile, pos) => {
    if (!ix.enabled) return; if (now() - lastCtxAt < 350) return; lastCtxAt = now();
    if (ix.aim_kind) { ix.cancel_aim(); return; }
    if (tile < 0 || s.phase === PHASE_SPAWN) return; tooltip.hide();
    const own = s.tile_owner(tile); let title = ctx.terrain_title(tile), col = T.TEXT_2;
    if (own) { title = s.owner_name(own); col = ctx.owner_ui_color(s.owner_color(own)); } else if (s.map.is_contestable(tile)) title = "Unclaimed " + ctx.terrain_title(tile).toLowerCase();
    radial.open_at(tile, pos, rules.radial_items(tile), title, col);
  };
  ix.on_radial = (id, tile) => {
    const own = s.tile_owner(tile), pos = radial.center;
    if (id.startsWith("build:")) { const [, k, n0] = id.split(":"), n = Math.max(1, +n0 || 1), cost = n > 1 ? rules.bulk_cost(k, n) : rules.cost(k); ctx.send({ type: "build", kind: k, tile, amount: n }); ctx.emit("order", "build:" + k); fl(`${TITLES[k]}${n > 1 ? " ×" + n : ""}  ·  ${fmtCost(cost)} gold`, k, T.GOLD, pos); return; }
    if (id.startsWith("nuke:")) { const [, k, n0] = id.split(":"), n = Math.max(1, +n0 || 1); sendNuke(k, tile, n); fl(`${TITLES[k]}${n > 1 ? " ×" + n : ""} launched at ${s.owner_name(own)}`, k, T.RED, pos); return; }
    if (id === "attack") { const act = Object.assign({}, rules.primary(tile)); if (act.type === "boat") act.type = "attack"; ctx.send({ type: "attack", tile, ratio: ctx.ratio }); ctx.emit("order", "attack"); fl(rules.confirm_text(act), "attack", own ? T.AMBER : T.GREEN, pos); }
    else if (id === "boat") { const landing = rules.boat_landing(tile); ctx.send({ type: "boat", tile: landing >= 0 ? landing : tile, ratio: ctx.ratio }); ctx.emit("order", "boat"); const act = Object.assign({}, rules.primary(tile), { type: "boat" }); fl(rules.confirm_text(act), "boat", T.CYAN, pos); }
    else if (id === "ally_request") { ctx.send({ type: "ally_request", target: own }); ctx.sfx("click"); fl("Alliance proposed to " + s.owner_name(own), "alliance", T.VIOLET, pos); }
    else if (id === "ally_accept") { ctx.send({ type: "ally_reply", target: own, accept: true }); fl("Alliance accepted", "alliance", T.VIOLET, pos); }
    else if (id === "ally_extend") ctx.send({ type: "ally_extend", target: own });
    else if (id === "move_capital:yes") ctx.send({ type: "move_capital", tile });
    else if (id === "delete:yes") { ctx.send({ type: "delete", tile }); ctx.sfx("deny", -2); }
    else if (id === "ally_break:yes") { ctx.send({ type: "ally_break", target: own }); ctx.sfx("deny", -2); fl("You broke your alliance with " + s.owner_name(own), "betray", T.RED, pos); }
    else if (id === "donate") ix.donate_to(own, pos);
    else if (id === "donate_gold") ctx.send({ type: "donate_gold", target: own });
    else if (id === "retreat") { const aid = myAttackOn(own); if (aid >= 0) ix.retreat(aid); }
    else if (id === "focus") hooks.focusTile && hooks.focusTile(tile);
    else if (id === "info") ix.show_inspect(tile);
    else if (id === "ping") hooks.ping && hooks.ping(tile);
  };
  ix.donate_to = (own, pos) => {
    const plan = rules.donate_plan(own), nm = s.owner_name(own);
    if (plan.want < 1 || plan.full || plan.amount < 1) { ctx.sfx("deny", -4); fl(plan.want < 1 ? "No troops to spare" : nm + " is at its troop cap", "info", T.RED, pos); return false; }
    const o = ctx.my(), cd = o && o.donCd > s.tick ? (o.donCd - s.tick) / 10 : 0;
    if (cd > 0) { ctx.sfx("deny", -4); fl(`Troop donation on cooldown (${Math.ceil(cd)}s)`, "info", T.RED, pos); return false; }
    ctx.send({ type: "donate", target: own, troops: plan.amount });
    fl(plan.capped ? `Sent ${fmtTroops(plan.amount)} troops  ·  ${nm} is now at its troop cap` : `Sent ${fmtTroops(plan.amount)} troops to ${nm}`, "donate", T.GREEN, pos); return true;
  };
  function myAttackOn(target) { let best = -1; for (const a of s.attacks()) if (a.a === ctx.me() && a.t === target && a.aid > best) best = a.aid; return best; }
  ix.retreat = (aid) => { for (const a of s.attacks()) if (a.aid === aid) { ctx.send({ type: "retreat", attack_id: aid }); ctx.sfx("click"); fl("Retreating from " + (a.t ? s.owner_name(a.t) : "neutral land"), "retreat", T.CYAN, ctx.mouse_pos()); return; } };
  ix.retreat_latest = () => { let best = -1; for (const a of s.attacks()) if (a.a === ctx.me() && a.aid > best) best = a.aid; if (best < 0) return false; ix.retreat(best); return true; };
  ix.show_inspect = (tile) => {
    const spec = ix.hover_spec(tile, true); if (!spec) return; const area = ctx.clear_rect(), bottom = bar.visible ? bar.top_edge() - 8 : area.y + area.h;
    tooltip.show_pinned(spec, { x: area.x, y: area.y, w: 0, h: bottom - area.y });
    const tp = ctx.tile_screen_pos(tile), r = tooltip.target_rect();
    if (tp[0] >= 0 && tp[0] >= r.x - 24 && tp[0] <= r.x + r.w + 24 && tp[1] >= r.y - 24 && tp[1] <= r.y + r.h + 24) tooltip.show_pinned(spec, { x: area.x + area.w, y: area.y, w: 0, h: bottom - area.y });
    world("rangeFocus", tile);
  };
  ix.update = (dt) => {
    for (const [code, hk] of held) { hk.t += dt; while (hk.t >= hk.next) { hk.next += REPEAT_RATE; ix.on_key({ code, key: "" }, true); } }
    if (tipWait > 0) { tipWait -= dt; if (tipWait <= 0 && tipDirty) { tipDirty = false; tipWait = 0.06; updateTooltip(); } }
    tipAcc += dt; if (tipAcc >= 0.5) { tipAcc = 0; if (ix.enabled && tipPlace === 0 && tooltip.is_shown()) updateTooltip(); }
  };
  void KIND_HUMAN;
  return ix;
}
