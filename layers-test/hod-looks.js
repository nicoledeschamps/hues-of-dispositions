// A temporary audition leaves the user's layers, controls and Patch untouched.
// Reset remains neutral. A new adjustment starts with a visible example.
const HODLooks = (function () {
    'use strict';
    const examples = {
        bricon: { conValue: 132, satValue: 128 },
        exposure: { exposureEV: 7 },
        colortemp: { colortempValue: -46 },
        rgbgain: { rgbGainR: 120, rgbGainG: 88, rgbGainB: 115 },
        levels: { levelsInBlack: 23, levelsInWhite: 214, levelsOutBlack: 19 },
        colorbal: { colorbalShadowB: 40, colorbalShadowG: 17, colorbalHiR: 39, colorbalMidG: -14 },
        colmatrix: { colmatrixPreset: 'cross' },
        blursharp: { blursharpAmount: -55 },
        smartpixel: { smartpxThreshold: 43, smartpxSize: 22 },
        // Old saves keep the old styles; a fresh card opens on the newer one.
        datamosh: { datamoshStyle: 'live' },
        timewarp: { timewarpMode: 'delay' },
        particlesphere: { sphereShape: 'morph' }
    };
    // Where each effect's picture sits in hues-library.webp. Add new pictures at the end, never in between.
    const STILLS = ('sepia tint palette bricon thermal gradmap duotone chroma rgbshift curve wave jitter mblur emboss bloom dither atkinson halftone pxsort pixel led ascii glitch noise grain dots grid scanlines vignette crt threshold exposure colortemp rgbgain levels ' +
        'colorbal colmatrix blursharp modulate ripple swirl reedglass polar2rect rect2polar radblur zoomblur circblur elgrid printstamp y2kblue ntsc stripe paperscan xerox grunge datamosh pxsortgpu sift smartpixel slidestretch cornerpin automata pixelflow kaleid feedback timewarp flowfield freeze particlesphere ' +
        'spansort streams depthecho thermalwave bluecarbon cityblocks outline wireframe weather tidepools deepcut petals afterbloom typeecho skyplanes doubleprint xray airsmoke moon lilies harp handfilm clones cloak cutouts').split(' ');
    const $ = id => document.getElementById(id);
    const visited = new Set();
    let solo = null;
    let previous = null;

    function sample(id) {
        const values = examples[id], params = FX_PARAM_MAP[id], defaults = FX_DEFAULTS[id];
        if (!values || !params || !defaults || activeEffects.has(id) || visited.has(id)) return null;
        return params.every(p => defaults[p.v] === undefined || p.g() === defaults[p.v]) ? values : null;
    }

    function prepare(id) {
        const values = sample(id);
        visited.add(id);
        if (!values) return;
        for (const param of FX_PARAM_MAP[id]) if (Object.hasOwn(values, param.v)) param.s(values[param.v]);
        syncFxControlsForEffect(id);
    }

    function draw() {
        if (!solo || !masterFxEnabled) return;
        const values = sample(solo);
        const restore = [];
        try {
            if (values) {
                for (const p of FX_PARAM_MAP[solo]) {
                    if (!Object.hasOwn(values, p.v)) continue;
                    restore.push([p, p.g()]);
                    p.s(values[p.v]);
                }
            }
            HODPatch.renderChain([solo]);
        } finally {
            for (const [p, v] of restore) p.s(v);
        }
    }

    function cards() {
        return [...$('fx-card-grid').children].filter(c => c.style.display !== 'none' && !c.hasAttribute('aria-disabled'));
    }

    function hear(id) {
        if (isRecording || recordingPending || !videoLoaded || !masterFxEnabled || !id) return;
        solo = id;
        const card = [...$('fx-card-grid').children].find(c => c.dataset.effect === id);
        if (previous) previous.classList.remove('ws-auditioning');
        previous = card;
        card?.classList.add('ws-auditioning');
        const warning = window.HODFlash?.FLASH_FX[id];
        $('studio-flash-note').hidden = !warning;
        $('studio-flash-note').textContent = warning ? '⚠ May flash. ' + warning : '';
        $('studio-demo-name').textContent = FX_UI_CONFIG[id].label;
        $('studio-solo').hidden = false;
        $('studio-try').hidden = true;
        $('studio-keep').textContent = activeEffects.has(id) ? 'Edit effect' : 'Keep effect';
        $('studio-try-count').textContent = (cards().indexOf(card) + 1) + ' / ' + cards().length;
        if (card) card.scrollIntoView({ block: 'nearest' });
        if (document.activeElement !== $('fx-search') && document.activeElement !== $('studio-prev')) {
            $('studio-next').focus({ preventScroll: true });
        }
    }

    function stop() {
        if (!solo) return;
        solo = null;
        previous?.classList.remove('ws-auditioning');
        previous = null;
        $('studio-solo').hidden = true;
        $('studio-try').hidden = false;
    }

    function next(step) {
        const list = cards(), pos = list.findIndex(c => c.dataset.effect === solo);
        const item = list[(pos + step + list.length) % list.length];
        if (!item) { stop(); return; }
        hear(item.dataset.effect);
    }

    const hardwareEffects = [...Object.keys(BODY_EFFECTS).filter(id => id !== 'particlesphere'), 'outline', 'datamosh', 'pxsortgpu', 'kaleid', 'feedback', 'timewarp', 'flowfield', 'freeze'];
    let ready;

    function status() {
        const capable = !!(window.shaderFX?.ready && window.shaderFX.enabled);
        if (ready !== capable) {
            ready = capable;
            for (const id of hardwareEffects) {
                const option = $('tl-effect-add').querySelector('[value="' + id + '"]');
                if (option) option.disabled = !ready;
                for (const type of document.querySelectorAll('.fx-type-btn[data-type="' + id + '"]')) type.disabled = !ready;
                const card = $('fx-card-grid').querySelector('[data-effect="' + id + '"]');
                if (!card) continue;
                if (ready) card.removeAttribute('aria-disabled');
                else card.setAttribute('aria-disabled', 'true');
                card.title = ready ? FX_HINTS[id] || '' : 'Requires WebGL 2';
            }
            if (!capable && hardwareEffects.includes(solo)) stop();
        }
        const button = $('studio-try');
        button.disabled = !videoLoaded || !masterFxEnabled || isRecording || recordingPending || !$('studio-no-effects').hidden;
        button.title = !videoLoaded ? 'Start the demo, camera or a video first' :
            !masterFxEnabled ? 'Turn Effects on first' : isRecording || recordingPending ? 'Finish recording first' :
            'Preview one effect at a time without changing your layers';
        if (solo && (!videoLoaded || !masterFxEnabled)) stop();
    }

    function init() {
        // One sheet of actual renders, 9 across and 12 down, in the order of STILLS.
        for (const card of $('fx-card-grid').children) {
            const i = STILLS.indexOf(card.dataset.effect);
            if (i < 0) continue;
            const still = document.createElement('span');
            still.className = 'ws-thumb';
            still.setAttribute('aria-hidden', 'true');
            still.style.backgroundPosition = (i % 9) * 100 / 8 + '% ' + Math.floor(i / 9) * 100 / 11 + '%';
            card.prepend(still);
        }
        status();
        $('studio-try').onclick = () => next(1);
        $('studio-prev').onclick = () => next(-1);
        $('studio-next').onclick = () => next(1);
        $('studio-cancel').onclick = stop;
        $('studio-keep').onclick = () => {
            const id = solo;
            stop();
            if (id) selectFxEffect(id, { edit: true });
        };
        $('studio-try').addEventListener('focus', () => {
            if (!$('fx-search').value) $('studio-no-effects').hidden = true;
        });
        $('fx-card-grid').addEventListener('click', e => {
            const card = e.target.closest('.fx-card');
            if (!card || e.target.closest('.fx-fav')) return;
            if (card.hasAttribute('aria-disabled')) {
                e.stopPropagation();
                return;
            }
            if (!solo) return;
            e.stopPropagation();
            hear(card.dataset.effect);
        }, true);
        $('fx-cat-tabs').addEventListener('click', () => { if (solo) next(1); });
        $('fx-search').addEventListener('input', () => { if (solo) next(1); });
        $('fx-view-switcher').addEventListener('click', stop);
        $('master-fx-toggle').addEventListener('change', stop);
        $('patch-toggle').addEventListener('click', stop);
        $('fx-favorites-row').addEventListener('click', stop, true);
    }

    return { stills: STILLS, example: id => examples[id] || null, init, status, prepare, sample, draw, stop, get active() { return !!solo; }, get selected() { return solo; } };
})();
window.HODLooks = HODLooks;
