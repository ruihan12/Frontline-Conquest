// The cosmetic crate's 3D chest (client/ui/chest_view.gd): the studio's voxel chest, two OBJ meshes (body, lid) and one texture, drawn
// with raw WebGL on a transparent canvas from the same camera (fov 28, yaw 24 deg), ambient + one sun, linear-light shading like Godot.
// createChest(root) -> {canvas, tick(dt), pose(shake, lid, t), dispose()}; null when WebGL is missing (the caller keeps its flat icon).
const CAM_FOV = 28, CAM_POS = [0, 6.2, -18], CAM_AT = [0, 2.3, 0], BASE_YAW = 24, SCALE = 1.7012;
const m4 = {
  id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
  t: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  s: (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  rx(d) { const c = Math.cos((d * Math.PI) / 180), s = Math.sin((d * Math.PI) / 180); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
  ry(d) { const c = Math.cos((d * Math.PI) / 180), s = Math.sin((d * Math.PI) / 180); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
  rz(d) { const c = Math.cos((d * Math.PI) / 180), s = Math.sin((d * Math.PI) / 180); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
};
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye, at) { const f = norm(at.map((v, i) => v - eye[i])), r = norm(cross(f, [0, 1, 0])), u = cross(r, f); return [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]; }
function persp(fovDeg, asp, n, f) { const t = 1 / Math.tan((fovDeg * Math.PI) / 360); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]; }
function parseObj(text) {
  const v = [], vt = [], vn = [], out = [], cache = new Map(), idx = [];
  for (const ln of text.split("\n")) {
    const p = ln.trim().split(/\s+/);
    if (p[0] === "v") v.push([+p[1], +p[2], +p[3]]); else if (p[0] === "vt") vt.push([+p[1], 1 - +p[2]]); else if (p[0] === "vn") vn.push([+p[1], +p[2], +p[3]]);
    else if (p[0] === "f") {
      const ids = p.slice(1).map((s) => { let i = cache.get(s); if (i === undefined) { const [a, b, c] = s.split("/").map((x) => (x ? +x - 1 : -1)); i = out.length / 8; out.push(...v[a], ...(c >= 0 ? vn[c] : [0, 1, 0]), ...(b >= 0 ? vt[b] : [0, 0])); cache.set(s, i); } return i; });
      for (let k = 1; k + 1 < ids.length; k++) idx.push(ids[0], ids[k], ids[k + 1]);
    }
  }
  return { verts: new Float32Array(out), idx: new Uint16Array(idx) };
}
const VS = `attribute vec3 p;attribute vec3 n;attribute vec2 uv;uniform mat4 mvp;uniform mat4 mdl;varying vec3 vn;varying vec2 vuv;void main(){vn=mat3(mdl)*n;vuv=uv;gl_Position=mvp*vec4(p,1.0);}`;
const FS = `precision mediump float;varying vec3 vn;varying vec2 vuv;uniform sampler2D tex;uniform vec3 amb;uniform vec3 sun;uniform vec3 ldir;
void main(){vec4 t=texture2D(tex,vuv);vec3 lin=pow(t.rgb,vec3(2.2));float d=max(dot(normalize(vn),ldir),0.0);vec3 c=lin*(amb+sun*d);gl_FragColor=vec4(pow(c,vec3(1.0/2.2)),t.a);}`;
export function createChest(root, onReady, onLost) {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: false, antialias: true });
  if (!gl) return null;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); alive = false; canvas.remove(); onLost && onLost(); }); // (a stalled or evicted GPU context: the caller shows its flat icon again)
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  gl.useProgram(pr); gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0);
  const loc = (n) => gl.getUniformLocation(pr, n), at = (n) => gl.getAttribLocation(pr, n);
  // the room: ambient (150,146,150) x 0.9, sun at (-42, 200, 0) x 0.9 (Godot YXZ euler; light travels along its -Z)
  const lin = (x) => Math.pow(x / 255, 2.2), amb = [150, 146, 150].map((x) => lin(x) * 0.9);
  const sm = m4.mul(m4.ry(200), m4.rx(-42)), L = norm([sm[8], sm[9], sm[10]]); // toward the light (it travels along the node's -Z)
  gl.uniform3fv(loc("amb"), amb); gl.uniform3fv(loc("sun"), [0.9, 0.9, 0.9]); gl.uniform3fv(loc("ldir"), L);
  const view = lookAt(CAM_POS, CAM_AT), proj = persp(CAM_FOV, 1, 0.05, 100), vp = m4.mul(proj, view);
  const parts = []; let tex = null, alive = true, T = 0, every = 2.4, P = { y: 0, rz: 0, rx: 0, s: 1, lid: 0 }, manual = false;
  const rig = () => m4.mul(m4.mul(m4.mul(m4.t(0, P.y, 0), m4.ry(BASE_YAW)), m4.mul(m4.rx(P.rx), m4.rz(P.rz))), m4.s(P.s, P.s, P.s));
  function draw() {
    if (!alive || !tex) return;
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const R = rig(), hinge = m4.mul(R, m4.mul(m4.t(0, 1.6667, 2.5), m4.rx(P.lid)));
    const models = [m4.mul(R, m4.mul(m4.t(0, 1.1667, 0), m4.s(SCALE, SCALE, SCALE))), m4.mul(hinge, m4.mul(m4.t(0, 3.1666 - 1.6667, -2.5), m4.s(SCALE, SCALE, SCALE)))];
    parts.forEach((part, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, part.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ib);
      for (const [name, size, off] of [["p", 3, 0], ["n", 3, 12], ["uv", 2, 24]]) { const a = at(name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 32, off); }
      gl.uniformMatrix4fv(loc("mvp"), false, m4.mul(vp, models[i])); gl.uniformMatrix4fv(loc("mdl"), false, models[i]);
      gl.drawElements(gl.TRIANGLES, part.n, gl.UNSIGNED_SHORT, 0);
    });
  }
  const dir = root; // the crate asset folder, with a trailing slash
  Promise.all(["chest_bottom.obj", "chest_lid.obj"].map((f) => fetch(dir + f).then((r) => r.text())).concat([new Promise((ok, no) => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => ok(im); im.onerror = no; im.src = dir + "chest_tex.png"; })])).then(([a, b, im]) => {
    for (const o of [parseObj(a), parseObj(b)]) { const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, o.verts, gl.STATIC_DRAW); const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, o.idx, gl.STATIC_DRAW); parts.push({ vb, ib, n: o.idx.length }); }
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
    const pot = (im.width & (im.width - 1)) === 0 && (im.height & (im.height - 1)) === 0;
    if (pot) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); } else { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.uniform1i(loc("tex"), 0);
    draw(); onReady && onReady();
  }).catch(() => { onReady && onReady(new Error("chest assets")); });
  return {
    canvas, ready: () => !!tex,
    // the small views' life: a bob, and every `every` s a wiggle with the lid cracking (ChestView.tick)
    tick(dt) { if (manual) return; T += dt; P.y = Math.sin(T * 2) * 0.12; const w = T % every, dur = 0.7; if (w < dur) { const k = 1 - w / dur; P.rz = Math.sin(w * 32) * 5 * k; P.lid = Math.sin((w / dur) * Math.PI) * 14; } else { P.rz = 0; P.lid = 0; } draw(); },
    pose(shake, lid, t) { manual = true; P = { y: 0, rz: Math.sin(t * 55) * 7 * shake, rx: Math.sin(t * 43 + 1) * 3 * shake, s: 1 + 0.04 * shake, lid: lid * 118 }; draw(); },
    dispose() { alive = false; const e = gl.getExtension("WEBGL_lose_context"); e && e.loseContext(); },
  };
}
