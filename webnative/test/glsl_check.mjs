// GLSLANG_DIR=<folder with npm i @webgpu/glslang> node test/glsl_check.mjs src/territory.js : pulls the VS / FS template strings out and compiles them with glslang (Vulkan mode)
import fs from "node:fs"; import { createRequire } from "node:module";
const req = createRequire((process.env.GLSLANG_DIR || process.cwd()).replace(/\/?$/, "/"));
const glslang = await new Promise((res) => { const opts = { onRuntimeInitialized() { setTimeout(() => { delete opts.then; res(opts); }, 0); } }; req("@webgpu/glslang/dist/node-devel/glslang.js")(opts); });
const src = fs.readFileSync(process.argv[2], "utf8");
function vulkanize(s, stage) {
  s = s.replace("#version 300 es", "#version 450");
  const blockU = []; let bind = 1, loc = 0;
  s = s.replace(/^\s*uniform\s+([^;]+);/gm, (m, body) => {
    const parts = body.trim().split(/\s+/); const isSampler = parts.some((p) => /sampler/.test(p));
    if (isSampler) { const ty = parts.filter((p) => !["highp", "mediump", "lowp"].includes(p)); const names = body.slice(body.indexOf(ty[0]) + ty[0].length).split(",").map((x) => x.trim());
      return names.map((n) => `layout(set=0,binding=${bind++}) uniform ${ty[0]} ${n};`).join("\n"); }
    blockU.push(body.trim() + ";"); return "";
  });
  // a line with several uniforms separated by ';' on one line
  s = s.replace(/uniform\s+([a-z0-9]+)\s+(\w+)\s*;/g, (m) => m);
  const head = blockU.length ? `layout(set=0,binding=0) uniform U { ${blockU.join(" ")} };\n` : "";
  s = s.replace(/^(precision[^\n]*\n)/m, (m) => m + head);
  s = s.replace(/^\s*(in|out)\s+(vec[234]|float)\s+(\w+)\s*;/gm, (m, io, t, n) => `layout(location=${loc++}) ${io} ${t} ${n};`);
  s = s.replace(/gl_VertexID/g, "gl_VertexIndex");
  return s;
}
let fails = 0;
for (const [name, stage] of [["VS", "vertex"], ["FS", "fragment"]]) {
  const m = src.match(new RegExp("const " + name + " = `([\\s\\S]*?)`;")); if (!m) continue;
  let s = m[1].replace(/;\s*uniform/g, ";\nuniform").replace(/;[ \t]*(in|out) /g, ";\n$1 ");
  s = vulkanize(s, stage);
  if (process.env.SHOW) console.log(s);
  try { glslang.compileGLSL(s, stage, false); console.log(name, "ok"); } catch (e) { fails++; console.log(name, "FAIL", String(e).slice(0, 1500)); }
}
process.exit(fails ? 1 : 0);
