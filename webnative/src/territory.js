// WebGL2 territory renderer. Ownership is a R16UI texture (one texel per tile); one fragment shader colours land by owner from a palette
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
uniform usampler2D uOwner; uniform sampler2D uPal; uniform usampler2D uLand;
uniform vec2 uMap; uniform vec2 uCam; uniform float uZoom; uniform vec2 uView;
in vec2 uv; out vec4 o;
uint own(ivec2 p){ return texelFetch(uOwner,p,0).r; }
void main(){
  vec2 px=vec2(uv.x-.5,.5-uv.y)*uView/uZoom+uCam; ivec2 t=ivec2(floor(px));
  if(t.x<0||t.y<0||t.x>=int(uMap.x)||t.y>=int(uMap.y)){o=vec4(.04,.07,.14,1);return;}
  uint l=texelFetch(uLand,t,0).r;
  vec3 col = l==0u? vec3(.12,.27,.45) : l==1u? vec3(.35,.42,.25) : l==2u? vec3(.45,.40,.28) : vec3(.5,.47,.43);
  uint ow=own(t);
  if(ow!=0u){
    vec3 pc=texelFetch(uPal,ivec2(int(ow)&255,int(ow)>>8),0).rgb; col=mix(col,pc,.78);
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
  const owner = new Uint16Array(W * H);
  const dirtyRows = new Set();
  const view = { zoom: 1, cx: W / 2, cy: H / 2, dpr: 1 };

  const api = {
    gl, owner, view,
    /** colors: array of [r,g,b] 0..255 indexed by nation id (index 0 unused); up to 1023 nations */
    setPalette(colors) {
      const pal = new Uint8Array(256 * 4 * 4);
      for (let i = 1; i < colors.length && i < 1024; i++) pal.set([colors[i][0], colors[i][1], colors[i][2], 255], i * 4);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, palTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 4, gl.RGBA, gl.UNSIGNED_BYTE, pal);
    },
    /** apply changed tiles (ids + final owners); the upload happens in draw() so several packets in a frame cost one pass */
    apply(tiles, owners) { for (let i = 0; i < tiles.length; i++) { owner[tiles[i]] = owners[i]; dirtyRows.add((tiles[i] / W) | 0); } },
    clearOwners() { owner.fill(0); for (let y = 0; y < H; y++) dirtyRows.add(y); },
    resize() {
      const r = Math.min(devicePixelRatio || 1, +(localStorage.getItem("fcres") || 1.5)); view.dpr = r;
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * r)); canvas.height = Math.max(1, Math.floor(canvas.clientHeight * r));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    fit() { api.resize(); view.zoom = Math.min(canvas.width / W, canvas.height / H); view.cx = W / 2; view.cy = H / 2; },
    zoomBy(k) { view.zoom = Math.max(.2, Math.min(40, view.zoom * k)); },
    pan(dxPx, dyPx) { view.cx -= dxPx * view.dpr / view.zoom; view.cy -= dyPx * view.dpr / view.zoom; },
    /** screen (css px) -> map tile */
    tileAt(sx, sy) { const x = (sx * view.dpr - canvas.width / 2) / view.zoom + view.cx, y = (sy * view.dpr - canvas.height / 2) / view.zoom + view.cy; return [Math.floor(x), Math.floor(y)]; },
    draw() {
      let uploadMs = 0;
      if (dirtyRows.size) {
        const u0 = performance.now();
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ownerTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        for (const y of dirtyRows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, owner, y * W);
        dirtyRows.clear(); uploadMs = performance.now() - u0;
      }
      gl.uniform2f(U("uCam"), view.cx, view.cy); gl.uniform1f(U("uZoom"), view.zoom); gl.uniform2f(U("uView"), canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return uploadMs;
    },
  };
  return api;
}

/** pointer pan/zoom (mouse drag, wheel, two-finger pinch) wired to a territory renderer */
export function attachControls(canvas, t, onTap) {
  const ptrs = new Map(); let pinch = 0, down = null;
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); t.zoomBy(Math.exp(-e.deltaY * .0015)); }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; down = ptrs.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 } : null; });
  const up = (e) => {
    // a tap = one finger, barely moved, short: hands the map tile to onTap (spawn / attack)
    if (onTap && down && ptrs.size === 1 && down.moved < 6 && performance.now() - down.t < 500) onTap(...t.tileAt(e.clientX - canvas.getBoundingClientRect().left, e.clientY - canvas.getBoundingClientRect().top), e);
    down = null; ptrs.delete(e.pointerId); pinch = 0;
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    if (down) down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    if (ptrs.size === 1) { t.pan(e.clientX - p[0], e.clientY - p[1]); }
    else if (ptrs.size === 2) {
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) t.zoomBy(d / pinch); pinch = d; return;
    }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  });
}
