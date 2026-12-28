// A layer owns its routing. Envelopes and temporary drawing buffers never enter a save.
const HODLayerAudio = (() => {
    'use strict';
    const bands = { kick: 'Kick', bass: 'Bass', vocal: 'Vocals', hats: 'Hi-hats', full: 'Full spectrum' };
    const defaults = { enabled: false, band: 'bass', target: 'size', intensity: 45, threshold: 10, attack: 25, release: 220 };
    const levels = new Map(), buffers = [];
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const clamp = x => Math.max(0, Math.min(1, x));
    let live = false;
    function controls(item) {
        const list = {};
        if (item.kind === 'fx') {
            for (const p of FX_PARAM_MAP[item.fx] || []) {
                if (p.modulate === false || typeof p.g() !== 'number') continue;
                const c = findParamControl(item.fx, p);
                if (c && Number.isFinite(c.max)) list['param:' + p.v] = c.label || p.v.replace(/([A-Z])/g, ' $1');
            }
        }
        return { ...list, size: 'Size', turn: 'Rotation', x: 'Position X', y: 'Position Y', opacity: 'Opacity' };
    }
    function step(value, input, cfg, ms) {
        const gate = cfg.threshold / 100;
        const aim = clamp((input - gate) / (1 - gate));
        const time = aim > value ? cfg.attack : cfg.release;
        return ms <= 0 ? value : time === 0 ? aim : aim + (value - aim) * Math.exp(-ms / time);
    }
    // Use the shared spectrum before global threshold and smoothing. Only kick needs the beat detector.
    function spectrum() {
        const hz = audioContext.sampleRate / (frequencyData.length * 2);
        function energy(low, high) {
            const start = Math.max(1, Math.floor(low / hz)), end = Math.min(frequencyData.length, Math.floor(high / hz));
            let sum = 0, peak = 0;
            for (let i = start; i < end; i++) {
                const v = frequencyData[i] / 255;
                sum += v * v;
                peak = Math.max(v, peak);
            }
            return Math.sqrt(sum / Math.max(1, end - start)) * .85 + .15 * peak ** 3;
        }
        const bass = energy(30, 250), vocal = energy(250, 4000), hats = energy(4000, 16000);
        return { kick: getEnergyForBand('kick'), bass, vocal, hats, full: Math.sqrt((bass*bass + vocal*vocal + hats*hats) / 3) };
    }
    // Single connections saved by the first Layers release still play.
    const routes = item => !item?.audio ? [] : Array.isArray(item.audio) ? item.audio : [item.audio];
    const enabled = item => routes(item).some(c => c.enabled);
    function sample(items) {
        live = !!(audioLoaded && audioContext && frequencyData && (audioPlaying || micActive || (videoAudioActive && videoPlaying)));
        if (!live) { levels.clear(); return; }
        let input;
        const seen = new Set();
        function read(item) {
            if (item.hidden || !enabled(item)) return;
            seen.add(item.id);
            input ||= spectrum();
            const prev = levels.get(item.id), mix = Object.create(null);
            const meters = routes(item).map((cfg, i) => {
                if (!cfg.enabled) return null;
                const old = prev?.meters[i];
                const from = old?.band === cfg.band && old.target === cfg.target ? old.value : 0;
                const value = step(from, input[cfg.band], cfg, audioFrameTicks * 1000 / 60);
                const strength = value * cfg.intensity / 100;
                mix[cfg.target] = clamp((mix[cfg.target] || 0) + strength);
                return { value, strength, band: cfg.band, target: cfg.target };
            });
            levels.set(item.id, { mix, meters });
        }
        for (const item of items) {
            read(item);
            if (!item.hidden && item.stack) item.stack.forEach(read);
        }
        for (const id of levels.keys()) if (!seen.has(id)) levels.delete(id);
    }
    function amount(item, index = 0) {
        return live ? levels.get(item.id)?.meters[index]?.strength || 0 : 0;
    }
    const movement = m => !motion.matches && (m.size || m.turn || m.x || m.y);
    function box(item) {
        const m = levels.get(item.id)?.mix;
        if (!m || !movement(m)) return item;
        const scale = 1 + .5 * (m.size || 0), dx = .2 * (m.x || 0), dy = -.2 * (m.y || 0);
        return { ...item, w: item.w * scale, h: item.h * scale, turn: (item.turn || 0) + 45 * (m.turn || 0),
            x: item.x + dx, y: item.y + dy, fx: item.fx + dx, fy: item.fy + dy };
    }
    function parameter(item) {
        const m = item && levels.get(item.id)?.mix;
        if (!m) return;
        const held = [];
        const restore = () => { for (const [p, base] of held) p.s(base); };
        try {
            for (const p of FX_PARAM_MAP[item.fx] || []) {
                const a = m['param:' + p.v];
                if (!a || p.modulate === false) continue;
                const c = findParamControl(item.fx, p), base = p.g();
                if (!c || !Number.isFinite(base) || !Number.isFinite(c.max)) continue;
                const scale = c.scale || 1, end = base >= c.max / scale ? c.min / scale : c.max / scale;
                if (!Number.isFinite(end)) continue;
                held.push([p, base]);
                p.s(base + (end - base) * a);
            }
        } catch (error) { restore(); throw error; }
        return restore;
    }
    function transform(ctx, r, m) {
        const x = r.x + r.w / 2, y = r.y + r.h / 2;
        ctx.translate(x + .2 * r.w * (m.x || 0), y - .2 * r.h * (m.y || 0));
        if (m.turn) ctx.rotate(Math.PI / 4 * m.turn);
        if (m.size) ctx.scale(1 + .5 * m.size, 1 + .5 * m.size);
        ctx.translate(-x, -y);
    }
    function copy(ctx, slot) {
        const c = buffers[slot] ||= document.createElement('canvas');
        if (c.width !== ctx.canvas.width || c.height !== ctx.canvas.height) {
            c.width = ctx.canvas.width; c.height = ctx.canvas.height;
        }
        const g = c.getContext('2d');
        g.globalCompositeOperation = 'copy';
        g.drawImage(ctx.canvas, 0, 0);
        return c;
    }
    // A filter can write pixels directly. Composite its result only when the mapping needs it.
    function start(ctx, item, r) {
        const m = item && levels.get(item.id)?.mix;
        if (!m) return;
        const move = item.kind !== 'box' && movement(m);
        if (!move && !m.opacity) return;
        const slot = item.kind === 'box' ? 2 : 0;
        const before = m.opacity || item.kind === 'fx' ? copy(ctx, slot) : null;
        ctx.save();
        ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
        if (move && item.kind !== 'fx') { ctx.save(); transform(ctx, r, m); }
        return () => {
            try {
                if (move && item.kind !== 'fx') ctx.restore();
                if (move && item.kind === 'fx') {
                    const after = copy(ctx, 1);
                    ctx.drawImage(before, 0, 0);
                    ctx.save();
                    transform(ctx, r, m);
                    ctx.drawImage(after, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
                    ctx.restore();
                }
                if (m.opacity) {
                    ctx.globalAlpha = m.opacity;
                    ctx.drawImage(before, 0, 0);
                }
            } finally { ctx.restore(); }
        };
    }
    const separate = item => routes(item).some(c => c.enabled && !c.target.startsWith('param:'));
    return { bands, defaults, routes, enabled, controls, sample, amount, box, parameter, start, separate, step, get live() { return live; } };
})();
