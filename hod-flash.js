// Flash warnings: marks every effect, preset and audio setting that can flash or flicker, so nobody
// turns one on without knowing. Warnings only; nothing is blocked or changed.
// When a new effect can make large parts of the picture jump in brightness or colour, or change
// randomly every frame, add it to FLASH_FX with a short reason.
(function () {
    'use strict';

    const FLASH_FX = {
        glitch: 'random blocks and colour shifts jump every few frames',
        jitter: 'the picture breaks into shaking blocks',
        noise: 'random noise changes every frame (the simplex style drifts slowly and is calmer)',
        xerox: 'random speckle changes every frame',
        threshold: 'large areas snap between black and white as things move',
        automata: 'patterns flip on and off as they evolve',
        outline: 'high contrast lines can flicker on moving detail',
        feedback: 'echoes build up and cycle colour',
        timewarp: 'Delay can replay changes in brightness and colour across the picture',
        freeze: 'the picture jumps between held frames',
        datamosh: 'smeared blocks break up and reset suddenly',
        ntsc: 'rolling bars and unstable picture',
        crt: 'static changes every frame',
    };
    const AUDIO_FLASH = { flash: 'the whole screen flashes white on every beat' };
    const LABEL = '⚠ flashes';

    const presetFlashes = (preset) =>
        Object.keys((preset && preset.effects) || {}).filter((id) => FLASH_FX[id]);

    function badge(text) {
        const b = document.createElement('span');
        b.className = 'flash-warn';
        b.textContent = LABEL;
        b.title = 'Flash warning: ' + text;
        b.setAttribute('aria-label', 'Flash warning: ' + text);
        return b;
    }

    function markEffectCards(root) {
        root.querySelectorAll('.fx-card[data-effect]').forEach((card) => {
            const why = FLASH_FX[card.dataset.effect];
            if (!why || card.querySelector('.flash-warn')) return;
            card.classList.add('can-flash');
            card.appendChild(badge(why));
        });
    }

    function markPresetCards(root) {
        root.querySelectorAll('.fx-preset-card[data-preset]').forEach((card) => {
            if (card.querySelector('.flash-warn')) return;
            const lib = card.dataset.custom === '1'
                ? (typeof getCustomPresets === 'function' ? getCustomPresets() : {})
                : (typeof FX_PRESETS !== 'undefined' ? FX_PRESETS : {});
            const ids = presetFlashes(lib[card.dataset.preset]);
            if (!ids.length) return;
            card.classList.add('can-flash');
            card.appendChild(badge(ids.map((id) => FLASH_FX[id]).join(' · ')));
        });
    }

    // Other switches that can flash: audio sync targets, auto SYNC, hand-gesture actions,
    // region effects and the full-screen projector. Each gets a ⚠ and the reason on hover.
    const CONTROLS = [
        ['#sync-target-buttons [data-value="flash"]', AUDIO_FLASH.flash],
        ['#sync-target-buttons [data-value="color"]', 'colours jump across the whole range on beats'],
        ['#sync-target-buttons [data-value="all"]', 'blob colours and numbers jump on beats'],
        ['#tl-btn-sync', 'places blobs that blink on and off at every beat'],
        ['option[value="flash_fx"]', 'switches on invert, thermal or glitch for a moment each time'],
        ['option[value="intensity_spike"]', 'effect strength jumps each time'],
        ['option[value="random_fx"]', 'swaps effects suddenly each time'],
        ['option[value="cycle_preset"]', 'swaps the whole look suddenly each time'],
        ['#region-fx-buttons [data-rfx="inv"]', 'inverted boxes jump with the blobs'],
        ['#region-fx-buttons [data-rfx="fill"]', 'bright filled boxes jump with the blobs'],
        ['#region-fx-buttons [data-rfx="glitch"]', 'glitch boxes jump with the blobs'],
        ['label:has(#rfx-random)', 'the effect in each box changes as blobs move'],
        ['label:has(#rfx-invert)', 'the effect covers the whole picture outside the blobs'],
        ['option[value="direct"]', 'fills a projector or second screen with the live picture'],
    ];

    function markControls() {
        for (const [sel, why] of CONTROLS) {
            let found = [];
            try { found = document.querySelectorAll(sel); } catch (_) { continue; }
            found.forEach((el) => {
                if (el.dataset.flashWarned) return;
                el.dataset.flashWarned = '1';
                el.classList.add('can-flash');
                if (el.tagName === 'LABEL') el.append(' \u26A0');
                else el.textContent = el.textContent.trim() + ' \u26A0';
                el.title = 'Flash warning: ' + why;
            });
        }
    }

    // A note under the effect controls while an effect that can flash is on screen.
    // Calm on their own, but music sync on them makes the whole picture pulse in brightness.
    const AUDIO_BRIGHT = ['bricon', 'exposure', 'levels', 'threshold', 'rgbgain', 'bloom', 'led'];

    function noteFor(id) {
        let note = document.getElementById('flash-note');
        const why = FLASH_FX[id] || (AUDIO_BRIGHT.includes(id) ? 'with music sync on, brightness pulses on every beat' : '');
        if (!why) { if (note) note.hidden = true; return; }
        if (!note) {
            note = document.createElement('div');
            note.id = 'flash-note';
            note.className = 'flash-note';
            note.setAttribute('role', 'note');
            const grid = document.getElementById('fx-card-grid');
            if (!grid || !grid.parentElement) return;
            grid.parentElement.insertBefore(note, grid);
        }
        note.hidden = false;
        const softened = window.HODFlashSafe && HODFlashSafe.on ? ' Flash-safe mode is on and softens this.' : ' Flash-safe mode is off.';
        note.textContent = '⚠ ' + (FX_UI_CONFIG?.[id]?.label || id) + ' can flash: ' + why + '.' + softened;
        note.title = 'Take care if you or your viewers are sensitive to flashing light (photosensitive epilepsy).';
    }

    function markAll() {
        markEffectCards(document);
        markPresetCards(document);
        markControls();
    }

    function start() {
        const css = document.createElement('style');
        css.textContent = [
            '.flash-warn{display:inline-block;margin-top:4px;padding:1px 6px;border-radius:999px;font-size:9px;line-height:14px;',
            'letter-spacing:.04em;color:#f3d6a0;background:rgba(201,140,40,.16);border:1px solid rgba(243,214,160,.35);white-space:nowrap}',
            '.fx-card .flash-warn{position:static;align-self:flex-start;margin-top:5px}',
            '.fx-preset-card .flash-warn{margin-top:6px}',
            '.selector-btn.can-flash,#tl-btn-sync.can-flash,label.can-flash{color:#f3d6a0}',
            '.flash-note{margin:6px 0 8px;padding:7px 10px;border-radius:8px;font-size:11px;line-height:1.4;',
            'color:#f3d6a0;background:rgba(201,140,40,.12);border:1px solid rgba(243,214,160,.3)}',
        ].join('');
        document.head.append(css);
        markAll();
        // Cards are rebuilt when presets are saved or filtered: re-mark whatever appears there.
        const watch = new MutationObserver(markAll);
        ['fx-card-grid', 'fx-favorites-row', 'fx-preset-grid', 'fx-preset-custom-grid', 'sync-target-buttons']
            .map((id) => document.getElementById(id)).filter(Boolean)
            .forEach((el) => watch.observe(el, { childList: true }));
        if (typeof window.selectFxEffect === 'function') {
            const original = window.selectFxEffect;
            window.selectFxEffect = function (id) { const r = original.apply(this, arguments); noteFor(id); return r; };
        }
    }

    if (typeof window !== "undefined") window.HODFlash = { FLASH_FX, AUDIO_FLASH, CONTROLS, presetFlashes, noteFor };
    if (typeof module !== 'undefined') module.exports = { FLASH_FX, AUDIO_FLASH, CONTROLS, presetFlashes };
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(start, 0));
    else setTimeout(start, 0);
})();
