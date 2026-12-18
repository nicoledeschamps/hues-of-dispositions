// Flash-safe mode: on by default. Every finished frame passes through here before the screen, a
// recording or the projector sees it. The picture is split into nine areas. A flash is a pair of
// opposing changes of 10% or more in brightness or saturated red (WCAG 2.3.1). WCAG allows up to
// three flashes in any one second, so beat pulses at normal tempos (about two a second) pass at full
// strength. When an area flashes more than three times within a second, the frame is blended with
// the one before it: the area may move at most 0.3 per second for the next second, so a strobe
// becomes a gentle wobble. Changes under 10% are never a flash (WCAG).
// A single cut (one jump, not followed by a quick jump back) is not a flash and shows at once:
// fading every cut froze the old picture over the new one for most of a second, which read as lag.
// Ordinary movement and slow light changes pass straight through too: holding them back left a
// trail behind everything that moved (about 100 ms of lag on a camera).
// Also used by: hod-audio.js (beat spacing), hod-core.js (FLASH overlay), hod-shader-fx.js (reseeds).
(function () {
    'use strict';

    const RATE = 0.6;            // most a region's brightness may change per second, 0..1 scale
    const COLS = 3, ROWS = 3;    // each region is a ninth of the frame
    const SAMPLE_W = 48, SAMPLE_H = 36;
    const BEAT_GAP_MS = 333;     // beats can't drive the picture more than 3 times a second
    const RESEED_MAX = 3;        // random patterns (glitch, noise) re-roll at most 3 times a second
    const FLASH_ALPHA_MAX = 40;  // the beat FLASH overlay, out of 255 (was up to 160)
    const KEY = 'hod-flash-safe';
    const FLASH_STEP = 0.1;       // WCAG: a flash is a pair of opposing changes of 10% or more
    const QUICK_MS = 333;         // beats closer than this are merged (beatGap): at most 3 a second
    const FLASH_WINDOW_MS = 1000; // WCAG: no more than three flashes in any one second
    const MAX_FLASHES = 3;
    const FLICKER_HOLD_MS = 1000; // once an area flickers, keep the limit on for a second
    const FLICKER_RATE = 0.3;     // while flickering: 0.3/s x 333 ms = under a 10% swing between reversals
    const CATCH_UP = 0.02;        // keep fading until the picture is this close to the real one

    // Pure: region stats from RGBA samples. Returns [luma..., red...] per region, 0..1.
    function regionStats(data, w, h, cols = COLS, rows = ROWS) {
        const n = cols * rows, luma = new Float32Array(n), red = new Float32Array(n), count = new Float32Array(n);
        for (let y = 0; y < h; y++) {
            const ry = Math.min(rows - 1, Math.floor(y * rows / h));
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
                const k = ry * cols + Math.min(cols - 1, Math.floor(x * cols / w));
                luma[k] += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
                red[k] += Math.max(0, r - (g + b) / 2) / 255;
                count[k]++;
            }
        }
        for (let k = 0; k < n; k++) { luma[k] /= count[k] || 1; red[k] /= count[k] || 1; }
        return { luma, red };
    }

    // Pure: how much of the previous frame to keep so no region moves faster than rate*dt.
    function holdAmount(shown, next, dt, rate = RATE) {
        const step = rate * Math.min(Math.max(dt, 0), 0.1);
        let worst = 0;
        for (let k = 0; k < next.luma.length; k++) {
            worst = Math.max(worst, Math.abs(next.luma[k] - shown.luma[k]), Math.abs(next.red[k] - shown.red[k]));
        }
        if (worst <= step) return 0;
        return Math.min(0.99, 1 - step / worst);
    }

    // Pure: the stats of the blended frame.
    function blend(shown, next, hold) {
        const mix = (a, b) => a.map((v, k) => hold * v + (1 - hold) * b[k]);
        return { luma: mix(shown.luma, next.luma), red: mix(shown.red, next.red) };
    }

    // Per-area flicker memory for one channel: the furthest value reached in the current direction,
    // that direction (+1 up, -1 down, 0 not yet moved) and when each recent 10% change completed.
    function makeTracker(n = COLS * ROWS) {
        return { ext: new Float32Array(n).fill(NaN), dir: new Int8Array(n), times: Array.from({ length: n }, () => []) };
    }

    // Feeds one frame's values (from the source, before any limiting). Returns true when an area made
    // more than MAX_FLASHES flashes (pairs of opposing 10% changes) within the last second.
    function trackFlicker(tr, values, t) {
        let quick = false;
        for (let k = 0; k < values.length; k++) {
            const v = values[k];
            if (Number.isNaN(tr.ext[k])) { tr.ext[k] = v; continue; }
            const d = tr.dir[k];
            let changed = false;
            if (d === 0) {
                if (Math.abs(v - tr.ext[k]) >= FLASH_STEP) { tr.dir[k] = v > tr.ext[k] ? 1 : -1; tr.ext[k] = v; changed = true; }
            } else if ((d > 0 && v >= tr.ext[k]) || (d < 0 && v <= tr.ext[k])) {
                tr.ext[k] = v; // still going the same way: remember how far
            } else if (Math.abs(tr.ext[k] - v) >= FLASH_STEP) {
                tr.dir[k] = -d; tr.ext[k] = v; changed = true;
            }
            const times = tr.times[k];
            if (changed) times.push(t);
            while (times.length && t - times[0] > FLASH_WINDOW_MS) times.shift();
            // Two opposing changes make one flash.
            if (Math.floor(times.length / 2) > MAX_FLASHES) quick = true;
        }
        return quick;
    }

    function worstGap(a, b) {
        let worst = 0;
        for (let k = 0; k < b.luma.length; k++) worst = Math.max(worst, Math.abs(b.luma[k] - a.luma[k]), Math.abs(b.red[k] - a.red[k]));
        return worst;
    }

    // One frame of the limiter, without a canvas: st keeps the trackers and what was last shown.
    // Returns how much of the previous frame to keep (0 = show the new frame as it is).
    function makeState() { return { luma: makeTracker(), red: makeTracker(), shown: null, flickerUntil: -Infinity, limiting: false }; }
    function step(st, next, now, dt) {
        const quickLuma = trackFlicker(st.luma, next.luma, now);
        const quickRed = trackFlicker(st.red, next.red, now);
        if (quickLuma || quickRed) st.flickerUntil = now + FLICKER_HOLD_MS;
        if (!st.shown) { st.shown = next; return 0; }
        const gap = worstGap(st.shown, next);
        const limit = now < st.flickerUntil || (st.limiting && gap > CATCH_UP);
        const hold = limit ? holdAmount(st.shown, next, dt, now < st.flickerUntil ? FLICKER_RATE : RATE) : 0;
        st.limiting = hold > 0;
        st.shown = hold > 0 ? blend(st.shown, next, hold) : next;
        return hold;
    }

    const readSetting = () => {
        try {
            const saved = localStorage.getItem(KEY);
            // off only if the person turned it off, and never when the device asks for reduced motion
            if (saved === 'off') return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (_) {}
        return true;
    };

    let on = true, limiter = makeState(), held = null, heldCtx = null, sample = null, sampleCtx = null, last = 0;
    const state = { lastHold: 0, framesHeld: 0 };

    function reset() { limiter = makeState(); }

    // Called at the end of draw(), after everything is on the canvas and before it is recorded.
    function apply(canvas) {
        if (!on || !canvas || !canvas.width) { limiter = makeState(); return; }
        const now = performance.now(), dt = last ? (now - last) / 1000 : 1 / 60; last = now;
        if (!sample) {
            sample = document.createElement('canvas'); sample.width = SAMPLE_W; sample.height = SAMPLE_H;
            sampleCtx = sample.getContext('2d', { willReadFrequently: true });
            held = document.createElement('canvas'); heldCtx = held.getContext('2d');
        }
        if (held.width !== canvas.width || held.height !== canvas.height) {
            held.width = canvas.width; held.height = canvas.height; limiter = makeState();
        }
        sampleCtx.drawImage(canvas, 0, 0, SAMPLE_W, SAMPLE_H);
        const next = regionStats(sampleCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data, SAMPLE_W, SAMPLE_H);
        const ctx = canvas.getContext('2d');
        const hold = step(limiter, next, now, dt);
        state.lastHold = hold;
        if (hold > 0) {
            state.framesHeld++;
            ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = hold; ctx.globalCompositeOperation = 'source-over';
            ctx.drawImage(held, 0, 0); ctx.restore();
        }
        heldCtx.globalCompositeOperation = 'copy';
        heldCtx.drawImage(canvas, 0, 0);
    }

    const SHIELD = '<svg class="fs-short" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z" fill="none" stroke="currentColor" stroke-width="1.8"/>';
    function badgeHTML() {
        return on ? '<span class="fs-full">flash-safe on</span>' + SHIELD + '<path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>'
                  : '<span class="fs-full">flash-safe off</span>' + SHIELD + '<path d="M12 8v5M12 16v.5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    }

    function setOn(value, remember = true) {
        on = !!value; reset();
        if (remember) { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (_) {} }
        const b = document.getElementById('flash-safe-btn');
        if (b) {
            b.innerHTML = badgeHTML(); b.setAttribute('aria-pressed', String(on));
            b.setAttribute('aria-label', on ? 'Flash-safe mode on' : 'Flash-safe mode off');
            b.classList.toggle('is-off', !on);
        }
        document.body && document.body.classList.toggle('flash-safe', on);
    }

    function addSwitch() {
        const host = document.getElementById('patch-toggle');
        if (!host || document.getElementById('flash-safe-btn')) return;
        const b = document.createElement('button');
        b.id = 'flash-safe-btn'; b.type = 'button'; b.className = 'tb-btn';
        b.title = 'Flash-safe mode softens sudden brightness changes and spaces out beat reactions, so the picture never flashes more than 3 times a second. Applies to the screen, recordings and the projector.';
        b.style.cssText = 'width:auto;padding:0 10px;font-size:11px;white-space:nowrap;margin-right:6px';
        b.onclick = () => {
            if (on) {
                const ok = window.confirm('Turn off flash-safe mode?\n\nSome effects and music settings can then flash quickly. That can trigger seizures in people with photosensitive epilepsy, including anyone who watches what you record.');
                if (!ok) return;
                setOn(false);
            } else setOn(true);
        };
        host.parentElement.insertBefore(b, host);
        const css = document.createElement('style');
        css.textContent = '#flash-safe-btn{color:#9fd4b4;border-color:rgba(159,212,180,.4)}#flash-safe-btn.is-off{color:#f3d6a0;border-color:rgba(243,214,160,.5)}'
            + '.fs-short{display:none}'
            + '@media (max-width:600px){#top-bar #flash-safe-btn{width:32px!important;min-width:32px!important;padding:0!important;margin-right:2px;display:inline-flex;align-items:center;justify-content:center}.fs-full{display:none}.fs-short{display:inline}}'
            + '@media (max-width:400px){#top-bar .tb-brand::after{display:none}}';
        document.head.append(css);
        setOn(on, false);
    }

    const api = {
        RATE, BEAT_GAP_MS, RESEED_MAX, FLASH_ALPHA_MAX,
        regionStats, holdAmount, blend, makeTracker, trackFlicker, makeState, step,
        FLASH_STEP, QUICK_MS, FLASH_WINDOW_MS, MAX_FLASHES, FLICKER_HOLD_MS, FLICKER_RATE,
        apply, reset, setOn,
        get on() { return on; }, state,
        beatGap: (ms) => (on ? Math.max(ms, BEAT_GAP_MS) : ms),
        flashAlpha: (a) => (on ? Math.min(a, FLASH_ALPHA_MAX) : a),
        reseedMax: () => (on ? RESEED_MAX : 0),
        hueStep: (deg) => (on ? Math.min(deg, 3) : deg),
    };
    if (typeof module !== 'undefined') module.exports = api;
    if (typeof window === 'undefined') return;
    window.HODFlashSafe = api;
    on = readSetting();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addSwitch);
    else addSwitch();
})();
