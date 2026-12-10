// Spike sim: runs off the main thread at 10 ticks/s. Nations flood outward from their start tiles (owner per tile, u16).
// Placeholder for the real port of luau/sim/Core; the point of the spike is the worker -> GPU path, not the rules.
let W = 0, H = 0, land, owner, frontier = [], nations = 0, tickN = 0;
const TICK_MS = 100;

self.onmessage = (e) => {
  const m = e.data;
  if (m.type !== "init") return;
  W = m.w; H = m.h; land = new Uint8Array(m.land); nations = m.nations;
  owner = new Uint16Array(W * H);
  let seed = 1234567;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let n = 1; n <= nations; n++) {
    frontier[n] = [];
    for (let tries = 0; tries < 2000; tries++) {
      const t = Math.floor(rnd() * W * H);
      if (land[t] && !owner[t]) { owner[t] = n; frontier[n].push(t); break; }
    }
  }
  setInterval(tick, TICK_MS);
};

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function tick() {
  const t0 = performance.now();
  tickN++;
  const changed = [];
  for (let n = 1; n <= nations; n++) {
    const f = frontier[n], next = [];
    let budget = 60; // each nation claims up to 60 border tiles a tick (cheap stand-in for an attack)
    while (f.length && budget > 0) {
      const t = f.pop(), x = t % W, y = (t / W) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (land[q] && !owner[q]) { owner[q] = n; changed.push(q); next.push(q); budget--; }
      }
    }
    frontier[n] = next.length ? next.concat(f) : f;
  }
  const ch = new Uint32Array(changed), ow = new Uint16Array(changed.length);
  for (let i = 0; i < ch.length; i++) ow[i] = owner[ch[i]];
  self.postMessage({ type: "delta", tick: tickN, tiles: ch.buffer, owners: ow.buffer, simMs: performance.now() - t0 }, [ch.buffer, ow.buffer]);
}
