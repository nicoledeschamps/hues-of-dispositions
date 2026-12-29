// Draws the layers: boxes with their own stacks, the pieces of a look, and the effects in the order shown.
// The list itself lives in hod-layers-model.js, the tab in hod-layers-ui.js.
window.HODLayers = (function () {
    'use strict';
    const M = window.HODLayersModel, Scene = window.HODScene, Find = window.HODFind, Retro = window.HODRetro;
    const A = HODLayerAudio;
    const EVERY = 30;                 // ms between drawings of a pixel layer: videos bring about 30 pictures a second
    const FACE_EVERY = 250;           // at most 4 face reads a second (Nicole, 2026-12-17)
    const KEY = 'hod-layers-v1';
    // These remember earlier pictures or read the whole body, so one box cannot have its own copy.
    const WHOLE_ONLY = new Set([...Object.keys(BODY_EFFECTS), 'outline', 'datamosh', 'feedback', 'timewarp', 'freeze', 'automata', 'pixelflow', 'particlesphere']);
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
    let state = M.blank(), editing = null, dirty = true, watchers = [];
    let dt = 0, last = 0, spots = {}, rects = new Map(), made = 0;
    const kept = new Map();           // per layer: its small picture, its last drawing, its finder
    const feeds = new Map();          // files people put in a box. They never leave this device.
    let camera = null, asking = false;

    function change(next, quiet) {
        if (next === state) return;
        state = next; dirty = true;
        const ids = new Set(state.items.flatMap(i => [i.id, ...(i.stack || []).map(l => l.id)]));
        for (const id of kept.keys()) if (!ids.has(id) && !id.startsWith('follow:')) kept.delete(id);
        if (!quiet) for (const f of watchers) f();
    }
    const memory = id => { if (!kept.has(id)) kept.set(id, { at: -Infinity }); return kept.get(id); };
    const frame = () => ({ x: videoX, y: videoY, w: videoW, h: videoH });
    const unit = () => Math.max(1, Math.min(videoW, videoH) / 270);
    const mirrored = () => usingWebcam && _currentFacingMode === 'user';
    const inksOf = color => color ? Retro.family(color) : state.inks === 'own' ? Retro.family(state.own) : Retro.SETS[state.inks] || Retro.SETS.oxblood;
    const drawn = () => state.items.filter(i => !i.hidden && i.kind !== 'fx' && i.kind !== 'track');

    // ── sound: each band is measured against its own recent quietest and loudest ──
    const rest = Float32Array.from({ length: 48 }, (_, i) => .75 * Math.exp(-i / 26) * (.55 + .45 * Math.sin(i * 1.9) ** 2));
    const sound = { low: .4, mid: .4, high: .35, beat: false, spec: Float32Array.from(rest) }, span = {};
    let wasLow = 0, lastBeat = 0;
    function fit(k, v) {
        const s = span[k] ||= { a: v, b: v + .12 };
        s.a += (v - s.a) * audioApproach(v < s.a ? .25 : .012, audioFrameTicks);
        s.b += (v - s.b) * audioApproach(v > s.b ? .35 : .004, audioFrameTicks);
        return v < .04 ? 0 : Math.pow(clamp((v - s.a) / Math.max(.07, s.b - s.a)), 1.7);
    }
    // A quiet voice can occupy just a few bins. Keep its peaks and let a
    // steady room tone gradually become the floor of each frequency band.
    const micFloor = new Float32Array(48);
    let lastMic = null;
    function micLevel(i, a, b, hz) {
        let peak = -100;
        for (let j = Math.max(1, Math.floor(a / hz)); j <= b / hz && j < floatFreqData.length; j++) {
            peak = Math.max(peak, floatFreqData[j]);
        }
        const floor = micFloor[i];
        micFloor[i] += (Math.min(-54, peak) - floor) * audioApproach(peak < floor ? .15 : .003, audioFrameTicks);
        return clamp((peak - Math.max(-84, floor + 6)) / 46);
    }
    function hear() {
        const live = audioLoaded && audioAnalyser && frequencyData && (audioPlaying || micActive || (videoAudioActive && videoPlaying));
        const mic = live && micActive ? audioAnalyser : null;
        if (mic !== lastMic) {
            lastMic = mic;
            micFloor.fill(-84);
            dirty = true;
        }
        let to = { low: .4, mid: .4, high: .35, spec: rest };
        if (live) {
            const bins = frequencyData;
            const hz = audioContext.sampleRate / 2 / bins.length;
            const mean = (a, b) => { let s = 0, n = 0; for (let i = Math.max(1, a / hz | 0); i <= b / hz && i < bins.length; i++) { s += bins[i]; n++; } return n ? s / n / 255 : 0; };
            const low = fit('low', mean(40, 160)), mid = fit('mid', mean(300, 2600)), high = fit('high', mean(4000, 11000));
            to = { low, mid, high, spec: rest.map((_, i) => {
                const a = 45 * Math.pow(220, i / 48), b = Math.max(a + hz, 45 * Math.pow(220, (i + 1) / 48));
                if (mic) return micLevel(i, a, b, hz);
                return clamp((mean(a, b) - .28) * 1.55 + i * .003) * (.3 + .85 * (i < 14 ? low : i < 34 ? mid : high));
            }) };
        }
        const now = performance.now(), ticks = live ? audioFrameTicks : dt * 60;
        const ease = (a, b, up, down) => a + (b - a) * audioApproach((b > a ? up : down) / 60, ticks);
        sound.beat = !!live && to.low > .6 && wasLow <= .6 && now - lastBeat > 400;
        if (sound.beat) lastBeat = now;
        wasLow = to.low;
        for (const k of ['low', 'mid', 'high']) sound[k] = ease(sound[k], to[k], 9, 2.8);
        // The wave is large, so it breathes with fast beats instead of jumping: quicker than this it flashes.
        for (let i = 0; i < 48; i++) sound.spec[i] = ease(sound.spec[i], to.spec[i], 8, mic ? 5 : 2.2);
    }

    // ── pictures a box can play ──
    const picture = (el, mirror, live) => {
        const w = el?.videoWidth || el?.naturalWidth, h = el?.videoHeight || el?.naturalHeight;
        return w && h && (el.readyState === undefined || el.readyState >= 2) ? { el, w, h, mirror, live } : null;
    };
    const main = () => picture(videoEl?.elt, mirrored(), usingWebcam);
    function feedOf(name) {
        if (name === 'main') return main();
        if (name === 'camera') return usingWebcam ? main() : camera ? picture(camera.el, true, true) : null;
        return feeds.has(name) ? picture(feeds.get(name).el, false, false) : null;
    }
    function dropFeeds() {
        const used = new Set(M.boxes(state).map(b => b.feed));
        if (camera && (usingWebcam || !used.has('camera'))) stopCamera();
        for (const [id, f] of feeds) {
            if (!used.has(id)) { f.el.pause?.(); f.el.removeAttribute('src'); URL.revokeObjectURL(f.url); feeds.delete(id); continue; }
            if (f.photo) continue;
            if (videoPlaying && f.el.paused) f.el.play().catch(() => {});
            else if (!videoPlaying && !f.el.paused) f.el.pause();
        }
    }
    function stopCamera() { camera?.stream.getTracks().forEach(t => t.stop()); camera = null; }
    // Resolves to '' when it worked, else to words that say what to do.
    async function useCamera() {
        if (usingWebcam || camera) return '';
        if (asking) return 'Waiting for your camera.';
        if (!navigator.mediaDevices?.getUserMedia) return 'No camera here. Choose a video or photo.';
        asking = true;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }), el = document.createElement('video');
            el.muted = true; el.playsInline = true; el.srcObject = stream;
            await el.play();
            camera = { stream, el };
            stream.getVideoTracks()[0].onended = stopCamera;
            return '';
        } catch (e) {
            return e.name === 'NotFoundError' ? 'No camera was found.' : e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in your browser, then try again.' : 'The camera would not start. Another app may be using it.';
        } finally { asking = false; }
    }
    async function addFile(file) {
        const photo = file.type.startsWith('image/'), el = document.createElement(photo ? 'img' : 'video'), url = URL.createObjectURL(file);
        if (!photo) Object.assign(el, { muted: true, loop: true, playsInline: true, preload: 'auto' });
        try {
            await new Promise((yes, no) => { const slow = setTimeout(no, 15000); el.onerror = no; el[photo ? 'onload' : 'onloadeddata'] = () => { clearTimeout(slow); yes(); }; el.src = url; });
        } catch (_) { URL.revokeObjectURL(url); return null; }
        const id = 'file' + ++made;
        feeds.set(id, { el, url, photo, name: file.name.length > 26 ? file.name.slice(0, 24) + '…' : file.name });
        return id;
    }
    addEventListener('pagehide', stopCamera);

    // A small copy of part of a picture, read back as numbers. c is in the picture as shown (mirrored or not).
    const scraps = {};
    function small(w, h, pic, c, slot) {
        const s = scraps[slot] ||= (() => { const el = document.createElement('canvas'); return { el, ctx: el.getContext('2d', { willReadFrequently: slot !== 'stage' }) }; })();
        if (s.el.width !== w || s.el.height !== h) { s.el.width = w; s.el.height = h; }
        s.ctx.save();
        if (pic.mirror) { s.ctx.translate(w, 0); s.ctx.scale(-1, 1); }
        s.ctx.drawImage(pic.el, pic.mirror ? pic.w - c.x - c.w : c.x, c.y, c.w, c.h, 0, 0, w, h);
        s.ctx.restore();
        return s.ctx.getImageData(0, 0, w, h).data;
    }
    const all = pic => ({ x: 0, y: 0, w: pic.w, h: pic.h });
    // The composition so far, as a picture, and the part of it under r.
    const stage = ctx => { const el = ctx.canvas, k = el.width / width; return { pic: { el, w: el.width, h: el.height, mirror: false }, at: r => { const x = Math.max(0, r.x * k), y = Math.max(0, r.y * k); return { x, y, w: Math.max(1, Math.min(el.width - x, r.w * k)), h: Math.max(1, Math.min(el.height - y, r.h * k)) }; } }; };

    // ── what a box can follow ──
    let faceAt = -Infinity, faceRead = null, faceNow = [];
    const GREY = 200;
    function grey(pic) {
        const h = Math.max(2, Math.round(GREY * pic.h / pic.w)), d = small(GREY, h, { ...pic, mirror: false }, all(pic), 'grey'), l = new Uint8Array(GREY * h);
        for (let i = 0, k = 0; i < l.length; i++, k += 4) l[i] = (d[k] * 54 + d[k + 1] * 183 + d[k + 2] * 19) >> 8;
        return { l, w: GREY, h };
    }
    // Faces in the main video, 0..1 of it as filmed. Between two reads the picture itself says how far a face moved.
    function faces() {
        if (isFaceTrackMode(currentMode)) { faceRead = null; return faceNow = (faceLandmarkCache || []).map(pts => ({ pts, dx: 0, dy: 0 })); }
        window.initFaceLandmarkerLazy?.();
        const pic = main(), now = performance.now();
        if (!pic || !window.mpFaceLandmarkerReady || !window.mpFaceLandmarker) return faceNow = [];
        if (now - faceAt >= FACE_EVERY && (dt || dirty || !faceRead)) {
            faceAt = now;
            const k = Math.min(1, 640 / Math.max(pic.w, pic.h)), w = Math.round(pic.w * k), h = Math.round(pic.h * k);
            small(w, h, { ...pic, mirror: false }, all(pic), 'face');
            try {
                const seen = window.mpFaceLandmarker.detectForVideo(scraps.face.el, now)?.faceLandmarks || [];
                faceRead = { ...grey(pic), time: pic.el.currentTime };
                return faceNow = seen.map(pts => ({ pts, dx: 0, dy: 0 }));
            } catch (e) { console.warn('[Layers] face read:', e.message || e); return faceNow = []; }
        }
        if (!faceRead || !faceNow.length || !dt) return faceNow;
        if (!pic.live && pic.el.currentTime < faceRead.time) return faceNow = [];     // the video looped
        const g = grey(pic);
        return faceNow = faceNow.map(f => {
            const xs = [f.pts[234].x, f.pts[454].x], ys = [f.pts[10].y, f.pts[152].y], old = { x: f.dx * g.w, y: f.dy * g.h };
            const m = Retro.shiftOf(faceRead.l, g.l, g.w, g.h, { x: Math.min(...xs) * g.w, y: Math.min(...ys) * g.h, w: Math.abs(xs[1] - xs[0]) * g.w, h: Math.abs(ys[1] - ys[0]) * g.h }, old) || old;
            return { ...f, dx: m.x / g.w, dy: m.y / g.h };
        });
    }
    const facePoint = (f, id) => { const x = f.pts[id].x + f.dx; return { x: mirrored() ? 1 - x : x, y: f.pts[id].y + f.dy }; };
    function faceSpot(f) {
        const [a, b, c, d] = [234, 454, 10, 152].map(id => facePoint(f, id));
        return { x: (a.x + b.x) / 2, y: (c.y + d.y) / 2, w: Math.abs(a.x - b.x), h: Math.abs(c.y - d.y), face: f };
    }
    const handSpots = () => HODAir.hands(dt).map(h => ({ x: h.palm.x * videoH / videoW, y: 1 - h.palm.y, w: h.size * 2 * videoH / videoW, h: h.size * 2, show: h.alpha }));
    // Glide to the new place and fade when it is lost, whatever found it.
    function settle(key, found) {
        const m = memory('follow:' + key), ease = dt ? 1 - Math.exp(-dt * 14) : 1, list = m.list || [];
        m.list = Array.from({ length: Math.max(list.length, found.length) }, (_, i) => {
            const old = list[i], to = found[i];
            if (!to) return { ...old, show: Math.max(0, old.show - dt / .35) };
            const near = old && old.show > .05 && Math.hypot(old.x - to.x, old.y - to.y) < .25, show = Math.min(1, (near || old ? old.show : 0) + (dt || 1) / .35);
            const mix = (a, b) => near ? a + (b - a) * ease : b;
            return { ...to, x: mix(old?.x, to.x), y: mix(old?.y, to.y), w: mix(old?.w, to.w), h: mix(old?.h, to.h), show };
        });
        return m.list;
    }
    function find(key, mode, most, read) {
        const m = memory(key), now = performance.now();
        m.finder ||= new Find.Finder();
        if (m.mode !== mode) { m.mode = mode; m.at = -Infinity; }
        if (now - m.at >= EVERY && (dt || dirty || m.at === -Infinity)) {
            const gone = Math.min(.1, (now - m.at) / 1000) || .033;
            m.at = now;
            const data = read();
            if (data) m.spots = m.finder.read(data, mode, most, dt ? gone : .4, !dt);
        }
        return m.spots || [];
    }
    function follow() {
        const wanted = new Map();
        for (const b of M.boxes(state)) if (!b.hidden && b.follow !== 'none') wanted.set(b.follow, (wanted.get(b.follow) || 0) + 1);
        const inside = drawn().flatMap(b => (b.stack || []).filter(l => l.kind === 'find' && !l.hidden && ['face', 'hand'].includes(l.find)).map(l => l.find));
        spots = {};
        for (const what of new Set([...wanted.keys(), ...inside])) {
            const pic = main();
            if (what === 'face') spots.face = settle('face', faces().map(faceSpot));
            else if (what === 'hand') spots.hand = settle('hand', handSpots());
            else spots[what] = pic ? find('follow:' + what, what, wanted.get(what), () => small(Find.W, Find.H, pic, all(pic), 'find')) : [];
        }
    }
    // Two boxes that follow the same thing take turns: the first gets spot 1, the next spot 2.
    const spotOf = box => box.follow === 'none' ? null : spots[box.follow]?.[M.boxes(state).filter(b => b.follow === box.follow && !b.hidden).findIndex(b => b.id === box.id)] || { x: .5, y: .5, w: 0, h: 0, show: 0 };

    // ── big pixels ──
    const image = { data: null, px: null };
    function pixels(ctx, layer, look, r, color, read) {
        const m = memory(layer.id), u = unit(), cols = Math.max(2, Math.round(r.w / u)), rows = Math.max(2, Math.round(r.h / u)), now = performance.now();
        m.sheet ||= document.createElement('canvas'); m.pic ||= new Retro.Picture();
        const other = m.sheet.width !== cols || m.sheet.height !== rows;
        if (other || dirty || ((dt || (lastMic && look === 'bars')) && now - m.at >= EVERY)) {
            if (other) { m.sheet.width = cols; m.sheet.height = rows; }
            const k = 240 / Math.max(r.w, r.h), w = Math.max(2, Math.round(r.w * k)), h = Math.max(2, Math.round(r.h * k));
            if (!['star', 'bars'].includes(look) || !m.pic.l) m.pic.read(read(w, h), w, h, now);
            if (image.data?.width !== cols || image.data?.height !== rows) { image.data = new ImageData(cols, rows); image.px = new Uint32Array(image.data.data.buffer); }
            m.t = (m.t || 0) + (calm.matches ? 0 : Math.min(.1, (now - m.at) / 1000) || 0) * (dt ? 1 : 0); m.at = now;
            Retro.render(image.px, cols, rows, look, m.pic, { x: 0, y: 0, w: m.pic.w, h: m.pic.h }, Retro.palette(inksOf(color)), { t: m.t, hit: sound.low, spec: sound.spec });
            m.sheet.getContext('2d').putImageData(image.data, 0, 0);
        }
        crisp(ctx, m.sheet, r.x, r.y, r.w, r.h);
    }
    function crisp(ctx, sheet, x, y, w, h) {
        const was = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sheet, x, y, w, h);
        ctx.imageSmoothingEnabled = was;
    }

    // ── the pieces of a look ──
    const needsScene = () => drawn().some(i => i.kind === 'piece' && ['planet', 'subject'].includes(i.piece) || i.kind === 'box' && i.aim && i.feed === 'main');
    let sceneKey = null, sceneAt = -Infinity;
    function readScene() {
        if (!needsScene()) return;
        const pic = main(), now = performance.now();
        if (!pic) return;
        const key = pic.live ? now : pic.el.currentTime + pic.el.src;
        if (key === sceneKey && Scene.src.ready || (Scene.src.ready && dt && now - sceneAt < EVERY)) return;
        const jump = !dt;
        sceneKey = key; sceneAt = now;
        const rgba = small(Scene.W, Scene.H, pic, M.crop(pic.w, pic.h, Scene.W, Scene.H, 1), 'scene');
        const d = window.sampleMotionPerson?.(scraps.scene.el), found = d && window.HODPersonMask.state().status === 'tracking';
        Scene.read(rgba, found ? { d, w: 128, h: 128 } : null, jump);
        if (jump) dirty = true;
        if (jump && !found && ['idle', 'loading', 'ready'].includes(window.HODPersonMask?.state().status)) sceneKey = null;    // paused: look again once the finder is ready
    }
    const sheetRect = () => { const F = frame(), k = Math.max(F.w / Scene.W, F.h / Scene.H); return { x: F.x + (F.w - Scene.W * k) / 2, y: F.y + (F.h - Scene.H * k) / 2, k }; };
    const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return c[0] * .2126 + c[1] * .7152 + c[2] * .0722; };
    function surroundings(five) {
        const ground = state.items.find(i => i.kind === 'piece' && i.piece === 'ground' && !i.hidden)?.o.c ?? null;
        const base = inksOf('')[ground ?? 1], fg = Math.abs(lum(five[0]) - lum(base)) > Math.abs(lum(five[1]) - lum(base)) ? 0 : 1;
        return { ground, fg, ramp: [0, 1, 2, 3].sort((a, b) => lum(five[a]) - lum(five[b])), word: state.word, calm: calm.matches };
    }
    // Keep the shared spectrum intact for other waves, meters and recordings.
    function waveSound(m, value) {
        if (!lastMic || !Number.isFinite(value) || value === 100) return sound;
        const gain = clamp(value / 100, 0, 3);
        const scaled = m.waveSound ||= { spec: new Float32Array(sound.spec.length) };
        for (let i = 0; i < sound.spec.length; i++) scaled.spec[i] = clamp(sound.spec[i] * gain);
        scaled.low = clamp(sound.low * gain);
        scaled.beat = gain > 0 && sound.beat;
        return scaled;
    }
    function piece(ctx, item) {
        const m = memory(item.id), now = performance.now();
        if (m.pieceType !== item.piece) { m.pieceType = item.piece; m.piece = Scene.make(item.piece); m.sheet = document.createElement('canvas'); m.sheet.width = Scene.W; m.sheet.height = Scene.H; m.image = new ImageData(Scene.W, Scene.H); m.px = new Uint32Array(m.image.data.buffer); }
        if (dirty || ((dt || (lastMic && item.piece === 'signal')) && now - m.at >= EVERY && item.piece !== 'ground')) {
            const five = inksOf(item.color), colors = Retro.palette(five).px;
            const input = item.piece === 'signal' ? waveSound(m, item.o.micSensitivity) : sound;
            const env = surroundings(five);
            // A local swatch overrides both automatic contrast and a preset's ink.
            // Keep the preset intact so "Same as the look" restores it.
            if (item.color) env.fg = 2;
            const options = item.color && (item.piece === 'title' || item.piece === 'signal') ? { ...item.o, c: 2 } : item.o;
            const P = m.piece.draw(options, env, input, dt ? Math.min(.08, (now - m.at) / 1000) : 0);
            for (let i = 0; i < P.length; i++) m.px[i] = P[i] === Scene.CLEAR ? 0 : colors[P[i]];
            m.sheet.getContext('2d').putImageData(m.image, 0, 0);
            m.at = now;
        }
        const s = sheetRect(), F = frame(), b = Scene.bounds(item.piece, item.o, state.word), turn = b && item.turn || 0, o = item.o;
        const r = b && { x: s.x + b[0] * s.k, y: s.y + b[1] * s.k, w: b[2] * s.k, h: b[3] * s.k, turn };
        if (r) {     // a cut-out turns around the spot it had when it was first turned, so it does not sway with the body
            r.px = o.px === undefined ? r.x + r.w / 2 : s.x + (o.dx + o.px * o.k) * s.k;
            r.py = o.py === undefined ? r.y + r.h / 2 : s.y + (o.dy + o.py * o.k) * s.k;
        }
        rects.set(item.id, r);
        ctx.save();
        ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
        if (turn) spin(ctx, turn, r.px, r.py);
        crisp(ctx, m.sheet, s.x, s.y, Scene.W * s.k, Scene.H * s.k);
        ctx.restore();
    }

    // ── effects: the same drawing code as everywhere else, pointed at one rectangle and one set of values ──
    const readParams = fx => (FX_PARAM_MAP[fx] || []).map(p => p.g());
    const writeParams = (fx, values) => (FX_PARAM_MAP[fx] || []).forEach((p, i) => { if (values[i] !== null && values[i] !== undefined && typeof values[i] === typeof p.g()) p.s(values[i]); });
    function startParams(fx) {
        const example = HODLooks.example(fx) || {};
        return (FX_PARAM_MAP[fx] || []).map(p => example[p.v] ?? FX_DEFAULTS[fx]?.[p.v] ?? p.g());
    }
    function boxEffects(ctx, layers, r, route) {
        if (!masterFxEnabled) return;
        const was = [videoX, videoY, videoW, videoH], held = layers.map(l => [l.fx, readParams(l.fx)]);
        push();
        try {
            ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
            [videoX, videoY, videoW, videoH] = [r.x, r.y, r.w, r.h];
            for (const l of layers) { writeParams(l.fx, l.params || []); A.parameter(l); }
            HODPatch.renderChain(layers.map(l => l.fx), route);
        } catch (e) { console.warn('FX error:', e); }
        finally {
            [videoX, videoY, videoW, videoH] = was;
            for (const [fx, values] of held) writeParams(fx, values);
            pop();
        }
    }
    let fade = null, split = f => f();     // split: draws on one side only while split view is on (hod-core.js)
    function renderMapped(ctx, ids) {
        const patch = HODPatch.isActive();
        const mapped = new Map(state.items.filter(i => i.kind === 'fx' && A.enabled(i)).map(i => [i.fx, i]));
        if (!mapped.size) return patch ? HODPatch.render() : HODPatch.renderChain(ids, 'layers');
        if (patch) ids = HODPatchModel.order(HODPatch.graph()).filter(id => activeEffects.has(id) && !hiddenEffects.has(id));
        for (let i = 0; i < ids.length;) {
            const first = i++, layer = mapped.get(ids[first]);
            if (!A.separate(layer)) while (i < ids.length && !A.separate(mapped.get(ids[i]))) i++;
            const group = ids.slice(first, i), restore = [], finish = A.start(ctx, layer, frame());
            try {
                for (const id of group) {
                    const undo = A.parameter(mapped.get(id));
                    if (undo) restore.push(undo);
                }
                HODPatch.renderChain(group, (patch ? 'patch' : 'layers') + (first ? ':' + ids.slice(0, first).join(',') : ''));
            } finally {
                for (const undo of restore) undo();
                finish?.();
            }
        }
    }
    function wholeEffects(ctx, ids) {
        if (!masterFxEnabled || fxMasterOpacity <= 0 || !ids.length) return;
        window.HODPoints?.beforeFx(ctx);
        if (fxMasterOpacity < 1) {
            fade ||= document.createElement('canvas');
            if (fade.width !== ctx.canvas.width || fade.height !== ctx.canvas.height) { fade.width = ctx.canvas.width; fade.height = ctx.canvas.height; }
            fade.getContext('2d').drawImage(ctx.canvas, 0, 0);
        }
        split(() => { try { renderMapped(ctx, ids); } catch (e) { console.warn('FX error:', e); } });
        if (fxMasterOpacity < 1) { ctx.save(); ctx.globalAlpha = 1 - fxMasterOpacity; ctx.drawImage(fade, 0, 0, width, height); ctx.restore(); }
        window.HODPoints?.afterFx(ctx);
    }

    // ── tracking inside a box ──
    function marks(ctx, layer, r, source, c, straight, turn = 0) {
        const big = unit(), ink = layer.color || '#ff6b4a', grow = layer.size / 100;
        let list;
        if (['face', 'hand'].includes(layer.find)) {
            if (!straight) return;               // only the main video is read for faces and hands
            const pic = main();
            if (!pic) return;
            const map = p => M.turned(r.x + (p.x * pic.w - c.x) / c.w * r.w, r.y + (p.y * pic.h - c.y) / c.h * r.h, -turn, r.x + r.w / 2, r.y + r.h / 2);
            const kx = pic.w / c.w * r.w, ky = pic.h / c.h * r.h;
            list = (spots[layer.find] || []).slice(0, layer.count).map((q, i) => ({ ...q, ...map(q), w: q.w * kx, h: q.h * ky, id: i + 1, map }));
        } else list = find(layer.id, layer.find, layer.count, () => small(Find.W, Find.H, source, c, source.stage ? 'stage' : 'find')).map(q => ({ ...q, x: r.x + q.x * r.w, y: r.y + q.y * r.h, w: q.w * r.w, h: q.h * r.h }));
        list = list.filter(q => q.show > .02);
        ctx.save();
        ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
        ctx.strokeStyle = ctx.fillStyle = ink; ctx.lineJoin = ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.2, big * .55);
        if (layer.find === 'face') for (const q of list) facesIn(ctx, q, layer);
        else if (layer.join) {
            const done = [];
            for (const a of list) {
                const b = list.filter(o => o !== a && !done.includes(o.id + '-' + a.id)).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0];
                if (!b) continue;
                done.push(a.id + '-' + b.id);
                ctx.globalAlpha = Math.min(a.show, b.show);
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            }
        }
        for (const q of list) {
            const w = Math.max(big * 6, q.w * grow), h = Math.max(big * 5, q.h * grow);
            ctx.globalAlpha = q.show;
            if (layer.style === 'dot') { ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(3, big * 2.2 * grow), 0, Math.PI * 2); ctx.fill(); }
            else if (layer.style === 'line') ctx.strokeRect(q.x - w / 2, q.y - h / 2, w, h);
            else Retro.frame(ctx, q.x - w / 2, q.y - h / 2 + Retro.BAR * big * .35, w, h, Math.max(1.5, big * .7), Retro.palette(inksOf(layer.color)), null, (layer.find === 'face' ? 'Face ' : '') + q.id);
        }
        ctx.restore();
    }
    function facesIn(ctx, q, layer) {
        if (!q.face || !layer.join) return;
        const off = { x: q.map({ x: 0, y: 0 }), at: faceSpot(q.face) }, now = q.map(off.at), dx = q.x - now.x, dy = q.y - now.y;
        ctx.globalAlpha = q.show;
        ctx.beginPath();
        for (const path of Retro.LINES.face) path.forEach((id, i) => { const p = q.map(facePoint(q.face, id)); i ? ctx.lineTo(p.x + dx, p.y + dy) : ctx.moveTo(p.x + dx, p.y + dy); });
        ctx.stroke();
    }

    // ── one box ──
    const spin = (ctx, deg, x, y) => { ctx.translate(x, y); ctx.rotate(deg * Math.PI / 180); ctx.translate(-x, -y); };
    // A turned box is drawn straight on a picture turned the other way, then laid back down turned.
    // Effects only know straight rectangles, and this way each one works in a turned box too.
    const table = [];
    function copyOf(ctx, i) {
        const el = table[i] ||= document.createElement('canvas'), from = ctx.canvas, g = el.getContext('2d');
        if (el.width !== from.width || el.height !== from.height) { el.width = from.width; el.height = from.height; }
        g.globalCompositeOperation = 'copy'; g.drawImage(from, 0, 0);
        return el;
    }
    function box(ctx, item) {
        if (!item.turn) return straightBox(ctx, item);
        const r = placeOf(item);
        if (r.h <= 3) return straightBox(ctx, item);
        const F = frame(), cx = r.x + r.w / 2, cy = r.y + r.h / 2, before = copyOf(ctx, 0), edge = 14 * unit();
        ctx.save();
        ctx.globalAlpha = 1;
        spin(ctx, -item.turn, cx, cy);
        ctx.drawImage(before, 0, 0, width, height);
        ctx.restore();
        try { straightBox(ctx, item); }
        finally {
            const after = copyOf(ctx, 1), pad = item.frame === 'retro' ? edge : unit();
            ctx.save();
            ctx.globalAlpha = 1;
            ctx.drawImage(before, 0, 0, width, height);
            ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
            spin(ctx, item.turn, cx, cy);
            ctx.beginPath(); ctx.rect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2); ctx.clip();
            ctx.drawImage(after, 0, 0, width, height);
            ctx.restore();
        }
    }
    function placeOf(item) {
        const swell = item.swell && !calm.matches ? 1 + .05 * sound.low : 1;
        return M.rect({ ...item, w: item.w * swell, h: item.h * swell }, frame(), spotOf(item));
    }
    function empty(ctx, r, five) {
        const u = unit() * 4, words = 'Choose what plays here';
        ctx.fillStyle = five[3]; ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = five[2];
        for (let y = 0; y < r.h; y += u) for (let x = (y / u & 1) * u; x < r.w; x += u * 2) ctx.fillRect(r.x + x, r.y + y, unit(), unit());
        const size = Math.min(r.w / 14, r.h / 5, unit() * 9);
        ctx.font = `500 ${size}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const wide = ctx.measureText(words).width + size * 1.4;
        ctx.fillStyle = five[1]; ctx.fillRect(r.x + (r.w - wide) / 2, r.y + r.h / 2 - size, wide, size * 2);
        ctx.fillStyle = five[0]; ctx.fillText(words, r.x + r.w / 2, r.y + r.h / 2);
    }
    // Close-ups in a look find the person. sheet point -> 0..1 of the video.
    function aimed(pic) {
        if (!Scene.src.ready) return [.5, .44];
        const c = M.crop(pic.w, pic.h, Scene.W, Scene.H, 1);
        return [(c.x + Scene.src.cx / Scene.W * c.w) / pic.w, (c.y + Scene.src.cy / Scene.H * c.h) / pic.h];
    }
    function straightBox(ctx, item) {
        const spot = spotOf(item), r = placeOf(item);
        rects.set(item.id, r.h > 3 ? { ...r, turn: item.turn || 0, px: r.x + r.w / 2, py: r.y + r.h / 2 } : null);
        if (r.h <= 3) return;
        const through = item.feed === 'behind', pic = through ? null : feedOf(item.feed), five = inksOf(item.color);
        const stack = item.stack.filter(l => !l.hidden), under = stage(ctx), video = main();
        // What the layers look at: the box's own picture, the clean video under it, or whatever is drawn there.
        let source, c;
        if (pic) {
            const [cx, cy] = spot && item.feed === 'main' ? [spot.x, spot.y] : item.aim && item.feed === 'main' ? aimed(pic) : [item.cx ?? .5, item.cy ?? .5];
            source = pic; c = M.crop(pic.w, pic.h, r.w, r.h, item.zoom, cx, cy);
        } else { source = { ...under.pic, stage: true }; c = under.at(r); }
        const clear = through && video && !state.look ? { source: video, c: { x: (r.x - videoX) / videoW * video.w, y: (r.y - videoY) / videoH * video.h, w: r.w / videoW * video.w, h: r.h / videoH * video.h } } : null;
        ctx.save();
        try {
            if (!pic && !through) empty(ctx, r, five);
            else if (pic && stack[0]?.kind !== 'px') {
                ctx.save();
                ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
                if (pic.mirror) { ctx.translate(r.x * 2 + r.w, 0); ctx.scale(-1, 1); }
                ctx.drawImage(pic.el, pic.mirror ? pic.w - c.x - c.w : c.x, c.y, c.w, c.h, r.x, r.y, r.w, r.h);
                ctx.restore();
            }
        } finally { ctx.restore(); }
        if (pic || through) for (let i = 0; i < stack.length;) {
            const l = stack[i];
            if (l.kind === 'fx') {
                const group = [];
                group.push(stack[i++]);
                while (!A.separate(l) && stack[i]?.kind === 'fx' && !A.separate(stack[i]) && !group.some(g => g.fx === stack[i].fx)) group.push(stack[i++]);
                const finish = A.start(ctx, l, r);
                try { boxEffects(ctx, group, r, item.id + ':' + l.id); }
                finally { finish?.(); }
                continue;
            }
            const first = i === 0 && pic;
            const finish = A.start(ctx, l, r);
            try {
                if (l.kind === 'px') pixels(ctx, l, l.pixels, r, l.color || item.color, (w, h) => first ? small(w, h, source, c, 'px') : small(w, h, under.pic, under.at(r), 'stage'));
                else if (clear && (!item.turn || ['face', 'hand'].includes(l.find))) marks(ctx, l, r, clear.source, clear.c, true, item.turn);
                else marks(ctx, l, r, source, c, item.feed === 'main');
            } finally { finish?.(); }
            i++;
        }
        if (item.frame === 'retro') Retro.frame(ctx, r.x, r.y, r.w, r.h, unit(), Retro.palette(five), null, item.name);
        else if (item.frame === 'line') {
            const w = Math.max(1.5, unit() * .7);
            ctx.save(); ctx.strokeStyle = item.color || '#f0e8df'; ctx.lineWidth = w; ctx.strokeRect(r.x + w / 2, r.y + w / 2, r.w - w, r.h - w); ctx.restore();
        }
    }

    // ── the frame, called from draw() in hod-core.js ──
    const legacyOrder = () => {
        const on = [...activeEffects].filter(id => FX_UI_CONFIG[id]), chain = typeof SHADER_CHAIN_ORDER !== 'undefined' ? SHADER_CHAIN_ORDER : [];
        const gpu = on.filter(id => chain.includes(id) && SHADER_EFFECT_REGISTRY[id]);
        return [...on.filter(id => !gpu.includes(id)), ...gpu.sort((a, b) => chain.indexOf(a) - chain.indexOf(b))];
    };
    const syncEffects = () => change(M.sync(state, legacyOrder(), fxLayerAll));
    function begin() {
        syncEffects();
        if (editing) {
            const box = M.boxOf(state, editing.n), layer = box?.stack.find(l => l.id === editing.id);
            if (!layer) stopEditing();
            else {
                const now = readParams(editing.fx);
                if (now.some((v, i) => v !== layer.params?.[i])) change(M.setInBox(state, editing.n, editing.id, { params: now }), true);
                writeParams(editing.fx, editing.held);
            }
        }
        const now = performance.now();
        dt = videoPlaying && !videoEl?.elt?.paused ? Math.min(.1, (now - last) / 1000) : 0;
        last = now;
        rects = new Map();
        dropFeeds();
        A.sample(state.items);
        if (!drawn().length) return;
        if (!dt && videoEl.elt.currentTime !== begin.at) dirty = true;    // paused and moved to another moment
        begin.at = videoEl.elt.currentTime;
        hear();
        readScene();
        follow();
    }
    function run(ctx, items) {
        for (let i = 0; i < items.length;) {
            const item = items[i];
            if (item.kind === 'fx') {
                const ids = [];
                while (items[i]?.kind === 'fx') { if (!hiddenEffects.has(items[i].fx)) ids.push(items[i].fx); i++; }
                if (!HODLooks.active) wholeEffects(ctx, ids);
                continue;
            }
            i++;
            if (item.hidden || item.kind === 'track') continue;
            const finish = A.start(ctx, item, frame());
            try {
                if (item.kind === 'box') box(ctx, A.box(item));
                else if (item.kind === 'piece') piece(ctx, item);
                else { const F = frame(), s = stage(ctx); pixels(ctx, item, item.pixels, F, item.color, (w, h) => small(w, h, s.pic, s.at(F), 'stage')); }
            } catch (e) { if (!run.said) { run.said = true; console.warn('Layer error:', e); } }
            finally { finish?.(); }
        }
    }
    const below = (ctx, sides) => { split = sides || split; run(ctx, M.halves(state).below); if (HODLooks.active) HODLooks.draw(); };
    function above(ctx, sides) {
        split = sides || split;
        run(ctx, state.ordered ? M.halves(state).above : drawn());
        dirty = false;
        if (editing) { const layer = M.boxOf(state, editing.n)?.stack.find(l => l.id === editing.id); if (layer) writeParams(editing.fx, layer.params); }
    }

    // ── changing the settings of one effect in one box, with the effect's own controls ──
    function edit(n, id) {
        stopEditing();
        const layer = M.boxOf(state, n)?.stack.find(l => l.id === id);
        if (layer?.kind !== 'fx') return false;
        editing = { n, id, fx: layer.fx, held: readParams(layer.fx) };
        writeParams(layer.fx, layer.params || []);
        syncFxControlsForEffect(layer.fx);
        return true;
    }
    function stopEditing() {
        if (!editing) return;
        const { n, id, fx, held } = editing;
        if (M.boxOf(state, n)?.stack.some(l => l.id === id)) change(M.setInBox(state, n, id, { params: readParams(fx) }), true);
        editing = null;
        writeParams(fx, held);
        syncFxControlsForEffect(fx);
    }

    // ── keeping an arrangement in this browser ──
    function save() {
        const items = state.items.map(i => i.kind === 'fx' ? { ...i, params: readParams(i.fx), hidden: hiddenEffects.has(i.fx) } : i.kind === 'track' ? { ...i, hidden: !blobsVisible } : i);
        localStorage.setItem(KEY, JSON.stringify({ ...state, kept: {}, items }));
    }
    function saved() { try { return M.restore(JSON.parse(localStorage.getItem(KEY))); } catch (_) { return null; } }
    function recall() {
        const next = saved();
        if (!next) return false;
        stopEditing();
        const rows = next.items.filter(i => i.kind === 'fx' && FX_UI_CONFIG[i.fx]);
        activeEffects.clear(); hiddenEffects.clear();
        for (const r of rows) { activeEffects.add(r.fx); if (r.hidden) hiddenEffects.add(r.fx); writeParams(r.fx, r.params || []); syncFxControlsForEffect(r.fx); }
        blobsVisible = !next.items.find(i => i.kind === 'track').hidden;
        updateLayerStates();
        refreshEffects();
        change({ ...next, items: next.items.filter(i => i.kind !== 'fx' || rows.includes(i)).map(i => i.kind === 'fx' ? { id: 'fx:' + i.fx, kind: 'fx', fx: i.fx, audio: i.audio } : i.kind === 'track' ? { id: 'track', kind: 'track', audio: i.audio } : i) });
        return true;
    }
    function refreshEffects() { for (const f of [updateEffectCardStates, updateFxOnButton, updateDropdownMarkers, updatePostProcessList, updateCardHighlights]) f(); }

    return {
        get state() { return state; }, change, watch: f => { watchers = [...watchers, f]; },
        get ordered() { return state.ordered; }, get editing() { return editing; },
        startTracking: ctx => A.start(ctx, state.items.find(i => i.kind === 'track'), frame()),
        begin, below, above, syncEffects, edit, stopEditing, startParams, refreshEffects, WHOLE_ONLY,
        useCamera, addFile, feedName: id => feeds.get(id)?.name || null,
        rectOf: id => rects.get(id) || null, frame, sheetRect, inksOf, sound, get spots() { return spots; },
        save, saved, recall, clear() { stopEditing(); change({ ...M.blank(), inks: state.inks, own: state.own, word: state.word }); }
    };
})();
