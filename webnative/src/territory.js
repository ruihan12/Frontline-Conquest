// WebGL2 territory renderer. Ownership is a R16UI texture (one texel per tile); one fragment shader colours land by owner from a palette
import { createCamera } from "./camera.js";
// texture, draws borders, and pans/zooms by uniforms. Only the rows the sim changed are re-uploaded.
function mk(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); uv=p; gl_Position=vec4(p*2.-1.,0,1);}`;
const FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform usampler2D uOwner; uniform sampler2D uPal; uniform usampler2D uLand; uniform usampler2D uSkin; uniform sampler2D uSkinInfo; uniform sampler2D uPal2; uniform usampler2D uFall;
uniform vec2 uMap; uniform vec2 uCam; uniform float uZoom; uniform vec2 uView;
in vec2 uv; out vec4 o;
uint own(ivec2 p){ return texelFetch(uOwner,p,0).r; }
void main(){
  vec2 px=vec2(uv.x-.5,.5-uv.y)*uView/uZoom+uCam; ivec2 t=ivec2(floor(px));
  if(t.x<0||t.y<0||t.x>=int(uMap.x)||t.y>=int(uMap.y)){o=vec4(.04,.07,.14,1);return;}
  uint l=texelFetch(uLand,t,0).r;
  vec3 col = l==0u? vec3(.12,.27,.45) : l==1u? vec3(.35,.42,.25) : l==2u? vec3(.45,.40,.28) : vec3(.5,.47,.43);
  uint ow=own(t);
  if(texelFetch(uFall,t,0).r>0u && l!=0u){ // fallout: a sickly green over the land, mottled per tile (until recaptured)
    float n=fract(sin(dot(vec2(t),vec2(12.9898,78.233)))*43758.5453); col=mix(col,vec3(.42,.52,.10)+n*.10,.55); }
  if(ow!=0u){
    ivec2 pi=ivec2(int(ow)&255,int(ow)>>8); vec3 pc=texelFetch(uPal,pi,0).rgb;
    ivec4 sk=ivec4(round(texelFetch(uSkinInfo,pi,0)*255.)); // an equipped skin: (atlas row, mask w, mask h, scale)
    if(sk.y>0 && texelFetch(uSkin,ivec2((t.x>>sk.w)%sk.y, sk.x+(t.y>>sk.w)%sk.z),0).r>0u) pc=texelFetch(uPal2,pi,0).rgb;
    col=mix(col,pc,.78);
    if(uZoom>1.5){
      bool b= own(t+ivec2(1,0))!=ow||own(t-ivec2(1,0))!=ow||own(t+ivec2(0,1))!=ow||own(t-ivec2(0,1))!=ow;
      if(b) col=mix(col,vec3(1),.35);
    }
  }
  o=vec4(col,1);
}`;

export function createTerritory(canvas, W, H, codes) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is not available");
  const prog = gl.createProgram(); gl.attachShader(prog, mk(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(prog, mk(gl, gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog); gl.bindVertexArray(gl.createVertexArray());
  const U = (n) => gl.getUniformLocation(prog, n);
  const tex = (unit, ifmt, fmt, type, w, h, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    return t;
  };
  tex(2, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, W, H, codes); gl.uniform1i(U("uLand"), 2);
  const ownerTex = tex(0, gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, W, H, new Uint16Array(W * H)); gl.uniform1i(U("uOwner"), 0);
  const palTex = tex(1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 4, new Uint8Array(256 * 4 * 4)); gl.uniform1i(U("uPal"), 1);
  gl.uniform2f(U("uMap"), W, H);
  const skinInfoTex = tex(4, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 4, new Uint8Array(256 * 4 * 4)); gl.uniform1i(U("uSkinInfo"), 4);
  const pal2Tex = tex(5, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 4, new Uint8Array(256 * 4 * 4)); gl.uniform1i(U("uPal2"), 5);
  const fall = new Uint8Array(W * H), fallRows = new Set();
  const fallTex = tex(6, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, W, H, fall); gl.uniform1i(U("uFall"), 6);
  let skinAtlas = null; // {rows: {id: y0}}, built once from every skin (16 px wide, masks stacked)
  const buildAtlas = (skins) => { let h = 0; const rows = {}; for (const s of skins) { rows[s.id] = h; h += s.mask.length; } const a = new Uint8Array(16 * Math.max(1, h));
    for (const s of skins) s.mask.forEach((r, y) => { for (let x = 0; x < r.length && x < 16; x++) a[(rows[s.id] + y) * 16 + x] = r[x] === "#" ? 1 : 0; });
    tex(3, gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, 16, Math.max(1, h), a); gl.uniform1i(U("uSkin"), 3); skinAtlas = { rows }; };
  buildAtlas([]);
  const owner = new Uint16Array(W * H), mine = new Set();
  const dirtyRows = new Set();
  const view = { zoom: 1, cx: W / 2, cy: H / 2, dpr: 1 };

  const api = {
    gl, owner, fall, view,
    /** colors: array of [r,g,b] 0..255 indexed by nation id (index 0 unused); up to 1023 nations */
    setPalette(colors) {
      const pal = new Uint8Array(256 * 4 * 4);
      for (let i = 1; i < colors.length && i < 1024; i++) pal.set([colors[i][0], colors[i][1], colors[i][2], 255], i * 4);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, palTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 4, gl.RGBA, gl.UNSIGNED_BYTE, pal);
    },
    /** skins: array by nation id of a skin item ({id, mask, scale, tone, accent}) or null; colors as for setPalette. all: every skin item (the atlas) */
    setSkins(skins, colors, all) {
      if (all && (!skinAtlas || !Object.keys(skinAtlas.rows).length)) buildAtlas(all);
      const info = new Uint8Array(256 * 4 * 4), p2 = new Uint8Array(256 * 4 * 4);
      for (let i = 1; i < skins.length && i < 1024; i++) { const s = skins[i]; if (!s || skinAtlas.rows[s.id] == null) continue; const c = colors[i] || [128, 128, 128];
        info.set([skinAtlas.rows[s.id], Math.max(...s.mask.map((r) => r.length)), s.mask.length, s.scale | 0], i * 4);
        let q; if (s.accent >= 0) q = [(s.accent >> 16) & 255, (s.accent >> 8) & 255, s.accent & 255]; else if (s.tone >= 0) q = c.map((v) => v + (255 - v) * s.tone); else q = c.map((v) => v * (1 + s.tone));
        p2.set([q[0] | 0, q[1] | 0, q[2] | 0, 255], i * 4); }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, skinInfoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 4, gl.RGBA, gl.UNSIGNED_BYTE, info);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, pal2Tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 4, gl.RGBA, gl.UNSIGNED_BYTE, p2);
    },
    /** apply changed tiles (ids + final owners); the upload happens in draw() so several packets in a frame cost one pass */
    apply(tiles, owners) { for (let i = 0; i < tiles.length; i++) { const t = tiles[i]; if (owners[i] === 1) mine.add(t); else if (owner[t] === 1) mine.delete(t); owner[t] = owners[i]; dirtyRows.add((t / W) | 0); } },
    /** the local player's tiles (owner 1 in the viewer's id space), kept by apply (the front layer reads its border) */
    mine,
    /** S_FALLOUT: tiles and 1 (fallout now) / 0 (ended) */
    setFallout(tiles, vals) { for (let i = 0; i < tiles.length; i++) { fall[tiles[i]] = vals[i] ? 1 : 0; fallRows.add((tiles[i] / W) | 0); } },
    clearFallout() { fall.fill(0); for (let y = 0; y < H; y++) fallRows.add(y); },
    clearOwners() { owner.fill(0); mine.clear(); for (let y = 0; y < H; y++) dirtyRows.add(y); },
    resize() {
      const r = Math.min(devicePixelRatio || 1, +(localStorage.getItem("fcres") || 1.5), api.dprCap || 99); view.dpr = r; // (dprCap: auto quality floor)
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * r)); canvas.height = Math.max(1, Math.floor(canvas.clientHeight * r));
      gl.viewport(0, 0, canvas.width, canvas.height);
      api.camera.viewport(canvas.clientWidth || canvas.width / r, canvas.clientHeight || canvas.height / r); api.camera.sync();
    },
    /** the map camera (src/camera.js, map_camera.gd) */
    camera: null,
    fit() { api.resize(); api.camera.fit(); },
    zoomBy(k, at) { api.camera.zoomBy(k, at); },
    pan(dxPx, dyPx) { api.camera.dragBy(dxPx, dyPx); },
    /** screen (css px) -> map tile */
    tileAt(sx, sy) { const x = (sx * view.dpr - canvas.width / 2) / view.zoom + view.cx, y = (sy * view.dpr - canvas.height / 2) / view.zoom + view.cy; return [Math.floor(x), Math.floor(y)]; },
    draw() {
      { const t = performance.now(), dt = Math.min(0.25, Math.max(0, (t - (api._camAt || t)) / 1000)); api._camAt = t; api.camera.tick(dt); } // camera easing and coasting (map_camera.gd tick)
      let uploadMs = 0;
      if (dirtyRows.size) {
        const u0 = performance.now();
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ownerTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        for (const y of dirtyRows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, owner, y * W);
        dirtyRows.clear(); uploadMs = performance.now() - u0;
      }
      if (fallRows.size) { gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, fallTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        for (const y of fallRows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, fall, y * W); fallRows.clear(); }
      gl.uniform2f(U("uCam"), view.cx, view.cy); gl.uniform1f(U("uZoom"), view.zoom); gl.uniform2f(U("uView"), canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return uploadMs;
    },
  };
  api.camera = createCamera(api, W, H);
  return api;
}

/** pointer pan/zoom (mouse drag, wheel, two-finger pinch) wired to a territory renderer */
/** opts: onHover(x, y, e) (mouse over the map), onHoldProgress(clientX, clientY, k 0..1 or -1) (touch hold ring), onMove() (pan / zoom) */
export function attachControls(canvas, t, onTap, onHold, opts = {}) {
  const ptrs = new Map(); let pinch = 0, down = null, holdT = 0, pinchAt = null;
  const HOLD_MS = 480;
  const holdLoop = () => { if (!down || down.held || ptrs.size !== 1 || down.moved >= 8 || down.mouse) { opts.onHoldProgress && opts.onHoldProgress(0, 0, -1); return; } opts.onHoldProgress && opts.onHoldProgress(down.x, down.y, (performance.now() - down.t) / HOLD_MS); requestAnimationFrame(holdLoop); };
  const hold = (e) => { const r = canvas.getBoundingClientRect(); onHold && onHold(...t.tileAt(e.clientX - r.left, e.clientY - r.top), e.clientX, e.clientY); };
  canvas.addEventListener("contextmenu", (e) => { e.preventDefault(); hold(e); });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); wheelZoom(e); }, { passive: false });
  // map_input.gd: a wheel notch zooms 1.16x toward the pointer (several notches at once: that many steps); a trackpad's
  // pinch (ctrl + wheel) and small scroll deltas zoom smoothly; shift + wheel is not map input
  const wheelZoom = (e) => { if (e.shiftKey) return; const r = canvas.getBoundingClientRect(), at = t.camera.hit(e.clientX - r.left, e.clientY - r.top);
    let k; if (e.ctrlKey) k = Math.exp(-e.deltaY * 0.01); else { const n = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY * 3 : e.deltaY / 100; k = Math.abs(e.deltaY) >= 50 || e.deltaMode ? Math.pow(1.16, -Math.sign(n) * Math.max(Math.abs(n), 1)) : Math.pow(1.16, -n); }
    t.camera.zoomBy(k, at); opts.onMove && opts.onMove(); };
  canvas.addEventListener("pointerdown", (e) => { clearTimeout(holdT); if (e.pointerType !== "mouse") { const ev = { clientX: e.clientX, clientY: e.clientY }; holdT = setTimeout(() => { if (down && ptrs.size === 1 && down.moved < 8) { down.held = true; hold(ev); } }, HOLD_MS); } canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; if (e.button !== 2) { if (ptrs.size === 1) t.camera.beginDrag(); else if (ptrs.size === 2) { t.camera.halt(); const r = canvas.getBoundingClientRect(), [a, b] = [...ptrs.values()]; pinchAt = t.camera.hit((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); } } down = ptrs.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, mouse: e.pointerType === "mouse" } : null; if (down && !down.mouse) requestAnimationFrame(holdLoop); });
  const up = (e) => {
    // a tap = one finger, barely moved, short: hands the map tile to onTap (spawn / attack)
    clearTimeout(holdT); if (e.button === 2) { down = null; ptrs.delete(e.pointerId); return; }
    if (onTap && down && !down.held && ptrs.size === 1 && down.moved < 6 && performance.now() - down.t < 500) onTap(...t.tileAt(e.clientX - canvas.getBoundingClientRect().left, e.clientY - canvas.getBoundingClientRect().top), e);
    down = null; ptrs.delete(e.pointerId); pinch = 0;
    if (ptrs.size === 0) t.camera.endDrag(); else if (ptrs.size === 1) t.camera.beginDrag(); // (the finger left on the glass drags on)
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId); if (!p) { if (opts.onHover) { const r = canvas.getBoundingClientRect(); opts.onHover(...t.tileAt(e.clientX - r.left, e.clientY - r.top), e); } return; }
    if (down) down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    if (ptrs.size === 1) { t.pan(e.clientX - p[0], e.clientY - p[1]); opts.onMove && opts.onMove(); }
    else if (ptrs.size === 2) {
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch > 1 && d > 1) { t.zoomBy(d / pinch, pinchAt); opts.onMove && opts.onMove(); } pinch = d; return; // (map_input.gd: about the pinch's starting midpoint)
    }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  });
}
