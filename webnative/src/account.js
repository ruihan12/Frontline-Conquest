// Accounts: guest / login / register against /api/v1 (same origin as the page by default, ?api=https://host/api/v1), a session token kept in localStorage, the Star wallet and the Arsenal.
const API = new URLSearchParams(location.search).get("api") || "/api/v1";
const ARSENAL = [ // game/state.gd ARSENAL (the server prices every buy itself)
  ["mega", "Mega Nuke", 20000], ["mrv", "MRV", 40000], ["reinf", "Reinforcements", 40000], ["art", "Artillery", 50000], ["air", "Air Strike", 200000],
  ["rail", "Railgun", 500000], ["emp", "EMP", 30000], ["x2", "2x Stars", 15000], ["reload", "Rapid Reload", 10000]];
try { const u = localStorage.getItem("fcunlocks"); if (u && u.includes('"scatter"')) localStorage.setItem("fcunlocks", u.replace('"scatter"', '"mrv"')); } catch {} // the item was renamed MRV (2026-12-23): a browser that owned it still does
export const session = { token: localStorage.getItem("fctoken") || "", username: localStorage.getItem("fcuser") || "", guest: localStorage.getItem("fcguest") === "1" };
async function call(method, path, body, auth = true, retried = false) {
  const h = { "content-type": "application/json" }; if (auth && session.token) h.authorization = "Bearer " + session.token;
  const r = await fetch(API + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  // CUSTOM: a guest token the server no longer knows (expired or the accounts DB was reset) is replaced by a fresh guest and the call retried once; a signed-in session is left to the caller (it logs out)
  if (r.status === 401 && auth && !retried && session.guest && session.token) { try { keep(await call("POST", "/guest", {}, false), true); return call(method, path, body, auth, true); } catch {} }
  if (!r.ok) throw Object.assign(new Error(j.message || j.error || "HTTP " + r.status), { code: j.error, status: r.status });
  return j;
}
function keep(j, guest) { session.token = j.token || ""; session.username = j.username || j.name || ""; session.guest = !!guest; localStorage.setItem("fctoken", session.token); localStorage.setItem("fcuser", session.username); localStorage.setItem("fcguest", guest ? "1" : "0"); }
export const guest = async () => { keep(await call("POST", "/guest", {}, false), true); return session; };
export const login = async (u, p) => { keep(await call("POST", "/login", { username: u, password: p }, false), false); return session; };
export const register = async (u, p) => { keep(await call("POST", "/register", { username: u, password: p }, false), false); return session; };
export async function logout() { try { if (!session.guest) await call("POST", "/logout", {}); } catch {} session.token = ""; session.username = ""; session.guest = false; localStorage.removeItem("fctoken"); localStorage.removeItem("fcuser"); localStorage.removeItem("fcguest"); }
export const solo = (stars) => call("POST", "/wallet", { op: "solo", op_id: "wn" + Date.now() + Math.random().toString(36).slice(2, 8), stars });
export const wallet = () => call("GET", "/wallet");
export const buy = (id) => call("POST", "/wallet", { op: "buy", op_id: "wn" + Date.now() + Math.random().toString(36).slice(2, 8), id });
export const leaderboard = () => call("GET", "/leaderboard?limit=20", null, false);
export const me = () => call("GET", "/me");
export { ARSENAL };
export const progress = async () => (await call("GET", "/progress")).data || {};
export const saveProgress = (data) => call("PUT", "/progress", { data });
export const crates = (count) => call("POST", "/wallet", { op: "crates", op_id: "wn" + Date.now() + Math.random().toString(36).slice(2, 8), count });
export const history = () => call("GET", "/history?limit=20");
export const rating = () => call("GET", "/rating");
export const mcStatus = () => call("GET", "/mc/status");
export const linkCode = () => call("POST", "/mc/link-code", {});
export const unlink = () => call("POST", "/mc/unlink", {});
export const recoverStart = (username) => call("POST", "/recover/start", { username }, false);
export const recoverStatus = (code) => call("GET", "/recover/status?code=" + encodeURIComponent(code), null, false);
export const recoverComplete = (code, password) => call("POST", "/recover/complete", { code, new_password: password }, false);
export const adminToken = () => call("GET", "/admin/token");
