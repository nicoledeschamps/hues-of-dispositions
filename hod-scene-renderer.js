// The same renderer drives the editor, projection and recording.
// Inputs are a video frame, its screen rectangle and a clock in media ms.
(function (root) {
    'use strict';
    const clamp = v => Math.min(1, Math.max(0, v || 0));
    const TAU = Math.PI * 2;
    const palettes = {
        bloom: ['#ff689d', '#ffbc89', '#fff0df'],
        tide: ['#47f7ed', '#869fff', '#e6fdff'],
        iris: ['#a593ff', '#ff83dd', '#ffffff'],
        pearl: ['#fdfffc', '#c5c9cf', '#ffffff'],
        moss: ['#2dff7a', '#14b851', '#d4ffe2'],
        forest: ['#5f8f62', '#2f4d3a', '#bfd4ba'],
        ember: ['#c8412f', '#7c2a3b', '#f3b48f'],
        dusk: ['#6676c9', '#3d8b8a', '#cdd6ea'],
        smoke: ['#9a97a2', '#5f5c68', '#e2e0e6'],
        custom: ['#ed389a', '#82204f', '#fac3e1']
    };

    // A set of three inks from one chosen color: the color, a deeper shade and a pale tint.
    function inkFrom(hex) {
        const rgb = hex.match(/[a-f0-9]{2}/gi).map(v => parseInt(v, 16));
        const mix = (to, t) => '#' + rgb.map(v => Math.round(v + (to - v) * t).toString(16).padStart(2, '0')).join('');
        return [hex.toLowerCase(), mix(0, .45), mix(255, .7)];
    }
    // Dark text on pale ink, white text on dark ink.
    function textOn(hex) {
        const [r, g, b] = hex.match(/[a-f0-9]{2}/gi).map(v => parseInt(v, 16) / 255);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b > .45 ? '#121018' : '#ffffff';
    }

    function disc(ctx, x, y, radius, fill = true) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, TAU);
        if (fill) ctx.fill();
        else ctx.stroke();
    }

    function line(ctx, points) {
        ctx.beginPath();
        for (const p of points) ctx.lineTo(p.x, p.y);
        ctx.stroke();
    }

    // Transform the detector's pixel-corner outlines to a soft closed spline.
    // Preserve holes. Do not join unrelated regions or hands when a slot changes.
    function pathFor(loops, px, py) {
        const path = new Path2D();
        // Compression can punch hundreds of tiny holes in reflected light.
        // Retain meaningful holes in the drawing, all of them in the measurement.
        for (const loop of loops.slice(0, 4)) {
            if (loop !== loops[0] && loop.length < Math.max(32, loops[0].length * .18)) continue;
            const stride = Math.max(1, Math.ceil(loop.length / 150));
            const pts = [];
            for (let j = 0; j < loop.length; j += stride) pts.push([px(loop[j][0]), py(loop[j][1])]);
            if (pts.length < 3) continue;
            if (pts.length > 24) {
                const radius = Math.min(4, Math.ceil(pts.length / 55));
                const ring = pts.slice();
                for (let j = 0; j < pts.length; j++) {
                    let x = 0, y = 0, weight = 0;
                    for (let d = -radius; d <= radius; d++) {
                        const point = ring[(j + d + ring.length) % ring.length];
                        const k = radius + 1 - Math.abs(d);
                        x += point[0] * k; y += point[1] * k; weight += k;
                    }
                    pts[j] = [x / weight, y / weight];
                }
            }
            const last = pts[pts.length - 1];
            path.moveTo((pts[0][0] + last[0]) * .5, (pts[0][1] + last[1]) * .5);
            for (let j = 0; j < pts.length; j++) {
                const a = pts[j], b = pts[(j + 1) % pts.length];
                path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) * .5, (a[1] + b[1]) * .5);
            }
            path.closePath();
        }
        return path;
    }

    function targetsFor(shapes, tracker, box) {
        const px = x => box.w * (box.mirror ? 1 - x / tracker.w : x / tracker.w);
        const py = y => box.h * y / tracker.h;
        return shapes.map(s => ({
            id: s.id, x: px(s.cx), y: py(s.cy), area: s.area,
            left: Math.min(px(s.left), px(s.right)), top: py(s.top),
            width: Math.abs(px(s.right) - px(s.left)), height: py(s.bottom - s.top),
            speed: clamp(Math.hypot(s.vx / tracker.w, s.vy / tracker.h) * 1300),
            path: s.paths ? pathFor(s.paths, px, py) : null
        }));
    }

    function handTargets(hands, box) {
        const px = x => box.w * (box.mirror ? 1 - x : x);
        const py = y => box.h * y;
        return hands.filter(h => !h.stale).map(h => {
            const pts = h.landmarks.map(p => ({ x: px(p.x), y: py(p.y) }));
            const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
            const left = Math.min(...xs), top = Math.min(...ys);
            const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
            const outline = [0,1,2,3,4,3,5,6,7,8,7,6,9,10,11,12,11,10,13,14,15,16,15,14,17,18,19,20,19,18,17];
            return {
                id: h.trackId, x: px(h.palmCenter.x), y: py(h.palmCenter.y), left, top, width, height,
                area: width * height / (box.w * box.h), speed: clamp(h.velocity.magnitude / .04),
                pinch: h.pinch, tips: [4, 8, 12, 16, 20].map(i => pts[i]),
                path: pathFor([outline.map(i => [pts[i].x, pts[i].y])], x => x, y => y)
            };
        });
    }

    function signal(targets, input, audio) {
        if (input === 'movement') return Math.max(0, ...targets.map(t => t.speed));
        if (input === 'area') return clamp(Math.sqrt(targets.reduce((v, t) => v + t.area, 0) * 3));
        if (input === 'pinch') return Math.max(0, ...targets.map(t => t.pinch || 0));
        if (input === 'span') {
            const [a, b] = targets;
            return b ? clamp(Math.hypot(a.x - b.x, a.y - b.y) / (a.width + b.width)) : 0;
        }
        return clamp(audio);
    }

    // A volume of time-sliced contours. The newest line hugs the actual source.
    function afterimage(ctx, f) {
        const { targets, history, amount, energy, palette: pal, unit, time } = f;
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineCap = ctx.lineJoin = 'round';
        const count = history.length, drive = .24 + energy * .76;
        for (let j = 0; j < count; j++) {
            const frame = history[j];
            const age = (time - frame.ms) / 860;
            if (age < 0 || age > 1) continue;
            const scale = 1 + age * (.16 + drive * .62) * amount;
            const fade = (1 - age) * amount;
            ctx.strokeStyle = age > .54 ? pal[1] : pal[0];
            ctx.fillStyle = ctx.strokeStyle;
            ctx.lineWidth = (1.02 + 1.62 * drive) * unit;
            for (const s of frame.targets) {
                ctx.save();
                ctx.translate(s.x, s.y);
                ctx.rotate(-age * (.07 + energy * .15) * amount);
                ctx.scale(scale, scale);
                ctx.translate(-s.x, -s.y);
                if (j % 3 === 0) {
                    ctx.globalAlpha = .092 * fade;
                    ctx.fill(s.path, 'evenodd');
                }
                ctx.globalAlpha = fade * .94;
                ctx.stroke(s.path);
                ctx.restore();
            }
        }
        ctx.strokeStyle = pal[2];
        ctx.globalAlpha = amount;
        ctx.lineWidth = (1.2 + drive) * unit;
        for (const s of targets) ctx.stroke(s.path);
    }

    // Resolve just one copy of the composited frame before drawing cut glass.
    // A stable ring of points around each subject keeps refraction local.
    function glass(ctx, f) {
        const { targets, amount, energy, palette: pal, unit, time, buffer } = f;
        const strength = (.25 + .75 * energy) * amount;
        const pts = [];
        for (const s of targets.slice(0, 8)) {
            pts.push([s.x, s.y]);
            const n = Math.max(5, Math.min(14, Math.ceil(Math.sqrt(s.area) * 40)));
            const spin = Math.sin(time * .00067 + s.id) * .24;
            for (let j = 0; j < n; j++) {
                const a = TAU * j / n + spin;
                const r = .59 + .14 * Math.sin(j * 3.73 + s.id) + strength * .28;
                const x = s.x + (s.width + unit * 90) * r * Math.cos(a);
                const y = s.y + (s.height + unit * 90) * r * Math.sin(a);
                pts.push([x, y]);
                if (n > 9 && j % 2 === 0) pts.push([s.x + (x - s.x) * .43, s.y + (y - s.y) * .43]);
            }
        }
        if (pts.length < 3) return;
        const mesh = root.Delaunator.from(pts);
        const edges = new Path2D();
        for (let j = 0; j < mesh.triangles.length; j += 3) {
            const indices = [mesh.triangles[j], mesh.triangles[j + 1], mesh.triangles[j + 2]];
            const [a, b, c] = indices.map(k => pts[k]);
            const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3;
            const seed = Math.min(...indices) * 3.17 + Math.max(...indices) * 2.867 + indices.reduce((s, k) => s + k, 0);
            const angle = seed + .23 * Math.sin(time / 1500);
            const size = 1.015 + strength * (.75 + .54 * Math.cos(seed * 2.1));
            ctx.save();
            ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath();
            ctx.clip();
            ctx.translate(x, y);
            ctx.rotate(Math.sin(angle) * .56 * strength);
            ctx.scale(size, size);
            ctx.translate(-x + Math.cos(angle) * unit * 76 * strength, -y + Math.sin(angle) * unit * 69 * strength);
            ctx.globalAlpha = Math.min(1, amount * 1.3);
            ctx.drawImage(buffer, 0, 0, f.w, f.h);
            ctx.restore();
            ctx.fillStyle = pal[Math.sin(seed) > 0 ? 1 : 0];
            ctx.globalAlpha = Math.abs(Math.sin(seed * 7.1)) * .16 * strength;
            ctx.fill();
            for (let k = 0; k < 3; k++) {
                if (mesh.halfedges[j + k] > j + k) continue;
                edges.moveTo(...pts[indices[k]]);
                edges.lineTo(...pts[indices[(k + 1) % 3]]);
            }
        }
        ctx.strokeStyle = pal[2];
        ctx.globalAlpha = .46 * amount;
        ctx.lineWidth = unit * .92;
        ctx.stroke(edges);
        ctx.globalAlpha = amount;
        ctx.fillStyle = pal[1];
        for (const p of pts) disc(ctx, p[0], p[1], unit * (1.55 + strength * 1.8));
    }


    // Each end stays fixed on a fingertip or measured centroid. A travelling
    // wave changes the tension between anchors without moving the ends.
    function strings(ctx, f) {
        const { targets, amount, energy, palette: pal, unit, time, history } = f;
        const tension = amount * (.23 + energy * .77);
        ctx.lineCap = ctx.lineJoin = 'round';
        const anchors = targets.flatMap(t => t.tips || [t]);
        const pairs = [];
        if (targets[0]?.tips) {
            const [a, b] = targets;
            if (b) a.tips.forEach((p, i) => pairs.push([p, b.tips[i]]));
            else for (let j = 1; j < 5; j++) pairs.push([a.tips[0], a.tips[j]]);
        } else if (anchors.length > 1) {
            root.HODShapes.edges(anchors.map(p => [p.x, p.y]), (i, j) => pairs.push([anchors[i], anchors[j]]));
        } else if (targets.length) {
            const s = targets[0];
            pairs.push([{x:s.left, y:s.y}, {x:s.left + s.width, y:s.y}]);
        }
        ctx.globalCompositeOperation = 'screen';
        for (let j = 0; j < pairs.length; j++) {
            const [a, b] = pairs[j], dx = b.x - a.x, dy = b.y - a.y;
            const len = Math.hypot(dx, dy);
            if (len < 1) continue;
            const amp = Math.min(130 * unit, len * .37) * tension;
            const phase = j * .67 + time * .0038;
            const n = pairs.length > 9 ? 3 : 10;
            const strands = new Path2D();
            for (let k = 0; k < n; k++) {
                const thread = k / (n - 1) - .5;
                strands.moveTo(a.x, a.y);
                for (let i = 1; i <= 36; i++) {
                    const t = i / 36;
                    const wave = Math.sin(t * TAU + phase + thread) * .72 +
                        Math.sin(t * TAU * 1.5 - phase * .57 + thread * .6) * .29 + thread * .81;
                    const offset = Math.sin(t * Math.PI) * wave * amp / len;
                    strands.lineTo(a.x + t * dx - dy * offset, a.y + t * dy + dx * offset);
                }
            }
            const ink = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
            ink.addColorStop(0, pal[0]); ink.addColorStop(.46, pal[2]); ink.addColorStop(1, pal[1]);
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = '#1c0b26';
            ctx.lineWidth = unit * 3.6;
            ctx.globalAlpha = .5 * amount;
            ctx.stroke(strands);
            ctx.globalCompositeOperation = 'screen';
            ctx.strokeStyle = ink;
            ctx.lineWidth = unit * 4.8;
            ctx.globalAlpha = .066 * amount;
            ctx.stroke(strands);
            ctx.lineWidth = unit * 1.22;
            ctx.globalAlpha = .9 * amount;
            ctx.stroke(strands);
        }
        for (const s of targets) {
            // A single pinching hand has very short strings. Make the
            // tension visible around the thumb and index finger as well.
            if (s.tips && targets.length === 1 && s.pinch > .05) {
                const [a, b] = s.tips;
                const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
                for (let j = 0; j < 5; j++) {
                    const radius = unit * 9 + Math.min(s.width, s.height) * (.12 + j * .09) * s.pinch;
                    ctx.lineWidth = unit * 1.4;
                    ctx.strokeStyle = pal[j % 2];
                    ctx.globalAlpha = amount * s.pinch * (1 - j / 6);
                    disc(ctx, x, y, radius, false);
                }
            }
            for (const [i, anchor] of (s.tips || [s]).entries()) {
                ctx.strokeStyle = pal[i % 2];
                const path = [];
                for (const frame of history) {
                    const other = frame.targets.find(o => o.id === s.id);
                    if (other) path.push(other.tips ? other.tips[i] : other);
                    else path.length = 0;
                }
                path.push(anchor);
                ctx.lineWidth = 1.6 * unit;
                ctx.globalAlpha = .83 * amount;
                line(ctx, path);
                ctx.lineWidth = 6 * unit;
                ctx.globalAlpha = .2 * amount;
                line(ctx, path);
                ctx.lineWidth = 1.2 * unit;
                ctx.globalAlpha = amount;
                ctx.fillStyle = pal[2];
                disc(ctx, anchor.x, anchor.y, unit * (2 + tension * 3.8));
                disc(ctx, anchor.x, anchor.y, unit * (7 + tension * 9), false);
            }
        }
    }

    function finder(ctx, f) {
        const { targets, unit: u, amount, energy, palette: pal, w, h } = f;
        const points = targets.map(s => [s.x, s.y]);
        ctx.globalAlpha = amount * .58;
        ctx.lineWidth = u;
        ctx.strokeStyle = pal[0];
        ctx.beginPath();
        root.HODShapes.edges(points, (a, b) => { ctx.moveTo(...points[a]); ctx.lineTo(...points[b]); });
        ctx.stroke();
        const pad = u * (4 + 12 * energy);
        ctx.font = '500 ' + Math.max(10, u * 13) + 'px ui-monospace, Menlo, monospace';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        for (const t of targets) {
            const x = t.left - pad, y = t.top - pad, width = t.width + 2 * pad, height = t.height + 2 * pad;
            ctx.strokeStyle = pal[1];
            ctx.lineWidth = u;
            ctx.globalAlpha = amount * .46;
            ctx.strokeRect(x, y, width, height);
            ctx.globalAlpha = amount;
            ctx.strokeStyle = pal[2];
            ctx.lineWidth = u * 2.2;
            const r = Math.min(16 * u, width / 4, height / 4);
            for (const i of [0, 1]) for (const j of [0, 1]) {
                const a = x + i * width, b = y + j * height;
                ctx.beginPath(); ctx.moveTo(a + (1 - 2 * i) * r, b);
                ctx.lineTo(a, b); ctx.lineTo(a, b + (1 - 2 * j) * r); ctx.stroke();
            }
            ctx.fillStyle = pal[0];
            disc(ctx, t.x, t.y, (3 + energy * 4) * u);
            ctx.lineWidth = 1.25 * u;
            disc(ctx, t.x, t.y, (8 + energy * 10) * u, false);
            const label = String(t.id).padStart(2, '0') + (t.area > .009 ? '  /  ' + (t.area * 100).toFixed(1) + '%' : '');
            const tw = ctx.measureText(label).width + 14 * u;
            const tx = Math.max(0, Math.min(w - tw, x)), ty = Math.max(0, Math.min(h - 22 * u, y - 22 * u));
            ctx.fillStyle = pal[2];
            ctx.fillRect(tx, ty, tw, 22 * u);
            ctx.fillStyle = textOn(pal[2]);
            ctx.fillText(label, tx + 7 * u, ty + 11.5 * u);
        }
    }

    class Player {
        constructor() {
            this.tracker = new root.HODShapes.Tracker();
            this.reset();
        }
        reset() {
            this.tracker.clear();
            this.histories = { echo: [], strings: [] };
            this.signature = '';
            this.source = null;
            this.last = this.sample = -Infinity;
            this.energy = 0;
            this.targets = [];
        }
        // cfg.looks lists every layered look. inputs.targets, when given, are the
        // editor's own boxes: the looks draw on them and the contour tracker rests.
        render(ctx, source, box, cfg, ms, inputs) {
            const { x, y, w, h } = box;
            const looks = LAYER_ORDER.filter(name => cfg.looks.includes(name));
            const external = inputs.targets;
            const signature = [looks.join('+'), external ? 'boxes' : cfg.mode, cfg.hue, cfg.sensitivity,
                cfg.minArea, cfg.limit, cfg.bridge, Math.round(w), Math.round(h), box.mirror].join('|');
            if (source !== this.source || signature !== this.signature || ms < this.last || ms - this.last > 500) {
                this.reset();
                this.signature = signature;
                this.source = source;
            }
            const isNew = ms - this.sample >= 32;
            if (external) this.targets = external;
            else if (cfg.mode === 'hands') this.targets = handTargets(inputs.hands || [], box);
            else if (isNew) {
                const opts = { ...cfg, outlines: looks.includes('echo') };
                this.targets = targetsFor(this.tracker.video(source, opts, ms), this.tracker, box);
            }
            const targets = this.targets;
            if (isNew) this.sample = ms;
            for (const [name, gap, keep] of HISTORY) {
                const list = this.histories[name];
                if (!looks.includes(name)) { list.length = 0; continue; }
                if (ms - (list.at(-1)?.ms ?? -Infinity) >= gap) list.push({ ms, targets });
                while (list.length && ms - list[0].ms > keep) list.shift();
            }
            this.last = ms;
            const raw = signal(targets, cfg.input, inputs.energy);
            this.energy = clamp(raw * cfg.response);
            const amount = clamp(cfg.amount);
            const trail = this.histories.echo.length || this.histories.strings.length;
            if (!amount || !looks.length || !(targets.length || trail)) return { targets, energy: this.energy };
            if (looks.includes('glass')) {
                if (!this.buffer) this.buffer = document.createElement('canvas');
                const bw = Math.min(Math.round(w), 1920), bh = Math.min(Math.round(h), 1920);
                if (this.buffer.width !== bw || this.buffer.height !== bh) {
                    this.buffer.width = bw; this.buffer.height = bh;
                }
                const copy = this.buffer.getContext('2d');
                copy.clearRect(0, 0, bw, bh);
                copy.drawImage(ctx.canvas, x, y, w, h, 0, 0, bw, bh);
            }
            ctx.save();
            try {
                ctx.translate(x, y);
                ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
                const frame = { w, h, unit: Math.min(w, h) / 720, amount, targets,
                    energy: this.energy, time: ms, palette: palettes[cfg.palette], buffer: this.buffer };
                // Each layer starts from the same state. Strings leaves 'screen' blending on.
                for (const name of looks) {
                    ctx.save();
                    try {
                        ctx.globalCompositeOperation = 'source-over';
                        ctx.setLineDash([]);
                        DRAW[name](ctx, { ...frame, history: this.histories[name] || [] });
                    } finally { ctx.restore(); }
                }
            } finally { ctx.restore(); }
            return { targets, energy: this.energy };
        }
    }
    // Bottom to top. Cut glass refracts the frame, so it goes under the line work.
    const LAYER_ORDER = ['glass', 'echo', 'strings', 'finder'];
    const DRAW = { glass, echo: afterimage, strings, finder };
    const HISTORY = [['echo', 53, 860], ['strings', 32, 560]];
    root.HODRenderer = { Player, palettes, inkFrom, signal, order: LAYER_ORDER };
})(globalThis);
