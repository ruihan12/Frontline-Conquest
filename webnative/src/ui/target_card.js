// Port of client/ui/target_card.gd (TargetCard.luau): "look before you act": the first tap on a foreign nation (or a coast
// reached by boat) selects it and shows who it is, with a big order button ("Attack · 12.3K"); a second tap or the button
// fires. Ally card (kind "ally"): Donate and Break alliance, which first asks and spells out the Traitor penalty.
import { T, css, h, label, icon, setIcon, glass, setAccent, swatch, button, setText, show, fmtTroops, fmtPct } from "./theme.js";

const LIFETIME = 12, TRAITOR_TICKS = 450, TICK_RATE = 10, TRAITOR_ATTACK_MULT = 0.35, TRAITOR_DEFENSE_DEBUFF = 0.5;

export function closeButton(px, onClick) {
  const b = button("", "b-ghost", "close", 44, (e) => { e.stopPropagation(); onClick(); });
  Object.assign(b.style, { width: "44px", height: "44px", padding: 0, justifyContent: "center" }); b.firstChild.style.width = b.firstChild.style.height = px + "px"; return b;
}

export function createTargetCard(ctx, parent) {
  const s = ctx.state;
  const panel = glass(12, 10); setAccent(panel, T.AMBER); Object.assign(panel.style, { display: "none", width: "300px", pointerEvents: "auto" }); parent.append(panel);
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  const sw = swatch(T.TEXT, 12, 3), name = label("", 15, 700); name.classList.add("ell"); name.style.width = "150px";
  const badge = h("span", { style: "flex:0 0 auto;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:1px" });
  const tc = { tile: -1, owner_id: 0, kind: "", confirming: false, shown_at: 0, is_open: false, bar: null, panel, fire: null, ally: null, closed: null, betray: null, donate: null };
  const close = closeButton(14, () => tc.hide_card(true));
  const sub = label("", 12, 500, T.TEXT_2); sub.classList.add("ell");
  const troopsL = label("", 13, 600), landL = label("", 13, 600, T.TEXT_2); troopsL.style.width = "110px"; landL.style.width = "96px";
  const stats = h("div.row", { style: "gap:14px" }, troopsL, landL);
  const odds = label("", 12, 600, T.TEXT_3); odds.style.display = "block";
  const warn = label("", 13, 600, [1, 0.82, 0.8, 1]); warn.style.cssText += ";white-space:normal;min-width:240px;display:none";
  const go = button("Attack", "b-primary", "attack", 48, (e) => { e.stopPropagation(); onGo(); }); Object.assign(go.style, { flex: "1 1 auto", fontSize: "15px" });
  const donate = button("Donate", "b-glass", "donate", 48, (e) => { e.stopPropagation(); tc.donate && tc.donate(); }); donate.style.fontSize = "13px"; donate.style.display = "none";
  const ally = button("Ally", "b-glass", "alliance", 48, (e) => { e.stopPropagation(); tc.ally && tc.ally(); }); ally.style.fontSize = "13px";
  const breakOnly = button("Break only", "b-glass", "betray", 44, (e) => { e.stopPropagation(); tc.betray && tc.betray(false); }), keep = button("Keep ally", "b-glass", "alliance", 44, (e) => { e.stopPropagation(); tc.hide_card(true); });
  for (const b of [breakOnly, keep]) Object.assign(b.style, { flex: "1 1 0", fontSize: "13px" });
  const btns2 = h("div.row", { style: "gap:8px;display:none" }, breakOnly, keep);
  panel.append(h("div.col", { style: "gap:8px" }, h("div.row", { style: "gap:8px" }, sw, name, badge, h("span", { style: "flex:1" }), close), sub, stats, odds, warn, h("div.row", { style: "gap:8px" }, go, donate, ally), btns2));
  let age = 0, oddsWarn = false;
  const setGo = (text, ic, variation) => { setText(go, text); setIcon(go.querySelector(".ic"), ic); go.className = "b-" + variation; };
  const tileDist = (a, b) => { const w = s.W; return Math.hypot((a % w) - (b % w), Math.floor(a / w) - Math.floor(b / w)); };
  function onGo() { if (tc.kind !== "ally") tc.fire && tc.fire(); else if (!tc.confirming) tc.confirm_betray(); else tc.betray && tc.betray(true); }
  Object.assign(tc, {
    show_target(t, k, act) {
      if (s.stateName === "over") return; // (the Victory / Defeat screen has the stage: no nation card over it)
      tc.tile = t; tc.kind = k; tc.confirming = false; tc.owner_id = s.tile_owner(t); tc.shown_at = performance.now(); age = 0;
      const mine = +(act && act.troops) || 0, troops = fmtTroops(mine), c = ctx.compact, oid = tc.owner_id;
      if (oid) {
        const o = s.get_owner(oid); sw.style.background = css(o ? o.color : T.TEXT); show(sw, true); name.textContent = s.owner_name(oid);
        const rel = ctx.relation(oid), rc = ctx.relation_color(rel); show(badge, rel !== ""); badge.textContent = rel.toUpperCase();
        Object.assign(badge.style, { color: css(rc), background: css(rc, 0.14), border: `1px solid ${css(rc, 0.5)}` });
        sub.textContent = `${ctx.kind_title(o ? o.kind : 0)}  ·  ${ctx.terrain_title(t)}`;
        troopsL.textContent = "Troops " + fmtTroops(o ? o.troops : 0); landL.textContent = "Land " + fmtPct(s.land_share(oid));
        const theirs = o ? o.troops : 0; show(odds, true);
        if (theirs > mine * 1.5) { odds.textContent = `They outnumber the ${troops} troops you would send`; odds.style.color = css(T.ORANGE); oddsWarn = true; }
        else { odds.textContent = `You would send ${troops} troops`; odds.style.color = css(T.TEXT_3); oddsWarn = false; }
        show(ally, k === "attack" || k === "boat"); ally.disabled = s.has_request(ctx.me(), oid);
      } else {
        show(sw, false); name.textContent = "Unclaimed land"; show(badge, false); sub.textContent = ctx.terrain_title(t) + "  ·  across the sea";
        troopsL.textContent = landL.textContent = ""; show(odds, true); odds.textContent = `A transport lands ${troops} troops here`; odds.style.color = css(T.TEXT_3); oddsWarn = false; show(ally, false);
      }
      show(sub, true);
      let plan = null;
      if (k === "ally" && oid) {
        const oa = s.get_owner(oid); plan = ctx.rules ? ctx.rules.donate_plan(oid) : null;
        const who = s.same_team(ctx.me(), oid) ? "Your teammate" : "Your ally", their = fmtTroops(oa ? oa.troops : 0);
        sub.textContent = plan && plan.capped ? `${who} · ${their} troops · room for ${fmtTroops(plan.room)}` : `${who} · ${their} troops · ${fmtPct(s.land_share(oid))} land`;
      }
      show(stats, !c);
      if (c && oid && k !== "ally") { const o2 = s.get_owner(oid); sub.textContent = `${ctx.kind_title(o2 ? o2.kind : 0)} · ${fmtTroops(o2 ? o2.troops : 0)} troops · ${fmtPct(s.land_share(oid))} land`; show(odds, oddsWarn); }
      else if (c && !oid) { show(odds, false); sub.textContent = `${ctx.terrain_title(t)} · across the sea · lands ${troops} troops`; }
      for (const b of [go, ally]) b.style.minHeight = (c ? 44 : 48) + "px";
      panel.style.width = (c ? 250 : 300) + "px"; name.style.width = (c ? 110 : 150) + "px"; panel.style.padding = c ? "2px 4px 8px 10px" : "10px 12px";
      setGo(`${k === "attack" ? "Attack" : "Invade"} · ${troops}`, k === "attack" ? "attack" : "boat", "primary");
      setAccent(panel, k === "attack" ? T.AMBER : T.CYAN);
      show(warn, false); btns2.style.display = "none"; show(donate, false); show(go, true);
      if (k === "ally") {
        show(odds, false); show(go, !s.same_team(ctx.me(), oid)); show(ally, false); show(donate, true);
        const amt = plan ? plan.amount : ctx.troops_for_ratio(), full = !!(plan && plan.full);
        setText(donate, full ? "At troop cap" : "Donate " + fmtTroops(amt)); donate.disabled = amt < 1 || full;
        setGo("Break alliance", "betray", "danger"); setAccent(panel, T.VIOLET);
      }
      const was = tc.is_open; tc.is_open = true; panel.style.display = ""; panel.style.opacity = 1; tc.place();
      if (!was) panel.style.animation = "ui-pop .25s";
      ctx.sfx("click", -8);
    },
    matches(t, k) {
      if (!tc.is_open || k !== tc.kind || performance.now() - tc.shown_at > LIFETIME * 1000) return false;
      if (k === "attack") return tc.owner_id !== 0 && s.tile_owner(t) === tc.owner_id;
      return tileDist(t, tc.tile) <= 4 || (tc.owner_id !== 0 && s.tile_owner(t) === tc.owner_id);
    },
    confirm_betray() {
      if (!tc.is_open || tc.kind !== "ally") return; tc.confirming = true; age = 0;
      const secs = Math.round(TRAITOR_TICKS / TICK_RATE);
      warn.textContent = `Break the alliance with ${s.owner_name(tc.owner_id)}? For ${secs} s you are a TRAITOR: every nation sees it, your attacks are ${Math.round((1 - TRAITOR_ATTACK_MULT) * 100)}% weaker and attacks on you cost only ${Math.round(TRAITOR_DEFENSE_DEBUFF * 100)}% of the troops.`;
      show(warn, true); show(sub, false); show(donate, false); btns2.style.display = "flex";
      setGo("Betray & attack · " + fmtTroops(ctx.troops_for_ratio()), "attack", "danger"); setAccent(panel, T.RED); tc.place(); ctx.sfx("open", -8);
    },
    hide_card(user = false) {
      if (!tc.is_open) return; tc.is_open = false; panel.style.transition = "opacity .12s"; panel.style.opacity = 0;
      setTimeout(() => { if (!tc.is_open) panel.style.display = "none"; panel.style.transition = ""; panel.style.opacity = 1; }, 130);
      if (user) ctx.sfx("close", -8); tc.closed && tc.closed();
    },
    place() {
      const area = ctx.clear_rect(), w = panel.offsetWidth || 300, hh = panel.offsetHeight || 160;
      let bottom = area.y + area.h; if (tc.bar && tc.bar.visible) bottom = Math.min(bottom, tc.bar.top_edge());
      const y = Math.max(bottom - hh - 10, area.y + 4), left = [area.x + 10, y], right = [area.x + area.w - w - 10, y], topY = area.y + 4;
      const cands = []; if (!ctx.compact) cands.push([(ctx.vp.x - w) / 2, y]); cands.push(left, right, [left[0], topY], [right[0], topY]);
      const tp = tc.tile >= 0 ? ctx.tile_screen_pos(tc.tile) : null; let p = cands[0];
      for (const c of cands) { if (!(tp && tp[0] >= 0 && tp[0] >= c[0] - 24 && tp[0] <= c[0] + w + 24 && tp[1] >= c[1] - 24 && tp[1] <= c[1] + hh + 24)) { p = c; break; } }
      panel.style.left = Math.round(p[0]) + "px"; panel.style.top = Math.round(p[1]) + "px";
    },
    panel_rect: () => (tc.is_open ? ctx.rect_of(panel) : null),
    update(dt) {
      if (!tc.is_open) return;
      if (s.stateName === "over") { tc.hide_card(); return; }
      if (tc.confirming) { if (!s.are_allies(ctx.me(), tc.owner_id)) tc.hide_card(); return; }
      if (!ctx.touch && panel.matches(":hover")) return;
      age += dt; if (age > LIFETIME) tc.hide_card();
    },
  });
  return tc;
}
