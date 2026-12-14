// Godot Vector2 (float32 components) as [x, y] arrays; every operation rounds like real_t = float.
export const f32 = Math.fround;
export const v2 = (x, y) => [f32(x), f32(y)];
export const add = (a, b) => [f32(a[0] + b[0]), f32(a[1] + b[1])];
export const sub = (a, b) => [f32(a[0] - b[0]), f32(a[1] - b[1])];
export const mul = (a, s) => { s = f32(s); return [f32(a[0] * s), f32(a[1] * s)]; };
export const div = (a, s) => { s = f32(s); return [f32(a[0] / s), f32(a[1] / s)]; };
export const len2 = (a) => f32(f32(a[0] * a[0]) + f32(a[1] * a[1]));
export const len = (a) => f32(Math.sqrt(len2(a)));
export const dist2 = (a, b) => len2(sub(a, b));
export const dist = (a, b) => len(sub(a, b));
export const lerp = (a, b, w) => { w = f32(w); return [f32(a[0] + f32(f32(b[0] - a[0]) * w)), f32(a[1] + f32(f32(b[1] - a[1]) * w))]; };
export const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
export const tile = (t, W) => [f32((t % W) + 0.5), f32(((t / W) | 0) + 0.5)];
