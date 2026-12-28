// Retro windows for Blob Tracking: pixel looks for the picture inside a box or the whole picture,
// the window frame drawn around a box, and the parts of a face with the lines that join them.
// It never tracks anything itself: hod-points.js hands it the boxes the tracker found.
(function (root) {
    'use strict';
    const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
    const hash = n => { const s = Math.sin(n * 127.1 + 19.7) * 43758.5453; return s - Math.floor(s); };
    const BAYER = (() => {
        let m = [[0]];
        for (let k = 0; k < 3; k++) {
            const n = m.length;
            m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) =>
                4 * m[y % n][x % n] + [[0, 2], [3, 1]][y < n ? 0 : 1][x < n ? 0 : 1]));
        }
        return Float32Array.from(m.flat(), v => (v + .5) / 64);
    })();
    const bay = (x, y) => BAYER[((y & 7) << 3) | (x & 7)];
    const GLYPH = { A: '757555', B: '656556', C: '744447', D: '655556', E: '746447', F: '746444', G: '745557', H: '557555', I: '722227', J: '111157', K: '556655', L: '444447', M: '577555', N: '655555', O: '755557', P: '757444', Q: '755571', R: '756655', S: '747117', T: '722222', U: '555557', V: '555552', W: '555775', X: '552255', Y: '557222', Z: '712447', 0: '755557', 1: '262227', 2: '717447', 3: '717117', 4: '557111', 5: '747117', 6: '747557', 7: '711222', 8: '757557', 9: '757117', ' ': '000000' };

    // paper, ink, main, soft, spark
    const PAPER = 0, INK = 1, MAIN = 2, SOFT = 3, SPARK = 4;
    const SETS = {
        oxblood: ['#f0e8df', '#12090c', '#7c2338', '#dba3ae', '#ff6b4a'],
        cobalt: ['#eceaf0', '#090a14', '#1f3be0', '#9db0f5', '#ff5c93'],
        midnight: ['#edf1f4', '#08090d', '#24566e', '#8fbccb', '#ffb38a'],
        garden: ['#eef0dd', '#0d1710', '#2c6a43', '#a9cc92', '#ff5d73'],
        ember: ['#ffe9d2', '#170a06', '#b8391a', '#f5ad78', '#2fb8b0'],
        silver: ['#f2f2f0', '#0c0c0d', '#55585e', '#b9bcc2', '#e0364c']
    };
    // 'fx' shows the Effects tab's own effects; it is composited by hod-points.js, not drawn here.
    const LOOKS = ['crop', 'flip', 'drawn', 'contour', 'late', 'globe', 'star', 'bars'];
    const MIXED = ['flip', 'contour', 'crop', 'drawn', 'globe', 'late', 'star', 'bars'];
    // Face parts are small and smooth: line looks would leave them blank.
    const MIXED_FACE = ['flip', 'crop', 'late', 'crop', 'globe', 'flip', 'star', 'bars'];
    const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const lum = c => (c[0] * .2126 + c[1] * .7152 + c[2] * .0722) / 255;
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
    // One color becomes a full set: a pale paper, a dark ink and a half tone of it.
    function family(main) {
        const m = rgb(main);
        return [hex(mix(m, [255, 255, 255], .88)), hex(mix(m, [0, 0, 0], .9)), main,
            hex(mix(m, lum(m) > .55 ? [0, 0, 0] : [255, 255, 255], .48)), SETS.oxblood[SPARK]];
    }
    const known = new Map();
    function palette(five) {
        const key = five.join();
        if (!known.has(key)) {
            if (known.size > 60) known.clear();
            const c = five.map(rgb);
            known.set(key, { css: five, px: Uint32Array.from(c, q => (255 << 24 | q[2] << 16 | q[1] << 8 | q[0]) >>> 0),
                ramp: [PAPER, INK, MAIN, SOFT].sort((a, b) => lum(c[a]) - lum(c[b])) });
        }
        return known.get(key);
    }

    // A small grey copy of one video: contrast fitted to its own light and dark, plus the last second.
    const SIDE = 480;
    class Picture {
        constructor() { this.l = null; this.w = this.h = 0; this.clear(); }
        clear() { this.past = []; this.pastAt = -Infinity; this.key = null; this.mean = .5; this.dev = .2; this.fresh = true; }
        read(rgba, w, h, ms) {
            const n = w * h;
            if (!this.l || this.w !== w || this.h !== h) { this.l = new Float32Array(n); this.w = w; this.h = h; this.clear(); }
            const l = this.l;
            let sum = 0, sq = 0;
            for (let i = 0, k = 0; i < n; i++, k += 4) {
                const v = (rgba[k] * .2126 + rgba[k + 1] * .7152 + rgba[k + 2] * .0722) / 255;
                l[i] = v; sum += v; sq += v * v;
            }
            const mean = sum / n, dev = Math.max(.09, Math.sqrt(Math.max(0, sq / n - mean * mean)));
            const e = this.fresh || Math.abs(mean - this.mean) > .08 ? 1 : .08;
            this.mean += (mean - this.mean) * e; this.dev += (dev - this.dev) * e; this.fresh = false;
            for (let i = 0; i < n; i++) l[i] = clamp((l[i] - this.mean) / (this.dev * 3.1) + .5);
            if (ms - this.pastAt >= 80 || ms < this.pastAt) {
                this.pastAt = ms;
                this.past = [...this.past, Float32Array.from(l)].slice(-10);
            }
        }
        at(x, y, from = this.l) {
            const w = this.w, h = this.h;
            return from[(y < 0 ? 0 : y >= h ? h - 1 : y | 0) * w + (x < 0 ? 0 : x >= w ? w - 1 : x | 0)];
        }
    }

    // Fill w x h big pixels. r is the part of the picture to show, in the small copy's own pixels.
    // live: { t: seconds, hit: 0..1 loudness, spec: 48 levels }
    function render(out, w, h, look, pic, r, pal, live) {
        const { px, ramp } = pal, kx = r.w / w, ky = r.h / h, t = live.t, hit = live.hit;
        const tone = (i, j, l) => { const q = clamp(l, 0, .999) * 3, k = q | 0; return ramp[k + (q - k > bay(i, j) ? 1 : 0)]; };
        const old = look === 'late' ? pic.past[0] : null, R = Math.min(w, h) * .42, d = Math.max(1, kx * 1.5), far = 5 * pic.w / SIDE;
        if (look === 'crop' || look === 'flip' || look === 'late') { // the plain ones, without a call per pixel
            const from = old || pic.l, shade = ramp.map(c => px[c]), pw = pic.w, sign = look === 'flip' ? -1 : 1, base = look === 'flip' ? 1 : 0;
            const cols = Int32Array.from({ length: w }, (_, i) => clamp(r.x + (i + .5) * kx, 0, pw - 1));
            for (let j = 0, n = 0; j < h; j++) {
                const row = (clamp(r.y + (j + .5) * ky, 0, pic.h - 1) | 0) * pw, by = (j & 7) << 3;
                for (let i = 0; i < w; i++, n++) {
                    const l = base + sign * from[row + cols[i]], q = (l < 0 ? 0 : l > .999 ? .999 : l) * 3, k = q | 0;
                    out[n] = shade[q - k > BAYER[by | (i & 7)] ? k + 1 : k];
                }
            }
            return;
        }
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
            const x = r.x + (i + .5) * kx, y = r.y + (j + .5) * ky;
            let c;
            switch (look) {
                case 'drawn': {
                    const e = Math.abs(pic.at(x + d, y) - pic.at(x - d, y)) + Math.abs(pic.at(x, y + d) - pic.at(x, y - d));
                    c = e > .34 ? INK : e > .17 && bay(i, j) < .5 ? MAIN : PAPER; break;
                }
                case 'contour': {
                    const l = pic.at(x, y) + pic.at(x - far, y) + pic.at(x + far, y) + pic.at(x, y - far) + pic.at(x, y + far) + t * .12, f = l - Math.floor(l);
                    c = f < .16 ? MAIN : f < .55 && bay(i, j) < .4 ? SOFT : PAPER; break;
                }
                case 'globe': {
                    const u = (i - w / 2) / R, v = (j - h / 2) / R, q = u * u + v * v;
                    if (q > 1) { c = hash(i * 7.3 + j * 131.7) > .99 ? SOFT : INK; break; }
                    const a = Math.atan2(u, Math.sqrt(1 - q)) / Math.PI + .5;
                    c = tone(i, j, pic.at((a * .67 + .165 + Math.sin(t * .2) * .125) * pic.w, (v * .5 + .5) * pic.h) * .75 + .3 - (u + v) * .24); break;
                }
                case 'star': {
                    const s = Math.min(w, h * 1.3), u = Math.abs(i - w / 2) / s, v = Math.abs(j - h / 2) / s, b = bay(i, j);
                    const q = (.30 + hit * .12) / Math.pow(Math.sqrt(u) + Math.sqrt(v) + .02, 2) * .55;
                    c = q > .62 + b * .3 ? PAPER : q > .40 + b * .22 ? SPARK : q > .25 + b * .2 ? SOFT : q > .14 + b * .16 ? MAIN : hash(i * 7.3 + j * 131.7) > .993 ? SOFT : INK; break;
                }
                case 'bars': {
                    const b = i >> 2, up = h - j, top = 2 + live.spec[Math.min(47, b * 160 / w | 0)] * h * .9;
                    c = i % 4 < 3 && up < top ? up > h * .62 ? SPARK : MAIN : PAPER; break;
                }
                default: c = tone(i, j, pic.at(x, y));
            }
            out[j * w + i] = px[c];
        }
    }

    // The window around a box: title bar above, three small squares, a dotted shadow. u = one big pixel.
    const BAR = 9;
    function frame(ctx, x, y, w, h, u, pal, bar, title) {
        const ink = pal.css[INK], face = bar || pal.css[PAPER], on = lum(rgb(face)) > .4 ? ink : pal.css[PAPER];
        const cols = Math.max(12, Math.round(w / u)), W = cols * u, top = y - BAR * u;
        const dot = (i, j, a, b) => ctx.fillRect(x + i * u, top + j * u, a * u, b * u);
        ctx.fillStyle = ink;
        ctx.save();
        ctx.beginPath(); // an L below and to the right, so nothing darkens the picture itself
        const rows = Math.round(h / u) + BAR;
        for (let j = 4; j < rows + 5; j++) for (let i = j < rows + 1 ? cols + 1 : 4; i < cols + 5; i++) if ((i + j) & 1) ctx.rect(x + i * u, top + j * u, u, u);
        ctx.fill();
        ctx.restore();
        ctx.fillRect(x - u, top - u, W + 2 * u, BAR * u + u);
        ctx.fillRect(x - u, y, u, h + u); ctx.fillRect(x + W, y, u, h + u); ctx.fillRect(x - u, y + h, W + 2 * u, u);
        ctx.fillStyle = face; ctx.fillRect(x, top, W, (BAR - 1) * u);
        ctx.fillStyle = on;
        // Small windows drop buttons before they drop the name, then keep its last word ("eye").
        const squares = cols >= 44 ? 3 : cols >= 24 ? 1 : 0, room = Math.max(0, Math.floor((cols - 5 - squares * 6) / 4));
        const full = String(title || '').toUpperCase(), words = full.length <= room ? full : full.split(' ').at(-1).slice(0, room);
        let at = 3;
        for (const ch of words) {
            const g = GLYPH[ch] || GLYPH[' '];
            for (let r = 0; r < 6; r++) for (let b = 0; b < 3; b++) if (g[r] >> (2 - b) & 1) dot(at + b, 1 + r, 1, 1);
            at += 4;
        }
        for (let j = 2; j < 6; j++) for (let i = at + 1; i < cols - 3 - squares * 6; i++) if ((i + j) % 4 < 2) dot(i, j, 1, 1);
        for (let q = 0; q < squares; q++) {
            const i = cols - 7 - q * 6;
            ctx.fillStyle = on; dot(i, 1, 5, 5);
            ctx.fillStyle = face; dot(i + 1, 2, 3, 3);
        }
    }

    // ── Face: named parts, and the lines that trace them and join them into one drawing ──
    const PARTS = {
        eyeL: { name: 'Left eye', ids: [33, 133, 159, 145, 158, 153], pad: [.5, .9] },
        eyeR: { name: 'Right eye', ids: [263, 362, 386, 374, 385, 380], pad: [.5, .9] },
        nose: { name: 'Nose', ids: [4, 2, 98, 327], pad: [.3, .2] },
        lips: { name: 'Lips', ids: [61, 291, 0, 17, 37, 267], pad: [.18, .3] },
        chin: { name: 'Chin', ids: [152, 176, 400, 175], pad: [.25, .1] }
    };
    const MODE_PARTS = { face: ['eyeL', 'eyeR', 'nose', 'lips', 'chin'], eyes: ['eyeL', 'eyeR'], lips: ['lips'] };
    const LINES = {
        eyes: [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33],
            [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 263],
            [70, 63, 105, 66, 107], [300, 293, 334, 296, 336],
            [70, 33], [300, 263], [107, 168, 336], [133, 168, 362]],
        lips: [[61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 61],
            [61, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 291], [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]]
    };
    LINES.face = [...LINES.eyes, ...LINES.lips,
        [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10],
        [168, 6, 197, 195, 5, 4, 2, 0], [4, 98, 2, 327, 4], [98, 61], [327, 291], [17, 199, 152],
        [33, 127], [263, 356], [61, 172], [291, 397], [168, 10]];
    const other = key => key.endsWith('L') ? key.slice(0, -1) + 'R' : key.endsWith('R') ? key.slice(0, -1) + 'L' : key;
    // The parts of one face as boxes in 0..1 of the video. Left and right are as seen on screen.
    function partBoxes(mode, face, mirror, aspect = 1) {
        return (MODE_PARTS[mode] || []).map((key, i) => {
            const { ids, pad } = PARTS[mirror ? other(key) : key], pts = ids.map(id => face[id]).filter(Boolean);
            if (pts.length < ids.length) return null;
            const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            const w = (x1 - x0) * (1 + pad[0] * 2), h = Math.max((y1 - y0) * (1 + pad[1] * 2), w * aspect * .42);
            return { key, slot: i + 1, name: PARTS[key].name, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w, h };
        }).filter(Boolean);
    }
    // How far the picture inside box has moved from one small grey picture to the next, in their pixels.
    // Looks near the last answer first. Null: nothing alike enough was found.
    function shiftOf(was, now, w, h, box, guess) {
        const nx = Math.max(6, Math.min(22, box.w | 0)), ny = Math.max(6, Math.min(22, box.h | 0)), pts = [];
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
            const x = Math.round(box.x + (i + .5) * box.w / nx), y = Math.round(box.y + (j + .5) * box.h / ny);
            if (x >= 0 && y >= 0 && x < w && y < h) pts.push([x, y, was[y * w + x]]);
        }
        if (pts.length < 30) return null;
        const miss = (dx, dy) => {
            let sum = 0, n = 0;
            for (const [x, y, v] of pts) {
                const a = x + dx, b = y + dy;
                if (a >= 0 && b >= 0 && a < w && b < h) { sum += Math.abs(now[b * w + a] - v); n++; }
            }
            return n < pts.length * .6 ? Infinity : sum / n;
        };
        let bx = Math.round(guess.x), by = Math.round(guess.y), best = miss(bx, by);
        const steps = [4, 2, 1];
        const search = step => {
            const cx = bx, cy = by;
            for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
                const m = miss(cx + i * step, cy + j * step);
                if (m < best) { best = m; bx = cx + i * step; by = cy + j * step; }
            }
        };
        steps.forEach(search);
        // Nothing close by: a slow read or a slow computer let it get further, so look all around.
        if (best > 9) {
            const ox = Math.round(w * .3), oy = Math.round(h * .45);
            for (let j = -oy; j <= oy; j += 3) for (let i = -ox; i <= ox; i += 3) {
                const m = miss(i, j);
                if (m < best) { best = m; bx = i; by = j; }
            }
            steps.slice(1).forEach(search);
        }
        if (!(best < 22)) return null;
        // The two neighbours say where between pixels the best match lies.
        const part = (a, b) => { const d = a + b - 2 * best; return Number.isFinite(d) && d > 0 ? clamp((a - b) / (2 * d), -.5, .5) : 0; };
        return { x: bx + part(miss(bx - 1, by), miss(bx + 1, by)), y: by + part(miss(bx, by - 1), miss(bx, by + 1)) };
    }
    const lineIds = mode => [...new Set([...(LINES[mode] || []).flat(), ...(MODE_PARTS[mode] || []).flatMap(k => [...PARTS[k].ids, ...PARTS[other(k)].ids])])];

    const api = { SETS, LOOKS, MIXED, MIXED_FACE, Picture, SIDE, BAR, PARTS, MODE_PARTS, LINES, family, palette, render, frame, partBoxes, lineIds, shiftOf };
    if (typeof module === 'object') module.exports = api;
    else root.HODRetro = api;
})(globalThis);
