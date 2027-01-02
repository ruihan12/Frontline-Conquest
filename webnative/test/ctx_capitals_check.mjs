// ctx.capitals_on() exists and follows HELLO capital_resume (v1.2.4.19 put it on the state only: the spawn overlay threw on every match)
const noop = () => {}; const el = () => new Proxy(noop, { get: (_t, k) => (k === "style" || k === "dataset" || k === "classList" ? el() : k === "length" ? 0 : el()), apply: () => el(), set: () => true });
globalThis.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop }; globalThis.location ??= { search: "", href: "http://x/" };
globalThis.window ??= globalThis; globalThis.navigator ??= { maxTouchPoints: 0, userAgent: "node" }; globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop });
globalThis.document ??= { createElement: el, body: el(), documentElement: el(), head: el(), addEventListener: noop, querySelector: () => null, getElementById: () => null, fonts: { load: async () => {}, add: noop } };
globalThis.innerWidth = 1600; globalThis.innerHeight = 900; globalThis.devicePixelRatio = 1; globalThis.addEventListener ??= noop;
const { createState, createCtx } = await import("../src/ui/ctx.js");
let bad = 0; const eq = (n, a, b) => { if (a !== b) { bad++; console.log("FAIL", n, a, b); } };
try {
  const st = createState(); const ctx = createCtx(st, {});
  eq("is function", typeof ctx.capitals_on, "function");
  eq("no hello yet", ctx.capitals_on(), true);
  st.raw.hello = { capital_resume: false }; eq("capitals off", ctx.capitals_on(), false);
  st.raw.hello = { capital_resume: true }; eq("capitals on", ctx.capitals_on(), true);
  st.raw.hello = {}; eq("field absent (older server)", ctx.capitals_on(), true);
} catch (e) { bad++; console.log("FAIL threw", e.message); }
console.log(bad ? "FAIL" : "PASS ctx_capitals_check"); process.exit(bad ? 1 : 0);
