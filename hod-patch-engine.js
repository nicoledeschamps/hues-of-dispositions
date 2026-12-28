/* Optional ordered renderer. The regular controls remain the source of effect values. */
const HODPatch = (() => {
    'use strict';
    const M = HODPatchModel;
    let graph = M.empty(), enabled = false, revision = 0;
    const cpuOrder = 'sepia tint palette gradmap duotone thermal bricon threshold exposure colortemp rgbgain levels colorbal colmatrix emboss chroma rgbshift curve wave jitter mblur blursharp modulate ripple swirl reedglass polar2rect rect2polar radblur zoomblur circblur elgrid bloom dither atkinson pxsort pixel smartpixel y2kblue glitch noise grain crt ntsc paperscan xerox grunge automata pixelflow halftone ascii dots led printstamp grid scanlines vignette stripe sift slidestretch cornerpin particlesphere'.split(' ');
    const label = id => FX_UI_CONFIG[id]?.label || id;
    const catalog = () => Object.keys(FX_UI_CONFIG).filter(id => EFFECT_FN_MAP[id]);
    function refresh() {
        for (const fn of [updateEffectCardStates, updateFxOnButton, updateDropdownMarkers, updatePostProcessList, updateCardHighlights]) fn();
    }
    // force: lay out the current stack for the Patch view without letting Patch take over the order
    function sync(force) {
        if (!enabled && !force) return;
        const members = () => graph.nodes.filter(n => n.kind === 'effect').map(n => n.id).sort().join(' ');
        const before = members();
        for (const node of [...graph.nodes]) if (node.kind === 'effect' && !activeEffects.has(node.id)) graph = M.remove(graph, node.id);
        const ordered = [...cpuOrder.filter(id => !SHADER_EFFECT_REGISTRY[id]), ...SHADER_CHAIN_ORDER, ...activeEffects];
        for (const id of ordered) if (activeEffects.has(id) && catalog().includes(id)) graph = M.insert(graph, id);
        // The look changed outside Patch (a preset or an effect card): lay the new chain out tidily.
        if (members() !== before) graph = M.arrange(graph);
        for (const n of graph.nodes) if (n.kind === 'effect') n.bypass = hiddenEffects.has(n.id);
    }
    function activate() { if (!enabled) { enabled = true; sync(); revision++; } }
    // Back to the normal effect stack. The patch layout is kept; wiring something in Patch uses it again.
    function deactivate() { if (enabled) { enabled = false; revision++; } }
    function preview() { sync(true); }
    function setGraph(next) { graph = M.validate(next, catalog()); enabled = true; revision++; save(); }
    function add(id) { if (!catalog().includes(id)) return; activate(); activeEffects.add(id); hiddenEffects.delete(id); graph = M.insert(graph, id); refresh(); revision++; save(); }
    function remove(id) { graph = M.remove(graph, id); activeEffects.delete(id); hiddenEffects.delete(id); disconnectAudio(id); refresh(); revision++; save(); }
    // Give an effect's place, wires and position to another type of the same effect.
    function swap(from, to) {
        if (!graph.nodes.some(n => n.id === from) || graph.nodes.some(n => n.id === to)) return;
        graph = M.clone(graph);
        for (const n of graph.nodes) if (n.id === from) n.id = to;
        for (const e of graph.edges) { if (e.from === from) e.from = to; if (e.to === from) e.to = to; }
        revision++; save();
    }
    function bypass(id) { if (hiddenEffects.has(id)) hiddenEffects.delete(id); else hiddenEffects.add(id); sync(); refresh(); revision++; save(); }
    function disconnectAudio(id) {
        const cfg = fxAudioSync[id];
        if (cfg) {
            if (cfg._baseValue !== null && cfg._baseValue !== undefined) FX_PARAM_MAP[id]?.[cfg.paramIndex]?.s(cfg._baseValue);
            cfg.enabled = false; cfg._baseValue = null;
            if (typeof syncFxAudioSyncUI === 'function') syncFxAudioSyncUI(id);
            syncControls(id);
            if (typeof buildAudioSyncSummaryPanel === 'function') buildAudioSyncSummaryPanel();
            _saveFxAudioSync();
        }
    }
    function audio(id, band, index) {
        const param = FX_PARAM_MAP[id]?.[index];
        if (!param || param.modulate === false || typeof param.g() !== 'number') throw Error('Choose a numeric parameter.');
        disconnectAudio(id);
        const cfg = _ensureFxAudioSync(id);
        Object.assign(cfg, { enabled: true, band, paramIndex: index, _baseValue: null });
        syncFxAudioSyncUI(id); if (typeof buildAudioSyncSummaryPanel === 'function') buildAudioSyncSummaryPanel(); _saveFxAudioSync(); revision++; save();
    }
    function render() {
        if (!enabled || !masterFxEnabled) return;
        renderChain(M.order(graph).filter(id => activeEffects.has(id) && !hiddenEffects.has(id)));
    }

    // Run a transient list without changing the user's graph or enabled
    // effects. Timeline uses the same CPU/GPU order and isolation as Patch.
    function renderChain(chain, route = 'patch') {
        if (!chain.length) return;
        if (!shaderFX.ready && !shaderFX.glCanvas && p5Canvas) initShaderFX();
        const gpuReady = shaderFX.ready && shaderFX.enabled;
        const previousChain = shaderFX.effectChain, previousActive = shaderFX.activeEffects;
        try {
            const onGpu = x => gpuReady && SHADER_EFFECT_REGISTRY[x] && !(typeof gpuSkips === 'function' && gpuSkips(x));
            const pixel = x => EFFECT_TYPES.pixel.includes(x) && typeof EFFECT_FN_MAP[x] === 'function';
            for (let i = 0; i < chain.length;) {
                const id = chain[i];
                if (onGpu(id)) {
                    const group = [];
                    while (i < chain.length && onGpu(chain[i])) group.push(chain[i++]);
                    shaderFX.activeEffects = new Set(group);
                    shaderFX.setEffectChain(group);
                    for (const effect of group) SHADER_EFFECT_REGISTRY[effect].sync();
                    drawingContext.save();
                    try {
                        if (videoW > 0) { drawingContext.beginPath(); drawingContext.rect(videoX, videoY, videoW, videoH); drawingContext.clip(); }
                        shaderFX.process(p5Canvas, route + ':' + chain.slice(0, i-group.length).join(','));
                    } finally { drawingContext.restore(); }
                } else if (pixel(id) && i + 1 < chain.length && pixel(chain[i + 1]) && !onGpu(chain[i + 1])) {
                    // Share one canvas read and write until a shader or drawing needs the result.
                    loadPixels();
                    do {
                        withVisibleFxBounds(EFFECT_FN_MAP[chain[i++]]);
                    } while (i < chain.length && pixel(chain[i]) && !onGpu(chain[i]));
                    updatePixels();
                } else { applySingleEffect(id); i++; }
            }
        } finally { shaderFX.effectChain = previousChain; shaderFX.activeEffects = previousActive; }
    }
    // Store the last edit, never the instantaneous value of a beat or a pinch.
    function baseValue(id, index) {
        const audio = fxAudioSync[id];
        const hands = typeof fxHandsSync !== 'undefined' && fxHandsSync[id];
        for (const cfg of [audio, hands]) {
            if (cfg?.enabled && cfg.paramIndex === index && cfg._baseValue != null) return cfg._baseValue;
        }
        return FX_PARAM_MAP[id][index].g();
    }
    function snapshot() {
        sync(true);
        const params = {}, audio = {};
        for (const n of graph.nodes.filter(n => n.kind === 'effect')) {
            const cfg = fxAudioSync[n.id];
            params[n.id] = (FX_PARAM_MAP[n.id] || []).map((p, i) => baseValue(n.id, i));
            if (cfg?.enabled) audio[n.id] = { band: cfg.band, paramIndex: cfg.paramIndex, sensitivity: cfg.sensitivity, threshold: cfg.threshold, release: cfg.release };
        }
        return { ...M.clone(graph), params, audio, active: enabled };   // active: whether Patch's order was in charge
    }
    function parameterControl(id, variable) {
        return (FX_UI_CONFIG[id]?.controls || []).find(c => {
            const assignment = String(c.setter).match(/=>\s*([\w$]+)\s*=/);
            return assignment?.[1] === variable;
        });
    }
    function controlValue(id, control) {
        const assignment = String(control.setter).match(/=>\s*([\w$]+)\s*=/);
        return FX_PARAM_MAP[id]?.find(p => p.v === assignment?.[1])?.g();
    }
    function syncControls(id) {
        // The shared control path also accounts for tenths on gamma and speed.
        syncFxControlsForEffect(id);
    }
    function restore(value) {
        if (Array.isArray(value?.params?.particlesphere) && typeof upgradeParticleParams === 'function') {
            value = M.clone(value);
            value.params.particlesphere = upgradeParticleParams(value.params.particlesphere);
        }
        // The original Sweep stored just Speed and Direction. Upgrade only that exact shape.
        const warp = value?.params?.timewarp;
        if (Array.isArray(warp) && warp.length === 2) {
            value = M.clone(value);
            value.params.timewarp.push(...FX_PARAM_MAP.timewarp.slice(2).map(p => FX_DEFAULTS.timewarp[p.v]));
        }
        for (const id of ['datamosh','feedback']) {
            if (Array.isArray(value?.params?.[id]) && value.params[id].length === 4) {
                value = M.clone(value);
                value.params[id].push(...FX_PARAM_MAP[id].slice(4).map(p => FX_DEFAULTS[id][p.v]));
            }
        }
        const next = M.validate(value, catalog());
        // Validate every value before touching the running composition.
        for (const n of next.nodes.filter(n => n.kind === 'effect')) {
            const values = value.params?.[n.id];
            if (values && (!Array.isArray(values) || values.length !== (FX_PARAM_MAP[n.id] || []).length || values.some((v, i) => typeof v !== typeof FX_PARAM_MAP[n.id][i].g() || (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > 100000)) || (typeof v === 'string' && v.length > 100)))) throw Error('Invalid effect parameters.');
            values?.forEach((v,i) => {
                const control = parameterControl(n.id, FX_PARAM_MAP[n.id][i].v);
                if (control?.type === 'slider') {
                    const raw = v * (control.scale || 1);
                    if (raw < control.min || raw > control.max) throw Error('Effect parameter is outside its range.');
                }
                if (control?.type === 'selector' && !control.opts.some(o => o.v === v)) throw Error('Invalid effect option.');
                if (control?.type === 'color' && !/^#[0-9a-f]{6}$/i.test(v)) throw Error('Invalid effect colour.');
            });
            const cfg = value.audio?.[n.id];
            if (cfg && (!['kick', 'bass', 'vocal', 'hats', 'full'].includes(cfg.band) || !Number.isInteger(cfg.paramIndex) || FX_PARAM_MAP[n.id]?.[cfg.paramIndex]?.modulate === false || typeof FX_PARAM_MAP[n.id]?.[cfg.paramIndex]?.g() !== 'number' || ['sensitivity','threshold','release'].some(k => !Number.isFinite(cfg[k]) || cfg[k] < 0 || cfg[k] > 100))) throw Error('Invalid audio connection.');
        }
        for (const id of activeEffects) disconnectAudio(id);
        activeEffects.clear(); hiddenEffects.clear();
        for (const n of next.nodes.filter(n => n.kind === 'effect')) {
            activeEffects.add(n.id); if (n.bypass) hiddenEffects.add(n.id);
            if (['timewarp','datamosh','feedback'].includes(n.id) && !value.params?.[n.id]) resetEffect(n.id);
            value.params?.[n.id]?.forEach((v, i) => FX_PARAM_MAP[n.id][i].s(v));
            if (value.audio?.[n.id]) Object.assign(_ensureFxAudioSync(n.id), value.audio[n.id], { enabled: true, _baseValue: null });
            syncControls(n.id); syncFxAudioSyncUI(n.id);
        }
        // undo/redo return to the mode they recorded; files and older snapshots (no flag) switch Patch on
        graph = next; enabled = value.active !== false; revision++; refresh(); _saveFxAudioSync(); save();
    }
    function save() { try { localStorage.setItem('hod-patch-v1', JSON.stringify(snapshot())); } catch (_) { /* Export remains available when browser storage is full. */ } }
    return { activate, deactivate, preview, isActive: () => enabled, render, renderChain, sync, graph: () => graph, revision: () => revision, baseValue, controlValue, catalog, label, add, remove, swap, bypass, audio, disconnectAudio, setGraph, snapshot, restore, save };
})();
window.HODPatch = HODPatch;
