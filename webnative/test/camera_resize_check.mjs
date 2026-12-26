// node test/camera_resize_check.mjs : a window resize keeps the camera's centre and zoom (clamped), it no longer fits the whole world
import { createCamera } from "../src/camera.js";
const terr = { view: { cx: 0, cy: 0, zoom: 1 }, sync() {}, gl: null }; let fails = 0;
const ok = (b, s) => { console.log(b ? "  ok  " : "  FAIL", s); if (!b) fails++; };
const cam = createCamera(terr, 4000, 2000); cam.viewport(1600, 900); cam.fit();
const fitScale = cam.scale; cam.zoomBy ? 0 : 0;
cam.focus ? 0 : 0;
// zoom in by hand: scale is the closure value, reach it via pan/zoom API
cam.zoomBy(4, [800, 450]); for (let i = 0; i < 200; i++) cam.tick(0.016);
const s0 = cam.scale, cx0 = terr.view.cx, cy0 = terr.view.cy;
cam.viewport(1500, 900); cam.refit();
ok(Math.abs(cam.scale - s0) < 1e-9, `zoom kept on a small resize (${s0.toFixed(3)} -> ${cam.scale.toFixed(3)})`);
ok(Math.abs(terr.view.cx - cx0) < 1 && Math.abs(terr.view.cy - cy0) < 1, "centre kept");
ok(cam.scale > fitScale * 1.5, "not snapped back to the whole world");
console.log(fails ? "CAMERA FAIL" : "CAMERA PASS"); process.exit(fails ? 1 : 0);
