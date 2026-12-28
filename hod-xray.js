// X-ray: real bones inside the hands and faces in the picture, seen through a window you pinch open.
// The bones are 3D models (hod-bones.bin) hung on the tracked points, so fingers bend, the head
// turns and the jaw opens with the person. Every surface adds light, most where it curves away from
// us, which is what makes it look like film.
// Bones: BodyParts3D, (c) The Database Center for Life Science, licensed under CC Attribution 4.0
// International (https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html). Simplified; teeth are ours.
let xrayBones = 80, xrayFilm = 70, xrayWhere = 'boxes', xrayShow = 'both', xrayInk = '#f1f4ff', xrayTone = '#7f8fb8';

const HODXray = (function () {
    'use strict';
    const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
    const TOOLS = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
    // The points of the face the skull hangs on.
    const FACE = [168, 6, 197, 195, 5, 4, 2, 10, 151, 9, 8, 33, 263, 133, 362, 159, 386, 145, 374, 234, 454, 127, 356, 116, 345, 50, 280, 54, 284, 103, 332, 105, 334, 107, 336, 152, 13, 14];
    const FIRM = 35;                       // the first of them hold still on the skull; chin and lips move
    // Finding hands and faces takes a moment. The picture waits for it, about a tenth of a second,
    // so the bones and the person under them always come from the same instant.
    const GONE = 90, SLOW = 420, EASE = .5, OFTEN = 45, AHEAD = 50;   // ms a lost one stays, and on a slow computer; seconds to fade; ms between looks; ms it may guess ahead
    const WAIT = [50, 170];
    let wait = 110, need = { hands: {}, faces: {} };
    let wanted = -Infinity, model = null, loading = false, failed = false, asked = 0, seenFrame = -1, small = null;
    let faces = [], hands = [], handsSeen = 0;

    const using = () => performance.now() - wanted < 1500;
    const show = what => xrayShow === 'both' || xrayShow === what;

    async function load() {
        if (model || loading || failed) return;
        loading = true;
        try {
            const { FilesetResolver } = await import(TOOLS + '/vision_bundle.mjs');
            const vision = await FilesetResolver.forVisionTasks(TOOLS + '/wasm');
            model = await window.HODHandWorker.create(vision, FACE_MODEL, { runningMode: 'VIDEO', numFaces: 2 }, 'FaceLandmarker');
            if (!model) throw Error('This browser cannot follow faces in the background');
        } catch (error) {
            failed = true;
            console.warn('[X-ray] No skull:', error.message);
        } finally { loading = false; }
    }

    // One look at a time, off the drawing thread. A still picture is looked at once.
    function lookForFaces(video) {
        const now = performance.now();
        if (!model) { load(); return; }
        if (model.busy || now - asked < OFTEN || video.readyState < 2 || video.seeking) return;
        if (video.paused && video.currentTime === seenFrame) return;
        seenFrame = video.currentTime;
        asked = now;
        small ||= document.createElement('canvas');
        const k = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
        if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
        small.getContext('2d').drawImage(video, 0, 0, w, h);
        const started = video.currentTime;
        model.detectForVideo(small, now).then(result => {
            if (video.seeking || Math.abs(video.currentTime - started) > .6) return;
            follow(faces, (result.faceLandmarks || []).map(pts => ({ pts: FACE.map(i => pts[i]), at: 0 })), now, need.faces);
        }, error => { failed = true; model?.close(); model = null; console.warn('[X-ray]', error.message); });
    }

    const place = p => { const q = _lmToScreen(p); return { x: (q.x - videoX) / videoW, y: (q.y - videoY) / videoH, z: p.z }; };

    // Match what was just seen to what was seen before, nearest pair first, so a skull never jumps heads.
    function follow(list, found, t, late) {
        const seen = found.map(({ pts, at }) => ({ next: pts.map(place), at })), pairs = [];
        const newest = item => item.looks[item.looks.length - 1];
        seen.forEach((s, i) => { s.at %= s.next.length; for (const item of list) {
            const before = newest(item), p = before.pts[s.at], d = Math.hypot(p.x - s.next[s.at].x, p.y - s.next[s.at].y);
            if (d < .3 && t - before.t < 400) pairs.push([d, i, item]);
        } });
        const taken = new Set();
        for (const [, i, item] of pairs.sort((a, b) => a[0] - b[0])) {
            if (seen[i].done || taken.has(item)) continue;
            taken.add(item);
            seen[i].done = true;
            // A still hand is steadied; a moving one is taken as it is.
            const old = newest(item).pts, pts = seen[i].next.map((p, k) => {
                const q = old[k], a = Math.max(.35, Math.min(1, Math.hypot(p.x - q.x, p.y - q.y) / .012));
                return { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a, z: q.z + (p.z - q.z) * Math.min(a, .6) };
            });
            item.looks = [...item.looks.slice(-7), { t, pts }];
        }
        for (const s of seen) if (!s.done) list.push({ looks: [{ t, pts: s.next }], alpha: 0 });
        const gap = t - (late.t || t);
        late.t = t;
        if (gap < 600) late.gap = late.gap ? late.gap + (gap - late.gap) * .2 : gap;
        const took = performance.now() - t;
        late.took = late.took ? late.took + (took - late.took) * .2 : took;
    }

    // Where one was at a moment: between two looks, or a little past the last one.
    function when({ looks }, t) {
        let i = looks.length - 1;
        while (i > 0 && looks[i].t > t) i--;
        const a = looks[i], b = looks[i + 1];
        const mix = (from, to, k) => from.pts.map((p, n) => ({ x: p.x + (to.pts[n].x - p.x) * k, y: p.y + (to.pts[n].y - p.y) * k, z: p.z + (to.pts[n].z - p.z) * k }));
        if (b) return t <= a.t ? a.pts : mix(a, b, (t - a.t) / (b.t - a.t));
        const old = looks[i - 1], past = Math.min(AHEAD, t - a.t);
        return !old || past <= 0 || a.t - old.t > 200 ? a.pts : mix(old, a, 1 + past / (a.t - old.t));
    }

    function move(list, t, dt, late) {
        const gone = Math.min(SLOW, Math.max(GONE, (late.gap || 0) * 1.8));
        for (const item of list) {
            const last = item.looks[item.looks.length - 1].t;
            item.pts = when(item, t);
            const up = t >= item.looks[0].t && (t - last < gone || videoEl.elt.paused);
            item.alpha = Math.max(0, Math.min(1, item.alpha + (up ? dt : -dt) / EASE));
        }
        return list.filter(item => item.alpha > 0 || t < item.looks[item.looks.length - 1].t + gone);
    }

    // How long the picture waits. It creeps, so the video never visibly speeds up or slows down.
    function settle(dt) {
        const most = Math.max(...[need.hands, need.faces].map(n => (n.took || 0) + (n.gap || 0) - AHEAD * .6));
        const to = Math.max(WAIT[0], Math.min(WAIT[1], most > 0 ? most : wait));
        wait += Math.max(-40 * dt, Math.min(40 * dt, to - wait));
        return wait;
    }

    // ── Bones ────────────────────────────────────────────────────────────────────────────
    let kit = null, fetching = false;
    async function fetchBones() {
        if (fetching) return;
        fetching = true;
        try {
            const answer = await fetch('hod-bones.bin?v=20261222-real');
            if (!answer.ok) throw Error('bones: ' + answer.status);
            const data = await answer.arrayBuffer(), size = new DataView(data).getUint32(0, true);
            const info = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
            let at = 4 + size;
            kit = { ...info, parts: info.parts.map(part => {
                const points = new Uint16Array(data, at, part.points * 3); at += part.points * 6;
                const faces = new Uint16Array(data, at, part.faces * 3); at += part.faces * 6;
                return { ...part, points: points.slice(), faces: faces.slice() };
            }) };
        } catch (error) { console.warn('[X-ray] No bones:', error.message); setTimeout(() => { fetching = false; }, 5000); }
    }

    // Which way each point of a bone faces, worked out here so the file stays small.
    function facing({ points, faces, size }) {
        const n = new Float32Array(points.length), k = size.map(v => v / 65535);
        const p = i => [points[i * 3] * k[0], points[i * 3 + 1] * k[1], points[i * 3 + 2] * k[2]];
        for (let f = 0; f < faces.length; f += 3) {
            const [a, b, c] = [p(faces[f]), p(faces[f + 1]), p(faces[f + 2])];
            const u = b.map((v, i) => v - a[i]), v = c.map((w, i) => w - a[i]);
            const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) n[faces[f + j] * 3 + i] += x[i];
        }
        const out = new Int8Array(points.length / 3 * 4);
        for (let i = 0; i < points.length / 3; i++) {
            const l = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1;
            for (let j = 0; j < 3; j++) out[i * 4 + j] = Math.round(n[i * 3 + j] / l * 127);
        }
        return out;
    }

    // Hand the bones to one graphics context.
    function upload(gl) {
        const parts = {};
        for (const part of kit.parts) {
            const vao = gl.createVertexArray(), buffers = [part.points, facing(part), part.faces].map((data, i) => {
                const buffer = gl.createBuffer(), kind = i === 2 ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
                gl.bindVertexArray(vao);
                gl.bindBuffer(kind, buffer);
                gl.bufferData(kind, data, gl.STATIC_DRAW);
                if (i < 2) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, i ? gl.BYTE : gl.UNSIGNED_SHORT, true, i ? 4 : 0, 0); }
                return buffer;
            });
            gl.bindVertexArray(null);
            parts[part.name] = { ...part, points: 0, count: part.faces.length, faces: 0, vao, buffers };
        }
        return parts;
    }

    // ── Where each bone goes. A placement is three directions and a spot, in video pixels, y up, z toward us. ──
    const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k], size = a => Math.hypot(...a), unit = a => scale(a, 1 / (size(a) || 1));

    // The turn, size and spot that lay one set of points best over another (Horn's method).
    function fit(from, to) {
        const mean = list => scale(list.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / list.length), a = mean(from), b = mean(to);
        const S = [0, 1, 2].map(() => [0, 0, 0]);
        let spread = 0;
        from.forEach((p, i) => { const u = add(p, a, -1), v = add(to[i], b, -1); spread += dot(u, u); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += u[r] * v[c]; });
        const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
        const N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]];
        const lift = Math.max(...N.map(r => r.reduce((s, v) => s + Math.abs(v), 0)));
        let q = [1, .01, .02, .01];
        for (let i = 0; i < 60; i++) { q = N.map((r, j) => r.reduce((s, v, k) => s + v * q[k], lift * q[j])); const l = Math.hypot(...q); q = q.map(v => v / l); }
        const [w, x, y, z] = q;
        const turn = [[1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)], [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)], [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]];   // images of x, y, z
        const spin = p => add(add(scale(turn[0], p[0]), turn[1], p[1]), turn[2], p[2]);
        let top = 0;
        from.forEach((p, i) => { top += dot(spin(add(p, a, -1)), add(to[i], b, -1)); });
        const k = top / (spread || 1);
        return { turn, k, move: add(b, spin(a), -k) };
    }

    // A head: the skull turned and sized to the face, and the jaw swung open about its hinge.
    function head(item, pts, mirrored) {
        const flip = mirrored ? -1 : 1, P = pts.map(p => [p[0] * flip, p[1], p[2]]), home = item.home ||= FACE.map(id => kit.face[id]);
        const f = fit(home.slice(0, FIRM), P.slice(0, FIRM));
        // Faces are longer or wider than the average one; let the skull be too, slowly.
        const back = p => { const d = add(p, f.move, -1); return f.turn.map(axis => dot(d, axis) / f.k); };
        const L = P.map(back), at = id => L[FACE.indexOf(id)], was = id => home[FACE.indexOf(id)];
        const wide = Math.max(.88, Math.min(1.14, (at(454)[0] - at(234)[0]) / (was(454)[0] - was(234)[0]))), tall = Math.max(.9, Math.min(1.14, (at(10)[1] - at(2)[1]) / (was(10)[1] - was(2)[1])));
        item.shape = item.shape ? item.shape.map((v, i) => v + ([wide, tall][i] - v) * .06) : [wide, tall];
        const lips = Math.max(0, Math.hypot(at(13)[1] - at(14)[1], at(13)[2] - at(14)[2]) - 4);
        const drop = Math.max(0, was(152)[1] * item.shape[1] - at(152)[1]);
        const open = Math.min(.62, Math.max(lips / 78, Math.min(drop, lips * 2) / 85));
        const axes = [scale(f.turn[0], f.k * item.shape[0]), scale(f.turn[1], f.k * item.shape[1]), scale(f.turn[2], f.k)].map(v => [v[0] * flip, v[1], v[2]]);
        const move = [f.move[0] * flip, f.move[1], f.move[2]], put = p => add(add(add(move, axes[0], p[0]), axes[1], p[1]), axes[2], p[2]);
        const a = open - .035, c = Math.cos(a), s = Math.sin(a), h = kit.hinge;
        const swing = [axes[0], add(scale(axes[1], c), axes[2], s), add(scale(axes[2], c), axes[1], -s)];
        const swung = add(add(add(put(h), swing[0], -h[0]), swing[1], -h[1]), swing[2], -h[2]);
        const deg = 180 / Math.PI, [X, , Z] = f.turn;
        return { bones: [['skull', axes, move], ['jaw', swing, swung]], size: f.k,
            read: { yaw: Math.atan2(Z[0], Z[2]) * deg * flip, pitch: Math.asin(Math.max(-1, Math.min(1, Z[1]))) * deg, roll: Math.atan2(X[1], X[0]) * deg * flip, jaw: open / .62 * 100 } };
    }

    const RAYS = [['m0', 'ph0', 'dh0'], ...[1, 2, 3, 4].map(i => ['m' + i, 'ph' + i, 'mh' + i, 'dh' + i])];
    function hand(p) {
        const root = p[0], knuckles = scale(add(p[9], p[13]), .5), along = add(knuckles, root, -1), Y = unit(along);
        const flatWide = add(p[17], p[5], -1), side = add(flatWide, Y, -dot(flatWide, Y)), X = unit(side);
        // Seen edge-on the palm looks narrow, but the bones in it do not shrink.
        const long = size(along), across = Math.max(size(side), long * .5), Z = cross(X, Y);
        const palm = [scale(X, across), scale(Y, long), scale(Z, across)];
        const spot = q => add(add(add(root, palm[0], q[0]), palm[1], q[1]), palm[2], q[2]);
        const bones = [['wrist', palm, root], ['arm', palm, root]];
        RAYS.forEach((ray, n) => {
            const joints = [n ? spot(kit.base[n]) : p[1], ...ray.map((_, i) => p[n * 4 + (n ? 1 : 2) + i])];
            ray.forEach((name, i) => {
                const a = joints[i], way = add(joints[i + 1], a, -1), l = size(way) || 1, y = scale(way, 1 / l);
                const facingUs = n ? X : unit(add(scale(X, .75), Z, .65));
                const x = unit(add(facingUs, y, -dot(facingUs, y))), z = cross(x, y);
                // A finger pointing at us looks short, not fat.
                bones.push([name, [scale(x, across), way, scale(z, across)], a]);
            });
        });
        return { bones, size: across };
    }

    // Everyone as they were at time t.
    let scene = { heads: [], hands: [] }, shows = { skull: 1, hands: 1 };
    function pose(t, dt, W, H) {
        hands = move(hands, t, dt, need.hands);
        faces = move(faces, t, dt, need.faces);
        const ease = (v, up) => Math.max(0, Math.min(1, v + (up ? dt : -dt) / 1.8));
        shows = { skull: ease(shows.skull, show('skull')), hands: ease(shows.hands, show('hands')) };
        if (!kit) { fetchBones(); return scene = { heads: [], hands: [] }; }
        const px = p => [p.x * W, -p.y * H, -p.z * W];
        const heads = !shows.skull ? [] : faces.filter(f => f.alpha > 0).map(f => {
            const pts = f.pts.map(px), mirrored = pts[FACE.indexOf(454)][0] < pts[FACE.indexOf(234)][0];
            return { ...head(f, pts, mirrored), alpha: f.alpha * shows.skull, marks: [10, 159, 386, 4, 234, 454, 152].map(id => f.pts[FACE.indexOf(id)]) };
        });
        const arms = !shows.hands ? [] : hands.filter(h => h.alpha > 0).map(h => ({ ...hand(h.pts.map(px)), alpha: h.alpha * shows.hands }));
        return scene = { heads, hands: arms };
    }

    // Look for hands and faces, and say how long ago the picture to show was.
    function look(dt) {
        const now = performance.now();
        // Windows are pinched open, so starting X-ray starts Hand Tracking. Turning it off again is respected.
        if (now - wanted > 1500 && xrayWhere === 'boxes' && !handsEnabled) document.getElementById('hand-toggle')?.click();
        wanted = now;
        if (show('hands') || shows.hands) {
            window.initHandLandmarkerLazy?.();
            const fresh = _handResults.filter(h => !h.stale && h.sampleMs > handsSeen);
            if (fresh.length) { handsSeen = fresh[0].sampleMs; follow(hands, fresh.map(h => ({ pts: h.raw || h.landmarks, at: 9 })), handsSeen, need.hands); }
        } else need.hands = {};
        if (show('skull') || shows.skull) lookForFaces(videoEl.elt);
        else need.faces = {};
        return now - settle(dt);
    }

    function rest() { if (!using() && model) { model.close(); model = null; faces = []; hands = []; } }
    setInterval(rest, 20000);

    // ── Marks: a ruler round each window, points on the face, and what is being measured ──
    let numbers = null, told = 0, sway = [];
    function marks(ctx, shapes, u) {
        if (!using()) return;
        const now = performance.now(), face = scene.heads[0], spot = p => [videoX + p.x * videoW, videoY + p.y * videoH];
        ctx.save();
        ctx.lineWidth = Math.max(1, u);
        ctx.strokeStyle = ctx.fillStyle = '#fff';
        ctx.shadowColor = 'rgba(0,0,0,.55)';
        ctx.shadowBlur = 3 * u;
        for (const { pts, alpha } of shapes) {
            ctx.globalAlpha = alpha * .5;
            ctx.beginPath();
            pts.forEach((p, i) => {
                const q = pts[(i + 1) % pts.length], l = Math.hypot(q.x - p.x, q.y - p.y);
                if (l < 40 * u) return;
                const x = (q.x - p.x) / l, y = (q.y - p.y) / l, s = Math.sign((pts[(i + 2) % 4].x - p.x) * -y + (pts[(i + 2) % 4].y - p.y) * x) || 1;
                for (let d = 12 * u, n = 1; d < l - 6 * u; d += 12 * u, n++) {
                    const deep = (n % 5 ? 3 : 7) * u * s;
                    ctx.moveTo(p.x + x * d, p.y + y * d);
                    ctx.lineTo(p.x + x * d - y * deep, p.y + y * d + x * deep);
                }
            });
            ctx.stroke();
        }
        if (face) {
            const at = face.marks.map(spot), r = 3.5 * u;
            ctx.globalAlpha = face.alpha * .8;
            ctx.beginPath();
            for (const [x, y] of at) ctx.rect(x - r, y - r, r * 2, r * 2);
            ctx.stroke();
            ctx.globalAlpha = face.alpha * .4;
            ctx.setLineDash([4 * u, 5 * u]);
            ctx.beginPath();
            const [a, b] = [at[0], at[6]], k = .3;
            ctx.moveTo(a[0] - (b[0] - a[0]) * k, a[1] - (b[1] - a[1]) * k);
            ctx.lineTo(b[0] + (b[0] - a[0]) * k, b[1] + (b[1] - a[1]) * k);
            ctx.stroke();
            ctx.setLineDash([]);
        }
        // Real numbers, read a few times a second so they can be read by people too.
        const box = shapes[shapes.length - 1];
        if (box && box.alpha > 0) {
            const xs = box.pts.map(p => p.x), ys = box.pts.map(p => p.y), right = Math.max(...xs), left = Math.min(...xs), top = Math.min(...ys);
            if (now - told > 160) {
                told = now;
                const f = v => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(1).padStart(4, '0');
                numbers = [...(face ? [['yaw', f(face.read.yaw)], ['pitch', f(face.read.pitch)], ['roll', f(face.read.roll)], ['jaw', Math.round(face.read.jaw) + '%']] : [['hands', String(scene.hands.length)]]),
                    ['size', Math.round(right - left) + 'x' + Math.round(Math.max(...ys) - top)]];
                sway = [...sway.slice(-23), face ? face.read.yaw + face.read.pitch : 0];
            }
            const wide = 92 * u, x = right + 16 * u + wide < videoX + videoW ? right + 16 * u : Math.max(videoX, left - 16 * u - wide);
            ctx.globalAlpha = box.alpha * .75;
            ctx.beginPath();
            const rest = sway.reduce((s, v) => s + v, 0) / (sway.length || 1);
            sway.forEach((v, i) => ctx[i ? 'lineTo' : 'moveTo'](x + wide * i / 23, top + 4 * u - Math.max(-1, Math.min(1, (v - rest) / 6)) * 5 * u));
            ctx.stroke();
            ctx.font = Math.round(Math.max(9, 10 * u)) + 'px "Commit Mono", monospace';
            ctx.textBaseline = 'top';
            (numbers || []).forEach(([name, value], i) => {
                const y = top + (16 + i * 14) * u;
                ctx.textAlign = 'left'; ctx.fillText(name, x, y);
                ctx.textAlign = 'right'; ctx.fillText(value, x + wide, y);
            });
        }
        ctx.restore();
    }

    // The picture on screen is from a moment ago; the hand shapes ask which moment.
    let shown = null;   // by its frame number
    const boxed = () => using() && xrayWhere === 'boxes';
    return { look, pose, marks, upload, using, boxed, get ready() { return !!kit; }, get scene() { return scene; },
        show(n) { shown = n; }, get at() { return using() ? shown : null; },
        usesHands: () => using() && (show('hands') || shows.hands > 0), reset() { faces = []; hands = []; } };
})();
window.HODXray = HODXray;

// The last few pictures, whole size, so one from a moment ago can be shown.
function keepPicture(layer, input, now) {
    const {fx} = layer, gl = fx.gl, w = fx.width, h = fx.height, k = Math.min(1,1920/Math.max(w,h));
    if (!layer.kept) { layer.kept = {list:[],next:0,read:gl.createFramebuffer()}; layer.targets.push({tex:null,fbo:layer.kept.read}); }
    const kept = layer.kept;
    if (kept.w !== w || kept.h !== h) { kept.w = w; kept.h = h; for (const p of kept.list) p.t = -Infinity; }
    const newest = kept.list[(kept.next+KEPT-1)%KEPT];
    if (!newest || now-newest.t >= 15) {
        const slot = kept.list[kept.next] ||= layer.target(Math.round(w*k),Math.round(h*k));
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,kept.read);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,input,0);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,slot.fbo);
        gl.blitFramebuffer(0,0,w,h,0,0,Math.round(w*k),Math.round(h*k),gl.COLOR_BUFFER_BIT,gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        slot.t = now;
        slot.n = frameCount;
        kept.next = (kept.next+1)%KEPT;
    }
    return kept.list;
}
const KEPT = 13;
const pictureAt = (list,t) => list.reduce((a,b) => Math.abs(b.t-t) < Math.abs(a.t-t) ? b : a);

const BONE_VERTEX = `#version 300 es
layout(location=0) in vec3 a_at;
layout(location=1) in vec3 a_way;
uniform vec3 u_low, u_size, u_x, u_y, u_z, u_spot;
uniform vec2 u_video;
${VIDEO_RECT_GLSL}
out vec3 v_way;
void main(){
    vec3 q=u_low+a_at*u_size, p=u_spot+u_x*q.x+u_y*q.y+u_z*q.z;
    // Directions turn with the bone and lean the other way when it is stretched.
    v_way=u_x*a_way.x/dot(u_x,u_x)+u_y*a_way.y/dot(u_y,u_y)+u_z*a_way.z/dot(u_z,u_z);
    gl_Position=vec4(vrToCanvas(vec2(p.x/u_video.x,1.+p.y/u_video.y))*2.-1.,0.,1.);
}`;
const BONE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_way;
uniform float u_light, u_edge, u_unit;
out vec4 fragColor;
void main(){
    float z=abs(normalize(v_way).z), rim=pow(1.-z,u_edge);
    fragColor=vec4(rim*u_light,(.35+.65*rim)*u_light,0.,1.)*u_unit;
}`;

function drawBones(layer, scene, W, H) {
    const {fx} = layer, gl = fx.gl;
    if (!fx.programs.get('_bone')) fx.registerEffect('_bone',BONE_VERTEX,BONE_FRAGMENT);
    layer.kit ||= HODXray.upload(gl);
    if (!layer.film) {
        const deep = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
        const tex = fx._createTexture(), fbo = gl.createFramebuffer(), w = fx.width, h = fx.height;
        layer.targets.push({tex,fbo});
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.texStorage2D(gl.TEXTURE_2D,6,deep ? gl.RGBA16F : gl.RGBA8,w,h);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
        layer.film = {tex,fbo,w,h,unit:deep ? 1 : .2};
    }
    const film = layer.film, bone = fx.programs.get('_bone');
    fx.setUniform('_bone','u_videoRect',fx._videoRect);
    fx.setUniform('_bone','u_video',[W,H]);
    fx.setUniform('_bone','u_unit',film.unit);
    gl.bindFramebuffer(gl.FRAMEBUFFER,film.fbo);
    gl.viewport(0,0,film.w,film.h);
    gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE);
    try {
        for (const [list,edge,light] of [[scene.heads,2.6,.78],[scene.hands,2.3,1.5]]) for (const one of list) {
            fx.setUniform('_bone','u_edge',edge);
            for (const [name,axes,spot] of one.bones) {
                const part = layer.kit[name];
                if (!part) continue;
                fx.setUniform('_bone','u_light',light*one.alpha*(name === 'arm' ? .6 : 1));
                fx.setUniform('_bone','u_low',part.lo);
                fx.setUniform('_bone','u_size',part.size);
                fx.setUniform('_bone','u_x',axes[0]);
                fx.setUniform('_bone','u_y',axes[1]);
                fx.setUniform('_bone','u_z',axes[2]);
                fx.setUniform('_bone','u_spot',spot);
                gl.useProgram(bone.program);
                gl.bindVertexArray(part.vao);
                gl.drawElements(gl.TRIANGLES,part.count,gl.UNSIGNED_SHORT,0);
            }
        }
    } finally { gl.bindVertexArray(null); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER,null); }
    gl.bindTexture(gl.TEXTURE_2D,film.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D,null);
    return film;
}

const xrayStudy = {
    label:'X-ray', band:'bass', category:'overlay', tones:['24, 34, 48','220, 230, 255'],
    hint:'Pinch and drag to open a window onto your bones. Your skull turns with you and the jaw opens when you talk. Pick Everywhere to see all of them at once.',
    params:{xrayBones:80,xrayFilm:70,xrayWhere:'boxes',xrayShow:'both',xrayInk:'#f1f4ff',xrayTone:'#7f8fb8'},
    controls:[['Bones',0,100,v=>xrayBones=v],['Film',0,100,v=>xrayFilm=v],
        ['Where',[['boxes','In boxes'],['all','Everywhere']],v=>xrayWhere=v],
        ['Show',[['both','Both'],['skull','Skull'],['hands','Hands']],v=>xrayShow=v],
        ['Bone colour','#',v=>xrayInk=v],['Film colour','#',v=>xrayTone=v]],
    amount:()=>xrayBones,
    prepare(layer,input,dt) {
        const {fx} = layer, now = performance.now(), rect = fx._videoRect, W = rect[2]*fx.width, H = rect[3]*fx.height;
        const old = pictureAt(keepPicture(layer,input,now),HODXray.look(dt));
        HODXray.show(old.n);
        fx.setTexture(layer.key,'u_late',old.tex);
        const scene = HODXray.pose(old.t,dt,W,H);
        // In boxes, the clean picture outside them is laid back by the hand shapes.
        const seen = xrayWhere === 'all' || !!window.HODFrame?.holding();
        layer.seen = xrayWhere === 'all' ? Math.min(1,(layer.seen || 0)+dt/.7) : seen ? 1 : 0;
        if (HODXray.ready) {
            const film = drawBones(layer,scene,W,H);
            fx.setTexture(layer.key,'u_bones',film.tex);
            fx.setUniform(layer.key,'u_unit',1/film.unit);
        } else layer.seen = 0;
        fx.setUniform(layer.key,'u_seen',layer.seen);
        glide(layer,'film',xrayFilm/100,dt);
        glide(layer,'ink',inkOf(xrayInk),dt,.25);
        glide(layer,'tone',inkOf(xrayTone),dt,.25);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_bones, u_late;
uniform float u_film, u_seen, u_unit;
uniform vec3 u_ink, u_tone;
void main(){
    vec3 was=texture(u_late,v_texCoord).rgb, c=was;
    // r: light from edges. g: how much bone we look through.
    vec2 b=texture(u_bones,v_texCoord).rg*u_unit, soft=textureLod(u_bones,v_texCoord,3.).rg*u_unit, wide=textureLod(u_bones,v_texCoord,5.).rg*u_unit;
    float bone=1.-exp(-2.2*b.g), near=1.-exp(-1.6*wide.g), line=1.-exp(-1.5*b.r);
    float l=lightness(c);
    // Flesh round the bones sinks back; inside them it takes the colour of the film.
    c*=1.-u_film*(near*(.22+.4*l)+.25*bone);
    c=mix(c,u_tone*(.2+.7*l),u_film*bone*.75);
    float lit=.35+.65*u_amount;
    c+=(u_tone*(.6*(1.-exp(-soft.r))+.2*bone)+u_ink*line)*lit*(1.-.35*c);
    fragColor=vec4(mix(was,min(c,1.),u_opacity*u_seen),1.);
}`
};
STUDY_VALUES.xrayBones = ()=>xrayBones; STUDY_VALUES.xrayFilm = ()=>xrayFilm; STUDY_VALUES.xrayWhere = ()=>xrayWhere;
STUDY_VALUES.xrayShow = ()=>xrayShow; STUDY_VALUES.xrayInk = ()=>xrayInk; STUDY_VALUES.xrayTone = ()=>xrayTone;
registerStudies({xray:xrayStudy});
