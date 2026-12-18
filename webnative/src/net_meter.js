// Delay readout for an online viewer (?netmeter=1; port of net/net_meter.gd + client/ui/net_meter_overlay.gd).
export function createNetMeter(enabled) {
  let orderMs = -1, landMs = -1, gapMs = 0, base = -1, lastTickAt = -1, off = 0;
  let atk = null, lastFrame = 0, acc = 0;
  const orders = new Map(), ticks = [], stalls = [], offs = [];
  let el = null;
  if (enabled) {
    el = document.createElement("div");
    el.style.cssText = "position:fixed;left:8px;bottom:150px;max-width:46vw;white-space:pre;z-index:100;pointer-events:none;font:12px/1.35 ui-monospace,monospace;color:#ffff99;background:rgba(0,0,0,.45);padding:4px 7px;border-radius:5px;text-shadow:1px 1px 0 rgba(0,0,0,.9);white-space:pre;display:none";
    document.body.appendChild(el);
  }
  const s = (ms) => (ms < 0 ? "-" : `${Math.round(ms)} ms`);
  const api = {
    extra: null,
    order(seq, isAtk, land, now) {
      if (!enabled) return;
      orders.set(seq, now);
      if (isAtk && !atk) atk = [now, land];
    },
    mine(ack, land, now) {
      if (!enabled) return;
      for (const [q, t0] of orders) if (q <= ack) { orderMs = now - t0; orders.delete(q); }
      if (atk && land > atk[1]) { landMs = now - atk[0]; atk = null; }
      else if (atk && now - atk[0] > 30000) atk = null;
    },
    tick(t, now) {
      if (!enabled) return;
      const o = now - t * 100; // (behind = how much later than the best of the last 30 s this tick arrived)
      offs.push([now, o]); while (offs.length && now - offs[0][0] > 30000) offs.shift();
      base = o; for (const e of offs) if (e[1] < base) base = e[1];
      off = o;
      ticks.push([now, lastTickAt < 0 ? 0 : now - lastTickAt]);
      lastTickAt = now;
      while (ticks.length && now - ticks[0][0] > 10000) ticks.shift();
      gapMs = 0;
      for (const e of ticks) if (e[1] > gapMs) gapMs = e[1];
    },
    frame(now, online, fps) {
      if (!enabled || !el) return;
      if (lastFrame > 0) stalls.push([now, now - lastFrame]);
      lastFrame = now;
      while (stalls.length && now - stalls[0][0] > 10000) stalls.shift();
      acc += 1;
      if (acc % 30 !== 0) return;
      el.style.display = "block"; // (solo and replays too: the offline host sends the same ticks)
      let rate = 0, worst = 0;
      for (const e of ticks) if (now - e[0] <= 1000) rate++;
      for (const e of stalls) if (e[1] > worst) worst = e[1];
      const behind = base < 0 ? 0 : Math.max(0, off - base);
      el.textContent = `order ${s(orderMs)}   attack to land ${s(landMs)}\nupdates ${rate}/s   gap ${Math.round(gapMs)} ms   behind ${Math.round(behind)} ms\nfps ${Math.round(fps)}   longest frame ${Math.round(worst)} ms${api.extra ? "\n" + api.extra() : ""}`;
    },
  };
  return api;
}
