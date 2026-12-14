// A bounded, source-space tracker. Each connected shape has a measured
// area, centroid, orientation, outline, velocity and id. No p5 globals here.
(function (root) {
    'use strict';
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const LIMIT = 32;
    const geometry = typeof module === 'object' ? require('./delaunator-5.1.0.min.js') : root.Delaunator;

    // Emit each undirected edge once. Collinear inputs have no triangles.
    function edges(points, visit) {
        if (points.length < 2) return;
        if (points.length === 2) { visit(0, 1); return; }
        const mesh = geometry.from(points);
        const t = mesh.triangles;
        if (!t.length) {
            for (let i = 1; i < mesh.hull.length; i++) visit(mesh.hull[i - 1], mesh.hull[i]);
        }
        for (let i = 0; i < t.length; i++) {
            if (mesh.halfedges[i] < i) visit(t[i], t[i % 3 === 2 ? i - 2 : i + 1]);
        }
    }

    function hue(r, g, b, hi, d) {
        if (!d) return 0;
        const sector = hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d;
        return (sector * 60 + 360) % 360;
    }

    // Outline an actual component, including internal holes. Pixel corners
    // are directed clockwise, with the component on their right.
    function trace(labels, w, h, shape) {
        const stride = w + 1;
        const links = new Map();
        function add(a, b) {
            if (links.has(a)) {
                const value = links.get(a);
                links.set(a, [value, b]);
            } else links.set(a, b);
        }
        const id = shape.label;
        for (let y = shape.top; y < shape.bottom; y++) {
            for (let x = shape.left; x < shape.right; x++) {
                const i = x + y * w, p = x + y * stride;
                if (labels[i] !== id) continue;
                if (y === 0 || labels[i - w] !== id) add(p, p + 1);
                if (x === w - 1 || labels[i + 1] !== id) add(p + 1, p + 1 + stride);
                if (y === h - 1 || labels[i + w] !== id) add(p + 1 + stride, p + stride);
                if (x === 0 || labels[i - 1] !== id) add(p + stride, p);
            }
        }
        const paths = [];
        for (const start of links.keys()) {
            const path = [];
            let p = start;
            do {
                path.push([p % stride, Math.floor(p / stride)]);
                const next = links.get(p);
                if (Array.isArray(next)) {
                    links.set(p, next[1]);
                    p = next[0];
                } else {
                    links.delete(p);
                    p = next;
                }
            } while (p !== start && p != null);
            // A diagonal contact or a one-cell hole can form a four-edge loop.
            // Keep it in the measurement. The renderer can simplify for display.
            paths.push(path);
        }
        return paths.sort((a, b) => b.length - a.length);
    }

    // Binary closing joins one- and two-cell breaks in backlit subjects.
    // Keep the region boundary intact and reuse the flood queue as scratch.
    function bridge(mask, scratch, w, left, top, right, bottom) {
        function pass(src, dst, target) {
            for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
                const i = x + y * w;
                dst[i] = src[i];
                if (src[i] === target) continue;
                search: for (let row = Math.max(top, y - 1); row < Math.min(bottom, y + 2); row++) {
                    for (let col = Math.max(left, x - 1); col < Math.min(right, x + 2); col++) {
                        if (src[row * w + col] === target) {
                            dst[i] = target;
                            break search;
                        }
                    }
                }
            }
        }
        pass(mask, scratch, 1);
        pass(scratch, mask, 0);
    }

    // Segmentation runs at the input's aspect ratio. The flood queue and
    // working arrays are reused across frames. Never read the full video.
    class Scanner {
        constructor() { this.reset(); }
        reset() { this.previous = false; this.last = -1; }
        scan(bytes, w, h, opts) {
            const n = w * h;
            if (!this.gray || this.w !== w || this.h !== h) {
                this.w = w; this.h = h;
                this.gray = new Uint8Array(n);
                this.background = new Float32Array(n);
                this.mask = new Uint8Array(n);
                this.labels = new Int32Array(n);
                this.queue = new Int32Array(n);
                this.hist = new Uint32Array(511);
                this.reset();
            }
            const { gray, mask, labels, background, queue, hist } = this;
            const sense = clamp(opts.sensitivity ?? 52, 0, 100) / 100;
            const mode = opts.mode;
            if (mode !== this.last) this.reset();
            this.last = mode;
            labels.fill(0);
            mask.fill(0);
            hist.fill(0);
            for (let i = 0, j = 0; i < n; i++, j += 4) {
                const lum = (54 * bytes[j] + 183 * bytes[j + 1] + 19 * bytes[j + 2]) >> 8;
                gray[i] = lum;
                if (mode === 'motion') hist[255 + lum - Math.round(background[i])]++;
            }

            // Estimate global exposure drift with the median. A uniform fade
            // should not make the entire image look like a moving subject.
            let drift = 0;
            if (mode === 'motion') {
                if (!this.previous) {
                    background.set(gray);
                    this.previous = true;
                    return [];
                }
                let sum = 0;
                for (let j = 0; j < hist.length; j++) {
                    sum += hist[j];
                    if (sum * 2 >= n) { drift = j - 255; break; }
                }
            }
            const roi = opts.roi || [0, 0, 1, 1];
            const left = clamp(Math.floor(roi[0] * w), 0, w), right = clamp(Math.ceil(roi[2] * w), 0, w);
            const top = clamp(Math.floor(roi[1] * h), 0, h), bottom = clamp(Math.ceil(roi[3] * h), 0, h);
            const tol = 3 + 77 * sense;
            for (let y = top; y < bottom; y++) {
                for (let x = left; x < right; x++) {
                    const i = y * w + x, j = i * 4;
                    const r = bytes[j], g = bytes[j + 1], b = bytes[j + 2];
                    const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
                    if (mode === 'motion') {
                        const diff = gray[i] - background[i] - drift;
                        mask[i] = Math.abs(diff) >= 6 + 70 * (1 - sense);
                        background[i] = clamp(background[i] + drift + diff * .24, 0, 255);
                    } else if (mode === 'light') {
                        mask[i] = gray[i] > 249 - sense * 230;
                    } else if (mode === 'dark') {
                        mask[i] = gray[i] < 7 + sense * 160;
                    } else if (mode === 'edges') {
                        if (x && x < w - 1 && y && y < h - 1) {
                            const dx = gray[i + 1] - gray[i - 1], dy = gray[i + w] - gray[i - w];
                            mask[i] = Math.abs(dx) + Math.abs(dy) >= 12 + 160 * (1 - sense);
                        }
                    } else if (mode === 'vivid') {
                        mask[i] = d > 12 + 180 * (1 - sense) && d > hi * .2;
                    } else if (mode === 'contrast') {
                        // Local highlights survive a bright or dark background.
                        const radius = Math.max(2, Math.round(w * .027));
                        const base = (gray[i - Math.min(radius, x)] + gray[i + Math.min(radius, w - 1 - x)] +
                            gray[i - Math.min(radius, y) * w] + gray[i + Math.min(radius, h - 1 - y) * w]) * .25;
                        mask[i] = gray[i] - base > 4 + 90 * (1 - sense);
                    } else if (hi > 36 && d > Math.max(10, .16 * hi)) {
                        const angle = hue(r, g, b, hi, d);
                        const diff = Math.abs(angle - (opts.hue ?? 0));
                        mask[i] = mode === 'warm' ? angle <= 60 + 30 * sense || angle >= 300 - 30 * sense
                            : mode === 'cool' ? angle >= 150 - 40 * sense && angle <= 270 + 40 * sense
                            : Math.min(diff, 360 - diff) <= tol;
                    }
                }
            }
            if (opts.bridge) bridge(mask, queue, w, left, top, right, bottom);
            // Point mode only needs matching pixels, not a component pass.
            if (opts.maskOnly) return [];
            const minArea = Math.max(2, Math.ceil(n * (opts.minArea ?? .0006)));
            const maxArea = n * (opts.maxArea ?? .76);
            const shapes = [];
            let label = 0;
            for (let i = 0; i < n; i++) {
                if (!mask[i] || labels[i]) continue;
                let end = 1, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sr = 0, sg = 0, sb = 0;
                let x1 = w, x2 = -1, y1 = h, y2 = -1;
                queue[0] = i; labels[i] = ++label;
                for (let head = 0; head < end; head++) {
                    const k = queue[head], x = k % w, y = (k / w) | 0;
                    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
                    sr += bytes[k * 4]; sg += bytes[k * 4 + 1]; sb += bytes[k * 4 + 2];
                    x1 = Math.min(x1, x); x2 = Math.max(x2, x);
                    y1 = Math.min(y1, y); y2 = Math.max(y2, y);
                    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) {
                        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
                            const q = v * w + u;
                            if (mask[q] && !labels[q]) { labels[q] = label; queue[end++] = q; }
                        }
                    }
                }
                if (end < minArea || end > maxArea) continue;
                const x = sx / end, y = sy / end;
                const angle = .5 * Math.atan2(2 * (sxy / end - x * y), sxx / end - x * x - syy / end + y * y);
                shapes.push({ label, x: x + .5, y: y + .5, angle, left: x1, right: x2 + 1, top: y1, bottom: y2 + 1,
                    area: end / n, rgb: [sr / end, sg / end, sb / end].map(Math.round) });
            }
            shapes.sort((a, b) => b.area - a.area || a.x - b.x || a.y - b.y);
            const chosen = shapes.slice(0, clamp(opts.limit ?? 12, 0, LIMIT));
            if (opts.outlines !== false) {
                for (const shape of chosen) shape.paths = trace(labels, w, h, shape);
            }
            return chosen;
        }
    }

    // Match visible detections, with an explicit cost for starting a new
    // track. Use a minimum-cost assignment to avoid stealing another point's
    // only plausible match at a crossing. Rows <= 32, columns <= 96.
    function assign(cost, n, m) {
        const u = new Float64Array(n + 1), v = new Float64Array(m + 1);
        const p = new Int32Array(m + 1), link = new Int32Array(m + 1);
        const best = new Float64Array(m + 1), used = new Uint8Array(m + 1);
        for (let i = 1; i <= n; i++) {
            p[0] = i;
            let j = 0;
            used.fill(0); best.fill(Infinity);
            do {
                used[j] = 1;
                let delta = Infinity, next = 0;
                const row = p[j];
                for (let k = 1; k <= m; k++) {
                    if (used[k]) continue;
                    const alt = cost(row - 1, k - 1) - u[row] - v[k];
                    if (alt < best[k]) { best[k] = alt; link[k] = j; }
                    if (best[k] < delta) { delta = best[k]; next = k; }
                }
                for (let k = 0; k <= m; k++) {
                    if (used[k]) { u[p[k]] += delta; v[k] -= delta; }
                    else best[k] -= delta;
                }
                j = next;
            } while (p[j]);
            do {
                const next = link[j];
                p[j] = p[next];
                j = next;
            } while (j);
        }
        const result = new Int32Array(n).fill(-1);
        for (let k = 1; k <= m; k++) if (p[k]) result[p[k] - 1] = k - 1;
        return result;
    }

    function match(previous, current, ms, size, smoothing = .28) {
        const cost = (i, j) => {
            const a = current[i], b = previous[j];
            if (!b) return 1;
            const dt = Math.max(0, ms - b.ms);
            const reach = size * (.046 + Math.min(.14, dt * .00068)) +
                .25 * Math.max(b.right - b.left, b.bottom - b.top);
            const dx = a.x - b.x - b.vx * Math.min(150, dt);
            const dy = a.y - b.y - b.vy * Math.min(150, dt);
            const travel = Math.hypot(dx, dy) / reach;
            const rgb = Math.hypot(a.rgb[0] - b.rgb[0], a.rgb[1] - b.rgb[1], a.rgb[2] - b.rgb[2]) / 442;
            return travel + rgb * .64 + Math.abs(Math.log(a.area / b.area)) * .14 + Math.min(.12, dt / 1800);
        };
        const pairs = assign(cost, current.length, current.length + previous.length);
        const used = new Set();
        for (let i = 0; i < current.length; i++) {
            const a = current[i], b = previous[pairs[i]];
            a.vx = a.vy = 0; a.ms = ms; a.age = 1;
            a.cx = a.x; a.cy = a.y;
            if (!b) continue;
            used.add(b);
            a.id = b.id;
            a.age = b.age + 1;
            const dt = Math.max(1, ms - b.ms);
            if (dt >= 5) {
                a.vx = .36 * b.vx + .64 * (a.x - b.x) / dt;
                a.vy = .36 * b.vy + .64 * (a.y - b.y) / dt;
            }
            const retention = dt < 5 ? 0 : Math.pow(clamp(smoothing, 0, .92), dt / 40);
            a.cx += (b.cx - a.cx) * retention;
            a.cy += (b.cy - a.cy) * retention;
        }
        // An unseen component may be recognized again, but never draws or
        // triggers an action while absent. Drop its expensive contour now.
        return previous.filter(t => !used.has(t)).slice(0, LIMIT).map(t => ({...t, paths: undefined}));
    }

    class Tracker {
        constructor() { this.scanner = new Scanner(); this.clear(); }
        clear() {
            this.scanner.reset();
            this.tracks = []; this.visible = []; this.next = 1;
            this.signature = ''; this.time = -1; this.source = null; this.frame = null;
        }
        read(bytes, w, h, options, ms) {
            const sig = [w, h, options.mode, options.hue, options.roi, options.bridge].join('|');
            if (sig !== this.signature || ms < this.time || ms - this.time > 500) this.clear();
            this.signature = sig;
            this.time = ms;
            const current = this.scanner.scan(bytes, w, h, options);
            const lost = match(this.tracks.filter(t => ms - t.ms <= 250), current, ms, Math.max(w, h), options.smoothing);
            for (const t of current) if (t.id == null) t.id = this.next++;
            this.tracks = current.concat(lost);
            this.visible = current;
            this.w = w; this.h = h;
            return current;
        }
        video(source, options, ms) {
            if (!source || source.readyState < 2 || !source.videoWidth) return [];
            const scale = Math.min(1, 256 / Math.max(source.videoWidth, source.videoHeight));
            const w = Math.max(2, Math.round(source.videoWidth * scale));
            const h = Math.max(2, Math.round(source.videoHeight * scale));
            if (this.source !== source) this.clear();
            const key = [ms, w, h, options.mode, options.hue, options.sensitivity,
                options.minArea, options.maxArea, options.limit, options.roi, options.smoothing, options.outlines, options.bridge].join('|');
            if (this.frame === key) return this.visible;
            if (!this.canvas) {
                this.canvas = document.createElement('canvas');
                this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
            }
            if (this.canvas.width !== w || this.canvas.height !== h) {
                this.canvas.width = w; this.canvas.height = h;
            }
            this.ctx.drawImage(source, 0, 0, w, h);
            const result = this.read(this.ctx.getImageData(0, 0, w, h).data, w, h, options, ms);
            this.source = source;
            this.frame = key;
            return result;
        }
    }

    const api = { Tracker, Scanner, edges, LIMIT };
    if (typeof module === 'object') module.exports = api;
    else root.HODShapes = api;
})(globalThis);
