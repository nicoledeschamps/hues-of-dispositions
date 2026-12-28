// The editor has one stage. Switching tools swaps controls, never video sources.
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const tabs = [...$('section-nav').querySelectorAll('[role="tab"]')];
    const panes = [...$('hod-scenes').querySelectorAll(':scope > .sc-rail')];
    const timeline = $('timeline-container');
    const put = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    let returnTo = 'create', tuning = null;
    const fxView = () => $('fx-view-switcher').querySelector('.active')?.dataset.view;

    function enter(section, previous) {
        if (previous !== section) { HODLooks.stop(); HODScenes.endInspect(); }
        if (section === 'export' && previous !== 'export') returnTo = previous;
        for (const tab of tabs) {
            const active = tab.dataset.section === section;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active || (section === 'export' && tab.dataset.section === returnTo) ? 0 : -1;
        }
        for (const pane of panes) pane.hidden = pane.id !== 'studio-' + section;
        $('export-tab').classList.toggle('active', section === 'export');
        $('export-tab').setAttribute('aria-expanded', String(section === 'export'));
        HODLayersUI.enter(section, previous);
        HODScenes.open();
        if (section === 'layers' && typeof updateLayerStates === 'function') updateLayerStates();
        if (section === 'export') updateOutput();
        if (matchMedia('(max-width: 840px)').matches) $('hod-scenes').scrollTop = 0;
    }

    function done() {
        window.switchSection(returnTo);
        $(returnTo === 'track' ? 'blob-tab' : returnTo + '-tab').focus({ preventScroll: true });
    }

    function setTimeline(open) {
        if (open) showTimeline();
        else hideTimeline();
    }

    function escape() {
        if (document.body.classList.contains('patch-open') || $('tour-card').classList.contains('is-visible')) return false;
        if (HODLooks.active) HODLooks.stop();
        else if (!$('guide-rail').classList.contains('hidden')) window.toggleGuide();
        else if (currentSection === 'export') done();
        else if (HODLayersUI.escape()) return true;
        else if (currentSection === 'create' && fxView() === 'effects' && tuning) browse(true);
        else if (!timeline.classList.contains('hidden') && !$('scene-canvas').classList.contains('sc-picking')) setTimeline(false);
        else return false;
        return true;
    }

    function browse(refocus = false) {
        const previous = tuning;
        tuning = null;
        $('studio-tune').hidden = true;
        $('studio-browse').hidden = false;
        if (previous && refocus) {
            const card = [...$('fx-card-grid').children].find(el => el.dataset.effect === fxHome(previous));
            card?.focus({ preventScroll: true });
            card?.scrollIntoView({ block: 'nearest' });
        }
    }

    function tune(effect) {
        if (fxView() !== 'effects') switchFxView('effects');
        tuning = effect;
        put($('studio-fx-name'), FX_UI_CONFIG[effect]?.label || effect);
        $('studio-browse').hidden = true;
        $('studio-tune').hidden = false;
        $('studio-create').scrollTop = 0;
        $('studio-library').focus({ preventScroll: true });
    }

    function updateOutput() {
        const config = HODExport.settings();
        const v = videoLoaded ? videoEl?.elt : null;
        const size = v && HODExport.outputSize(config.size, v.videoWidth, v.videoHeight);
        const mime = HODExport.pickMime(config.format, type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type));
        const fmt = mime?.includes('mp4') ? 'MP4' : mime ? 'WebM' : 'Unsupported';
        put($('studio-dimensions'), size ? size.w + ' × ' + size.h : 'Choose a video');
        put($('studio-output-type'), config.fps + ' fps · ' + fmt);
        $('export-record-btn').disabled = !size && !isRecording;
        $('export-screenshot-btn').disabled = !size;
    }

    function status(source, level) {
        if (!timeline.classList.contains('hidden')) HODStrip.refresh();
        if (currentSection === 'hands') HODFrame.status();
        HODLayersUI.status();
        put($('tb-record').querySelector('span'), isRecording ? 'Stop' : 'Record');
        HODLooks.status();
        $('tb-record').disabled = (!videoLoaded || HODLooks.active) && !isRecording;
        $('tb-record').title = HODLooks.active ? 'Keep the effect or end preview to record' : 'Record the composition';
        $('tb-restart').disabled = !videoLoaded || usingWebcam;
        for (const [id, on] of [['master-fx-toggle', masterFxEnabled], ['hand-toggle', handsEnabled], ['studio-audio-sync', audioSync]]) {
            if ($(id).checked !== on) $(id).checked = on;
            put($(id + '-status'), id === 'studio-audio-sync' ? (on ? 'Sync on' : 'Sync off') : on ? 'On' : 'Off');
        }
        if (currentSection === 'export') updateOutput();
        if (currentSection === 'audio') {
            put($('studio-signal-name'), audioLoaded ? source : 'No sound connected');
            put($('studio-db'), audioLoaded ? level + '%' : '');
            put($('studio-signal-note'), !audioLoaded ? (usingWebcam ? 'Add a song or turn on the mic above.' : 'Add a song, turn on the mic, or use video sound above.') :
                (typeof orbitSongIsTheSound === 'function' && orbitSongIsTheSound() ? 'A song from your orbit: it moves the picture but stays out of recordings, and plays beside your piece on your orbit page. ' : '') +
                (audioSync ? 'Pick what moves, then choose the part of the music to follow.' : 'Turn on sync to drive tracking with sound. Individual effect connections still work.'));
        }
    }

    // Patch has its own drawers. Lend them the real controls so their values
    // and listeners survive the round trip without a second copy of the UI.
    function bindPatch() {
        const groups = [
            ['studio-frame-controls', 'ui-controls'],
            ['group-fx', 'ui-controls-right'],
            ['studio-layer-controls', 'ui-controls-right'],
            ['timeline-container', 'patch-timeline-host']
        ].map(([id, dest]) => {
            const el = $(id), slot = document.createComment(id);
            el.before(slot);
            return { el, slot, dest };
        });
        let patched = false;
        new MutationObserver(() => {
            const on = document.body.classList.contains('patch-open');
            if (on === patched) return;
            patched = on;
            for (const { el, slot, dest } of groups) {
                if (on) ($(dest) || document.body).append(el);
                else slot.after(el);
            }
            if (on) {
                $('fx-view-switcher').querySelector('[data-view="frame"]').hidden = true;
                if (fxView() === 'frame') switchFxView('effects');
            } else {
                $('fx-view-switcher').querySelector('[data-view="frame"]').hidden = false;
                if (!timeline.classList.contains('hidden')) requestAnimationFrame(refreshTimeline);
            }
        }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }

    // Convert pointer travel on the displayed image to the full-size renderer.
    function bindFrame() {
        const canvas = $('scene-canvas');
        let drag = null;
        const canFrame = () => currentSection === 'create' && videoLoaded && !kenBurnsEnabled;
        const scale = () => Math.min(canvas.clientWidth / canvas.width, canvas.clientHeight / canvas.height);
        function zoom(value) {
            const old = zoomSmooth ? zoomTargetLevel : vidZoom;
            zoomTargetLevel = Math.max(.25, Math.min(8, value));
            const k = zoomTargetLevel <= 1 ? 0 : zoomTargetLevel / old;
            zoomTargetPanX *= k;
            zoomTargetPanY *= k;
            if (!zoomSmooth) {
                vidZoom = zoomTargetLevel;
                vidPanX = zoomTargetPanX;
                vidPanY = zoomTargetPanY;
            }
            updateZoomUI();
        }
        canvas.addEventListener('wheel', e => {
            if (!canFrame() || e.ctrlKey || e.metaKey || e.deltaY === 0) return;
            e.preventDefault();
            zoom((zoomSmooth ? zoomTargetLevel : vidZoom) * Math.exp(-e.deltaY * .002));
        }, { passive: false });
        canvas.addEventListener('dblclick', () => { if (canFrame()) zoom(1); });
        canvas.addEventListener('pointerdown', e => {
            if (!canFrame() || e.button > 1) return;
            const x = e.clientX - canvas.getBoundingClientRect().left;
            const divider = canvas.clientWidth / 2 + (splitPosition / 100 - .5) * width * scale();
            const split = splitZoomEnabled && Math.abs(x - divider) < 12;
            if (!split && vidZoom <= 1) return;
            drag = { x: e.clientX, y: e.clientY, panX: vidPanX, panY: vidPanY, pos: splitPosition, split };
            canvas.setPointerCapture(e.pointerId);
        });
        canvas.addEventListener('pointermove', e => {
            if (!drag || !canFrame()) return;
            const dx = (e.clientX - drag.x) / scale();
            if (drag.split) {
                splitPosition = Math.max(10, Math.min(90, drag.pos + dx * 100 / width));
                $('slider-split-pos').value = $('val-split-pos').value = Math.round(splitPosition);
            } else {
                zoomTargetPanX = vidPanX = drag.panX + dx;
                zoomTargetPanY = vidPanY = drag.panY + (e.clientY - drag.y) / scale();
            }
        });
        canvas.addEventListener('lostpointercapture', () => { drag = null; });
    }

    // Show which landmarks each hand style will draw before a camera is on.
    function handStyleKeys() {
        const ns = 'http://www.w3.org/2000/svg';
        const fingers = [[[19,32],[13,25],[7,22],[5,18]], [[18,22],[15,15],[14,6]],
            [[23,21],[22,12],[22,3]], [[28,22],[29,14],[30,6]], [[33,24],[36,18],[38,11]]];
        const palette = ['#fdacb9','#f4b781','#ebe39c','#89daba','#acbaf9'];
        for (const button of $('hand-viz-buttons').children) {
            const mode = button.dataset.value;
            const svg = document.createElementNS(ns, 'svg');
            svg.setAttribute('viewBox', '0 0 44 38');
            svg.setAttribute('aria-hidden', 'true');
            const mark = (type, props) => {
                const node = document.createElementNS(ns, type);
                for (const [key,value] of Object.entries(props)) node.setAttribute(key, value);
                svg.append(node);
            };
            const line = (points, color, weight) => mark('polyline', { points: points.join(' '),
                fill:'none', stroke:color, 'stroke-width':weight, 'stroke-linejoin':'round', 'stroke-linecap':'round' });
            const dot = ([cx,cy],color,r) => mark('circle', { cx, cy, fill:color, r });
            const sparse = ['tips','dots','particle','fire','off'].includes(mode);
            const glow = mode === 'glow' || mode === 'neon';
            const basic = mode === 'neon' ? '#fc91e5' : mode === 'glow' ? '#c2faff' : '#7eddd4';
            if (glow) svg.style.filter = 'drop-shadow(0 0 3px ' + basic + ')';
            if (mode === 'off') {
                mark('circle', {cx:22,cy:19,r:11,fill:'none',stroke:'#b2a9b2','stroke-width':1.4});
                line([[14,27],[30,11]],'#b2a9b2',1.4);
            } else {
                if (!sparse) line([[19,32],[18,22],[23,21],[28,22],[33,24],[19,32]], basic, 1.1);
                fingers.forEach((points,i) => {
                    const color = mode === 'rainbow' ? palette[i] : basic;
                    if (!sparse) line(points, color, mode === 'minimal' ? .9 : 1.6);
                    if (mode === 'dots' || mode === 'skeleton') for (const p of points) dot(p,color,1.65);
                    const [x,y] = points.at(-1);
                    if (mode === 'particle' || mode === 'fire') {
                        for (let j = 0; j < 6; j++) dot([x + 2 * Math.sin(j * 2 + i),y + j * 2.5],
                            mode === 'fire' ? (j < 2 ? '#fbd98a' : '#f47854') : palette[(i + j) % 5], 2 - j * .22);
                    } else if (mode !== 'minimal') dot([x,y],mode === 'rainbow' || glow ? color : '#feb5cd',mode === 'tips' ? 2.7 : 1.8);
                });
            }
            button.prepend(svg);
        }
    }

    function start() {
        handStyleKeys();
        HODLooks.init();
        HODStrip.init();
        HODFrame.init();
        HODLayersUI.start();
        $('studio-timeline').onclick = () => setTimeline(timeline.classList.contains('hidden'));
        $('studio-return').onclick = done;
        $('studio-library').onclick = () => browse(true);
        $('studio-remove').onclick = () => {
            if (tuning && activeEffects.has(tuning)) selectFxEffect(tuning);
            browse();
        };
        $('studio-audio-sync').onchange = e => {
            const value = e.target.checked ? 'on' : 'off';
            $('sync-buttons').querySelector('[data-value="' + value + '"]').click();
        };
        $('studio-export').addEventListener('input', updateOutput);
        $('studio-export').addEventListener('click', updateOutput);
        $('fx-cat-tabs').addEventListener('click', () => { browse(); $('studio-no-effects').hidden = true; });
        $('fx-view-switcher').addEventListener('click', e => {
            if (e.target.closest('[data-view="effects"]')) browse();
            $('studio-create').scrollTop = 0;
        });
        $('fx-search').addEventListener('input', () => {
            browse();
            $('studio-no-effects').hidden = [...$('fx-card-grid').children].some(el => el.style.display !== 'none');
        });
        $('section-nav').addEventListener('keydown', e => {
            if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            const ix = tabs.indexOf(e.target.closest('[role="tab"]'));
            const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 :
                (ix + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
            tabs[to].focus();
            tabs[to].click();
        });
        const resize = new ResizeObserver(() => {
            if (timeline.offsetWidth && timeline.offsetHeight) requestAnimationFrame(refreshTimeline);
        });
        resize.observe(timeline);
        bindPatch();
        bindFrame();
        window.switchSection(currentSection);
    }

    window.HODWorkspace = { start, enter, done, escape, setTimeline, browse, tune, status };
})();
