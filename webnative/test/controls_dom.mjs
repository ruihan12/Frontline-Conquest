// node test/controls_dom.mjs (JSDOM_DIR=<folder with jsdom@20>): the map pointer rules of client/map/map_input.gd on
// src/territory.js attachControls + src/camera.js: a tap inside the slop, a drag past it, a stop press on a coasting
// map, a touch long press. Fails (exit 1) on any miss.
import { createRequire } from "node:module";
const { JSDOM } = createRequire((process.env.JSDOM_DIR || process.cwd()) + "/")("jsdom");
const dom = new JSDOM("<!doctype html><body><canvas></canvas></body>");
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);
const { attachControls } = await import("../src/territory.js");
const { createCamera } = await import("../src/camera.js");
const canvas = dom.window.document.querySelector("canvas"); canvas.getBoundingClientRect = () => ({ left: 0, top: 0 }); canvas.setPointerCapture = () => {};
const terr = { view: { cx: 1000, cy: 500, zoom: 4, dpr: 1 }, tileAt: (x, y) => [Math.floor(x), Math.floor(y)] };
terr.camera = createCamera(terr, 2000, 1000); terr.camera.viewport(1600, 900); terr.camera.fit(); terr.camera.zoomBy(4); for (let i = 0; i < 60; i++) terr.camera.tick(1 / 60);
const taps = [], holds = []; attachControls(canvas, terr, (x, y) => taps.push([x, y]), (x, y) => holds.push([x, y]), {});
const ev = (type, x, y, id = 1, pt = "mouse", extra = {}) => { const e = new dom.window.Event(type, { bubbles: true }); Object.assign(e, { clientX: x, clientY: y, pointerId: id, pointerType: pt, button: 0 }, extra); canvas.dispatchEvent(e); };
let fails = 0; const check = (name, ...oks) => { const ok = oks.every(Boolean); if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + name); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 1. a 4 px wobble is a tap, the map stays put
let cx = terr.view.cx; ev("pointerdown", 100, 100); ev("pointermove", 103, 102); ev("pointerup", 103, 102);
check("tap inside the slop, map still", taps.length === 1, terr.view.cx === cx);
// 2. a 60 px drag pans, no tap
cx = terr.view.cx; ev("pointerdown", 100, 100); for (let i = 1; i <= 6; i++) { await wait(10); ev("pointermove", 100 + i * 10, 100); } ev("pointerup", 160, 100);
check("drag past the slop pans, no tap", terr.view.cx < cx, taps.length === 1);
// 3. a press while coasting stops the map and does not tap
const coasting = terr.camera.moving(30); ev("pointerdown", 300, 300); ev("pointerup", 300, 300);
check("a press on a coasting map stops it, no tap", coasting, taps.length === 1, !terr.camera.moving(30));
// 4. touch held 500 ms: long press, no tap
ev("pointerdown", 400, 400, 2, "touch"); await wait(560); ev("pointerup", 400, 400, 2, "touch");
check("touch long press, no tap", holds.length === 1, taps.length === 1);
console.log(fails ? `CONTROLS_TEST FAIL ${fails}` : "CONTROLS_TEST PASS"); process.exit(fails ? 1 : 0);
