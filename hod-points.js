// One secondary video element feeds every window. B is always silent.
// No remote URLs, frame cache on disk, or automatic camera permission.
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const all = selector => Array.from($('hod-scenes').querySelectorAll(selector));
    const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    const press = (node, yes) => node.setAttribute('aria-pressed', String(yes));
    // currentMode and trackedPoints are the editor's single detector and result.
    // A look changes the original controls. No other layer draws point boxes.
    const target = { motion: 3, hue: 5, light: 6, dark: 7, edges: 8, vivid: 9,
        warm: 10, cool: 11, flicker: 12, inverse: 13, mask: 14, eyes: 15, lips: 16,
        face: 17, background: 19, texture: 20, contrast: 21, fingers: 22 };
    const modes = Object.fromEntries(Object.entries(target).map(([k, v]) => [v, k]));
    const player = new HODPointPlayer.Player(stableHash01);
    const presets = {
        classic: { source: 'zoom', size: 20, count: 10, tone: 'film', labels: [], border: 'box',
            ink: '#969696', fit: 'window', blackout: false, lines: 'off', density: true,
            more: false, pulse: false, rewire: false, trails: false, sizes: false, magnify: 100 },
        wire: { source: 'none', size: 25, count: 17, tone: 'film', labels: [16], border: 'crossed',
            ink: '#ffe0ed', fit: 'window', blackout: false, lines: 'chain', density: false,
            more: false, pulse: false, rewire: true, trails: true, sizes: false, magnify: 100 },
        windows: { source: 'second', size: 37, count: 15, tone: 'film', labels: [17], border: 'box',
            ink: '#fff1ee', fit: 'window', blackout: false, lines: 'near', density: false,
            more: true, pulse: true, rewire: false, trails: false, sizes: false, magnify: 100 },
        pieces: { source: 'main', size: 58, count: 20, tone: 'print', labels: [16], border: 'none',
            ink: '#ff907c', fit: 'window', blackout: true, lines: 'near', density: false,
            more: true, pulse: false, rewire: true, trails: false, sizes: false, magnify: 100 },
        retro: { source: 'main', size: 60, count: 5, tone: 'film', labels: [], border: 'retro',
            ink: '#f0e8df', fit: 'window', blackout: false, lines: 'near', density: false,
            more: false, pulse: true, rewire: false, trails: false, sizes: false, magnify: 145,
            boxlook: 'mixed', whole: 'off', parts: true, wireInk: '#ff6b4a', wireWeight: 1.8 }
    };
    // Looks that came before the pixel looks turn them off, so switching looks starts clean.
    const PLAIN = { boxlook: 'off', whole: 'off', parts: false };
    for (const name of Object.keys(presets)) presets[name] = { ...PLAIN, ...presets[name] };
    const BOXES = 8, eachBox = () => Array.from({ length: BOXES }, () => ({ look: 'off', color: '' }));
    const motionProfiles = {
        smooth: { stability: 48, holdMs: 220, prediction: 80, fadeMs: 200 },
        responsive: { stability: 18, holdMs: 80, prediction: 100, fadeMs: 100 },
        locked: { stability: 68, holdMs: 420, prediction: 40, fadeMs: 280 }
    };
    const motionNotes = {
        smooth: 'Softens small shakes and bridges brief gaps.',
        responsive: 'Follows fast movement with less delay.',
        locked: 'Steadier boxes that stay visible longer when a detail disappears.'
    };
    const defaults = { ...motionProfiles.smooth, look: 'classic', ...presets.classic, mode: 'texture',
        finger: 0, wander: 0, response: 64, join: true, inks: 'oxblood', own: '#7c2338', each: eachBox() };
    const storeKey = 'hod-blobs-v2';
    let cfg = { ...defaults }, selected = true, enabled = false;
    let error = '', loading = false, revision = 0;
    let beat = { scale: 1, turn: 0, tail: 0 }, level = 0;
    const fields = all('#pt-panel [data-opt]');
    const feed = $('pt-feed'), camera = $('pt-camera');
    let url = '', stream = null, token = 0, pending = false;
    let wantPlayback = false, resync = true, activeB = false;
    const cameraOff = s => s?.getTracks().forEach(t => t.stop());
    const faces = () => isFaceTrackMode(currentMode);
    const native = () => selected && enabled;
    const videoFill = () => cfg.source === 'second' || cfg.source === 'main';
    const Retro = window.HODRetro;
    const boxLooks = [['off', 'Plain picture'], ['fx', 'My effects'], ['crop', 'Dithered'], ['flip', 'Negative'], ['drawn', 'Sketch'],
        ['contour', 'Map lines'], ['late', 'A second late'], ['globe', 'Planet'], ['star', 'Star'], ['bars', 'Sound bars']];
    const wanted = () => (native() && cfg.source === 'second') ||
        (typeof handsEnabled !== 'undefined' && handsEnabled && _handFrameMode === 'video');
    const hands = () => selected && enabled && cfg.mode === 'fingers';
    const frame = () => ({ x: videoX, y: videoY, w: videoW, h: videoH, mirror: usingWebcam && _currentFacingMode === 'user' });
    const onVideo = () => feed.readyState >= 2 && feed.videoWidth && !feed.seeking;
    const file = $('pt-file');

    // ── Pixel looks: in every box, in the boxes you choose, or over the whole picture ──
    const copies = { main: new Retro.Picture(), second: new Retro.Picture(), whole: new Retro.Picture() };
    const small = document.createElement('canvas'), smallCtx = small.getContext('2d', { willReadFrequently: true });
    const tile = document.createElement('canvas'), tileCtx = tile.getContext('2d');
    // The whole-picture look keeps its last drawing: videos bring about 30 new pictures a second, screens show 60.
    const WHOLE_MS = 30, sheet = document.createElement('canvas'), sheetCtx = sheet.getContext('2d');
    let sheetAt = -Infinity;
    const clean = document.createElement('canvas'), dressed = document.createElement('canvas');
    let slots = new Map(), held = false, dressedAt = -1, image = null, pixels = null;
    let spec = new Float32Array(48);
    const partsOn = () => native() && faces() && cfg.parts;
    const joinsFace = () => native() && faces() && cfg.join;
    const effectsOn = () => (masterFxEnabled && activeEffects.size > 0) || timelineSegments.length > 0;
    const mix = () => partsOn() ? Retro.MIXED_FACE : Retro.MIXED;
    const lookOf = slot => !videoFill() ? 'off' : cfg.boxlook === 'mixed' ? mix()[(slot - 1) % Retro.MIXED.length] :
        cfg.boxlook === 'each' ? cfg.each[slot - 1]?.look || 'off' : cfg.boxlook;
    const setOf = () => cfg.inks === 'own' ? Retro.family(cfg.own) : Retro.SETS[cfg.inks] || Retro.SETS.oxblood;
    const colorsOf = slot => {
        const own = cfg.boxlook === 'each' && cfg.each[slot - 1]?.color;
        return Retro.palette(own ? Retro.family(own) : setOf());
    };
    const unit = () => Math.max(2, Math.min(videoW, videoH) / 270);
    // A box keeps its number while it is on screen; a new one takes the lowest free number.
    function number() {
        const now = new Map(), points = trackedPoints;
        for (const p of points) if (p.part) now.set(p.id, p.part.slot); else if (p._fadeTarget === 0 && slots.has(p.id)) continue; else if (slots.has(p.id)) now.set(p.id, slots.get(p.id));
        const used = new Set(now.values());
        let next = 1;
        for (const p of points) if (!now.has(p.id) && p._fadeTarget === 0) now.set(p.id, slots.get(p.id) || 1); // closing: keeps its look, frees its number
        for (const p of points) if (!now.has(p.id)) { while (used.has(next)) next++; used.add(next); now.set(p.id, next); }
        slots = now;
    }
    function copy(pic, source, iw, ih, mirror, key, crop) {
        if (pic.key === key && pic.l) return;
        const k = Retro.SIDE / Math.max(iw, ih), w = Math.max(2, Math.round(iw * k)), h = Math.max(2, Math.round(ih * k));
        if (small.width !== w || small.height !== h) { small.width = w; small.height = h; }
        smallCtx.save();
        if (mirror) { smallCtx.translate(w, 0); smallCtx.scale(-1, 1); }
        if (crop) smallCtx.drawImage(source, ...crop, 0, 0, w, h); else smallCtx.drawImage(source, 0, 0, w, h);
        smallCtx.restore();
        pic.read(smallCtx.getImageData(0, 0, w, h).data, w, h, performance.now());
        pic.key = key;
    }
    function hear(live) {
        const bins = live && audioAnalyser ? frequencyData : null;
        const ticks = live ? audioFrameTicks : 1;
        const last = bins ? bins.length - 1 : 0;
        spec = spec.map((v, i) => {
            const to = live && bins ? clampTo((bins[Math.round(Math.pow(last * .6, (i + 1) / 48))] / 255 - .25) * 1.35) : .12 + .1 * Math.sin(i * 1.9) ** 2;
            return v + (to - v) * audioApproach(to > v ? .3 : .1, ticks);
        });
    }
    const clampTo = v => Math.max(0, Math.min(1, v));
    // Draw one look as big pixels into a rectangle of the canvas.
    function pixelate(ctx, look, pic, r, x, y, w, h, pal) {
        const { cols, rows } = paintTile(look, pic, r, w, h, pal);
        stamp(ctx, tile, cols, rows, x, y, w, h);
    }
    function stamp(ctx, from, cols, rows, x, y, w, h) {
        const smooth = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(from, 0, 0, cols, rows, x, y, w, h);
        ctx.imageSmoothingEnabled = smooth;
    }
    function paintTile(look, pic, r, w, h, pal) {
        const u = unit(), cols = Math.max(2, Math.round(w / u)), rows = Math.max(2, Math.round(h / u));
        if (!image || image.width !== cols || image.height !== rows) {
            image = tileCtx.createImageData(cols, rows);
            pixels = new Uint32Array(image.data.buffer);
        }
        if (tile.width < cols || tile.height < rows) { tile.width = Math.max(tile.width, cols); tile.height = Math.max(tile.height, rows); }
        Retro.render(pixels, cols, rows, look, pic, r, pal, { t: performance.now() / 1000, hit: level, spec });
        tileCtx.putImageData(image, 0, 0);
        return { cols, rows };
    }
    function wholeLook(ctx) {
        if (cfg.whole === 'off' || cfg.blackout) return;
        const show = () => stamp(ctx, sheet, sheet.width, sheet.height, videoX, videoY, videoW, videoH);
        if (performance.now() - sheetAt < WHOLE_MS) { show(); return; }
        const main = videoEl.elt, onTop = effectsOn() && dressedAt !== frameCount && !fxLayerAll;
        // With effects on, the look goes over the finished picture, so both show.
        const pic = copies.whole, pd = pixelDensity();
        if (onTop) copy(pic, ctx.canvas, videoW, videoH, false, 'fx' + frameCount, [videoX * pd, videoY * pd, videoW * pd, videoH * pd]);
        else if (main.readyState >= 2 && main.videoWidth) copy(pic, main, main.videoWidth, main.videoHeight, frame().mirror, 'v' + frameKey(main));
        if (!pic.l) return;
        const { cols, rows } = paintTile(cfg.whole, pic, { x: 0, y: 0, w: pic.w, h: pic.h }, videoW, videoH, Retro.palette(setOf()));
        if (sheet.width !== cols || sheet.height !== rows) { sheet.width = cols; sheet.height = rows; }
        sheetCtx.globalCompositeOperation = 'copy';
        sheetCtx.drawImage(tile, 0, 0, cols, rows, 0, 0, cols, rows);
        sheetAt = performance.now();
        show();
    }
    const frameKey = v => v.srcObject ? frameCount : v.currentTime;
    const usesEffects = () => native() && videoFill() && !fxLayerAll && (cfg.boxlook === 'fx' ||
        (cfg.boxlook === 'each' && cfg.each.some(b => b.look === 'fx')));
    function store(to, from) {
        if (to.width !== from.width || to.height !== from.height) { to.width = from.width; to.height = from.height; }
        const c = to.getContext('2d');
        c.globalCompositeOperation = 'copy';
        c.drawImage(from, 0, 0);
    }
    // "My effects" in a box: the effects run as usual, then the clean picture goes back and only
    // the boxes that ask for them show the result.
    function beforeFx(ctx) {
        held = usesEffects() && effectsOn() && blobsVisible && blobsOpacity > 0;
        if (held) store(clean, ctx.canvas);
    }
    function afterFx(ctx) {
        if (!held) return;
        dressedAt = frameCount;
        store(dressed, ctx.canvas);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'copy';
        ctx.drawImage(clean, 0, 0);
        ctx.restore();
    }
    // The picture inside one box. False means: nothing special here, draw the plain picture.
    function fillLook(ctx, p, w, h, box) {
        const slot = slots.get(p.id) || 1, look = lookOf(slot), x = p.posicao.x - w / 2, y = p.posicao.y - h / 2;
        if (look === 'off') return false;
        if (look === 'fx') {
            if (dressedAt !== frameCount) return false;
            const pd = pixelDensity();
            ctx.save();
            ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
            ctx.drawImage(dressed, 0, 0, dressed.width / pd, dressed.height / pd);
            ctx.restore();
            return true;
        }
        const isB = cfg.source === 'second', pic = copies[isB ? 'second' : 'main'], v = isB ? feed : videoEl.elt;
        const iw = v.videoWidth, ih = v.videoHeight;
        if (!iw || !ih) return false;
        copy(pic, v, iw, ih, isB ? !!stream : box.mirror, frameKey(v));
        const c = HODPointPlayer.crop(iw, ih, box.w, box.h, p.posicao.x - box.x, p.posicao.y - box.y, w, h, cfg.fit,
            cfg.magnify / 100, stableHash01(p.id, 805), stableHash01(p.id, 965)), k = pic.w / iw;
        pixelate(ctx, look, pic, { x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k }, x, y, w, h, colorsOf(slot));
        return true;
    }
    function retroFrame(ctx, p, w, h) {
        const slot = slots.get(p.id) || 1;
        Retro.frame(ctx, p.posicao.x - w / 2, p.posicao.y - h / 2, w, h, unit(), colorsOf(slot), trackBoxColor, p.part?.name || 'Box ' + slot);
    }

    // ── Face parts: the model reads a face at most 4 times a second; in between, the picture itself says how far it moved ──
    // It also misses one now and then (a turn, a hand passing), so the last face is kept for a moment.
    const FACE_KEEP = 900;
    let facesShown = [], faceAlpha = 0, faceAt = 0, lastFaces = null, lastSeen = -Infinity;
    const GREY = 200, scout = document.createElement('canvas'), scoutCtx = scout.getContext('2d', { willReadFrequently: true });
    let readAs = null, moved = [], movedKey = null, readTime = 0;
    function grey(source, iw, ih) {
        const w = GREY, h = Math.max(2, Math.round(GREY * ih / iw));
        if (scout.width !== w || scout.height !== h) { scout.width = w; scout.height = h; }
        scoutCtx.drawImage(source, 0, 0, w, h);
        const d = scoutCtx.getImageData(0, 0, w, h).data, l = new Uint8Array(w * h);
        for (let i = 0, k = 0; i < l.length; i++, k += 4) l[i] = (d[k] * 54 + d[k + 1] * 183 + d[k + 2] * 19) >> 8;
        return { l, w, h };
    }
    // The tracker calls this right after a read, with the very picture it read.
    function faceRead(source) {
        readAs = grey(source, source.width, source.height);
        moved = []; movedKey = null; readTime = videoEl.elt.currentTime;
    }
    // Each face where it is now: the last read, moved along with the picture.
    function followed(faces) {
        const v = videoEl.elt, key = frameKey(v);
        if (readAs && v.videoWidth && key !== movedKey) {
            const now = grey(v, v.videoWidth, v.videoHeight), { l, w, h } = readAs;
            movedKey = key;
            if (now.l.length === l.length) moved = faces.map((face, i) => {
                const xs = [face[234].x, face[454].x], ys = [face[10].y, face[152].y], x = Math.min(...xs) * w, y = Math.min(...ys) * h;
                const old = moved[i] || { x: 0, y: 0 };
                return Retro.shiftOf(l, now.l, w, h, { x, y, w: Math.abs(xs[1] - xs[0]) * w, h: Math.abs(ys[1] - ys[0]) * h }, old) || old;
            });
        }
        return (id, i) => ({ x: faces[i][id].x + (moved[i]?.x || 0) / GREY, y: faces[i][id].y + (moved[i]?.y || 0) / (readAs?.h || GREY) });
    }
    function facesNow() {
        if (faceLandmarkCache?.length) { lastFaces = faceLandmarkCache; lastSeen = performance.now(); }
        // A loop, a jump or a long wait: that face belongs to another moment.
        const since = videoEl.elt.currentTime - readTime;
        if (!usingWebcam && readAs && (since < -.05 || since > 1.2)) return null;
        return lastFaces && performance.now() - lastSeen < FACE_KEEP ? lastFaces : null;
    }
    const faceMode = () => modes[currentMode];
    function faceMotion() {
        if (!partsOn() && !joinsFace()) { facesShown = []; faceAlpha = 0; return; }
        const now = performance.now(), dt = Math.min(.1, (now - faceAt) / 1000);
        faceAt = now;
        const seen = facesNow(), ids = Retro.lineIds(faceMode());
        faceAlpha = clampTo(faceAlpha + (seen ? dt : -dt) / .3);
        if (!seen) return;
        const k = videoPlaying ? 1 - Math.exp(-dt * 30) : 1, where = followed(seen);
        facesShown = seen.map((face, i) => {
            const old = facesShown[i], first = where(ids[0], i), jump = !old || !old[ids[0]] || Math.hypot(old[ids[0]].x - first.x, old[ids[0]].y - first.y) > .2;
            return Object.fromEntries(ids.filter(id => face[id]).map(id => {
                const to = where(id, i);
                return [id, jump ? to : { x: old[id].x + (to.x - old[id].x) * k, y: old[id].y + (to.y - old[id].y) * k }];
            }));
        });
        if (!partsOn()) return;
        const grow = paramValues[4] / 60;   // Box size: 60 fits the part
        const boxes = new Map(facesShown.flatMap((face, i) => Retro.partBoxes(faceMode(), face, frame().mirror, videoW / videoH).map(b => ['part/' + i + '/' + b.key, b])));
        for (const p of trackedPoints) {
            const b = boxes.get(p.feature);
            if (!b) continue;
            const c = videoToScreenCoords(b.x * videoEl.width, b.y * videoEl.height);
            p.part = b;
            p.posicao.x = c.x; p.posicao.y = c.y;
            p.width = Math.max(20, b.w * videoW * grow); p.height = Math.max(16, b.h * videoH * grow);
        }
    }
    // One point for each part of each face, for the tracker to follow and fade like any other box.
    function facePoints() {
        return (facesNow() || []).flatMap((face, i) => Retro.partBoxes(faceMode(), face, frame().mirror, videoW / videoH)
            .map(b => ({ x: clampTo(b.x), y: clampTo(b.y), key: 'part/' + i + '/' + b.key })));
    }
    function faceLines(ctx) {
        if (!joinsFace() || faceAlpha <= .01) return;
        ctx.save();
        ctx.globalAlpha *= faceAlpha;
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = lineWeight * Math.max(1, Math.min(videoW, videoH) / 720);
        ctx.lineJoin = ctx.lineCap = 'round';
        if (lineDashed) ctx.setLineDash([8, 4]);
        ctx.beginPath();
        for (const face of facesShown) for (const path of Retro.LINES[faceMode()] || []) {
            path.forEach((id, i) => {
                if (!face[id]) return;
                const c = videoToScreenCoords(face[id].x * videoEl.width, face[id].y * videoEl.height);
                i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y);
            });
        }
        ctx.stroke();
        ctx.restore();
    }

    function describe(text, isError = false) {
        put($('pt-state'), text);
        error = isError ? text : '';
    }
    function stopCamera() {
        ++token;
        pending = loading = false;
        if (stream) {
            const old = stream;
            stream = null;
            feed.pause();
            feed.srcObject = null;
            cameraOff(old);
            feed.classList.remove('pt-live');
        }
        press(camera, false);
        put(camera, 'Camera');
        $('pt-stop').hidden = true;
        wantPlayback = false;
    }
    function release() {
        stopCamera();
        feed.pause();
        feed.removeAttribute('src');
        feed.load();
        if (url) URL.revokeObjectURL(url);
        url = '';
        player.feed = player.original = null;
        resync = true;
        loading = false;
    }
    // Sample clips for inside the boxes (Pexels clips, free to use and edit).
    const INSET_SAMPLES = [
        { name: 'Sample reel', file: '' },
        { name: 'Fog over trees', file: 'hues-fog.mp4' },
        { name: 'Rain at night', file: 'hues-rain.mp4' },
        { name: 'Neon in the rain', file: 'hues-neon.mp4' },
        { name: 'Dark ocean', file: 'hues-ocean.mp4' },
        { name: 'Smoke', file: 'hues-smoke.mp4' },
        { name: 'Orchid blooming', file: 'hues-bloom.mp4' }
    ];
    async function useClip(clip, pick) {
        release();
        const id = token;
        put($('pt-name'), clip ? clip.name : pick ? pick.name : 'Sample reel');
        describe('Loading second video…');
        activeB = true;
        loading = true;
        try {
            // Some static hosts ignore Range requests. Decode the bundled
            // file locally so a seek never restarts the second picture at 0.
            if (!clip && (pick?.file || !window.HODInsetURL)) {
                const response = await fetch(pick?.file || 'hues-inset.mp4');
                if (!response.ok) throw new Error('No sample');
                clip = new Blob([await response.blob()], { type: 'video/mp4' });
            }
            if (id !== token) return;
            if (clip) url = URL.createObjectURL(clip);
            feed.muted = true;
            feed.src = url || window.HODInsetURL;
        } catch (_) {
            if (id === token) describe('Sample unavailable. Choose a clip.', true);
        } finally {
            if (id === token) loading = false;
        }
    }
    function sample() {
        if (wanted()) useClip(null);
        else release();
    }
    async function useCamera() {
        if (stream || pending) { sample(); return; }
        if (!wanted()) return;
        if (usingWebcam) { describe('Camera in use. Choose a file for either video.', true); return; }
        if (!navigator.mediaDevices?.getUserMedia) { describe('Camera unavailable. Choose a clip.', true); return; }
        const id = ++token;
        pending = true;
        put(camera, 'Cancel');
        describe('Waiting for camera permission…');
        try {
            const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
            if (id !== token || !wanted() || usingWebcam) {
                cameraOff(s);
                if (id === token) { stopCamera(); describe('Camera in use. Choose a file for either video.', true); }
                return;
            }
            release();
            stream = s;
            feed.srcObject = s;
            feed.classList.add('pt-live');
            feed.muted = true;
            press(camera, true);
            put(camera, 'Stop');
            $('pt-stop').hidden = false;
            put($('pt-name'), 'Live camera');
            describe('Camera · muted');
            for (const track of s.getVideoTracks()) track.onended = () => { if (s === stream) sample(); };
            try { await feed.play(); } catch (_) {
                if (s === stream) { sample(); describe('Camera did not play. Try again.', true); }
            }
        } catch (_) {
            if (id === token) {
                stopCamera();
                describe('Camera unavailable. Check permissions or choose a clip.', true);
            }
        }
    }
    function availability() {
        activeB = wanted();
        file.disabled = $('pt-sample').disabled = !activeB;
        if (!activeB) {
            if (stream || pending || loading) release();
            feed.pause();
            wantPlayback = false;
            resync = true;
        } else if (!loading && !stream && !pending && !feed.getAttribute('src')) useClip(null);
        if (enabled && selected) {
            if (hands() && !window.mpHandLandmarkerReady) window.initHandLandmarkerLazy?.();
            if (faces() && !window.mpFaceLandmarkerReady) window.initFaceLandmarkerLazy?.();
        }
    }
    // Seek both files by media time, including paused scrubs and unequal loops.
    // During uninterrupted playback each media element uses its own decoder.
    function transport(source, running, cameraA) {
        if (!activeB) return;
        if (cameraA && (stream || pending)) { sample(); return; }
        if (stream) return;
        if (!source || source.readyState < 2 || source.ended) {
            if (!feed.paused) feed.pause();
            wantPlayback = false; resync = true; return;
        }
        const dur = feed.duration;
        if (!Number.isFinite(dur) || dur <= 0 || feed.error) return;
        const t = Math.max(0, source.currentTime) % dur;
        const diff = Math.abs(feed.currentTime - t);
        const d = t - feed.currentTime;
        const drift = d > dur / 2 ? d - dur : d < -dur / 2 ? d + dur : d;
        const speed = cameraA ? 1 : source.playbackRate;
        // Trim small timing errors gradually. Several consecutive seeks can
        // otherwise starve the decoder when playback runs under load.
        const trim = running && Math.abs(drift) > .018 ? Math.min(.12, Math.max(-.12, drift * 2)) : 0;
        const rate = Math.max(.25, Math.min(4, speed + Math.round(trim * 100) / 100));
        if (Math.abs(feed.playbackRate - rate) > .005) feed.playbackRate = rate;
        if (!feed.seeking && (resync || Math.abs(drift) > (running ? .16 : .023))) {
            resync = false;
            if (diff > .012) feed.currentTime = t;
        }
        if (running && !source.seeking) {
            if (!wantPlayback) {
                wantPlayback = true;
                const id = token;
                feed.play().catch(() => {
                    if (id === token && wantPlayback && feed.paused) {
                        describe('Press play again to start both videos.', true);
                    }
                });
            }
        } else {
            if (!feed.paused) feed.pause();
            wantPlayback = false;
        }
    }
    feed.addEventListener('loadeddata', () => {
        if (!error && !stream && !pending && feed.getAttribute('src')) describe(usingWebcam ? 'Muted · loops with camera' : 'Muted · follows playback');
    });
    feed.addEventListener('error', () => {
        if (!stream && feed.getAttribute('src') && feed.error) {
            describe('Could not play this clip. Try an MP4 or one of the Samples.', true);
            player.feed = player.original = null;
        }
    });
    file.addEventListener('change', () => {
        const clip = file.files?.[0]; file.value = '';
        if (!clip || !wanted()) return;
        if (clip.type && !clip.type.startsWith('video/')) {
            describe('Choose a video file.', true); return;
        }
        useClip(clip);
    });
    camera.onclick = useCamera;
    // Samples menu: pick which sample plays inside the boxes.
    const insetMenu = $('pt-samples'), insetBtn = $('pt-sample');
    function closeInset(focus) {
        if (insetMenu.hidden) return;
        insetMenu.hidden = true;
        insetBtn.setAttribute('aria-expanded', 'false');
        if (focus) insetBtn.focus();
    }
    for (const s of INSET_SAMPLES) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.textContent = s.name;
        item.onclick = () => { closeInset(); if (wanted()) useClip(null, s.file ? s : null); };
        insetMenu.append(item);
    }
    insetBtn.onclick = () => {
        const open = insetMenu.hidden;
        insetMenu.hidden = !open;
        insetBtn.setAttribute('aria-expanded', String(open));
        if (open) insetMenu.firstElementChild.focus();
    };
    document.addEventListener('pointerdown', e => { if (!insetMenu.contains(e.target) && e.target !== insetBtn) closeInset(); });
    insetMenu.addEventListener('keydown', e => {
        const items = [...insetMenu.children], i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeInset(true); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
        }
    });
    $('pt-stop').onclick = sample;
    $('scene-camera').addEventListener('click', () => {
        if (stream || pending) sample();
    }, true);
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', e => { if (e.persisted) availability(); });

    const tagButton = $('viz-buttons').querySelector('[data-value="8"]');
    const tagKeys = ['brand', 'name', 'material', 'size', 'price'];
    // color: the text color of every box label and tag; '' keeps each label's own color.
    const tag = { size: 18, background: false, color: '' };
    const LABEL_KEY = 'hod-label-color';
    function labelColor(hex) {
        tag.color = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.toLowerCase() : '';
        $('bt-label-color').value = tag.color || '#ffffff';
        $('bt-label-reset').hidden = !tag.color;
        try { tag.color ? localStorage.setItem(LABEL_KEY, tag.color) : localStorage.removeItem(LABEL_KEY); } catch (_) {}
    }
    $('bt-label-color').oninput = e => labelColor(e.target.value);
    $('bt-label-reset').onclick = () => labelColor('');
    try { labelColor(localStorage.getItem(LABEL_KEY)); } catch (_) { labelColor(''); }
    function tagSize(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return;
        tag.size = Math.min(120, Math.max(8, Math.round(n)));
        $('bt-tag-size').value = $('bt-tag-number').value = tag.size;
    }
    function restoreTag(settings) {
        for (const key of tagKeys) {
            const field = $('product-' + key);
            const value = settings?.[key];
            field.value = productInfo[key] = typeof value === 'string' ? value.slice(0, field.maxLength) : '';
        }
        tagSize(typeof settings?.pixels === 'number' ? settings.pixels : 18);
        $('bt-tag-back').checked = tag.background = settings?.background === true;
    }
    $('bt-tag-size').oninput = e => tagSize(e.target.value);
    $('bt-tag-number').oninput = e => {
        const n = e.target.valueAsNumber;
        if (n >= 8 && n <= 120) tagSize(n);
    };
    $('bt-tag-number').onchange = e => tagSize(e.target.value || tag.size);
    $('bt-tag-back').onchange = e => { tag.background = e.target.checked; };
    tagButton.addEventListener('click', () => {
        requestAnimationFrame(() => {
            if (!activeVizModes.has(8)) return;
            $('product-name').focus({ preventScroll: true });
            $('product-info-group').scrollIntoView({ block: 'nearest' });
        });
    });

    function snapshot() {
        const savedTag = activeVizModes.has(8) ? { ...productInfo, pixels: tag.size, background: tag.background } : undefined;
        return { ...cfg, tag: savedTag, count: paramBaseline[0], size: paramBaseline[4],
            color: $('custom-color-picker').value, params: [...paramBaseline],
            border: blobStyle, labels: [...activeVizModes].filter(n => n !== 10 && n !== 12),
            lines: showLines ? connectionMode : 'off', ink: trackBoxColor,
            stroke: trackBoxWeight, wireInk: lineColor, wireWeight: lineWeight,
            dashed: lineDashed, straight: lineStraight, lens: vizZoomLevel, colorBox: vizZoomBox };
    }
    function getSaved() {
        try {
            const saved = JSON.parse(localStorage.getItem(storeKey));
            // Pixel looks and face parts came later: older saves have none, and keep looking the same.
            if (saved) for (const [key, value] of Object.entries({ ...motionProfiles.smooth, ...PLAIN, join: false, inks: defaults.inks, own: defaults.own, each: eachBox() })) {
                if (saved[key] === undefined) saved[key] = value;
            }
            if (saved && !/^#[0-9a-f]{6}$/i.test(saved.own)) return null;
            if (saved && (!Array.isArray(saved.each) || saved.each.length !== BOXES || !saved.each.every(b => b &&
                boxLooks.some(([id]) => id === b.look) && (b.color === '' || /^#[0-9a-f]{6}$/i.test(b.color))))) return null;
            // The Size switch came later: older saves have none.
            if (saved && saved.sizes === undefined) saved.sizes = false;
            if (!saved || !Object.hasOwn(presets, saved.look) || !Object.hasOwn(target, saved.mode)) return null;
            for (const el of fields) {
                const key = el.dataset.opt, value = saved[key];
                if (typeof value !== typeof defaults[key]) return null;
                if (el.options && ![...el.options].some(o => o.value === String(value))) return null;
                if (el.type === 'range' && (!Number.isFinite(value) || value < +el.min || value > +el.max)) return null;
            }
            const member = (name, v) => all('#' + name + ' [data-value]').some(b => b.dataset.value === String(v));
            if (!member('blob-style-buttons-main', saved.border) ||
                (saved.lines !== 'off' && !member('track-linemode-buttons', saved.lines))) return null;
            if (!Array.isArray(saved.labels) || !saved.labels.every(n => Number.isInteger(n) && member('viz-buttons', n))) return null;
            if (![saved.ink, saved.wireInk, saved.color].every(v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))) return null;
            if (!Array.isArray(saved.params) || saved.params.length !== 8 ||
                !saved.params.every(n => Number.isFinite(n) && n >= 0 && n <= 100)) return null;
            if (![saved.straight, saved.dashed, saved.colorBox].every(v => typeof v === 'boolean')) return null;
            for (const [n, lo, hi] of [[saved.stroke, .2, 8], [saved.wireWeight, .5, 8], [saved.lens, -8, 8]]) {
                if (!Number.isFinite(n) || n < lo || n > hi) return null;
            }
            return saved;
        } catch (_) { return null; }
    }
    function parameter(index, value) {
        if (!Number.isFinite(value)) return;
        paramBaseline[index] = paramValues[index] = value;
        if (ui.sliders[index]) ui.sliders[index].value = value;
        if (ui.inputs[index]) ui.inputs[index].value = value;
    }
    function reflectStyle() {
        const group = (id, val) => {
            for (const btn of all('#' + id + ' [data-value]')) {
                const on = btn.dataset.value === val;
                btn.classList.toggle('active', on);
                press(btn, on);
            }
        };
        group('blob-style-buttons-main', blobStyle);
        group('track-line-buttons', showLines ? 'on' : 'off');
        group('track-linemode-buttons', connectionMode);
        group('track-linestyle-buttons', lineStraight ? 'straight' : 'curved');
        group('viz-zoom-box-buttons', vizZoomBox ? 'on' : 'off');
        $('track-line-options').style.display = showLines ? '' : 'none';
        $('track-line-dashed').checked = lineDashed;
        $('product-info-group').style.display = activeVizModes.has(8) ? '' : 'none';
        tagButton.setAttribute('aria-expanded', String(activeVizModes.has(8)));
        $('slider-viz-zoom').value = vizZoomLevel;
        $('viz-zoom-val').textContent = vizZoomLevel === 0 ? '1:1' : Math.abs(vizZoomLevel).toFixed(1) + '×' + (vizZoomLevel < 0 ? ' wide' : '');
        for (const [value, ids] of [
            [trackBoxColor, ['track-box-color', 'trackbox-color-picker', 'trackbox-color-hex']],
            [trackBoxWeight, ['slider-track-weight', 'val-track-weight', 'slider-box-weight', 'val-box-weight']],
            [paramBaseline[3], ['slider-track-curve', 'val-track-curve']],
            [lineColor, ['track-line-color-picker', 'track-line-color-hex']],
            [lineWeight, ['slider-track-line-weight', 'val-track-line-weight']]
        ]) {
            for (const id of ids) if ($(id) && $(id) !== document.activeElement) $(id).value = value;
        }
        for (const btn of all('#viz-buttons [data-value]')) {
            const n = Number(btn.dataset.value);
            const on = n === 7 ? ![...activeVizModes].some(v => v !== 10 && v !== 12) : activeVizModes.has(n);
            btn.classList.toggle('active', on);
            press(btn, on);
        }
    }
    function interior() {
        activeVizModes.delete(10);
        activeVizModes.delete(12);
        if (cfg.source === 'zoom') activeVizModes.add(10);
        if (cfg.source === 'ascii') activeVizModes.add(12);
        if (!videoFill()) cfg.blackout = false;
    }
    // Presets only touch drawing parameters. Swapping looks keeps the selected
    // face, color or finger, playback position, song, and chosen second clip.
    function changeLook(name, saved) {
        const preset = saved || presets[name];
        if (!preset) return;
        cfg = { ...cfg, ...preset, look: name };
        if (saved) {
            if (saved.labels.includes(8)) restoreTag(saved.tag);
            saved.params.forEach((v, i) => parameter(i, v));
            $('custom-color-picker').value = saved.color;
            customHue = _userCustomHue = hue(color(saved.color));
            _colorDetectPreset = 'custom';
            vizZoomLevel = saved.lens;
            vizZoomBox = saved.colorBox;
        } else {
            parameter(0, preset.count);
            parameter(4, preset.size);
        }
        trackBoxColor = preset.ink;
        trackBoxWeight = preset.stroke ?? (name === 'classic' ? 1.2 : 1);
        lineColor = preset.wireInk ?? (name === 'classic' ? '#ffffff' : preset.ink);
        lineWeight = preset.wireWeight ?? (name === 'classic' ? 1 : .8);
        lineStraight = preset.straight ?? name !== 'classic';
        lineDashed = preset.dashed ?? false;
        connectionMode = preset.lines === 'off' ? 'chain' : preset.lines;
        showLines = preset.lines !== 'off';
        blobStyle = preset.border;
        if (blobStyle !== 'particle') _blobParticles.length = 0;
        activeVizModes.clear();
        for (const id of preset.labels) activeVizModes.add(id);
        interior();
        reset();
        window.HODScenes.endInspect();
        const desired = target[cfg.mode] || 20;
        if (currentMode !== desired) setTrackingMode(desired);
        else updateButtonStates();
        sync();
    }
    function sync() {
        const inside = videoFill(), zoom = cfg.source === 'zoom' || cfg.source === 'ascii';
        $('pt-panel').hidden = !selected;
        // Added looks share the contour controls, so those stay visible over the boxes.
        $('pt-legacy').hidden = selected && !window.HODScenes?.layered;
        $('pt-inset').hidden = cfg.source !== 'second';
        $('pt-fit-row').hidden = $('pt-grade').hidden = $('pt-isolate').hidden = !inside;
        $('pt-mag-row').hidden = !inside || cfg.fit === 'repeat';
        $('pt-fine').hidden = !inside && !zoom;
        $('viz-zoom-options').style.display = zoom ? '' : 'none';
        $('pt-blackout').disabled = !inside;
        const pixel = (inside && !['off', 'fx'].includes(cfg.boxlook)) || cfg.whole !== 'off' || blobStyle === 'retro';
        $('pt-ink-row').hidden = !pixel;
        $('pt-own').hidden = cfg.inks !== 'own';
        $('pt-each').hidden = !inside || cfg.boxlook !== 'each';
        $('pt-face-row').hidden = !faces();
        eachRows();
        const pickable = ['hue', 'inverse'].includes(cfg.mode);
        $('pt-color-row').hidden = $('custom-color-group').hidden = !pickable;
        $('pt-finger-row').hidden = cfg.mode !== 'fingers';
        $('pt-recall').disabled = !getSaved();
        $('scene-hint').hidden = selected;
        $('scene-targets').title = 'Show the actual tracked positions in the preview only';
        $('bt-helpers').hidden = !['eyes','lips','face','background','mask'].includes(cfg.mode);
        $('bg-sub-controls').style.display = cfg.mode === 'background' ? '' : 'none';
        $('shape-control').hidden = !componentModes[target[cfg.mode]];
        $('group-1').hidden = cfg.mode === 'fingers';
        $('pt-wander').parentElement.hidden = cfg.mode === 'fingers' || Object.hasOwn(HODPointPlayer.faceParts, cfg.mode);
        put($('bt-quantity'), shapeActive ? 'Shape limit' : cfg.density ? 'Quantity' : 'Points');
        put($('bt-sensitivity'), pickable ? 'Color range' : faces() ? 'Extra landmarks' : 'Sensitivity');
        put($('bt-base'), selected && cfg.look === 'classic' ? 'Original boxes' : 'Looks');
        $('pt-steady').hidden = faces() || cfg.mode === 'fingers';
        let note = 'Custom motion';
        for (const b of all('[data-steady]')) {
            const id = b.dataset.steady;
            const on = Object.entries(motionProfiles[id]).every(([key, value]) => cfg[key] === value);
            press(b, on);
            if (on) note = motionNotes[id];
        }
        put($('pt-steady-note'), note);
        for (const b of all('[data-point]')) press(b, selected && b.dataset.point === cfg.look);
        for (const el of fields) {
            const key = el.dataset.opt, value = cfg[key];
            if (el.tagName === 'BUTTON') press(el, value);
            else if (el.type === 'checkbox') el.checked = value;
            else el.value = value;
            if (el.type === 'range') put(el.parentElement.querySelector('output'), value + (el.dataset.unit || '%'));
        }
        const info = cfg.blackout && inside ? 'Only the video inside the boxes stays visible.' :
            faces() && cfg.parts ? 'One box for each part of the face' + (cfg.join ? ', all joined by lines.' : '.') :
            inside && cfg.boxlook === 'fx' ? 'Effects from the Effects tab play only inside the boxes.' :
            cfg.source === 'zoom' ? 'Magnify the detail under each box.' :
            cfg.source === 'ascii' ? 'Turn the image inside each box into text.' :
            !inside ? 'Boxes follow the details you choose.' :
            cfg.fit === 'repeat' ? 'Each box plays the same center crop.' :
            cfg.fit === 'scatter' ? 'Each box carries a different crop as it travels.' :
            cfg.source === 'main' ? 'See the main video through its own boxes.' :
                'One video places the boxes. A second plays inside them.';
        put($('pt-explain'), info);
        reflectStyle();
        availability();
    }

    // One row per box, named by number, or by the part of the face it sits on.
    const eachList = $('pt-each-list');
    const rows = Array.from({ length: BOXES }, (_, i) => {
        const row = document.createElement('div'), name = document.createElement('label'), look = document.createElement('select'), ink = document.createElement('input');
        row.className = 'pt-each-row';
        look.id = 'pt-each-' + i; name.htmlFor = look.id;
        look.append(...boxLooks.map(([id, words]) => new Option(words, id)));
        ink.type = 'color';
        const change = part => { cfg = { ...cfg, each: cfg.each.map((b, k) => k === i ? { ...b, ...part } : b) }; sync(); };
        look.onchange = () => change({ look: look.value });
        ink.oninput = () => change({ color: ink.value });
        row.append(name, look, ink);
        eachList.append(row);
        return { row, name, look, ink };
    });
    function eachRows() {
        const parts = partsOn() ? Retro.MODE_PARTS[cfg.mode] : null;
        rows.forEach(({ row, name, look, ink }, i) => {
            const words = parts ? Retro.PARTS[parts[i]]?.name : 'Box ' + (i + 1);
            row.hidden = !words;
            put(name, words || '');
            look.value = cfg.each[i].look;
            ink.hidden = ['off', 'fx'].includes(cfg.each[i].look);
            if (ink !== document.activeElement) ink.value = cfg.each[i].color || setOf()[2];
            ink.setAttribute('aria-label', 'Color of ' + words);
        });
        $('pt-each-reset').hidden = !cfg.each.some(b => b.color);
    }
    $('pt-each-reset').onclick = () => { cfg = { ...cfg, each: cfg.each.map(b => ({ ...b, color: '' })) }; sync(); };

    for (const field of fields) {
        const key = field.dataset.opt;
        const button = field.tagName === 'BUTTON';
        field.addEventListener(button ? 'click' : 'input', () => {
            cfg[key] = button ? !cfg[key] : field.type === 'checkbox' ? field.checked :
                typeof defaults[key] === 'number' ? Number(field.value) : field.value;
            if (key === 'source') {
                if (cfg.source === 'main' && !cfg.blackout && cfg.magnify === 100) cfg.magnify = 185;
                interior();
            }
            if (key === 'boxlook' && cfg.boxlook !== 'off' && !videoFill()) { cfg.source = 'main'; interior(); }
            if (key === 'boxlook' && cfg.boxlook === 'each' && cfg.each.every(b => b.look === 'off')) {
                cfg.each = cfg.each.map((b, i) => ({ ...b, look: mix()[i] }));   // start from the mix, then change any
            }
            if (key === 'rewire' && cfg.rewire && !showLines) {
                showLines = true;
                connectionMode = 'chain';
            }
            if (key === 'mode') {
                window.HODScenes.endInspect();
                if (cfg.mode === 'hue') _colorDetectPreset = 'custom';
                setTrackingMode(target[cfg.mode]);
            }
            if (['finger', 'density', 'wander', 'parts'].includes(key)) {
                revision++;
                if (key === 'finger' || key === 'parts') { _persistentBlobs = []; trackedPoints = []; }
                lastTrackTime = -Infinity;
            }
            sync();
        });
    }
    for (const b of all('[data-steady]')) b.onclick = () => {
        cfg = { ...cfg, ...motionProfiles[b.dataset.steady] };
        sync();
    };
    for (const b of all('[data-point]')) b.onclick = () => {
        // Tapping the current boxes again keeps only the looks layered on them.
        if (native() && cfg.look === b.dataset.point && window.HODScenes?.soloLayers()) return;
        changeLook(b.dataset.point);
    };
    $('pt-save').onclick = () => {
        try {
            localStorage.setItem(storeKey, JSON.stringify(snapshot()));
            $('pt-recall').disabled = !getSaved();
            put($('pt-saved'), 'Look saved in this browser. Media stays on this device.');
        } catch (_) { put($('pt-saved'), 'Saving is blocked in this browser.'); }
    };
    $('pt-reset').onclick = () => {
        cfg = { ...defaults, each: eachBox() };
        window.HODScenes?.clearLayers();
        parameter(1, 30); parameter(5, 8); parameter(6, 40);
        changeLook('classic');
        put($('pt-saved'), 'Original restored. Your saved look is unchanged.');
    };
    $('pt-recall').onclick = () => {
        const settings = getSaved();
        if (!settings) return put($('pt-saved'), 'No usable look found.');
        changeLook(settings.look, settings);
        put($('pt-saved'), 'Restored your look. Media stays as it is.');
    };
    $('pt-pick').onclick = () => window.HODScenes.togglePicker();
    $('track-box-color').oninput = e => {
        trackBoxColor = e.target.value;
        reflectStyle();
    };
    for (const pair of ['weight', 'curve']) {
        for (const kind of ['val', 'slider']) {
            const field = $(kind + '-track-' + pair);
            const slider = $('slider-track-' + pair);
            field.addEventListener(kind === 'slider' ? 'input' : 'change', () => {
                slider.value = field.value;
                const value = Number(slider.value);
                $('val-track-' + pair).value = value;
                if (pair === 'weight') trackBoxWeight = value;
                else {
                    parameter(3, value);
                    lineStraight = false;
                    connectionMode = 'chain';
                    showLines = true;
                }
                reflectStyle();
            });
        }
    }
    $('blob-style-buttons-main').addEventListener('click', () => queueMicrotask(sync));
    $('bt-strokes').addEventListener('toggle', reflectStyle);
    $('bt-display').addEventListener('toggle', reflectStyle);
    $('bt-display').addEventListener('click', e => {
        // The original NONE action clears the data overlays only. Fill has one selector.
        if (e.target.closest('#viz-buttons')) queueMicrotask(() => { interior(); reflectStyle(); });
    });
    $('track-line-buttons').addEventListener('click', e => {
        if (e.target.closest('[data-value="off"]')) { cfg.rewire = false; sync(); }
    });
    $('shape-enabled').addEventListener('change', () => queueMicrotask(sync));
    $('pt-panel').addEventListener('click', e => {
        if (e.target.closest('.selector-btn')) requestAnimationFrame(reflectStyle);
    }, true);

    function fillNative(ctx, p, w, h) {
        if (!native() || !videoFill() || !player.feed) return;
        const isB = cfg.source === 'second';
        if (isB && !onVideo()) return;
        const box = frame();
        ctx.save();
        try {
            ctx.globalAlpha *= p._fade ?? 1;
            if (fillLook(ctx, p, w, h, box)) return;
            ctx.translate(box.x, box.y);
            player.fill(ctx, { x: p.posicao.x - box.x, y: p.posicao.y - box.y, w, h, id: p.id }, cfg, box);
        } finally { ctx.restore(); }
    }
    function reset() {
        player.clear(); revision++;
        for (const pic of Object.values(copies)) pic.clear();
        facesShown = []; faceAlpha = 0; lastFaces = null;
        beat = { scale: 1, turn: 0, tail: 0 };
        level = 0;
        resync = true;
        lastTrackTime = -Infinity;
    }
    function handOff(mode) {
        if (mode) selected = mode !== 23;
        enabled = mode !== 0;
        if (selected && enabled) cfg.mode = modes[mode] || 'hue';
        reset();
        sync();
    }
    function guide(count, loaded, comparing, inspecting, live) {
        if (!enabled) return 'Tracking is off. Turn it on or choose a look.';
        if (!loaded) return usingWebcam ? 'Connecting to the camera…' : '';
        if (comparing) return 'Previewing the original. Recording keeps your effects.';
        if (inspecting) return 'Targets are a guide. They are hidden in recordings.';
        if (!blobsVisible || blobsOpacity === 0) return 'Tracking is hidden. Show it in Layers.';
        if (currentMode === 14 && !maskReady) return window.mpSegmenterReady ? 'Click the subject in the preview.' : 'Loading Magic Mask…';
        if (currentMode === 19 && !_bgRefFrame) return 'Capture an empty background, then step into the frame.';
        if (hands()) {
            if (window.mpHandInitError) return 'Hand tracking is unavailable. Try Movement.';
            if (!window.mpHandLandmarkerReady) return 'Loading hand tracking…';
            if (!count) return 'Show your palm and fingertips to the camera.';
        }
        if (faces()) {
            if (window.mpFaceInitError) return 'Face tracking is unavailable. Try Texture & seams.';
            if (!window.mpFaceLandmarkerReady) return 'Loading face tracking…';
            if (!count) return 'No face in view. Try facing the camera in even light.';
        }
        if (cfg.mode === 'motion' && !videoPlaying) return 'Press play to find movement.';
        if (paramValues[0] < 1) return 'Raise the point count to see boxes.';
        if (activeB && pending) return 'Allow the camera or choose Cancel.';
        if (activeB && error) return '';
        if (!count) return isColorDetectMode(currentMode) ? 'No color matches. Pick a different spot in the preview.' :
            'No matches. Try another target or raise Sensitivity in Detection & motion.';
        if (videoPlaying && !live && (cfg.more || cfg.pulse || cfg.rewire || cfg.trails || cfg.sizes)) {
            if (audioLoaded) return micActive ? 'Listening for sound on the microphone.' :
                audioPlaying || videoAudioActive ? 'Waiting for sound. Try another song.' : 'Press play to start the song.';
            return usingWebcam ? 'Choose Add song or Mic to move with music.' : 'Choose Add song, Mic or Video sound to move with music.';
        }
        return '';
    }
    function paintUI(loaded, comparing, inspecting, live) {
        const count = loaded && enabled && blobsVisible && blobsOpacity > 0 ?
            trackedPoints.reduce((n, p) => n + (p.state === 'lost' ? 0 : 1), 0) : 0;
        put($('pt-message'), guide(count, loaded, comparing, inspecting, live));
        put($('bt-listening'), live ? 'Listening' : 'No signal');
        camera.hidden = !!usingWebcam;
        camera.disabled = !!usingWebcam || !enabled;
        file.disabled = $('pt-sample').disabled = !wanted();
        if (!loaded && !feed.paused && !stream) transport(null, false, false);
        if (!error && !stream && !pending && activeB && onVideo()) {
            put($('pt-state'), usingWebcam ? 'Muted · loops with camera' : 'Muted · follows playback');
        }
        return count;
    }
    function mapTargets(ctx) {
        ctx.lineWidth = Math.max(1.1, Math.min(videoW, videoH) / 540);
        ctx.strokeStyle = '#fff3f4';
        ctx.fillStyle = '#e65772';
        const r = Math.max(3, Math.min(videoW, videoH) / 135);
        for (const p of trackedPoints) {
            if (p.state === 'lost') continue;
            ctx.beginPath();
            ctx.arc(p.posicao.x - videoX, p.posicao.y - videoY, r, 0, Math.PI * 2);
            ctx.fill(); ctx.stroke();
        }
    }
    // Audio is sampled before tracking. Count and scale modulate the current
    // frame without writing into the user's sliders or the timeline.
    function beginFrame(source, frameId) {
        if (!source) return;
        transport(source, videoPlaying, usingWebcam);
        if (!native()) return;
        const live = audioLoaded && (audioPlaying || micActive || (videoAudioActive && videoPlaying));
        const audio = live ? { kick: getEnergyForBand('kick'), bass: getEnergyForBand('bass'), hats: getEnergyForBand('hats') } :
            { kick: 0, bass: 0, hats: 0 };
        if (!live) player.beat.clear();
        const tick = player.beat.step(audio, performance.now());
        const count = Math.max(0, Math.floor(paramValues[0]));
        beat = HODPointPlayer.response({ ...cfg, count }, tick);
        beat.extra = Math.max(0, beat.count - count);
        level = Math.max(tick.hit, tick.bass, tick.air);
        hear(live);
        if (cfg.source === 'second' && !onVideo()) player.feed = null;
        else if (videoFill()) {
            const box = frame();
            player.prepare(cfg.source === 'second' ? feed : source,
                cfg.source === 'second' ? !!stream : box.mirror, cfg, frameId);
        } else player.feed = null;
    }
    function underlay(ctx) {
        if (!native()) return;
        const history = player.history;
        number();
        ctx.save();
        try {
            if (cfg.blackout && player.feed) {
                ctx.fillStyle = '#040306';
                ctx.fillRect(videoX, videoY, videoW, videoH);
            }
            wholeLook(ctx);
            faceLines(ctx);
            if (!cfg.trails) { history.length = 0; return; }
            const now = performance.now();
            if (!history.length || now - history[history.length - 1].ms >= 39) {
                const tiles = trackedPoints.slice(0, 120).map(p => [p.posicao.x, p.posicao.y, p.width, p.height]);
                history.push({ ms: now, tiles });
            }
            while (history.length > 12 || (history.length && now - history[0].ms > 470)) history.shift();
            ctx.lineWidth = Math.max(.6, trackBoxWeight * .8);
            ctx.strokeStyle = trackBoxColor;
            for (const { ms, tiles } of history) {
                const age = now - ms;
                if (!age || age > beat.tail * 470) continue;
                ctx.globalAlpha = Math.max(.02, .45 * (beat.tail - age / 470));
                ctx.beginPath();
                for (const [x, y, w, h] of tiles) ctx.rect(x - w / 2, y - h / 2, w, h);
                ctx.stroke();
            }
        } finally { ctx.restore(); }
    }
    function label(ctx, p, w, h) {
        if (!activeVizModes.has(16) && !activeVizModes.has(17)) return;
        const unit = Math.max(.77, Math.min(3, Math.min(videoW, videoH) / 720));
        ctx.save();
        ctx.translate(videoX, videoY);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        const box = { x: p.posicao.x - videoX, y: p.posicao.y - videoY, w, h, id: p.id };
        try {
            for (const mode of [16,17]) if (activeVizModes.has(mode)) {
                HODPointPlayer.frameBox(ctx, box, {
                    ink: trackBoxColor, text: tag.color, border: 'off', labels: mode === 16 ? 'position' : 'id'
                }, unit);
            }
        } finally { ctx.restore(); }
    }
    window.HODPoints = {
        syncSecond: availability,
        get second() { return activeB && onVideo() ? feed : null; },
        get secondLive() { return !!stream; },
        get tag() { return tag; },
        get selected() { return selected; },
        get nativeFill() { return native() && videoFill(); },
        get usesHands() { return hands(); },
        get revision() { return revision; },
        clearTrails() { player.history.length = 0; },
        // Retro windows are dark or pale all over, so they swell half as far: a big swing on every beat would flash.
        get scale() { return blobStyle === 'retro' ? 1 + (beat.scale - 1) * .5 : beat.scale; },
        // Extra size spread on the beat (0..1), added to Size mix while the Size switch is on.
        get vary() { return selected && enabled ? beat.vary || 0 : 0; },
        get signal() { return level; },
        get turn() { return beat.turn; },
        get motion() { return native() && !shapeActive && !faces() && !hands() ? cfg : null; },
        get finger() { return cfg.finger; },
        get wander() { return cfg.wander / 100; },
        get classic() { return cfg.look === 'classic'; },
        limit(requested, available) {
            if (!native()) return requested;
            if (partsOn()) return available;   // every part of the face, whatever Points says
            const wanted = cfg.density ? requested : Math.floor(paramValues[0]);
            return Math.min(available, Math.max(0, wanted + (beat.extra || 0)));
        },
        prepareCamera() {
            if (stream || pending) sample();
            resync = true;
        },
        setColor(hex) {
            if (currentMode !== 5 && currentMode !== 13) setTrackingMode(5);
            const picker = $('custom-color-picker');
            picker.value = hex;
            picker.dispatchEvent(new Event('input', { bubbles: true }));
        },
        get joinsFace() { return joinsFace(); },
        get partsOn() { return partsOn(); },
        get number() { return p => slots.get(p.id); },
        // Keeps a whole window, title bar and shadow included, inside the picture.
        keepIn(p) {
            const u = unit(), w = p.width / 2, h = p.height / 2;
            p.posicao.x = Math.max(videoX + w + 2 * u, Math.min(videoX + videoW - w - 6 * u, p.posicao.x));
            p.posicao.y = Math.max(videoY + h + (Retro.BAR + 2) * u, Math.min(videoY + videoH - h - 6 * u, p.posicao.y));
        },
        facePoints, faceMotion, faceRead, beforeFx, afterFx, retroFrame,
        changeLook, handOff, reset, sync, beginFrame, underlay, fillNative, label, paintUI, mapTargets
    };
    sync();
})();
