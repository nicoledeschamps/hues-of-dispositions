// Candidate sampling, beat envelopes and box fills for the original blob tracker.
// This file has no detection loop or independently rendered point layer.
(function (root) {
    'use strict';
    const mask = typeof module === 'object' ? require('./hod-shapes.js') : root.HODShapes;
    const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
    const faceParts = {
        eyes: [468, 473, 33, 263, 133, 362, 159, 386, 145, 374, 70, 300, 105, 334, 107, 336],
        lips: [61, 291, 13, 14, 0, 17, 37, 267, 84, 314],
        face: [468, 473, 1, 61, 291, 10, 152, 234, 454, 70, 300, 33, 263, 13, 17,
            127, 356, 67, 297, 58, 288, 205, 425, 107, 336, 172, 397, 133, 362, 6]
    };
    // Interleave the same feature across hands / faces. A small point limit
    // should not leave the second subject completely out of the result.
    function landmarks(mode, results, finger) {
        const hands = mode === 'fingers';
        const ids = hands ? (finger ? [finger] : [8, 4, 12, 16, 20]) : faceParts[mode];
        const out = [];
        for (const id of ids) {
            results.forEach((r, i) => {
                if (r.stale) return;
                const p = (hands ? r.landmarks : r)?.[id];
                if (!p || !(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return;
                out.push({ x: p.x, y: p.y, key: (hands ? r.trackId : i) + '/' + id });
            });
        }
        return out;
    }

    // Sample a bounded grid, with just one vote per cell. Texture favors
    // detail in two directions (stitches, print, jewelry) over flat gradients.
    function cells(scan, bytes, w, h, opt) {
        const texture = opt.mode === 'texture';
        scan.scan(bytes, w, h, { ...opt, mode: texture ? 'edges' : opt.mode, maskOnly: true });
        const gray = scan.gray, hits = scan.mask;
        const grid = Math.max(3, Math.round(Math.min(w, h) / 32));
        const points = [], threshold = (100 - opt.sensitivity) * 1.35 + 12;
        for (let y = 1; y + grid < h; y += grid) {
            for (let x = 1; x + grid < w; x += grid) {
                let xx = 0, xy = 0, yy = 0, best = -1, pick = 0;
                for (let r = y; r < y + grid; r++) {
                    for (let k = r * w + x, end = k + grid; k < end; k++) {
                        if (!texture && !hits[k]) continue;
                        const a = gray[k + 1] - gray[k - 1], b = gray[k + w] - gray[k - w];
                        if (texture) { xx += a * a; yy += b * b; xy += a * b; }
                        const score = Math.abs(a) + Math.abs(b);
                        if (score > best) { best = score; pick = k; }
                    }
                }
                if (best < 0) continue;
                if (texture && xx + yy - Math.hypot(xx - yy, 2 * xy) < threshold * threshold) continue;
                const j = pick * 4;
                points.push({ x: x - 1, y: y - 1, dx: pick % w + .5, dy: Math.floor(pick / w) + .5,
                    c: [bytes[j], bytes[j + 1], bytes[j + 2]] });
            }
        }
        return { points, grid };
    }

    // All three video fits crop, never stretch. Window is registered to a
    // single cover-fitted picture. A tile carries an independent center crop.
    function crop(iw, ih, w, h, x, y, bw, bh, fit, zoom, u, v) {
        const tile = fit === 'repeat';
        const s = Math.max(tile ? bw / iw : w / iw, tile ? bh / ih : h / ih);
        const k = s * (tile ? 1 : Math.max(1, zoom));
        const sw = Math.min(iw, bw / k), sh = Math.min(ih, bh / k);
        const cx = tile ? iw / 2 : fit === 'scatter' ? iw * u : iw / 2 + (x - w / 2) / s;
        const cy = tile ? ih / 2 : fit === 'scatter' ? ih * v : ih / 2 + (y - h / 2) / s;
        // At 1x an edge can overhang. Clip the destination rather than
        // sliding the source rectangle back in and breaking registration.
        if (fit === 'window' && zoom === 1) {
            return { x: cx - bw / s / 2, y: cy - bh / s / 2, w: bw / s, h: bh / s };
        }
        return { x: clamp(cx - sw / 2, 0, iw - sw), y: clamp(cy - sh / 2, 0, ih - sh), w: sw, h: sh };
    }

    class Rhythm {
        constructor() { this.clear(); }
        clear() {
            this.hit = this.bass = this.air = this.turn = 0;
            this.armed = true;
            this.at = -1000;
            this.ms = -1;
        }
        step(audio, ms) {
            if (ms < this.ms || ms - this.ms > 600) this.clear();
            const dt = this.ms < 0 ? .04 : Math.max(0, (ms - this.ms) / 1000);
            this.ms = ms;
            if (audio.kick < .24) this.armed = true;
            if (audio.kick >= .47 && this.armed && ms - this.at > 160) {
                this.armed = false;
                this.at = ms;
                this.turn++;
            }
            this.hit = clamp(1 - (ms - this.at) / 320);
            this.bass += (clamp(audio.bass * 1.36) - this.bass) * (1 - Math.exp(-dt * 16));
            this.air += (clamp(audio.hats * 2.05) - this.air) * (1 - Math.exp(-dt * 12));
            return this;
        }
    }
    function response(cfg, music) {
        const amount = cfg.response / 100;
        return {
            count: Math.min(56, cfg.count + (cfg.more ? Math.round(cfg.count * amount * .64 * music.hit) : 0)),
            scale: 1 + (cfg.pulse ? amount * (.44 * music.bass + .22 * music.hit) : 0),
            turn: cfg.rewire && amount > 0 ? music.turn : 0,
            tail: cfg.trails ? amount * Math.max(music.air, music.hit * .7) : 0,
            vary: cfg.sizes ? amount * Math.max(music.bass * .7, music.hit) : 0
        };
    }


    function inkSurface(raw, iw, ih, tone, mirror, cache) {
        if (!mirror && tone === 'film') return raw;
        if (!cache.surface) {
            cache.surface = document.createElement('canvas');
            cache.ctx = cache.surface.getContext('2d', { willReadFrequently: true });
        }
        const c = cache.ctx, out = cache.surface;
        const k = Math.min(1, (tone === 'film' ? 1440 : 768) / Math.max(iw, ih));
        const w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
        if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
        c.save();
        if (mirror) { c.translate(w, 0); c.scale(-1, 1); }
        c.drawImage(raw, 0, 0, w, h);
        c.restore();
        if (tone === 'negative') {
            c.save();
            c.globalCompositeOperation = 'difference';
            c.fillStyle = '#fff';
            c.fillRect(0, 0, w, h);
            c.restore();
        } else if (tone === 'print') {
            const picture = c.getImageData(0, 0, w, h), px = picture.data;
            for (let i = 0; i < px.length; i += 4) {
                const v = clamp(1.12 - (54 * px[i] + 183 * px[i + 1] + 19 * px[i + 2]) / 49300);
                px[i] = 42 + v * 210;
                px[i + 1] = 64 + v * 189;
                px[i + 2] = 224 + v * 31;
            }
            c.putImageData(picture, 0, 0);
        }
        return out;
    }

    function frameBox(ctx, box, cfg, unit) {
        const { x, y, w, h, id } = box;
        const l = x - w / 2, t = y - h / 2;
        if (cfg.border !== 'off') {
            ctx.strokeStyle = cfg.ink;
            ctx.globalAlpha = .92;
            ctx.lineWidth = unit * 1.05;
            if (cfg.border === 'corners') {
                const s = Math.min(w, h) * .27;
                ctx.beginPath();
                for (const a of [-1, 1]) for (const b of [-1, 1]) {
                    const i = x + w * a / 2, j = y + h * b / 2;
                    ctx.moveTo(i - a * s, j); ctx.lineTo(i, j); ctx.lineTo(i, j - b * s);
                }
                ctx.stroke();
            } else {
                ctx.strokeRect(l, t, w, h);
                if (cfg.border === 'cross') {
                    ctx.lineWidth = .78 * unit; ctx.globalAlpha = .73;
                    ctx.beginPath();
                    ctx.moveTo(l, t); ctx.lineTo(l + w, t + h);
                    ctx.moveTo(l, t + h); ctx.lineTo(l + w, t);
                    ctx.stroke();
                }
            }
        }
        if (cfg.labels === 'off') return;
        const coords = cfg.labels === 'position';
        const label = coords ? 'X' + Math.round(x) + ' Y' + Math.round(y) : String(id).padStart(2, '0');
        const font = coords ? 10.5 : 12;
        const ax = l + (coords ? 0 : 3 * unit);
        const ay = (coords && t >= 14 * unit) ? t - 3 * unit : t + (font + 1) * unit;
        ctx.globalAlpha = .98;
        ctx.font = '500 ' + (font * unit) + 'px ui-monospace, Menlo, monospace';
        ctx.fillStyle = cfg.text || cfg.ink;
        ctx.lineWidth = 2.1 * unit; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(12,6,15,.46)';
        ctx.strokeText(label, ax, ay); ctx.fillText(label, ax, ay);
    }

    class Player {
        constructor(rand) {
            this.rand = rand;
            this.beat = new Rhythm();
            this.cache = {};
            this.clear();
        }
        clear() {
            this.beat.clear();
            this.history = [];
            this.feed = this.original = null;
            this.lastPrint = -Infinity;
        }
        prepare(source, mirror, cfg, ms) {
            if (!source || source.readyState < 2 || source.seeking) { this.feed = null; return; }
            const iw = source.videoWidth || source.width, ih = source.videoHeight || source.height;
            if (!iw || !ih) { this.feed = null; return; }
            const frame = Number.isFinite(source.currentTime) ? Math.round(source.currentTime * 1000) : ms;
            if (this.original !== source || !this.feed || frame !== this.lastPrint ||
                this.lastTone !== cfg.tone || mirror !== this.mirrored) {
                this.feed = inkSurface(source, iw, ih, cfg.tone, mirror, this.cache);
                this.lastPrint = frame;
                this.original = source; this.lastTone = cfg.tone; this.mirrored = mirror;
            }
        }
        fill(ctx, p, cfg, box) {
            const v = this.feed;
            if (!v || !(p.w > 0 && p.h > 0)) return;
            const iw = v.videoWidth || v.width, ih = v.videoHeight || v.height;
            if (!iw || !ih) return;
            const r = crop(iw, ih, box.w, box.h, p.x, p.y, p.w, p.h, cfg.fit,
                cfg.magnify / 100, this.rand(p.id, 805), this.rand(p.id, 965));
            ctx.drawImage(v, r.x, r.y, r.w, r.h, p.x - p.w / 2, p.y - p.h / 2, p.w, p.h);
        }
    }
    const api = { Player, Rhythm, cells, response, crop, landmarks, faceParts, frameBox };
    if (typeof module === 'object') module.exports = api;
    else root.HODPointPlayer = api;
})(globalThis);
