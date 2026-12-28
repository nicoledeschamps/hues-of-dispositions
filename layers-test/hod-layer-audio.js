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
    function sample(items) {
        live = !!(audioLoaded && audioContext && frequencyData && (audioPlaying || micActive || (videoAudioActive && videoPlaying)));
        if (!live) { levels.clear(); return; }
        let input;
        const seen = new Set();
        function read(item) {
            const cfg = item.audio;
            if (!cfg?.enabled || item.hidden) return;
            seen.add(item.id);
            input ||= spectrum();
            const prev = levels.get(item.id);
            const value = step(prev?.band === cfg.band ? prev.value : 0, input[cfg.band], cfg, audioFrameTicks * 1000 / 60);
            levels.set(item.id, { value, band: cfg.band });
        }
        for (const item of items) {
            read(item);
            if (!item.hidden && item.stack) item.stack.forEach(read);
        }
        for (const id of levels.keys()) if (!seen.has(id)) levels.delete(id);
    }
    function amount(item) {
        return item?.audio?.enabled && live ? (levels.get(item.id)?.value || 0) * item.audio.intensity / 100 : 0;
    }
    function box(item) {
        const a = amount(item);
        if (!a || motion.matches) return item;
        switch (item.audio.target) {
            case 'size': return { ...item, w: item.w * (1 + .5 * a), h: item.h * (1 + .5 * a) };
            case 'turn': return { ...item, turn: (item.turn || 0) + 45 * a };
            case 'x': return { ...item, x: item.x + .2 * a, fx: item.fx + .2 * a };
            case 'y': return { ...item, y: item.y - .2 * a, fy: item.fy - .2 * a };
            default: return item;
        }
    }
    function parameter(item) {
        const a = amount(item);
        if (!a || !item.audio.target.startsWith('param:')) return;
        const p = FX_PARAM_MAP[item.fx]?.find(p => 'param:' + p.v === item.audio.target);
        if (!p || p.modulate === false) return;
        const c = findParamControl(item.fx, p), base = p.g();
        if (!c || !Number.isFinite(base) || !Number.isFinite(c.max)) return;
        const scale = c.scale || 1, end = base >= c.max / scale ? c.min / scale : c.max / scale;
        if (!Number.isFinite(end)) return;
        p.s(base + (end - base) * a);
        return () => p.s(base);
    }
    function transform(ctx, r, target, a) {
        const x = r.x + r.w / 2, y = r.y + r.h / 2;
        ctx.translate(x, y);
        if (target === 'size') ctx.scale(1 + .5 * a, 1 + .5 * a);
        if (target === 'turn') ctx.rotate(Math.PI / 4 * a);
        if (target === 'x') ctx.translate(.2 * r.w * a, 0);
        if (target === 'y') ctx.translate(0, -.2 * r.h * a);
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
        const a = amount(item);
        if (!a) return;
        const target = item.audio.target;
        if (target.startsWith('param:') || (target !== 'opacity' && (motion.matches || item.kind === 'box'))) return;
        const slot = item.kind === 'box' ? 2 : 0;
        const before = target === 'opacity' || item.kind === 'fx' ? copy(ctx, slot) : null;
        ctx.save();
        ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
        if (!before) transform(ctx, r, target, a);
        return () => {
            try {
                if (!before) return;
                if (target === 'opacity') {
                    ctx.globalAlpha = a;
                    ctx.drawImage(before, 0, 0);
                } else {
                    const after = copy(ctx, 1);
                    ctx.drawImage(before, 0, 0);
                    transform(ctx, r, target, a);
                    ctx.drawImage(after, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
                }
            } finally { ctx.restore(); }
        };
    }
    const separate = item => item?.audio?.enabled && !item.audio.target.startsWith('param:');
    return { bands, defaults, controls, sample, amount, box, parameter, start, separate, step, get live() { return live; } };
})();
