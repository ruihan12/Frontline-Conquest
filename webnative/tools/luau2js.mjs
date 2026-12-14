// Luau -> JS transpiler for the sim modules in luau/sim/Core (the subset those files use).
//   node tools/luau2js.mjs <outdir> <file.luau>...
// Output: one ES module per input, `export default function (R, require) { ... return M }`, run with src/sim/luart.js.
// Semantics kept: tables (LT: array part 1..n plus a Map), nil = undefined, Lua truthiness, floor // and %, bit32 on u32,
// metatables with __index, multiple return values (functions whose name is seen with `return a, b` anywhere), 0-based
// arrays are just tables with key 0. Type annotations, casts and `type` declarations are skipped.
import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- lexer
const KW = new Set(["and","break","do","else","elseif","end","false","for","function","if","in","local","nil","not","or","repeat","return","then","true","until","while"]);
function lex(src, file) {
  const t = []; let i = 0, line = 1; const n = src.length;
  const push = (k, v) => t.push({ k, v, line });
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "-" && src[i + 1] === "-") {
      i += 2;
      if (src[i] === "[") { const m = /^\[(=*)\[/.exec(src.slice(i, i + 20)); if (m) { const close = "]" + m[1] + "]"; const e = src.indexOf(close, i); const body = src.slice(i, e + close.length); line += (body.match(/\n/g) || []).length; i = e + close.length; continue; } }
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) { let j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++; const w = src.slice(i, j); push(KW.has(w) ? "kw" : "name", w); i = j; continue; }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1]))) {
      let m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|[0-9_]*\.?[0-9_]*([eE][+-]?[0-9]+)?)/.exec(src.slice(i));
      let s = m[0].replace(/_/g, ""); i += m[0].length;
      if (/^0[bB]/.test(s)) s = String(parseInt(s.slice(2), 2));
      push("num", s); continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, out = "";
      while (src[j] !== c) {
        if (src[j] === "\\") { const d = src[j + 1]; j += 2; if (d === "n") out += "\n"; else if (d === "t") out += "\t"; else if (d === "r") out += "\r"; else if (d === "0") out += "\0"; else if (d === "x") { out += String.fromCharCode(parseInt(src.slice(j, j + 2), 16)); j += 2; } else out += d; }
        else out += src[j++];
      }
      push("str", out); i = j + 1; continue;
    }
    if (c === "[" ) { const m = /^\[(=*)\[/.exec(src.slice(i, i + 20)); if (m) { const close = "]" + m[1] + "]"; const e = src.indexOf(close, i + m[0].length); push("str", src.slice(i + m[0].length, e)); line += (src.slice(i, e).match(/\n/g) || []).length; i = e + close.length; continue; } }
    const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
    if (three === "..." ) { push("op", "..."); i += 3; continue; }
    if (three === "//=" || three === "..=") { push("op", three); i += 3; continue; }
    if (["==","~=","<=",">=","..","//","::","+=","-=","*=","/=","%=","^=","->"].includes(two)) { push("op", two); i += 2; continue; }
    push("op", c); i++;
  }
  push("eof", "<eof>");
  return t;
}

// ---------------------------------------------------------------- parser
class P {
  constructor(toks, file) { this.t = toks; this.p = 0; this.file = file; this.vecNames = new Set(); this.vecFns = new Set(); }
  vecType() { const a = this.cur, b = this.t[this.p + 1]; return a.k === "name" && a.v === "vector" && !(b.k === "op" && (b.v === "." || b.v === "?")); }
  get cur() { return this.t[this.p]; }
  is(k, v) { const c = this.cur; return c.k === k && (v === undefined || c.v === v); }
  isop(v) { return this.is("op", v); }
  iskw(v) { return this.is("kw", v); }
  next() { return this.t[this.p++]; }
  err(m) { throw new Error(`${this.file}:${this.cur.line}: ${m} (at '${this.cur.v}')`); }
  eat(k, v) { if (!this.is(k, v)) this.err(`expected ${v || k}`); return this.next(); }
  tryop(v) { if (this.isop(v)) { this.p++; return true; } return false; }
  trykw(v) { if (this.iskw(v)) { this.p++; return true; } return false; }
  name() { if (!this.is("name")) this.err("expected name"); return this.next().v; }

  // ---- types (skipped)
  skipType() {
    for (;;) {
      this.tryop("?");
      if (this.is("name") || this.iskw("nil")) {
        const w = this.next().v;
        if (w === "typeof" && this.isop("(")) { this.skipBal("(", ")"); }
        else { while (this.isop(".")) { this.p++; this.name(); } if (this.isop("<")) this.skipBal("<", ">"); }
      } else if (this.isop("{")) this.skipBal("{", "}");
      else if (this.isop("(")) { this.skipBal("(", ")"); if (this.tryop("->")) { this.skipType(); return; } }
      else if (this.is("str") || this.iskw("true") || this.iskw("false")) this.next();
      else this.err("bad type");
      while (this.isop("?")) this.p++;
      if (this.isop("|") || this.isop("&")) { this.p++; continue; }
      if (this.isop("->")) { this.p++; this.skipType(); return; }
      break;
    }
  }
  skipBal(o, c) { let d = 0; do { const x = this.next(); if (x.k === "op") { if (x.v === o) d++; else if (x.v === c) d--; else if (o === "<" && x.v === "->") {} } if (x.k === "eof") this.err("unbalanced"); } while (d > 0); }
  skipGenerics() { if (this.isop("<")) this.skipBal("<", ">"); }

  // ---- blocks and statements
  block() {
    const body = [];
    for (;;) {
      if (this.is("eof") || this.iskw("end") || this.iskw("else") || this.iskw("elseif") || this.iskw("until")) break;
      if (this.iskw("return")) { this.p++; let es = []; if (!(this.is("eof") || this.iskw("end") || this.iskw("else") || this.iskw("elseif") || this.iskw("until") || this.isop(";"))) es = this.exprlist(); this.tryop(";"); body.push({ t: "return", es }); break; }
      const s = this.stat(); if (s) body.push(s);
    }
    return body;
  }
  stat() {
    const L = this.cur.line;
    if (this.tryop(";")) return null;
    if (this.iskw("local")) {
      this.p++;
      if (this.trykw("function")) { const n = this.name(); const f = this.funcbody(false, n); return { t: "localfn", n, f }; }
      const names = []; do { const nm = this.name(); names.push(nm); if (this.tryop(":")) { if (this.vecType()) this.vecNames.add(nm); this.skipType(); } } while (this.tryop(","));
      let es = []; if (this.tryop("=")) es = this.exprlist();
      return { t: "local", names, es, L };
    }
    if (this.is("name", "export") || this.is("name", "type")) {
      const save = this.p; const w = this.next().v;
      if (w === "export" && this.is("name", "type")) this.next();
      else if (w === "export") { this.p = save; }
      if (this.is("name") && this.t[this.p + 1] && (this.t[this.p + 1].v === "=" || this.t[this.p + 1].v === "<") && (w === "export" || w === "type")) {
        this.name(); this.skipGenerics(); this.eat("op", "="); this.skipType(); return null;
      }
      this.p = save;
    }
    if (this.trykw("function")) {
      let target = { t: "name", n: this.name() }; let isMethod = false; let fname = target.n;
      while (this.isop(".") || this.isop(":")) { const colon = this.next().v === ":"; const k = this.name(); fname = k; target = { t: "index", o: target, k: { t: "str", v: k } }; if (colon) { isMethod = true; break; } }
      const f = this.funcbody(isMethod, fname);
      return { t: "assign", targets: [target], es: [f], L };
    }
    if (this.trykw("if")) {
      const arms = []; const c = this.expr(); this.eat("kw", "then"); arms.push({ c, b: this.block() }); let els = null;
      for (;;) { if (this.trykw("elseif")) { const c2 = this.expr(); this.eat("kw", "then"); arms.push({ c: c2, b: this.block() }); } else if (this.trykw("else")) { els = this.block(); } else break; }
      this.eat("kw", "end"); return { t: "if", arms, els };
    }
    if (this.trykw("while")) { const c = this.expr(); this.eat("kw", "do"); const b = this.block(); this.eat("kw", "end"); return { t: "while", c, b }; }
    if (this.trykw("repeat")) { const b = this.block(); this.eat("kw", "until"); const c = this.expr(); return { t: "repeat", b, c }; }
    if (this.trykw("for")) {
      const n1 = this.name();
      if (this.isop("=")) { this.p++; const a = this.expr(); this.eat("op", ","); const b = this.expr(); let s = null; if (this.tryop(",")) s = this.expr(); this.eat("kw", "do"); const body = this.block(); this.eat("kw", "end"); return { t: "fornum", v: n1, a, b, s, body }; }
      const names = [n1]; while (this.tryop(",")) names.push(this.name());
      this.eat("kw", "in"); const es = this.exprlist(); this.eat("kw", "do"); const body = this.block(); this.eat("kw", "end"); return { t: "forin", names, es, body };
    }
    if (this.trykw("do")) { const b = this.block(); this.eat("kw", "end"); return { t: "do", b }; }
    if (this.trykw("break")) return { t: "break" };
    if (this.is("name", "continue")) { this.p++; return { t: "continue" }; }
    // expression statement / assignment
    const e = this.suffixed();
    if (this.isop("=") || this.isop(",")) {
      const targets = [e]; while (this.tryop(",")) targets.push(this.suffixed()); this.eat("op", "="); const es = this.exprlist(); return { t: "assign", targets, es, L };
    }
    for (const op of ["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="]) if (this.isop(op)) { this.p++; const v = this.expr(); return { t: "compound", op: op.slice(0, -1), target: e, v, L }; }
    if (e.t !== "call" && e.t !== "mcall") this.err("syntax error (statement)");
    return { t: "exprstat", e };
  }
  funcbody(isMethod, name) {
    this.skipGenerics(); this.eat("op", "(");
    const params = isMethod ? ["self"] : []; let vararg = false;
    if (!this.isop(")")) do { if (this.isop("...")) { this.p++; vararg = true; if (this.tryop(":")) this.skipType(); break; } const pn = this.name(); params.push(pn); if (this.tryop(":")) { if (this.vecType()) this.vecNames.add(pn); this.skipType(); } } while (this.tryop(","));
    this.eat("op", ")");
    if (this.tryop(":")) { if (this.vecType() && name) this.vecFns.add(name); this.skipType(); }
    const body = this.block(); this.eat("kw", "end");
    return { t: "function", params, vararg, body, name };
  }
  exprlist() { const es = [this.expr()]; while (this.tryop(",")) es.push(this.expr()); return es; }

  // ---- expressions (precedence climbing)
  expr(minp = 0) {
    let l;
    if (this.iskw("not") || this.isop("-") || this.isop("#")) { const op = this.next().v; const o = this.expr(UNARY_P); l = { t: "un", op, o }; }
    else l = this.simple();
    for (;;) {
      const c = this.cur; let op = null;
      if (c.k === "op" || c.k === "kw") op = c.v;
      const bp = BIN[op]; if (!bp || (c.k === "kw" && op !== "and" && op !== "or") || (c.k === "op" && op === "and")) break;
      if (bp[0] < minp) break;
      this.p++;
      const r = this.expr(bp[2] ? bp[0] : bp[0] + 1);
      l = { t: "bin", op, l, r };
    }
    return l;
  }
  simple() {
    const c = this.cur;
    let e;
    if (c.k === "num") { this.p++; e = { t: "num", v: c.v }; }
    else if (c.k === "str") { this.p++; e = { t: "str", v: c.v }; }
    else if (this.trykw("nil")) e = { t: "nil" };
    else if (this.trykw("true")) e = { t: "true" };
    else if (this.trykw("false")) e = { t: "false" };
    else if (this.isop("...")) { this.p++; e = { t: "vararg" }; }
    else if (this.isop("{")) e = this.tablecons();
    else if (this.trykw("function")) e = this.funcbody(false, "");
    else if (this.iskw("if")) {
      this.p++; const c1 = this.expr(); this.eat("kw", "then"); const a = this.expr(); const arms = [{ c: c1, e: a }]; let els;
      for (;;) { if (this.trykw("elseif")) { const c2 = this.expr(); this.eat("kw", "then"); arms.push({ c: c2, e: this.expr() }); } else { this.eat("kw", "else"); els = this.expr(); break; } }
      e = { t: "ifexp", arms, els }; return e;
    }
    else e = this.suffixed();
    if (e.t === "num" || e.t === "str" || e.t === "nil" || e.t === "true" || e.t === "false" || e.t === "vararg" || e.t === "table" || e.t === "function") { /* may be followed by :: cast */ }
    while (this.isop("::")) { this.p++; this.skipType(); }
    return e;
  }
  primary() {
    if (this.is("name")) return { t: "name", n: this.next().v };
    if (this.tryop("(")) { const e = this.expr(); this.eat("op", ")"); while (this.isop("::")) { this.p++; this.skipType(); } return { t: "paren", e }; }
    this.err("unexpected token");
  }
  suffixed() {
    let e = this.primary();
    for (;;) {
      if (this.isop(".")) { this.p++; e = { t: "index", o: e, k: { t: "str", v: this.name() } }; }
      else if (this.isop("[")) { this.p++; const k = this.expr(); this.eat("op", "]"); e = { t: "index", o: e, k }; }
      else if (this.isop(":") ) { this.p++; const m = this.name(); const args = this.callargs(); e = { t: "mcall", o: e, m, args, L: this.cur.line }; }
      else if (this.isop("(") || this.isop("{") || this.is("str")) { const args = this.callargs(); e = { t: "call", f: e, args, L: this.cur.line }; }
      else if (this.isop("::")) { this.p++; this.skipType(); }
      else break;
    }
    return e;
  }
  callargs() {
    if (this.is("str")) return [{ t: "str", v: this.next().v }];
    if (this.isop("{")) return [this.tablecons()];
    this.eat("op", "("); let a = []; if (!this.isop(")")) a = this.exprlist(); this.eat("op", ")"); return a;
  }
  tablecons() {
    this.eat("op", "{"); const items = [];
    while (!this.isop("}")) {
      if (this.isop("[")) { this.p++; const k = this.expr(); this.eat("op", "]"); this.eat("op", "="); items.push({ k, v: this.expr() }); }
      else if (this.is("name") && this.t[this.p + 1].k === "op" && this.t[this.p + 1].v === "=") { const k = this.next().v; this.p++; items.push({ k: { t: "str", v: k }, v: this.expr() }); }
      else items.push({ k: null, v: this.expr() });
      if (!this.tryop(",") && !this.tryop(";")) break;
    }
    this.eat("op", "}"); return { t: "table", items };
  }
}
// [left bp, _, rightAssoc]
const BIN = { or: [1, 0, false], and: [2, 0, false], "<": [3, 0], ">": [3, 0], "<=": [3, 0], ">=": [3, 0], "~=": [3, 0], "==": [3, 0], "..": [5, 0, true], "+": [6, 0], "-": [6, 0], "*": [7, 0], "/": [7, 0], "//": [7, 0], "%": [7, 0], "^": [10, 0, true] };
const UNARY_P = 9;

// ---------------------------------------------------------------- codegen
const JSRES = new Set(["new","class","var","let","const","default","delete","switch","case","this","void","with","yield","await","function","typeof","instanceof","import","export","extends","super","static","enum","interface","package","private","protected","public","implements","try","catch","finally","throw","null","undefined","NaN","Infinity","arguments","eval","Math","Map","Array","Object","Number","String","R","require","LT","T","Boolean","Error","Symbol","Set","Date"]);
const LIBS = new Set(["math","table","string","buffer","bit32","os","utf8","setmetatable","getmetatable","pcall","select","unpack","tostring","tonumber","ipairs","pairs","next","rawget","rawset","rawequal","type","typeof","assert","error","print","warn","Vector2","Vector3","vector","Color3","Random","task","require_","game"]);

class Gen {
  constructor(file, multiNames, warns, vec) { this.vec = vec; this.file = file; this.multi = multiNames; this.warns = warns; this.sc = [new Map()]; this.used = new Map(); this.tmp = 0; this.out = []; this.fnTmps = []; }
  lookup(n) { for (let i = this.sc.length - 1; i >= 0; i--) if (this.sc[i].has(n)) return this.sc[i].get(n); return null; }
  declare(n) {
    let c = this.used.get(n) || 0; this.used.set(n, c + 1);
    let j = c === 0 ? n : `${n}$${c}`; if (JSRES.has(j)) j = `${j}$`;
    this.sc[this.sc.length - 1].set(n, j); return j;
  }
  push() { this.sc.push(new Map()); } pop() { this.sc.pop(); }
  newtmp() { const t = `$t${this.tmp++}`; this.fnTmps[this.fnTmps.length - 1].add(t); return t; }

  isVec(e) {
    switch (e.t) {
      case "name": return this.vec.names.has(e.n);
      case "paren": return this.isVec(e.e);
      case "index": return e.o.t === "name" && this.vec.names.has(e.o.n + "[]");
      case "call": { const f = e.f; const nm = f.t === "name" ? f.n : f.t === "index" && f.k.t === "str" ? f.k.v : null; return nm === "vcreate" || nm === "create" && f.o && f.o.t === "name" && f.o.n === "vector" || (f.t === "index" && f.o.t === "name" && f.o.n === "Vector2" && nm === "new") || (nm && this.vec.fns.has(nm)); }
      case "bin": return ["+", "-", "*", "/"].includes(e.op) && (this.isVec(e.l) || this.isVec(e.r));
      case "un": return e.op === "-" && this.isVec(e.o);
      case "ifexp": return this.isVec(e.els);
    }
    return false;
  }
  isMultiCall(e) {
    if (e.t === "call") { const f = e.f; const nm = f.t === "name" ? f.n : f.t === "index" && f.k.t === "str" ? f.k.v : null; return nm && this.multi.has(nm); }
    if (e.t === "mcall") return this.multi.has(e.m);
    return false;
  }
  truthy(e) {
    // JS boolean when the node is known to produce one
    if (e.t === "true" || e.t === "false") return this.ex(e);
    if (e.t === "un" && e.op === "not") return `!${this.cond(e.o)}`;
    if (e.t === "bin" && ["<", ">", "<=", ">=", "~=", "=="].includes(e.op)) return this.ex(e);
    if (e.t === "bin" && (e.op === "and" || e.op === "or") && this.isBool(e)) return `(${this.cond(e.l)} ${e.op === "and" ? "&&" : "||"} ${this.cond(e.r)})`;
    return `T(${this.ex(e)})`;
  }
  cond(e) { return this.truthy(e); }
  isBool(e) {
    if (e.t === "true" || e.t === "false") return true;
    if (e.t === "un" && e.op === "not") return true;
    if (e.t === "bin" && ["<", ">", "<=", ">=", "~=", "=="].includes(e.op)) return true;
    if (e.t === "bin" && (e.op === "and" || e.op === "or")) return this.isBool(e.l) && this.isBool(e.r);
    if (e.t === "paren") return this.isBool(e.e);
    return false;
  }
  ex1(e) { const s = this.ex(e); return this.isMultiCall(e) ? `R.f1(${s})` : s; }
  ex(e) {
    switch (e.t) {
      case "num": return /^0[xX]/.test(e.v) ? String(Number(e.v)) : (e.v.startsWith(".") ? "0" + e.v : e.v);
      case "str": return JSON.stringify(e.v);
      case "nil": return "undefined";
      case "true": return "true"; case "false": return "false";
      case "vararg": return "va[0]";
      case "paren": return (this.isMultiCall(e.e) || (e.e.t === "call" && e.e.f.t === "name" && ["select", "unpack", "next", "pcall"].includes(e.e.f.n))) ? `R.f1(${this.ex(e.e)})` : `(${this.ex(e.e)})`;
      case "name": { const l = this.lookup(e.n); if (l) return l; if (LIBS.has(e.n)) return `R.${e.n}`; if (e.n === "require") return "require"; this.warns.add(`${this.file}: global ${e.n}`); return `R.g.${e.n}`; }
      case "index": return `R.idx(${this.ex1(e.o)}, ${this.ex1(e.k)})`;
      case "call": return this.call(e);
      case "mcall": { const args = this.args(e.args); return `R.callm(${this.ex1(e.o)}, ${JSON.stringify(e.m)}${args ? ", " + args : ""})`; }
      case "function": return this.fn(e);
      case "table": return this.table(e);
      case "un": {
        if (e.op === "not") return `!${this.cond(e.o)}`;
        if (e.op === "-") return `(-${this.ex1(e.o)})`;
        return `R.len(${this.ex1(e.o)})`;
      }
      case "ifexp": { let s = ""; for (const a of e.arms) s += `${this.cond(a.c)} ? ${this.ex1(a.e)} : `; return `(${s}${this.ex1(e.els)})`; }
      case "bin": return this.bin(e);
    }
    throw new Error("ex " + e.t);
  }
  bin(e) {
    const { op } = e;
    if (op === "and" || op === "or") {
      if (this.isBool(e.l)) { const l = this.cond(e.l); return op === "and" ? `(${l} ? ${this.ex1(e.r)} : false)` : `(${l} ? true : ${this.ex1(e.r)})`; }
      const t = this.newtmp();
      return op === "and" ? `(T(${t} = ${this.ex1(e.l)}) ? ${this.ex1(e.r)} : ${t})` : `(T(${t} = ${this.ex1(e.l)}) ? ${t} : ${this.ex1(e.r)})`;
    }
    const l = this.ex1(e.l), r = this.ex1(e.r);
    if (["+", "-", "*", "/"].includes(op) && (this.isVec(e.l) || this.isVec(e.r))) return `R.v${{ "+": "add", "-": "sub", "*": "mul", "/": "div" }[op]}(${l}, ${r})`;
    switch (op) {
      case "==": return `(${l} === ${r})`; case "~=": return `(${l} !== ${r})`;
      case "<": case ">": case "<=": case ">=": return `(${l} ${op} ${r})`;
      case "+": case "-": case "*": return `(${l} ${op} ${r})`;
      case "/": return `(${l} / ${r})`;
      case "//": return `Math.floor(${l} / ${r})`;
      case "%": return `R.mod(${l}, ${r})`;
      case "^": return `Math.pow(${l}, ${r})`;
      case "..": return `R.cat(${l}, ${r})`;
    }
    throw new Error("bin " + op);
  }
  args(args) {
    return args.map((a, i) => i === args.length - 1 && (this.isMultiCall(a) || a.t === "vararg") ? (a.t === "vararg" ? "...va" : `...R.mv(${this.ex(a)})`) : this.ex1(a)).join(", ");
  }
  call(e) {
    const f = e.f;
    if (f.t === "name" && f.n === "require" && !this.lookup("require")) return `require(${this.ex(e.args[0])})`;
    if (f.t === "index" && f.k.t === "str" && f.o.t === "name" && !this.lookup(f.o.n) && LIBS.has(f.o.n)) {
      // library function: R.math.max(...)
      return `R.${f.o.n}.${f.k.v}(${this.args(e.args)})`;
    }
    if (f.t === "index" && f.k.t === "str" && f.k.v === "yield" && f.o.t === "name" && f.o.n === "coroutine" && !this.lookup("coroutine")) return "(yield)";
    const nm = f.t === "name" ? f.n : f.t === "index" && f.k.t === "str" ? f.k.v : null, call = `R.call(${this.ex1(f)}${e.args.length ? ", " + this.args(e.args) : ""})`;
    return this.yn && nm && this.yn.has(nm) ? `(yield* ${call})` : call;
  }
  fn(f) {
    this.push(); this.fnTmps.push(new Set());
    const ps = f.params.map(p => this.declare(p));
    if (f.vararg) ps.push("...va");
    const body = this.blockStr(f.body, true);
    const tmps = [...this.fnTmps.pop()];
    this.pop();
    if (f.gen) return `(function* (${ps.join(", ")}) {${tmps.length ? ` let ${tmps.join(", ")};` : ""}\n${body}})`;
    return `((${ps.join(", ")}) => {${tmps.length ? ` let ${tmps.join(", ")};` : ""}\n${body}})`;
  }
  table(e) {
    if (!e.items.length) return "R.tbl()";
    const arr = [], kv = []; let pos = 0;
    e.items.forEach((it, i) => {
      if (it.k) kv.push(`[${this.ex1(it.k)}, ${this.ex1(it.v)}]`);
      else if (i === e.items.length - 1 && (this.isMultiCall(it.v) || it.v.t === "vararg")) arr.push(it.v.t === "vararg" ? "...va" : `...R.mv(${this.ex(it.v)})`);
      else arr.push(this.ex1(it.v));
    });
    return `R.tbl([${arr.join(", ")}]${kv.length ? ", [" + kv.join(", ") + "]" : ""})`;
  }
  target(t, v) {
    if (t.t === "name") { const l = this.lookup(t.n); if (l) return `${l} = ${v};`; this.warns.add(`${this.file}: assign global ${t.n}`); return `R.g.${t.n} = ${v};`; }
    if (t.t === "index") return `R.set(${this.ex1(t.o)}, ${this.ex1(t.k)}, ${v});`;
    throw new Error("bad target");
  }
  blockStr(stmts, isFn) { const s = stmts.map(x => this.st(x)).join("\n"); return s; }
  inner(stmts) { this.push(); const s = this.blockStr(stmts); this.pop(); return s; }
  st(s) {
    switch (s.t) {
      case "local": {
        const rhs = this.explist(s.es, s.names.length);
        const names = s.names.map(n => this.declare(n));
        if (s.names.length === 1 && s.es.length === 1 && this.isVec(s.es[0])) this.vec.names.add(s.names[0]);
        if (s.names.length === 1) return `let ${names[0]}${rhs.length ? " = " + rhs[0] : ""};`;
        if (rhs.multi) return `let [${names.join(", ")}] = R.mvn(${rhs.multi}, ${names.length});`;
        return `let ${names.map((n, i) => `${n}${rhs[i] !== undefined ? " = " + rhs[i] : ""}`).join(", ")};`;
      }
      case "localfn": { const n = this.declare(s.n); return `let ${n}; ${n} = ${this.fn(s.f)};`; }
      case "assign": {
        if (s.targets.length === 1 && s.es.length === 1) return this.target(s.targets[0], this.ex1(s.es[0]));
        const rhs = this.explist(s.es, s.targets.length);
        const tmps = s.targets.map(() => this.newtmp());
        if (rhs.multi) return `[${tmps.join(", ")}] = R.mvn(${rhs.multi}, ${tmps.length}); ` + s.targets.map((t, i) => this.target(t, tmps[i])).join(" ");
        return tmps.map((t, i) => `${t} = ${rhs[i] !== undefined ? rhs[i] : "undefined"};`).join(" ") + " " + s.targets.map((t, i) => this.target(t, tmps[i])).join(" ");
      }
      case "compound": {
        const op = s.op; const v = this.ex1(s.v);
        const fnOf = (l, r) => op === "//" ? `Math.floor(${l} / ${r})` : op === "%" ? `R.mod(${l}, ${r})` : op === "^" ? `Math.pow(${l}, ${r})` : op === ".." ? `R.cat(${l}, ${r})` : `(${l} ${op} ${r})`;
        if (s.target.t === "name") { const l = this.lookup(s.target.n); if (!l) throw new Error("compound on global"); return `${l} = ${fnOf(l, v)};`; }
        const o = this.newtmp(), k = this.newtmp();
        return `${o} = ${this.ex1(s.target.o)}; ${k} = ${this.ex1(s.target.k)}; R.set(${o}, ${k}, ${fnOf(`R.idx(${o}, ${k})`, v)});`;
      }
      case "exprstat": return this.ex(s.e) + ";";
      case "return": {
        if (s.es.length === 0) return "return;";
        if (s.es.length === 1) { const e = s.es[0]; return `return ${e.t === "vararg" ? "va[0]" : this.ex(e)};`; }
        return `return R.mr([${this.args(s.es)}]);`;
      }
      case "if": {
        let out = "";
        s.arms.forEach((a, i) => { out += `${i ? " else " : ""}if (${this.cond(a.c)}) {\n${this.inner(a.b)}\n}`; });
        if (s.els) out += ` else {\n${this.inner(s.els)}\n}`;
        return out;
      }
      case "while": return `while (${this.cond(s.c)}) {\n${this.inner(s.b)}\n}`;
      case "repeat": { this.push(); const b = this.blockStr(s.b); const c = this.cond(s.c); this.pop(); if (/\bcontinue;/.test(b)) this.warns.add(`${this.file}: continue inside repeat`); return `do {\n${b}\nif (${c}) break;\n} while (true);`; }
      case "do": return `{\n${this.inner(s.b)}\n}`;
      case "break": return "break;";
      case "continue": return "continue;";
      case "fornum": {
        const a = this.ex1(s.a), b = this.ex1(s.b); this.push(); const v = this.declare(s.v); const lim = this.newtmp();
        let stepStr = "1", cmp = "<=";
        if (s.s) { const sv = s.s.t === "num" ? Number(s.s.v) : s.s.t === "un" && s.s.op === "-" && s.s.o.t === "num" ? -Number(s.s.o.v) : null; if (sv === null) { const st = this.newtmp(); const body = this.blockStr(s.body); this.pop(); return `${st} = ${this.ex1(s.s)}; for (let ${v} = ${a}, ${lim}_ = ${b}; ${st} > 0 ? ${v} <= ${lim}_ : ${v} >= ${lim}_; ${v} += ${st}) {\n${body}\n}`; } stepStr = String(sv); cmp = sv < 0 ? ">=" : "<="; }
        const body = this.blockStr(s.body); this.pop();
        return `${lim} = ${b}; for (let ${v} = ${a}; ${v} ${cmp} ${lim}; ${v} += ${stepStr}) {\n${body}\n}`;
      }
      case "forin": {
        // pairs(t) / ipairs(t) / t / generic iterator
        const e0 = s.es[0]; let iter;
        if (s.es.length === 1 && e0.t === "call" && e0.f.t === "name" && !this.lookup(e0.f.n) && (e0.f.n === "pairs" || e0.f.n === "ipairs")) iter = `R.${e0.f.n === "pairs" ? "iterp" : "iteri"}(${this.ex1(e0.args[0])})`;
        else if (s.es.length === 1 && e0.t === "call") iter = `R.forin(${this.ex(e0)})`;
        else iter = `R.forin(${this.args(s.es)})`;
        this.push(); const names = s.names.map(n => this.declare(n)); const body = this.blockStr(s.body); this.pop();
        return `for (const [${names.join(", ")}] of ${iter}) {\n${body}\n}`;
      }
    }
    throw new Error("st " + s.t);
  }
  explist(es, want) {
    // returns array of JS exprs, or with .multi when the last is a multi-value call filling several names
    const out = [];
    es.forEach((e, i) => {
      if (i === es.length - 1 && want > es.length && (this.isMultiCall(e) || e.t === "call" || e.t === "mcall")) { out.multi = this.ex(e); out.multiAt = i; }
      else out.push(this.ex1(e));
    });
    if (out.multi && out.length) { // a, b, f()
      const head = out.slice(); out.multi = `R.mr([${head.join(", ")}, ...R.mv(${out.multi})])`; out.length = 0;
    }
    return out;
  }
}

const VEC_EXTRA = { "Rules.luau": ["a", "pts", "pts[]", "dd", "pt", "prev", "p1", "p2"] };
// functions that can reach coroutine.yield become generators and their calls `yield*` (matched by name: local function names and M.<name>)
function markYielders(ast) {
  const fns = [], calleeName = (c) => (c.f.t === "name" ? c.f.n : c.f.t === "index" && c.f.k.t === "str" ? c.f.k.v : null);
  const nameFn = (f, n) => { if (n && !f.nm) f.nm = n; };
  const walk = (n, inFn, cur) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, inFn, cur)); return; }
    if (n.t === "localfn") nameFn(n.f, n.n);
    if (n.t === "local" && n.es && n.es.length === 1 && n.es[0].t === "function") nameFn(n.es[0], n.names[0]);
    if (n.t === "assign" && n.es && n.es.length === 1 && n.es[0].t === "function") { const tg = n.targets[0]; nameFn(n.es[0], tg.t === "name" ? tg.n : tg.t === "index" && tg.k.t === "str" ? tg.k.v : null); }
    if (n.t === "function") { nameFn(n, n.name); const rec = { f: n, calls: new Set(), yields: false }; fns.push(rec); for (const k in n) if (k !== "t") walk(n[k], true, rec); return; }
    if (n.t === "call" && cur) { const nm = calleeName(n); if (nm === "yield" && n.f.t === "index" && n.f.o.t === "name" && n.f.o.n === "coroutine") cur.yields = true; else if (nm) cur.calls.add(nm); }
    for (const k in n) if (k !== "t") walk(n[k], inFn, cur);
  };
  walk(ast, false, null);
  const yn = new Set(); let changed = true;
  for (const r of fns) if (r.yields && r.f.nm) yn.add(r.f.nm);
  while (changed) { changed = false; for (const r of fns) { const reach = r.yields || [...r.calls].some((c) => yn.has(c)); if (reach) { r.f.gen = true; if (r.f.nm && !yn.has(r.f.nm)) { yn.add(r.f.nm); changed = true; } } } }
  for (const r of fns) if (r.yields) r.f.gen = true;
  return yn;
}

function transpile(src, file, multi, warns) {
  const toks = lex(src, file); const p = new P(toks, file); const ast = p.block(); if (!p.is("eof")) p.err("trailing");
  const vec = { names: new Set([...p.vecNames, ...(VEC_EXTRA[file] || [])]), fns: p.vecFns };
  const g = new Gen(file, multi, warns, vec); g.fnTmps.push(new Set()); g.yn = markYielders(ast);
  g.sc.push(new Map());
  const body = g.blockStr(ast);
  const tmps = [...g.fnTmps.pop()];
  return `// generated by tools/luau2js.mjs from ${file}: do not edit\nconst T = (v) => v !== undefined && v !== false;\nexport default function (R, require) {${tmps.length ? ` let ${tmps.join(", ")};` : ""}\n${body}\n}\n`;
}

function scanMulti(src, multi) {
  // function names whose body has `return a, b` (two or more values)
  const toks = lex(src, "scan"); const p = new P(toks, "scan");
  const ast = p.block();
  const walkFn = (f, name) => {
    let found = false;
    const walkB = (b) => b.forEach(s => {
      if (s.t === "return" && s.es.length > 1) found = true;
      if (s.t === "if") { s.arms.forEach(a => walkB(a.b)); if (s.els) walkB(s.els); }
      if (["while", "repeat", "do", "fornum", "forin"].includes(s.t)) walkB(s.body || s.b);
      collect(s);
    });
    walkB(f.body); if (found && name) multi.add(name);
  };
  const collect = (s) => {
    if (s.t === "localfn") walkFn(s.f, s.n);
    if (s.t === "assign" && s.es.length === 1 && s.es[0].t === "function") { const tg = s.targets[0]; walkFn(s.es[0], tg.t === "name" ? tg.n : tg.t === "index" && tg.k.t === "str" ? tg.k.v : null); }
    if (s.t === "local" && s.es.length === 1 && s.es[0].t === "function") walkFn(s.es[0], s.names[0]);
  };
  ast.forEach(collect);
}

const [outdir, ...files] = process.argv.slice(2);
if (outdir && files.length) {
  fs.mkdirSync(outdir, { recursive: true });
  const multi = new Set(); const warns = new Set();
  for (const f of files) scanMulti(fs.readFileSync(f, "utf8"), multi);
  for (const f of files) {
    const js = transpile(fs.readFileSync(f, "utf8"), path.basename(f), multi, warns);
    fs.writeFileSync(path.join(outdir, path.basename(f, ".luau") + ".js"), js);
  }
  console.log(`transpiled ${files.length} files; multi-return fns: ${[...multi].join(",")}`);
  for (const w of warns) console.log("warn: " + w);
}
export { transpile };
