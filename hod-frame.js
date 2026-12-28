// Shapes made by hand. Two open hands hold a shape between their thumbs and index fingers.
// One pinch drags out a box that stays where it is let go; a pinch inside a box carries it.
// Effects play inside the shapes. Everything is drawn into the composition, so captures have it too.
// Hand Tracking and Windows share one silent video.
window.HODFrame = (function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const mode = $('hand-frame-mode');
    const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
    const fold = $('studio-handframe');
    const fit = $('frame-fit'), opacity = $('frame-opacity'), edge = $('frame-edge');

    function draw(ctx, r) {
        const v = HODPoints.second;
        if (!v || !v.videoHeight || !handsEnabled || !r || !(r.w > 0 && r.h > 0)) return;
        const iw = v.videoWidth, ih = v.videoHeight;
        const mirror = HODPoints.secondLive;
        const u = Math.min(videoW, videoH) / 720;
        const { x, y, w, h } = r;
        ctx.save();
        try {
            ctx.beginPath();
            ctx.rect(videoX, videoY, videoW, videoH);
            ctx.clip();
            ctx.globalAlpha *= Number(opacity.value) / 100;
            ctx.translate(x + w / 2, y + h / 2);
            if (mirror) ctx.scale(-1, 1);
            if (fit.value === 'contain') {
                const scale = Math.min(w / iw, h / ih);
                ctx.fillStyle = '#000';
                ctx.fillRect(-w / 2, -h / 2, w, h);
                ctx.drawImage(v, -iw * scale / 2, -ih * scale / 2, iw * scale, ih * scale);
            } else {
                const cx = x + w / 2 - videoX;
                const crop = HODPointPlayer.crop(iw, ih, videoW, videoH, mirror ? videoW - cx : cx,
                    y + h / 2 - videoY, w, h, fit.value, 1);
                ctx.drawImage(v, crop.x, crop.y, crop.w, crop.h, -w / 2, -h / 2, w, h);
            }
        } finally { ctx.restore(); }
    }

    // The picture outside the shapes eases back to clean, never snaps: a hand that drops
    // in and out of view must not make the picture blink.
    const EASE = .7, LINGER = 3, SETTLE = .6;   // seconds to fade; to stay in the air once let go; before a pinch counts again
    const SHUT = .8, OPEN = .45;            // how closed a pinch must be to start, and to end
    const MOST = 6, SMALL = .05;            // boxes at once; smallest side, of the short side
    const NEAR = .045, BESIDE = .015;       // corner reach from inside a box, and from outside: strips can sit close
    const LOST = .4, STEADY = .1;           // seconds a dragging hand may vanish; look back this far on release
    const inside = $('frame-inside');
    let keep = 0, last = 0, drawn = false, clean = null, framed = false, quad = null, boxes = [], pins = new Map();
    // Smoke, a moon, a harp: these are made by the hands themselves, so they are never boxed in on their own.
    const hasEffects = () => (masterFxEnabled && [...activeEffects].some(id => !window.HODAir?.makes.has(id))) || timelineSegments.length > 0;
    const wanted = () => inside.checked && hasEffects();
    const unit = () => Math.min(videoW, videoH);
    const norm = p => ({ x: (p.x - videoX) / videoW, y: (p.y - videoY) / videoH });
    const at = p => ({ x: videoX + p.x * videoW, y: videoY + p.y * videoH });
    const span = (p, q) => Math.hypot((p.x - q.x) * videoW, (p.y - q.y) * videoH) / unit();
    const live = () => boxes.filter(b => !b.gone);
    const busy = () => live().length > 0 || [...pins.values()].some(p => p.box);

    // Still hands are smoothed more than moving ones: no shake at rest, no drag in motion.
    function ease(p, to, dt, heavy = 0) {
        const k = 1 - Math.exp(-dt / (.03 + .06 * (1 - Math.min(1, span(p, to) / .03)) + .6 * heavy));
        return { x: p.x + (to.x - p.x) * k, y: p.y + (to.y - p.y) * k };
    }

    // A shape shaken back and forth sweeps light and dark over the same place, which reads as
    // flashing. Going somewhere is free; ground covered twice within a moment makes it heavy.
    function shaken(trail, pts, now) {
        const p = { x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length };
        const next = [...trail.filter(q => now - q.t < 1500), { ...p, t: now }];
        const path = next.reduce((s, q, i) => i ? s + span(next[i - 1], q) : 0, 0);
        return { trail: next, heavy: Math.max(0, Math.min(1, (path - span(next[0], p) - .5) / .6)) };
    }

    // The hands are only looked at some fifteen times a second, and each look is a little late.
    // Between looks a point carries on the way it was going; a slow or still one is left alone.
    const AHEAD = .13;
    function look(old, p, t) {
        const gap = old ? (t - old.t) / 1000 : 0;
        if (old && gap <= 0) return old;
        const raw = gap > .3 || !old ? { x: 0, y: 0 } : { x: (p.x - old.p.x) / gap, y: (p.y - old.p.y) / gap };
        return { p, t, v: old ? { x: (old.v.x + raw.x) / 2, y: (old.v.y + raw.y) / 2 } : raw };
    }
    function ahead({ p, t, v }, now) {
        const fast = Math.min(1, span({ x: 0, y: 0 }, v) / .5), k = Math.min(AHEAD, Math.max(0, now - t) / 1000) * fast;
        return { x: p.x + v.x * k, y: p.y + v.y * k };
    }
    const tip = (hand, i) => norm(_lmToScreen(hand.landmarks[i]));

    const fade = (v, up, dt) => Math.max(0, Math.min(1, v + (up ? dt : -dt) / EASE));
    const sides = b => ({ x: Math.min(b.a.x, b.b.x), y: Math.min(b.a.y, b.b.y), r: Math.max(b.a.x, b.b.x), d: Math.max(b.a.y, b.b.y) });

    let named = 0;
    function grab(pin, p) {
        for (const box of live().reverse()) {
            if (box.held) continue;
            const { x, y, r, d } = sides(box), within = p.x > x && p.x < r && p.y > y && p.y < d;
            for (const cx of [x, r]) for (const cy of [y, d]) if (span({ x: cx, y: cy }, p) < (within ? NEAR : BESIDE)) {
                box.a = box.toA = { x: cx === x ? r : x, y: cy === y ? d : y };
                box.b = box.toB = { x: cx, y: cy };
                Object.assign(pin, { box, how: 'size' });
                box.held = true;
                return;
            }
            if (within) {
                Object.assign(pin, { box, how: 'move', from: p, a: box.toA, b: box.toB });
                box.held = true;
                return;
            }
        }
        if (live().length >= MOST) return;
        const box = { id: ++named, a: p, b: p, toA: p, toB: p, alpha: 1, held: true, pop: 0 };
        boxes = [...boxes, box];
        Object.assign(pin, { box, how: 'new' });
    }

    function carry(pin, p) {
        const { box, how } = pin;
        if (!box) return;
        if (how !== 'move') { box.toB = p; return; }
        const dx = p.x - pin.from.x, dy = p.y - pin.from.y;
        box.toA = { x: pin.a.x + dx, y: pin.a.y + dy };
        box.toB = { x: pin.b.x + dx, y: pin.b.y + dy };
    }

    // Fingers slide as they open, so a box lands where the pinch was a moment before.
    function release(pin, now) {
        const { box } = pin;
        pin.box = null;
        if (!box) return;
        const steady = pin.path.filter(q => now - q.t >= STEADY * 1000).at(-1) || pin.path[0];
        if (steady) carry({ ...pin, box }, steady.p);
        const { x, y, r, d } = sides({ a: box.toA, b: box.toB }), cx = (x + r) / 2, cy = (y + d) / 2;
        const small = Math.min((r - x) * videoW, (d - y) * videoH) < SMALL * unit();
        Object.assign(box, { held: false, pop: 1, gone: small || cx < 0 || cx > 1 || cy < 0 || cy > 1 });
    }

    function pinch(now) {
        const seen = new Set();
        for (const hand of _handResults) {
            if (hand.stale) continue;
            const id = hand.trackId, pin = pins.get(id) || { box: null, shut: 0, path: [], sample: 0 };
            pins.set(id, pin);
            seen.add(id);
            pin.seen = now;
            if (pin.sample === hand.sampleMs) {
                if (pin.box) carry(pin, pin.at = ahead(pin.aim, now));
                continue;
            }
            pin.sample = hand.sampleMs;
            const t = tip(hand, 4), i = tip(hand, 8), p = middle(t, i);
            pin.aim = look(pin.aim, p, hand.sampleMs);
            pin.at = p;
            if (pin.box) {
                pin.path = [...pin.path.filter(q => now - q.t < 400), { t: now, p }];
                if (hand.pinch <= OPEN) release(pin, now); else carry(pin, pin.at = ahead(pin.aim, now));
                continue;
            }
            // A fist brings thumb and index together too; a pinch leaves another finger up.
            const shut = hand.pinch >= SHUT && hand.fingerStates.slice(2).some(Boolean);
            pin.shut = shut ? pin.shut + 1 : hand.pinch <= OPEN ? 0 : pin.shut;
            // Closing the fingers on a hand shape lets go of it; that is not a new box.
            if (quad && quad.away < SETTLE) { pin.shut = 0; pin.spent = hand.pinch > OPEN; continue; }
            if (pin.spent) { pin.spent = hand.pinch > OPEN; continue; }
            if (shut && pin.shut === 1) pin.start = p;
            if (shut && pin.shut === 2) { pin.path = [{ t: now, p }]; grab(pin, pin.start); carry(pin, p); }
        }
        for (const [id, pin] of pins) if (!seen.has(id) && now - pin.seen > LOST * 1000) { release(pin, now); pins.delete(id); }
    }

    // Each hand gives its index tip, its thumb tip and the crook between them.
    const TIPS = [h => tip(h, 8), h => tip(h, 4), h => { const p = tip(h, 2), q = tip(h, 5); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; }];
    const middle = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

    // Hands apart: index, index, thumb, thumb. Fingertips touching, as when framing a photo:
    // the two meeting points and the two crooks, or the shape would fold into a sliver.
    function corners([ai, at, ac], [bi, bt, bc], met) {
        const reach = Math.max(span(ai, at), span(bi, bt)) * (met ? .5 : .35);
        const touching = span(ai, bt) < reach && span(bi, at) < reach;
        return { met: touching, to: touching ? [middle(ai, bt), bc, middle(bi, at), ac] : [ai, bi, bt, at] };
    }

    // Start the turn at whichever corner is closest to where the shape already is, so it never spins.
    function nearest(to, pts) {
        const turns = [0, 1, 2, 3].flatMap(n => [1, -1].map(d => to.map((_, k) => to[(n + d * k + 8) % 4])));
        const far = t => t.reduce((sum, p, k) => sum + span(p, pts[k]), 0);
        return turns.reduce((best, t) => far(t) < far(best) - .001 ? t : best, to);
    }

    function hold(now, dt) {
        const hands = _handResults.filter(h => !h.stale);
        if (_handFrameActive && hands.length > 1) {
            const ids = hands.slice(0, 2).map(h => h.trackId);
            if (!quad) quad = { alpha: keep > 0 ? 0 : 1, pts: null };
            quad = { ...quad, ids, away: 0, aims: ids.map(id => quad.aims?.[quad.ids.indexOf(id)] || []) };
        } else if (quad) {
            // Fingers closing pull the corners together, so keep the shape from just before they did.
            const kept = quad.away ? quad.kept : quad.past.find(q => now - q.t < 250)?.pts || quad.pts;
            quad = { ...quad, kept, away: quad.away + dt };
        }
        if (!quad) return;
        // One hand can slip out of sight without stopping the other.
        const aims = quad.ids.map((id, n) => {
            const hand = hands.find(h => h.trackId === id);
            return hand ? TIPS.map((at, k) => look(quad.aims[n][k], at(hand), hand.sampleMs)) : quad.aims[n];
        });
        const { met, to } = corners(...aims.map(hand => hand.map(aim => ahead(aim, now))), quad.met);
        const shut = quad.ids.some(id => hands.some(h => h.trackId === id && h.pinch > .6)) || !hands.some(h => quad.ids.includes(h.trackId));
        quad.shut = quad.away > 0 && (quad.shut || shut);
        const next = quad.shut ? quad.kept : quad.pts ? nearest(to, quad.pts) : to;
        const { trail, heavy } = shaken(quad.trail || [], to, now);
        quad = { ...quad, aims, met, trail, pts: quad.pts ? quad.pts.map((p, k) => ease(p, next[k], dt, heavy)) : to, alpha: fade(quad.alpha, quad.away < LINGER, dt) };
        quad.past = [...(quad.past || []).filter(q => now - q.t < 400), { t: now, pts: quad.pts }];
        if (!quad.alpha) quad = null;
    }

    function step() {
        const now = performance.now(), dt = Math.min(.1, (now - last) / 1000);
        last = now;
        drawn = false;
        if (handsEnabled && _handFrameWanted()) { pinch(now); hold(now, dt); }
        else { drop(); quad = null; }
        boxes = boxes.filter(b => b.alpha > 0);
        for (const b of boxes) {
            if (b.gone) b.alpha = fade(b.alpha, false, dt);
            const { trail, heavy } = shaken(b.trail || [], [b.toA, b.toB], now);
            b.trail = trail;
            b.heavy = heavy;
            b.a = b.toA === b.a ? b.a : ease(b.a, b.toA, dt, heavy);
            b.b = ease(b.b, b.toB, dt, heavy);
            b.pop = Math.max(0, b.pop - dt / .35);
        }
        // Once a shape has been made, effects belong to shapes until the frame is cleared.
        if (quad || live().length) framed = true;
        if (!handsEnabled || !inside.checked) framed = false;
        keep = fade(keep, framed, dt);
        past = [...past.slice(-13), { t: now, n: frame(), shapes: shapesNow(), pinches: pinches() }];
        const idle = !framed && !live().length;
        if ($('frame-clear').disabled !== idle) $('frame-clear').disabled = idle;
    }

    // Let go of every box. They fade out rather than vanish.
    function drop() {
        pins.clear();
        for (const b of boxes) Object.assign(b, { gone: true, held: false });
    }

    function clear() { drop(); framed = false; }

    const points = b => { const { x, y, r, d } = sides(b); return [{ x, y }, { x: r, y }, { x: r, y: d }, { x, y: d }]; };
    // X-ray shows the picture from a moment ago, so shapes and pinches are looked up at that moment too.
    let past = [], pictures = [];
    // Matched by frame, never by clock: a slow computer must not mix two pictures.
    const frame = () => typeof frameCount === 'number' ? frameCount : 0;
    function then(list) { const n = window.HODXray?.at; return n == null || !list.length ? null : list.reduce((a, b) => Math.abs(b.n - n) < Math.abs(a.n - n) ? b : a); }
    const pinches = () => [...pins.values()].filter(p => p.box).map(p => at(p.how === 'move' ? p.at : p.box.b));
    const shapes = () => then(past)?.shapes || shapesNow();
    const shapesNow = () => [...boxes.map(b => ({ id: b.id, heavy: b.heavy || 0, pts: points(b).map(at), alpha: b.alpha, pop: b.pop, held: b.held })),
        ...(quad ? [{ pts: quad.pts.map(at), alpha: quad.alpha, pop: 0, held: true }] : [])];

    function path(ctx, pts, k = 1) {
        pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x * k, p.y * k));
        ctx.closePath();
    }
    function trace(ctx, pts, k) { ctx.beginPath(); path(ctx, pts, k); }

    function each(ctx, run) {
        for (const { pts, alpha } of shapes()) {
            const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
            const r = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
            if (r.w < 2 || r.h < 2) continue;
            ctx.save();
            try {
                trace(ctx, pts);
                ctx.clip();
                run(r, alpha);
            } finally { ctx.restore(); }
        }
    }

    const holding = () => keep > 0 && hasEffects();

    function video(ctx) {
        each(ctx, (r, alpha) => { ctx.globalAlpha *= alpha; draw(ctx, r); });
        drawn = true;
    }

    // The second video goes in before the effects, so they play on it inside the shapes.
    function before(ctx) {
        if (holding() && _handFrameMode === 'video') video(ctx);
    }

    // The frame's own effect, on top of whatever is there.
    function extra(ctx) {
        if (_handFrameMode === 'off') return;
        if (_handFrameMode === 'video') { if (!drawn) video(ctx); return; }
        const effect = _getHandFrameActiveEffect(), canvas = $('defaultCanvas0'), all = shapes();
        if (!canvas) return;
        // One pass for all of them is much quicker, unless the look is drawn to fit each shape.
        if (all.length > 1 && !['zoom', 'fill'].includes(effect) && all.every(s => s.alpha === 1)) {
            const pts = all.flatMap(s => s.pts), xs = pts.map(p => p.x), ys = pts.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
            ctx.save();
            try {
                ctx.beginPath();
                for (const s of all) path(ctx, s.pts);
                ctx.clip();
                applyRegionFXToRect(x, y, Math.max(...xs) - x, Math.max(...ys) - y, effect, _handFrameIntensity / 100, canvas);
            } finally { ctx.restore(); }
            return;
        }
        each(ctx, (r, alpha) => applyRegionFXToRect(r.x, r.y, r.w, r.h, effect, _handFrameIntensity / 100, canvas, false, false, alpha));
    }

    // The clean picture, and the last few of them while X-ray needs one from a moment ago.
    function keepClean(c) {
        const many = window.HODXray?.using() ? 13 : 1;
        const spare = pictures.length >= many ? pictures[0].canvas : document.createElement('canvas');
        if (spare.width !== c.width || spare.height !== c.height) { spare.width = c.width; spare.height = c.height; }
        const s = spare.getContext('2d');
        s.clearRect(0, 0, c.width, c.height);
        s.drawImage(c, 0, 0);
        pictures = [...pictures.slice(pictures.length >= many ? pictures.length - many + 1 : 0), { n: frame(), canvas: spare }];
    }

    function contain(ctx, run) {
        const c = ctx.canvas;
        if (!clean) clean = document.createElement('canvas');
        if (clean.width !== c.width || clean.height !== c.height) { clean.width = c.width; clean.height = c.height; }
        const cx = clean.getContext('2d'), px = c.width / width;
        cx.globalCompositeOperation = 'source-over';
        cx.globalAlpha = 1;
        keepClean(c);
        run();
        cx.clearRect(0, 0, c.width, c.height);
        cx.drawImage((then(pictures) || pictures[pictures.length - 1]).canvas, 0, 0);
        // Cut the shapes out of the clean picture, then lay it back over the effects.
        cx.globalCompositeOperation = 'destination-out';
        for (const { pts, alpha } of shapes()) {
            cx.globalAlpha = smooth(alpha);
            trace(cx, pts, px);
            cx.fill();
        }
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = window.HODXray?.boxed() ? 1 : smooth(keep);
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(clean, 0, 0);
        ctx.restore();
    }
    const smooth = v => v * v * (3 - 2 * v);

    // A thin line with corner brackets. A box that has just been let go settles into place.
    function outline(ctx) {
        if (!edge.checked) return;
        const u = unit() / 720, label = ['off', 'video'].includes(_handFrameMode) ? '' : _REGION_FX_MODE_LABELS[_getHandFrameActiveEffect()];
        ctx.save();
        ctx.beginPath();
        ctx.rect(videoX, videoY, videoW, videoH);
        ctx.clip();
        ctx.strokeStyle = ctx.fillStyle = '#fff0f3';
        for (const { pts, alpha, pop, held } of shapes()) {
            const mx = pts.reduce((s, p) => s + p.x, 0) / 4, my = pts.reduce((s, p) => s + p.y, 0) / 4;
            const out = pts.map(p => { const d = Math.hypot(p.x - mx, p.y - my) || 1, k = 1 + (7 + 14 * pop * pop) * u / d; return { x: mx + (p.x - mx) * k, y: my + (p.y - my) * k }; });
            ctx.globalAlpha = alpha * (held ? .6 : .4);
            ctx.lineWidth = Math.max(1, u);
            trace(ctx, pts);
            ctx.stroke();
            ctx.globalAlpha = alpha;
            ctx.shadowColor = 'rgba(0,0,0,.6)';
            ctx.shadowBlur = 5 * u;
            ctx.lineWidth = Math.max(1.5, 2.5 * u);
            ctx.beginPath();
            out.forEach((p, i) => {
                const arm = q => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1, k = Math.min(18 * u, d / 4) / d; return [p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k]; };
                ctx.moveTo(...arm(out[(i + 3) % 4]));
                ctx.lineTo(p.x, p.y);
                ctx.lineTo(...arm(out[(i + 1) % 4]));
            });
            ctx.stroke();
            if (label) {
                ctx.font = Math.round(12 * Math.max(1, u)) + 'px "Commit Mono", monospace';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'bottom';
                ctx.fillText(label.toLowerCase(), Math.min(...pts.map(p => p.x)), Math.min(...pts.map(p => p.y)) - 12 * u);
            }
            ctx.shadowBlur = 0;
        }
        for (const p of then(past)?.pinches || pinches()) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 11 * u, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3 * u, 0, Math.PI * 2);
            ctx.fill();
        }
        window.HODXray?.marks(ctx, shapes(), u);
        ctx.restore();
    }

    function status() {
        put('frame-current', mode.value !== 'off' ? mode.selectedOptions[0]?.textContent : inside.checked ? 'My effects' : 'Off');
        const shared = mode.value === 'video';
        $('frame-video').hidden = !shared;
        $('frame-strength').hidden = shared || mode.value === 'off';
        if (!shared) return;
        const found = _handResults.filter(h => !h.stale);
        const count = found.filter(_isHandFramePose).length;
        const placed = live().length;
        const active = handsEnabled && (_handFrameActive || placed) && HODPoints.second;
        const message = !handsEnabled ? 'Turn on Hand Tracking to begin.' :
            !videoLoaded ? 'Choose a video or start the camera.' :
            window.mpHandInitError ? 'Hand detection is unavailable. Turn tracking off and on to retry.' :
            !window.mpHandLandmarkerReady ? 'Preparing hand detection…' :
            active && placed ? placed + (placed === 1 ? ' box placed' : ' boxes placed') :
            active ? 'Frame active · move your hands' :
            !HODPoints.second ? 'Waiting for the second video' :
            found.length < 2 ? found.length + ' of 2 hands in view' :
            count < 2 ? 'Open your thumbs and index fingers' : 'Move your hands farther apart';
        put('frame-pose', message);
        $('frame-pose').classList.toggle('is-live', !!active);
        put('frame-name', $('pt-name').textContent || 'Sample reel');
        put('frame-state', $('pt-state').textContent);
        put('frame-boxes', $('tracking-toggle').checked ? 'Boxes on' : 'Boxes off');
        $('frame-boxes').setAttribute('aria-pressed', String($('tracking-toggle').checked));
        $('frame-sample').disabled = $('pt-sample').disabled;
        $('frame-video').querySelector('label[for="pt-file"]').setAttribute('aria-disabled', String($('pt-file').disabled));
    }

    function refreshSource() {
        HODPoints.syncSecond();
        status();
    }

    function init() {
        inside.checked = localStorage.getItem('hod-frame-inside') !== 'off';
        inside.addEventListener('change', () => {
            localStorage.setItem('hod-frame-inside', inside.checked ? 'on' : 'off');
            status();
        });
        $('frame-clear').onclick = clear;
        edge.checked = localStorage.getItem('hod-frame-outline') !== 'off';
        edge.addEventListener('change', () => localStorage.setItem('hod-frame-outline', edge.checked ? 'on' : 'off'));
        $('hand-toggle').addEventListener('change', refreshSource);
        mode.addEventListener('change', () => {
            if (mode.value === 'video' && !handsEnabled) {
                // A first-time video frame should show the clip cleanly. Keep
                // the style of an existing performance when linking Windows.
                $('hand-viz-buttons').querySelector('[data-value="off"]').click();
                $('hand-toggle').click();
            }
            refreshSource();
        });
        $('pt-to-hands').onclick = () => {
            window.switchSection('hands');
            fold.open = true;
            mode.value = 'video';
            mode.dispatchEvent(new Event('change', { bubbles: true }));
            mode.focus({ preventScroll: true });
            requestAnimationFrame(() => fold.scrollIntoView({ block: 'nearest' }));
        };
        $('frame-boxes').onclick = () => {
            $('tracking-toggle').click();
            status();
        };
        $('frame-sample').onclick = () => $('pt-sample').click();
        opacity.oninput = () => put('frame-val', opacity.value + '%');
        status();
    }

    return { init, draw, status, step, before, extra, outline, holding, contain, wanted, busy, drop, clear, shapes };
})();
