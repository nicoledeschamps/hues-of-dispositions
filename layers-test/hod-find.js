// Finds a few spots worth following in a small picture (movement, light, dark, color, edges) and keeps
// each one's number while it moves. It reads a 96 x 54 copy, so it can run once per layer.
(function (root) {
    'use strict';
    const W = 96, H = 54, N = W * H, MOST = 8;
    const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
    const smooth = (a, b, v) => { const q = clamp((v - a) / (b - a)); return q * q * (3 - 2 * q); };
    const REACH = 20;          // how far (in small pixels) a spot may be from its last place and still be the same one
    const GAP = 18;            // two spots are never closer than this
    const FASTEST = 38;        // small pixels a second: a box glides, it never jumps
    const MODES = ['motion', 'light', 'dark', 'vivid', 'edges'];

    class Finder {
        constructor() { this.clear(); }
        clear() {
            this.heat = new Float32Array(N); this.before = null; this.mode = ''; this.mean = null; this.dev = .2;
            this.spots = Array.from({ length: MOST }, () => ({ on: false, seen: 9, x: 48, y: 27, w: 10, h: 8, tx: 48, ty: 27, tw: 10, th: 8, show: 0 }));
        }
        // How interesting each small pixel is, 0 to 1.
        weigh(rgba, mode, dt, still) {
            const l = new Float32Array(N), s = new Float32Array(N), v = new Float32Array(N);
            let sum = 0, sq = 0;
            for (let i = 0, k = 0; i < N; i++, k += 4) {
                const r = rgba[k], g = rgba[k + 1], b = rgba[k + 2], hi = Math.max(r, g, b);
                l[i] = (r * .2126 + g * .7152 + b * .0722) / 255;
                s[i] = hi ? (hi - Math.min(r, g, b)) / 255 : 0;
                sum += l[i]; sq += l[i] * l[i];
            }
            const mean = sum / N, dev = Math.max(.09, Math.sqrt(Math.max(0, sq / N - mean * mean)));
            const e = this.mean === null || still || Math.abs(mean - this.mean) > .08 ? 1 : .08;
            this.mean = (this.mean ?? mean) + (mean - (this.mean ?? mean)) * e; this.dev += (dev - this.dev) * e;
            for (let i = 0; i < N; i++) l[i] = clamp((l[i] - this.mean) / (this.dev * 3.1) + .5);
            const old = this.before;
            let changed = 0;
            if (old) for (let i = 0; i < N; i++) changed += Math.abs(l[i] - old[i]);
            const cut = !old || changed / N > .16;       // a new scene is not movement
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                const i = y * W + x;
                if (mode === 'light') v[i] = smooth(.62, .95, l[i]);
                else if (mode === 'dark') v[i] = smooth(.62, .95, 1 - l[i]);
                else if (mode === 'vivid') v[i] = smooth(.22, .7, s[i]);
                else if (mode === 'edges') {
                    const a = l[y * W + Math.min(W - 1, x + 1)] - l[y * W + Math.max(0, x - 1)];
                    const b = l[Math.min(H - 1, y + 1) * W + x] - l[Math.max(0, y - 1) * W + x];
                    v[i] = smooth(.25, .8, Math.abs(a) + Math.abs(b));
                } else if (still || cut) v[i] = this.heat[i];
                else v[i] = this.heat[i] = Math.max(smooth(.05, .3, Math.abs(l[i] - old[i])), this.heat[i] * Math.pow(.02, dt));
            }
            this.before = l;
            return { v, cut };
        }
        // Blur a little so a hand is one spot, not fifty.
        blur(v) {
            const R = 4, b = new Float32Array(N), a = new Float32Array(N);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let n = 0; for (let k = -R; k <= R; k++) n += v[y * W + clamp(x + k, 0, W - 1)]; a[y * W + x] = n / 9; }
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let n = 0; for (let k = -R; k <= R; k++) n += a[clamp(y + k, 0, H - 1) * W + x]; b[y * W + x] = n / 9; }
            return b;
        }
        strongest(v, most) {
            const b = this.blur(v), found = [];
            // A spot already followed wins a close call.
            for (const q of this.spots) if (q.on) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
                const X = Math.round(q.tx) + x, Y = Math.round(q.ty) + y;
                if (X >= 0 && Y >= 0 && X < W && Y < H) b[Y * W + X] *= 1.25;
            }
            while (found.length < most) {
                let best = .07, g = -1;
                for (let i = 0; i < N; i++) if (b[i] > best) { best = b[i]; g = i; }
                if (g < 0) break;
                const gx = g % W, gy = g / W | 0;
                let n = 0, sx = 0, sy = 0, xx = 0, yy = 0;
                for (let y = Math.max(0, gy - GAP); y <= Math.min(H - 1, gy + GAP); y++) for (let x = Math.max(0, gx - GAP); x <= Math.min(W - 1, gx + GAP); x++) {
                    const d = Math.hypot(x - gx, y - gy);
                    if (d <= 9) { const w = v[y * W + x]; n += w; sx += w * x; sy += w * y; xx += w * x * x; yy += w * y * y; }
                    if (d <= GAP) b[y * W + x] = 0;
                }
                if (n > 1.5) {
                    const cx = sx / n, cy = sy / n;
                    found.push({ x: cx, y: cy, w: clamp(Math.sqrt(Math.max(0, xx / n - cx * cx)) * 4, 5, 26), h: clamp(Math.sqrt(Math.max(0, yy / n - cy * cy)) * 4, 4.5, 22) });
                }
            }
            return found;
        }
        // Returns the spots, each 0..1 of the picture, with show 0..1 as it fades in and out.
        read(rgba, mode, most = 5, dt = .033, still = false) {
            most = clamp(Math.round(most), 1, MOST);
            if (mode !== this.mode) { this.clear(); this.mode = mode; }
            const { v, cut } = this.weigh(rgba, mode, dt, still);
            const found = cut && mode === 'motion' ? [] : this.strongest(v, most), slots = this.spots;
            const pairs = [];
            slots.forEach((q, i) => { if (q.on) found.forEach((f, j) => { const d = Math.hypot(q.tx - f.x, q.ty - f.y); if (d < REACH) pairs.push([d, i, j]); }); });
            pairs.sort((a, b) => a[0] - b[0]);
            const kept = new Set(), used = new Set();
            const take = (q, f) => { q.tx = f.x; q.ty = f.y; q.tw = f.w; q.th = f.h; q.seen = 0; };
            for (const [, i, j] of pairs) if (!kept.has(i) && !used.has(j)) { kept.add(i); used.add(j); take(slots[i], found[j]); }
            slots.forEach((q, i) => { if (!kept.has(i)) { q.seen += dt; if (q.seen > .9 || i >= most) q.on = false; } });
            found.forEach((f, j) => {
                if (used.has(j)) return;
                const q = slots.find((s, i) => !s.on && s.show < .05 && i < most);
                if (!q) return;
                take(q, f); q.on = true; q.x = f.x; q.y = f.y; q.w = f.w; q.h = f.h;
            });
            const e = 1 - Math.exp(-dt * 5), z = 1 - Math.exp(-dt * 3);
            for (const q of slots) {
                let mx = (q.tx - q.x) * e, my = (q.ty - q.y) * e;
                const far = Math.hypot(mx, my), limit = FASTEST * dt;
                if (far > limit) { mx *= limit / far; my *= limit / far; }
                q.x += mx; q.y += my; q.w += (q.tw - q.w) * z; q.h += (q.th - q.h) * z;
                q.show = clamp(q.show + (q.on ? dt : -dt) / .35);
            }
            return this.now();
        }
        now() { return this.spots.map((q, i) => ({ id: i + 1, x: (q.x + .5) / W, y: (q.y + .5) / H, w: q.w / W, h: q.h / H, show: q.show })); }
    }
    const api = { Finder, W, H, MODES, MOST };
    if (typeof module === 'object') module.exports = api;
    else root.HODFind = api;
})(globalThis);
