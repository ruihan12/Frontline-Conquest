// Spike: WebGL2 territory renderer. Ownership is a texture; one fragment shader colours land by owner, draws borders,
// and pans/zooms by uniforms. Only the rows the sim changed are uploaded each frame. The sim runs in a worker.
const qs = new URLSearchParams(location.search);
const MAP = qs.get("map") || "of_world4000";
const NATIONS = +(qs.get("nations") || 300);
const c = document.getElementById("c");
const hud = document.getElementById("hud");
const gl = c.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });

async function inflate(url) {
  const r = await fetch(url);
  const s = r.body.pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function mk(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

(async () => {
  const meta = await (await fetch(`../maps/upstream/${MAP}.json`)).json();
  const W = meta.width, H = meta.height;
  const codes = await inflate(`../maps/upstream/${MAP}.codes.bin`);

  const vs = mk(gl.VERTEX_SHADER, `#version 300 es
  out vec2 uv; void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); uv=p; gl_Position=vec4(p*2.-1.,0,1);}`);
  const fs = mk(gl.FRAGMENT_SHADER, `#version 300 es
  precision highp float; precision highp int; precision highp usampler2D;
  uniform usampler2D uOwner; uniform sampler2D uPal; uniform usampler2D uLand;
  uniform vec2 uMap; uniform vec2 uCam; uniform float uZoom; uniform vec2 uView;
  in vec2 uv; out vec4 o;
  uint own(ivec2 p){ return texelFetch(uOwner,p,0).r; }
  void main(){
    vec2 px=(uv-.5)*uView/uZoom+uCam; ivec2 t=ivec2(floor(px));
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
  }`);
  const prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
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
  const pal = new Uint8Array(256 * 4 * 4);
  for (let i = 1; i < 1024; i++) {
    const h = (i * 137.508) % 360, s = .65, l = .5, a = s * Math.min(l, 1 - l);
    const f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    pal.set([f(0) * 255, f(8) * 255, f(4) * 255, 255], i * 4);
  }
  tex(1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 256, 4, pal); gl.uniform1i(U("uPal"), 1);
  gl.uniform2f(U("uMap"), W, H);

  let zoom = 1; const cam = [W / 2, H / 2];
  const fit = () => {
    const r = Math.min(devicePixelRatio, 1.5);
    c.width = c.clientWidth * r; c.height = c.clientHeight * r; gl.viewport(0, 0, c.width, c.height);
    zoom = Math.min(c.width / W, c.height / H);
  };
  addEventListener("resize", fit); fit();
  c.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.max(.2, Math.min(40, zoom * Math.exp(-e.deltaY * .0015))); }, { passive: false });
  let drag = null;
  c.addEventListener("pointerdown", (e) => { drag = [e.clientX, e.clientY]; });
  addEventListener("pointerup", () => { drag = null; });
  addEventListener("pointermove", (e) => {
    if (!drag) return; const r = Math.min(devicePixelRatio, 1.5);
    cam[0] -= (e.clientX - drag[0]) * r / zoom; cam[1] -= (e.clientY - drag[1]) * r / zoom; drag = [e.clientX, e.clientY];
  });

  // sim in a worker; the changed tiles come back as transferred typed arrays
  const owner = new Uint16Array(W * H);
  const worker = new Worker("src/sim_worker.js");
  let pending = [], simMs = 0, tickCount = 0, uploaded = 0;
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "delta") { pending.push([new Uint32Array(m.tiles), new Uint16Array(m.owners)]); simMs = m.simMs; tickCount++; }
  };
  const land = new Uint8Array(codes.length); for (let i = 0; i < codes.length; i++) land[i] = codes[i] ? 1 : 0;
  worker.postMessage({ type: "init", w: W, h: H, land: land.buffer, nations: NATIONS }, [land.buffer]);

  const dts = []; let last = performance.now(), lastHud = last, upMs = 0;
  const frame = (now) => {
    const dt = now - last; last = now; dts.push(dt); if (dts.length > 600) dts.shift();
    const u0 = performance.now();
    if (pending.length) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ownerTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      const rows = new Set(); let n = 0;
      for (const [a, o] of pending) { n += a.length; for (let i = 0; i < a.length; i++) { owner[a[i]] = o[i]; rows.add((a[i] / W) | 0); } }
      for (const y of rows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, owner, y * W);
      uploaded += n; pending = [];
    }
    upMs = performance.now() - u0;
    gl.uniform2f(U("uCam"), cam[0], cam[1]); gl.uniform1f(U("uZoom"), zoom); gl.uniform2f(U("uView"), c.width, c.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (now - lastHud > 500) {
      lastHud = now;
      const s = [...dts].sort((a, b) => a - b), avg = dts.reduce((a, b) => a + b, 0) / dts.length;
      hud.textContent = `${MAP} ${W}x${H}  nations ${NATIONS}\nfps ${(1000 / avg).toFixed(0)}  p50 ${s[s.length >> 1].toFixed(1)}  p95 ${s[(s.length * .95) | 0].toFixed(1)}  max ${s[s.length - 1].toFixed(1)} ms\nsim(worker) ${simMs.toFixed(1)} ms/tick  ticks ${tickCount}  upload ${upMs.toFixed(2)} ms  tiles ${uploaded}`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
