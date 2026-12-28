// The big-pixel pieces a look is made of: background, planet, small marks, sound wave, a cut-out of you
// that blows away in grains, and a big word. Each piece draws on its own 480 x 270 sheet, so it can sit
// anywhere in the stack. Every pixel holds one of five colors, or nothing.
(function (root) {
    'use strict';
    const W = 480, H = 270, N = W * H, CLEAR = 255;
    const PAPER = 0, INK = 1, MAIN = 2, SOFT = 3, SPARK = 4;
    const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
    const smooth = (a, b, v) => { const q = clamp((v - a) / (b - a)); return q * q * (3 - 2 * q); };
    const hash = n => { const s = Math.sin(n * 127.1 + 19.7) * 43758.5453; return s - Math.floor(s); };
    const BAYER = (() => {
        let m = [[0]];
        for (let k = 0; k < 3; k++) {
            const n = m.length;
            m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) => 4 * m[y % n][x % n] + [[0, 2], [3, 1]][y < n ? 0 : 1][x < n ? 0 : 1]));
        }
        return Float32Array.from(m.flat(), v => (v + .5) / 64);
    })();
    const bay = (x, y) => BAYER[((y & 7) << 3) | (x & 7)];
    // Soft noise, for wind and for which grains leave first.
    const noise = (() => {
        const g = Float32Array.from({ length: 4096 }, (_, i) => hash(i + 3));
        const one = (x, y) => {
            const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
            const q = (i, j) => g[((yi + j & 63) << 6) | (xi + i & 63)];
            return (q(0, 0) * (1 - a) + q(1, 0) * a) * (1 - b) + (q(0, 1) * (1 - a) + q(1, 1) * a) * b;
        };
        return (x, y) => one(x, y) * .62 + one(x * 2.7 + 9, y * 2.7 + 5) * .38;
    })();
    let grainMap = null; // made once, the first time a piece needs it
    const peelMap = () => grainMap ||= Float32Array.from({ length: N }, (_, i) => noise((i % W) / 17, (i / W | 0) / 13) * .75 + hash(i) * .25);
    const GLYPH = { A: '757555', B: '656556', C: '744447', D: '655556', E: '746447', F: '746444', G: '745557', H: '557555', I: '722227', J: '111157', K: '556655', L: '444447', M: '577555', N: '655555', O: '755557', P: '757444', Q: '755571', R: '756655', S: '747117', T: '722222', U: '555557', V: '555552', W: '555775', X: '552255', Y: '557222', Z: '712447', 0: '755557', 1: '262227', 2: '717447', 3: '717117', 4: '557111', 5: '747117', 6: '747557', 7: '711222', 8: '757557', 9: '757117', ' ': '000000' };

    // ── your video, shared by the pieces that need it ──
    const src = { l: new Float32Array(N), s: new Float32Array(N), m: new Float32Array(N), cx: 240, cy: 118, x0: 0, x1: W, y0: 0, y1: H, mean: .5, dev: .2, ready: false };
    // rgba: 480 x 270. person: { d, w, h } 0..1, or null when nobody was found.
    function read(rgba, person, still) {
        const { l, s, m } = src;
        let sum = 0, sq = 0;
        for (let i = 0, k = 0; i < N; i++, k += 4) {
            const r = rgba[k], g = rgba[k + 1], b = rgba[k + 2], hi = Math.max(r, g, b);
            const v = (r * .2126 + g * .7152 + b * .0722) / 255;
            l[i] = v; s[i] = hi ? (hi - Math.min(r, g, b)) / 255 : 0; sum += v; sq += v * v;
        }
        const mean = sum / N, dev = Math.max(.09, Math.sqrt(Math.max(0, sq / N - mean * mean)));
        const cut = still || !src.ready || Math.abs(mean - src.mean) > .1, e = cut ? 1 : .08;
        src.mean += (mean - src.mean) * e; src.dev += (dev - src.dev) * e;
        if (person) cutOut(person);
        else standOut();
        aim(cut);
        for (let i = 0; i < N; i++) l[i] = clamp((l[i] - src.mean) / (src.dev * 3.1) + .5);
        src.ready = true;
    }
    function cutOut({ d, w, h }) {
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const u = x / W * (w - 1), v = y / H * (h - 1), i = u | 0, j = v | 0, a = u - i, b = v - j, q = j * w + i, r = Math.min(q + w, d.length - 2);
            src.m[y * W + x] = (d[q] * (1 - a) + d[q + 1] * a) * (1 - b) + (d[r] * (1 - a) + d[r + 1] * a) * b;
        }
    }
    // Nobody there (a flower, a street): whatever stands out from the edge of the picture.
    function standOut() {
        const { l, s, m } = src;
        let edge = 0, n = 0;
        for (let x = 0; x < W; x += 4) { edge += l[x + W * 4] + l[x + W * 60]; n += 2; }
        edge /= n;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = y * W + x;
            m[i] = smooth(.12, .26, Math.abs(l[i] - edge) + s[i] * .35 - Math.hypot((x - 240) / 480, (y - 150) / 330) * .12);
        }
    }
    // Close-ups look at the upper part of the subject: a face, a palm.
    function aim(cut) {
        const m = src.m;
        let a = 0, ax = 0, ay = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
        for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) if (m[y * W + x] > .5) {
            a++; ax += x; ay += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        const to = a > 40 ? { cx: ax / a, cy: ay / a, x0, x1, y0, y1 } : { cx: 240, cy: 118, x0: 0, x1: W, y0: 0, y1: H };
        if (a > 40) {
            const wide = a * 9 > N * .6, xs = [];
            to.cy = wide ? 118 : Math.min(to.cy, y0 + 58);
            for (let y = Math.max(0, to.cy - 30 | 0); y < Math.min(H, to.cy + 30); y += 3) for (let x = 0; x < W; x += 3) if (m[y * W + x] > .5) xs.push(x);
            if (xs.length && !wide) to.cx = xs.sort((p, q) => p - q)[xs.length >> 1];
        }
        for (const k in to) src[k] += (to[k] - src[k]) * (cut ? 1 : .12);
    }

    const GRAINS = 9000;
    const spikes = Array.from({ length: 30 }, (_, i) => ({ u: (hash(i * 3.1) * 2 - 1) * .74, w: .005 + hash(i * 5.7) * .013, h: .35 + hash(i * 9.3) * .65 }));

    // One piece. env: { ground, fg, ramp, word, calm }. sound: { low, mid, high, spec, beat }.
    function make(kind) {
        const P = new Uint8Array(N).fill(CLEAR);
        let t = 0, seed = 1, since = 9, peel = .4, o = {}, env = {}, A = {};
        const put = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < W && y < H) P[y * W + x] = c; };
        const box = (x, y, w, h, c) => { x |= 0; y |= 0; w |= 0; h |= 0; const a = Math.max(0, x), b = Math.min(W, x + w); if (b > a) for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) P.fill(c, j * W + a, j * W + b); };
        const tone = (x, y, l) => { const q = clamp(l, 0, .999) * 3, i = q | 0; return env.ramp[i + (q - i > bay(x, y) ? 1 : 0)]; };
        const color = c => c === 'fg' || c === undefined ? env.fg : c;
        const hole = () => env.ground ?? CLEAR;

        const draw = {
            ground() {
                P.fill(o.c);
                if (o.shade !== null) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot((x - 240) / 260, (y - 135) / 170) - .75 > bay(x, y)) P[y * W + x] = o.shade;
                if (o.stars) for (let i = 0; i < 260; i++) put(hash(i) * W, hash(i + 400) * H, SOFT);
            },
            planet() {
                const cx = 240, cy = 420, r = 252, at = (x, y) => src.l[clamp(y | 0, 0, H - 1) * W + clamp(x | 0, 0, W - 1)];
                for (let y = 168; y < H; y++) for (let x = 0; x < W; x++) {
                    const d = Math.hypot(x - cx, y - cy);
                    if (d > r) continue;
                    if (d > r - 3) { if (bay(x, y) < .75) put(x, y, SPARK); continue; }
                    const q = at(240 + (x - cx) / r * 300, (y - 168) * 2.4 + 10);
                    put(x, y, q > .52 + bay(x, y) * .16 ? SOFT : q < .28 && bay(x, y) < .45 ? INK : MAIN);
                }
            },
            marks() { for (const m of o.list) marks[m.k](m); },
            signal() { (o.threads ? threads : wave)(); },
            subject(dt) { person(dt); grains(dt); },
            title() {
                const s = Math.max(1, Math.round(o.s)), words = String(env.word || '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 14), wide = words.length * 4 * s - s;
                const x0 = o.at === 'center' ? 240 - wide / 2 + (o.dx || 0) : o.at === 'right' ? 466 - wide + (o.dx || 0) : o.x;
                for (let n = 0; n < words.length; n++) {
                    const g = GLYPH[words[n]];
                    for (let r = 0; r < 6; r++) for (let b = 0; b < 3; b++) if (g[r] >> (2 - b) & 1) box(x0 + (n * 4 + b) * s, o.y + r * s, s, s, color(o.c));
                }
                if (o.stripe) for (let j = 4; j < 6 * s; j += 5) box(x0, o.y + j, wide, 1, hole());
            }
        };

        // Grains leave the side the wind comes from, then curl away.
        const gx = [], gy = [], gv = [];
        let G = null, next = 0;
        function person(dt) {
            const PEEL = peelMap(), { dx, dy, k } = o, on = o.drift > 0 && !env.calm, hit = A.mid;
            peel += ((on ? .10 + o.drift * .30 + hit * .46 : 0) - peel) * (dt ? .06 : 0);
            const x0 = Math.max(0, dx | 0), x1 = Math.min(W, dx + W * k | 0), y0 = Math.max(0, dy | 0), y1 = Math.min(H, dy + H * k | 0);
            const wide = Math.max(60, src.x1 - src.x0), tall = Math.max(60, src.y1 - src.y0), spawn = on && dt ? .010 + hit * .026 : 0;
            for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
                const sx = (x - dx) / k | 0, sy = (y - dy) / k | 0, i = sy * W + sx;
                if (src.m[i] < .5) continue;
                let c = tone(x, y, src.l[i]);
                if (src.s[i] > .42 && bay(x + 3, y + 5) < (src.s[i] - .36) * 1.5) c = src.l[i] > .45 ? SPARK : MAIN;
                const from = ((sx - src.x0) / wide) * .8 + ((sy - src.y0) / tall) * .35;
                if (on && PEEL[i] < peel * 1.55 - from * 1.2 + .06) { if (Math.random() < spawn) grain(x, y, c === env.ground ? (hash(i) > .8 ? SPARK : MAIN) : c, hit); }
                else P[y * W + x] = c;
            }
        }
        function grain(x, y, c, hit) {
            G ||= { x: new Float32Array(GRAINS), y: new Float32Array(GRAINS), vx: new Float32Array(GRAINS), vy: new Float32Array(GRAINS), age: new Float32Array(GRAINS).fill(9), life: new Float32Array(GRAINS).fill(1), c: new Uint8Array(GRAINS) };
            const i = next; next = (next + 1) % GRAINS;
            G.x[i] = x; G.y[i] = y; G.vx[i] = G.vy[i] = G.age[i] = 0; G.life[i] = 1.1 + Math.random() * 2.4 + hit; G.c[i] = c;
        }
        function grains(dt) {
            if (!G || env.calm) return;
            const push = 34 + o.drift * 50 + A.mid * 60;
            for (let i = 0; i < GRAINS; i++) {
                if (G.age[i] >= G.life[i]) continue;
                const a = noise(G.x[i] / 46 + t * .16, G.y[i] / 40 - t * .1) * 5.4 + 1.1, e = Math.min(1, G.age[i] * 1.4);
                G.vx[i] += ((-push * .95 + Math.cos(a) * push * .62) * e - G.vx[i]) * Math.min(1, dt * 3);
                G.vy[i] += ((-push * .3 + Math.sin(a) * push * .62) * e - G.vy[i]) * Math.min(1, dt * 3);
                G.x[i] += G.vx[i] * dt; G.y[i] += G.vy[i] * dt; G.age[i] += dt;
                if (G.c[i] === env.ground || hash(i) > 1.25 - G.age[i] / G.life[i]) continue;
                put(G.x[i], G.y[i], G.c[i]);
                if (hash(i + .5) > .9) put(G.x[i] + 1, G.y[i], G.c[i]);
            }
        }

        // Low notes in the middle, high notes at the ends.
        const level = u => { const b = Math.min(46.9, Math.abs(u) * 46), i = b | 0; return A.spec[i] + (A.spec[i + 1] - A.spec[i]) * (b - i); };
        function wave() {
            const PEEL = peelMap(), { cx, cy, half, amp, up, down, braid } = o, c = color(o.c), big = o.big * 1.1 + .45, ground = hole();
            for (let x = Math.max(0, cx - half | 0); x < Math.min(W, cx + half); x++) {
                const u = (x - cx) / half, dome = Math.pow(1 - Math.abs(u), 1.7), lv = level(u);
                let h = dome * (.16 + lv * .62 + A.low * .2) * (.55 + noise(x / 5 + 40, t * .5) * .9);
                for (const s of spikes) { const d = Math.abs(u - s.u) / s.w; if (d < 3) h += Math.exp(-d) * s.h * (.10 + lv * .75) * (1 - Math.abs(s.u) * .75); }
                h = amp * Math.tanh(h * big * .95); // loud notes press against the top instead of running off it
                if (u > braid) { const block = hash(Math.floor(x / 15) + 7) * .5 + .6; for (let y = -h * block | 0; y <= h * block; y++) if (y & 1 && (y < 0 ? up : down)) put(x, cy + y, c); continue; }
                const reach = h * 1.32 + 3;
                for (let y = -reach | 0; y <= reach; y++) {
                    const side = y < 0 ? up : down, a = Math.abs(y) / side, Y = cy + y | 0;
                    if (!side || a > reach) continue;
                    if (a <= h) { const g = PEEL[clamp(Y, 0, H - 1) * W + x]; put(x, Y, g > .69 && dome > .3 ? ground : g < .27 && dome > .45 ? SPARK : side < 1 ? (bay(x, Y) < .6 ? c : ground) : c); }
                    else if (hash(x * 3.7 + Y * 91.3) > .45 + (a - h) / (reach - h) * .55) put(x, Y, c);
                }
            }
            box(cx - half * 1.12, cy, half * 2.24, 1, c);
        }
        function threads() { // the quieter version: thin bars that turn into woven lines
            const { cx, cy, half, amp } = o, big = o.big * 1.1 + .45, c = env.fg === INK ? MAIN : env.fg;
            for (let x = cx - half | 0; x < cx + half; x++) {
                const u = (x - cx) / half, dome = Math.pow(1 - Math.abs(u), 1.1);
                if (u < 0) { const h = dome * amp * big * (.18 + level(u) * .95) * (.3 + hash(x) * 1.1); if (x & 1) box(x, cy - h, 1, h * 2 + 1, c); }
                else for (let k = 0; k < 5; k++) put(x, cy + Math.sin(u * 9 + k * 1.26 + t * 1.3) * dome * amp * big * (.14 + A.low * .5) * (1 - k * .1), k === 2 ? SPARK : c);
            }
            box(cx - half * 1.1, cy, half * 2.2, 1, c);
        }

        const marks = {
            stairs(m) { for (let r = 0; r < 7; r++) for (let q = 0; q < 9; q++) { if ((r + q) & 1 || q < 7 - r || hash(r * 9 + q + 2) > .42 + A.high * .55) continue; box(m.x + q * 9, m.y + r * 9, 9, 9, hash(r + q * 3) > .7 ? MAIN : env.fg); } },
            dots(m) { for (let r = 0; r < m.r; r++) for (let q = 0; q < m.c; q++) { const big = A.spec[(q * 5 + r * 3) % 40] > .5 ? 2 : 1; box(m.x + q * 7, m.y + r * 7, big, big, env.fg); } },
            glyphs(m) {
                for (let n = 0; n < m.n; n++) {
                    const g = GLYPH['ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[hash(n * 13 + seed + m.x) * 36 | 0]];
                    for (let r = 0; r < 6; r++) for (let b = 0; b < 3; b++) if (g[r] >> (2 - b) & 1) put(m.x + n * 6 + b, m.y + r, n % 7 === 3 ? SPARK : env.fg);
                }
            },
            code(m) { let x = m.x; for (let n = 0; x < m.x + m.w; n++) { const w = 1 + hash(n + 5) * 3 | 0; box(x, m.y, w, m.h || 8, env.fg); x += w + 1 + (hash(n + 50) * 3 | 0); } },
            cross(m) { for (let x = 0; x < W; x += 3) put(x, m.y, env.fg); for (let y = 0; y < H; y += 3) put(m.x, y, env.fg); for (let n = -6; n <= 6; n++) { box(m.x + n * 36, m.y - 3, 1, 7, env.fg); box(m.x - 3, m.y + n * 30, 7, 1, env.fg); } },
            plus(m) { box(m.x - 5, m.y, 11, 1, env.fg); box(m.x, m.y - 5, 1, 11, env.fg); },
            meter(m) {
                box(m.x, m.y, m.w, 1, env.fg); box(m.x, m.y + 18, m.w, 1, env.fg); box(m.x, m.y, 1, 18, env.fg); box(m.x + m.w - 1, m.y, 1, 19, env.fg);
                for (let i = 0; i < m.w / 3 - 2; i++) { const h = A.spec[i * 44 / (m.w / 3) | 0] * 15 | 0; box(m.x + 3 + i * 3, m.y + 17 - h, 2, h, i % 9 === 4 ? SPARK : env.fg); }
            },
            lines(m) { for (let j = 0; j < m.n; j++) box(m.x, m.y + j * 3, m.w * (.6 + hash(j) * .4), 1, env.fg); }
        };
        return {
            P,
            draw(options, surroundings, sound, dt) {
                o = options; env = surroundings; A = sound; since += dt;
                if (!env.calm) t += dt;
                if (A.beat && since > .5 && !env.calm) { since = 0; seed = Math.floor(t * 60) % 997; }
                if (kind !== 'ground') P.fill(CLEAR);
                draw[kind](dt);
                return P;
            }
        };
    }
    // Where a piece sits on its sheet, for picking it up: x, y, w, h. Null when it covers everything.
    function bounds(piece, o, word) {
        if (piece === 'signal') { const a = o.amp * .62; return [o.cx - o.half, o.cy - a, o.half * 2, a * (1 + o.down)]; }
        if (piece === 'subject') return [o.dx + src.x0 * o.k, o.dy + src.y0 * o.k, (src.x1 - src.x0) * o.k, (src.y1 - src.y0) * o.k];
        if (piece === 'title') { const wide = Math.max(1, String(word || '').length) * 4 * o.s - o.s; return [o.at === 'center' ? 240 - wide / 2 + (o.dx || 0) : o.at === 'right' ? 466 - wide + (o.dx || 0) : o.x, o.y, wide, 6 * o.s]; }
        return null;
    }
    // The same piece moved by dx, dy (sheet pixels) or grown by k.
    function shift(piece, o, dx, dy) {
        if (piece === 'signal') return { ...o, cx: clamp(o.cx + dx, 0, W), cy: clamp(o.cy + dy, 10, H - 10) };
        if (piece === 'subject') return { ...o, dx: clamp(o.dx + dx, -400, 440), dy: clamp(o.dy + dy, -240, 240) };
        if (piece === 'title') return o.at ? { ...o, dx: clamp((o.dx || 0) + dx, -440, 440), y: clamp(o.y + dy, 0, H - 10) } : { ...o, x: clamp(o.x + dx, -200, W - 10), y: clamp(o.y + dy, 0, H - 10) };
        return o;
    }
    function grow(piece, o, k) {
        if (piece === 'signal') return { ...o, half: clamp(o.half * k, 40, 230), amp: clamp(o.amp * k, 20, 200) };
        if (piece === 'subject') { const q = clamp(o.k * k, .3, 2.2); return { ...o, k: q, dx: o.dx + src.cx * (o.k - q), dy: o.dy + src.cy * (o.k - q) }; }
        if (piece === 'title') return { ...o, s: clamp(o.s * k, 2, 20) };
        return o;
    }
    const START = {
        ground: { c: 2, shade: 1, stars: false }, planet: {}, marks: { list: [{ k: 'glyphs', x: 14, y: 12, n: 20 }, { k: 'meter', x: 378, y: 238, w: 88 }] },
        signal: { cx: 240, cy: 150, half: 190, amp: 100, c: 'fg', up: 1, down: 1, braid: .34, threads: false, big: .5 }, subject: { dx: 0, dy: 0, k: 1, drift: .5 },
        title: { x: 24, y: 24, s: 8, c: 'fg', stripe: false }
    };
    const api = { W, H, N, CLEAR, src, read, make, bounds, shift, grow, START };
    if (typeof module === 'object') module.exports = api;
    else root.HODScene = api;
})(globalThis);
