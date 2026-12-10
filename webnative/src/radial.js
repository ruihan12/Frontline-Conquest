// Radial menu (hold on the map, or right-click): a ring of round buttons around the finger; an item may open a sub-ring.
let el = null;
export function closeRadial() { if (el) { el.remove(); el = null; } }
export function openRadial(cx, cy, items) {
  closeRadial(); if (!items.length) return;
  el = document.createElement("div"); el.style.cssText = "position:fixed;inset:0;z-index:11";
  el.onpointerdown = (e) => { if (e.target === el) closeRadial(); };
  const R = Math.max(62, 22 + items.length * 9), x0 = Math.min(innerWidth - R - 34, Math.max(R + 34, cx)), y0 = Math.min(innerHeight - R - 34, Math.max(R + 34, cy));
  const mid = document.createElement("div"); mid.style.cssText = `position:absolute;left:${x0 - 7}px;top:${y0 - 7}px;width:14px;height:14px;border-radius:50%;background:#f3b34f;box-shadow:0 0 0 3px rgba(0,0,0,.4)`; el.appendChild(mid);
  items.forEach((it, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / items.length, b = document.createElement("button");
    b.textContent = it.label; b.disabled = !!it.off;
    b.style.cssText = `position:absolute;left:${x0 + R * Math.cos(a) - 34}px;top:${y0 + R * Math.sin(a) - 24}px;width:68px;min-height:48px;padding:4px;border-radius:24px;border:1px solid ${it.color || "#3a4a75"};background:rgba(19,27,48,.95);color:${it.off ? "#6b7799" : "#eef2ff"};font:700 11px system-ui;cursor:pointer;line-height:1.1`;
    b.onclick = (e) => { e.stopPropagation(); if (it.sub) openRadial(cx, cy, it.sub); else { closeRadial(); it.fn && it.fn(); } };
    el.appendChild(b);
  });
  document.body.appendChild(el);
}
