// A focused performance view over the normal p5 composition. Tracks video
// locally. Saving a look writes only the controls, never the source or detections.
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const el = $('hod-scenes'), canvas = $('scene-canvas'), ctx = canvas.getContext('2d');
    const player = new HODRenderer.Player();
    const points = window.HODPoints;
    const pressed = (node, yes) => node.setAttribute('aria-pressed', String(yes));
    const word = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    const by = selector => Array.from(el.querySelectorAll(selector));
    const palettes = HODRenderer.palettes;
    const looks = {
        echo: 'Trace a moving outline. Sound pushes the echoes apart.',
        glass: 'Bend the image into moving facets. Sound changes the refraction.',
        strings: 'Stretch vibrating strings between shapes. Choose Hands to play with your fingers.',
        finder: 'Frame each target. The number is its ID. The percentage shows its share of the frame.'
    };
    const defaults = {
        looks: [], mode: 'light', color: '#ed389a', input: 'kick', palette: 'bloom', ink: '#ed389a',
        amount: 78, response: 115, sensitivity: 85, limit: 8, min: 7, bridge: false
    };
    let config = { ...defaults };
    const key = 'hod-scene-v1';
    const audioInputs = new Set(['bass', 'kick', 'vocal', 'hats', 'full']);
    const ranges = ['amount', 'response', 'sensitivity', 'limit', 'min'];
    const follows = $('scene-follow'), input = $('scene-input');
    let enabled = false, comparing = false, picking = false, started = false;
    let demoFile = null, demoSilent = false, request = 0, awaitsPlayback = false, previousSource = null;
    // Sample videos for the Samples menu. Stock clips are from Pexels (free to use and edit).
    const SAMPLES = [
        { name: 'Hues loop', file: 'hues-loop.mp4', sound: true },
        { name: 'Fog over trees', file: 'hues-fog.mp4', sound: true },
        { name: 'Rain at night', file: 'hues-rain.mp4', sound: true },
        { name: 'Neon in the rain', file: 'hues-neon.mp4', sound: true },
        { name: 'Dark ocean', file: 'hues-ocean.mp4' },
        { name: 'Smoke', file: 'hues-smoke.mp4' },
        { name: 'Orchid blooming', file: 'hues-bloom.mp4' }
    ];
    let lastUI = -Infinity, lastSound = -Infinity, lastPlay = null, signal = 0;
    let colorPickMap = null, inspecting = false, maskKey = null;
    const mask = document.createElement('canvas'), maskCtx = mask.getContext('2d');

    function hue(hex) {
        const [r, g, b] = hex.match(/[a-f0-9]{2}/gi).map(x => parseInt(x, 16));
        const high = Math.max(r, g, b), d = high - Math.min(r, g, b);
        if (d < 10) return null;
        const sector = high === r ? (g - b) / d : high === g ? 2 + (b - r) / d : 4 + (r - g) / d;
        return (sector * 60 + 360) % 360;
    }

    // On their own the looks need at least one layer. Over Wire, Windows or
    // Fragments they are optional extras drawn on the same boxes.
    function active() {
        if (points.selected) return config.looks;
        return config.looks.length ? config.looks : ['echo'];
    }
    function layered() { return points.selected && enabled && config.looks.length > 0; }
    function lookNames(list) {
        return HODRenderer.order.filter(n => list.includes(n))
            .map(n => by('[data-look="' + n + '"]')[0].textContent.trim()).join(' + ');
    }
    // The editor's boxes in the same box-relative form the contour tracker gives.
    function boxTargets(box) {
        const out = [];
        for (const p of trackedPoints) {
            if (p.state === 'lost' || !p.posicao) continue;
            const x = p.posicao.x - box.x, y = p.posicao.y - box.y;
            const left = x - p.width / 2, top = y - p.height / 2;
            const path = new Path2D();
            path.rect(left, top, p.width, p.height);
            const v = p.velocity;
            out.push({ id: p.id ?? out.length + 1, x, y, left, top, width: p.width, height: p.height,
                area: p.width * p.height / (box.w * box.h),
                speed: v ? Math.min(1, Math.hypot(v.x / box.w, v.y / box.h) * 60) : 0, path });
        }
        return out;
    }

    function settings() {
        return { ...config, looks: active(), hue: hue(config.color), amount: config.amount / 100,
            response: config.response / 100, minArea: config.min / 10000 };
    }

    function recall() {
        try {
            const saved = JSON.parse(localStorage.getItem(key));
            if (!saved || typeof saved.bridge !== 'boolean' || !Object.hasOwn(palettes, saved.palette)) return null;
            // Saves from before layering hold a single look.
            const list = Array.isArray(saved.looks) ? saved.looks : [saved.look];
            if (!list.length || !list.every(n => Object.hasOwn(looks, n))) return null;
            saved.looks = [...new Set(list)];
            if (![...follows.options].some(o => o.value === saved.mode) ||
                ![...input.options].some(o => o.value === saved.input) || !/^#[a-f0-9]{6}$/i.test(saved.color)) return null;
            for (const k of ranges) {
                const slider = $('scene-' + k);
                if (!Number.isInteger(saved[k]) || saved[k] < +slider.min || saved[k] > +slider.max) return null;
            }
            // The custom ink came later: older saves have none.
            if (!/^#[a-f0-9]{6}$/i.test(saved.ink)) saved.ink = defaults.ink;
            return Object.fromEntries(Object.keys(defaults).map(k => [k, saved[k]]));
        } catch (_) { return null; }
    }

    function setPicking(value) {
        picking = value;
        pressed($('scene-pick'), value && !points.selected);
        pressed($('pt-pick'), value && points.selected);
        word($('pt-pick'), value && points.selected ? 'Click a color' : 'Pick from video');
        canvas.classList.toggle('sc-picking', value);
        word($('scene-pick'), value ? 'Click a color' : 'Pick from video');
    }

    function inspect(value) {
        inspecting = value;
        pressed($('scene-targets'), value);
        if (value) setCompare(false);
        lastUI = -Infinity;
    }

    function setCompare(value) {
        comparing = value;
        if (value) inspect(false);
        pressed($('scene-compare'), value);
        word($('scene-compare'), value ? 'Show result' : 'Original');
    }

    let lastMode = -1;
    function trackChanged(mode) {
        if (lastMode === mode) return;
        lastMode = mode;
        enabled = mode !== 0;
        player.reset();
        endInspect();
        points.handOff(mode);
        $('tracking-toggle').checked = enabled;
        word($('bt-state'), enabled ? 'On' : 'Off');
        $('sc-off').hidden = enabled;
        $('pt-panel').inert = $('pt-legacy').inert = !enabled;
        $('pt-panel').classList.toggle('bt-muted', !enabled);
        $('pt-legacy').classList.toggle('bt-muted', !enabled);
        signal = 0;
        sync();
    }
    function setEnabled(value) {
        // Optional contour looks use an exclusive tracking mode. Their output
        // replaces the native markers while sharing the same master and preview.
        if (value && currentMode !== 23) setTrackingMode(23);
        else if (!value && currentMode) setTrackingMode(0);
    }

    function sync() {
        const on = enabled ? active() : [];
        for (const btn of by('[data-look]')) pressed(btn, on.includes(btn.dataset.look));
        // The summary has one short line. The description names every layer.
        word($('bt-look-name'), (layered() ? '+ ' : '') + (on.length > 1 ? on.length + ' looks' : lookNames(on)));
        const legacy = $('pt-legacy');
        legacy.classList.toggle('bt-layered', layered());
        if (points.selected) legacy.hidden = !layered();
        for (const o of input.querySelectorAll('option[value="pinch"], option[value="span"]')) o.disabled = layered();
        _updateTrackingStatusRow();
        for (const btn of by('[data-ink]')) pressed(btn, btn.dataset.ink === config.palette);
        setInk(config.ink);
        if ($('scene-ink').value !== config.ink) $('scene-ink').value = config.ink;
        $('scene-ink-pick').toggleAttribute('data-on', config.palette === 'custom');
        word($('scene-description'), layered() ?
            lookNames(on) + ' on top of the boxes. These controls shape the added looks. Tap a look again to remove it.' :
            on.length > 1 ? lookNames(on) + ', layered. Tap a look again to remove it.' : looks[on[0]] || '');
        $('scene-bridge').checked = config.bridge;
        follows.value = config.mode;
        input.value = config.input;
        $('scene-color').value = config.color;
        $('scene-color-row').hidden = config.mode !== 'hue';
        if (!points.selected && config.mode !== 'hue') setPicking(false);
        for (const group of by('.sc-shapes')) group.hidden = config.mode === 'hands';
        for (const k of ranges) {
            const slider = $('scene-' + k);
            slider.value = config[k];
            word(el.querySelector('output[for="' + slider.id + '"]'), k === 'min' ?
                (config[k] / 100).toFixed(2) + '%' : String(config[k]) + (k === 'limit' ? '' : '%'));
        }
        if (usesHands()) window.initHandLandmarkerLazy?.();
        lastUI = -Infinity;
    }

    function open() {
        if (document.body.classList.contains('patch-open')) $('patch-close').click();
        el.hidden = false;
        document.body.classList.add('scene-open');
        if (!started && currentSection === 'track') {
            started = true;
            if (!currentMode && !_userMode) setTrackingMode(_trackingLastMode);
        }
        trackChanged(currentMode);
        points.sync();
        sync();
    }

    function close() {
        if (el.hidden) return;
        endInspect();
        el.hidden = true;
        document.body.classList.remove('scene-open');
    }

    function notice(message) {
        word($('scene-callout'), message);
        $('scene-callout').hidden = !message;
    }

    async function demo(kind, sample = SAMPLES[0]) {
        if (awaitsPlayback || isRecording || recordingPending) return;
        const poses = kind === 'hands';
        demoSilent = !poses && !sample.sound;
        const id = ++request;
        window.HodOrbit?.cancelPhoto?.();
        initAudioContext();
        awaitsPlayback = true;
        notice('Loading demo…');
        try {
            const url = poses ? window.HODPoseURL || 'hues-hands.mp4'
                : sample === SAMPLES[0] ? window.HODSampleURL || sample.file : sample.file;
            const r = await fetch(url);
            if (!r.ok) throw new Error('No sample');
            const blob = await r.blob();
            if (id !== request) return;
            demoFile = new File([blob], poses ? 'Hand poses.mp4' : sample.name + '.mp4', { type: 'video/mp4' });
            if (poses) {
                const mode = $('hand-frame-mode');
                mode.value = 'video';
                mode.dispatchEvent(new Event('change', { bubbles: true }));
                if ($('tracking-toggle').checked) $('tracking-toggle').click();
            } else if (currentSection === 'track' && !videoLoaded && !usingWebcam) points.changeLook('windows');
            setCompare(false);
            handleFile({ target: { files: [demoFile] } });
        } catch (_) {
            if (id === request) failed(demoFile);
        }
    }

    function failed(file) {
        const sample = !!demoFile && file === demoFile;
        awaitsPlayback = false;
        demoFile = null;
        notice(sample || !file ? 'Demo unavailable. Choose a video to start.' : 'This video could not play. Try an H.264 MP4.');
    }

    async function videoSound() {
        if (usingWebcam || !videoLoaded) return;
        if (videoAudioActive) stopVideoAudio();
        else {
            try { await startVideoAudio(); } catch (_) {}
            if (!videoAudioActive) notice('Video sound is unavailable. Try adding a song.');
        }
    }

    function loaded(file) {
        const sample = demoFile && file === demoFile;
        awaitsPlayback = false;
        demoFile = null;
        notice('');
        resetFrame();
        setCompare(false);
        lastSound = -Infinity;
        // Samples without their own sound wait for a song instead of showing a sound warning.
        if (sample && !videoAudioActive && !demoSilent) videoSound();
    }

    function usesHands() { return points.selected ? points.usesHands : enabled && config.mode === 'hands'; }
    function resetFrame() { player.reset(); points.reset(); }
    function endInspect() { setPicking(false); inspect(false); setCompare(false); }

    function render(context, source, x, y, w, h) {
        if (!enabled || !source || source.readyState < 2 || !w || !h || source.seeking) return;
        if (source !== previousSource) {
            previousSource?.removeEventListener?.('seeked', resetFrame);
            source.addEventListener?.('seeked', resetFrame);
            previousSource = source;
            player.reset();
        }
        const box = {x, y, w, h, mirror: usingWebcam && _currentFacingMode === 'user'};
        const now = usingWebcam ? performance.now() : Math.round(source.currentTime * 1000);
        const live = audioLoaded && (audioPlaying || micActive || (videoAudioActive && videoPlaying));
        const energy = live ? getEnergyForBand(config.input) : 0;
        if (audioLoaded && smoothOverall > .012) lastSound = performance.now();
        try {
            if (points.selected && !layered()) {
                signal = points.signal;
                return;
            }
            const opts = settings();
            if (points.selected) {
                if (!blobsVisible || blobsOpacity <= 0) return;
                context.save();
                try {
                    context.globalAlpha *= blobsOpacity;
                    player.render(context, source, box, opts, now, { energy, targets: boxTargets(box) });
                } finally { context.restore(); }
                signal = points.signal;
                return;
            }
            if (config.mode === 'hue' && opts.hue == null) { player.reset(); signal = 0; return; }
            if (!blobsVisible || blobsOpacity <= 0) { signal = 0; return; }
            context.save();
            try {
                context.globalAlpha *= blobsOpacity;
                signal = player.render(context, source, box, opts, now, { hands: _handResults, energy }).energy;
            } finally { context.restore(); }
        } catch (e) {
            setEnabled(false);
            notice('Tracking paused. Choose another look or source.');
            console.warn('[Scenes] Render paused', e.message);
        }
    }

    function clock(secs) {
        return Number.isFinite(secs) ? Math.floor(secs / 60) + ':' + String(Math.floor(secs % 60)).padStart(2, '0') : 'Live';
    }

    function guide(count, now) {
        if (!enabled) return 'Tracking is off.';
        if (comparing) return 'Original preview. Your recording still includes the effects.';
        if (!videoLoaded) return ui.fileName.innerText.includes('camera ') ? ui.fileName.innerText : '';
        if (inspecting && count) return 'Targets appear only in this preview. Select Targets again to see your look.';
        if (usesHands() && window.mpHandInitError) return 'Hand model unavailable. Check the connection or choose Motion.';
        if (usesHands() && !window.mpHandLandmarkerReady) return 'Loading the hand model…';
        if (usesHands() && !count) return 'Show your full palm in even light, or choose Motion for a silhouette.';
        if (config.mode === 'hue' && hue(config.color) == null) return 'Choose a stronger color. For gray or white, follow Bright shapes.';
        if (config.mode === 'motion' && !videoPlaying) return 'Play the video to compare motion across frames.';
        if (!count && !usesHands()) return 'No match. Raise sensitivity or follow a different color.';
        if (config.input === 'span' && count < 2) return 'Show both hands to control the effect with their distance.';
        if (!audioInputs.has(config.input)) return '';
        if (!audioLoaded) return usingWebcam ? 'Choose Add song or Mic to move with music.' : 'Choose Add song, Mic or Video sound to move with music.';
        if (videoAudioActive && videoPlaying && now - lastSound > 2400) return 'No sound detected yet. Try adding a song.';
        return '';
    }


    // A looping or seeking clip briefly reports no frame. Once a source has shown
    // one, keep it loaded, so the start-with-a-demo panel never flashes at the loop.
    // Clips in a sequence count as the same video, so a cut does not flash it either.
    let shown = false;
    function paintUI(source, now) {
        if (!source || !videoLoaded) shown = false;
        else if (source.readyState >= 2) shown = true;
        const loaded = !!source && videoLoaded && shown;
        const file = loaded && !usingWebcam;
        const play = $('scene-play'), scrub = $('scene-scrub');
        const running = file ? videoPlaying : audioPlaying;
        $('scene-empty').hidden = loaded;
        canvas.hidden = !loaded;
        play.disabled = !file && !(usingWebcam && audioLoaded && audioElement);
        $('scene-targets').disabled = !loaded || !enabled;
        $('scene-compare').disabled = $('scene-pick').disabled = !loaded;
        $('scene-sound').hidden = usingWebcam;
        $('scene-sound').disabled = !file;
        pressed($('bt-mic'), micActive);
        word($('bt-mic'), micActive ? 'Stop mic' : micRequest ? 'Cancel mic' : 'Mic');
        $('frame-load-demo').disabled = $('scene-demo').disabled = $('scene-start').disabled = isRecording || recordingPending || awaitsPlayback;
        pressed($('scene-sound'), videoAudioActive);
        pressed($('scene-camera'), usingWebcam);
        word($('scene-camera'), usingWebcam ? 'Stop camera' : 'Camera');
        if (lastPlay !== running) {
            play.setAttribute('aria-label', running ? 'Pause playback' : 'Start playback');
            $('scene-play-icon').setAttribute('d', running ? 'M2 1h4v14H2zm8 0h4v14h-4z' : 'M3 1l12 7-12 7Z');
            lastPlay = running;
        }
        // The clock and scrubber show timeline time, not one clip's own time.
        const duration = !loaded ? 0 : usingWebcam ? source.duration : videoDuration, t = loaded ? seqTime() : 0;
        scrub.disabled = !(file && duration > 0 && Number.isFinite(duration));
        if (!scrub.matches(':active')) scrub.value = scrub.disabled ? 0 : Math.round(1000 * t / duration);
        scrub.setAttribute('aria-valuetext', clock(t) + ' of ' + clock(duration));
        word($('scene-clock'), clock(t)); word($('scene-duration'), usingWebcam ? 'Live' : clock(duration));
        if (audioLoaded && smoothOverall > .012) lastSound = now;
        const count = points.selected ?
            points.paintUI(loaded, comparing, inspecting, audioLoaded && now - lastSound < 2400) :
            loaded && enabled ? player.targets.length : 0;
        const handsStatus = handsEnabled ? (_handFrameActive && _handFrameMode === 'video' ? 'Hand frame' : 'Hands on') : 'Tracking off';
        word($('scene-count'), !loaded ? 'No video' : !enabled ? handsStatus :
            count + (points.selected ? ' point' : usesHands() ? ' hand' : ' shape') + (count === 1 ? '' : 's'));
        const name = !points.selected && !audioInputs.has(config.input) ? input.selectedOptions[0].textContent :
            videoAudioActive ? 'Video sound' : micActive ? 'Microphone' :
            audioLoaded ? (window._audioFileName || 'Song') : 'No sound connected';
        word($('scene-source'), name);
        const pct = Math.round(100 * Math.max(0, Math.min(1,
            audioLoaded ? smoothOverall : loaded && enabled ? signal : 0)));
        window.HODWorkspace?.status(name, pct);
        $('scene-meters').setAttribute('aria-valuenow', pct);
        $('scene-meters').firstElementChild.style.width = pct + '%';
        if (!points.selected) word($('scene-hint'), guide(count, now));
        const label = $('tracking-toggle').checked ? 'On' : 'Off';
        word($('bt-state'), label);
    }

    function paintTargets() {
        const { sx, sy, sw, sh, mirror } = colorPickMap;
        ctx.save();
        ctx.fillStyle = 'rgba(5, 4, 9, .7)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(canvas.width / sw, canvas.height / sh);
        ctx.translate(videoX - sx, videoY - sy);
        if (points.selected) { points.mapTargets(ctx); ctx.restore(); return; }
        const tracker = player.tracker;
        if (!usesHands() && tracker.visible.length) {
            if (maskKey !== tracker.visible) {
                maskKey = tracker.visible;
                mask.width = tracker.w; mask.height = tracker.h;
                const pixels = maskCtx.createImageData(mask.width, mask.height);
                const chosen = new Set(tracker.visible.map(s => s.label));
                for (let i = 0; i < tracker.scanner.labels.length; i++) {
                    const label = tracker.scanner.labels[i];
                    if (!label || !chosen.has(label)) continue;
                    const j = i * 4;
                    pixels.data[j] = 255; pixels.data[j + 1] = 170;
                    pixels.data[j + 2] = 201; pixels.data[j + 3] = 218;
                }
                maskCtx.putImageData(pixels, 0, 0);
            }
            ctx.save();
            if (mirror) { ctx.translate(videoW, 0); ctx.scale(-1, 1); }
            ctx.drawImage(mask, 0, 0, videoW, videoH);
            ctx.restore();
        }
        const unit = Math.min(videoW, videoH) / 640;
        ctx.strokeStyle = '#fff'; ctx.lineWidth = unit * 1.55;
        for (const t of player.targets) {
            ctx.strokeRect(t.left, t.top, t.width, t.height);
            for (const p of t.tips || [t]) {
                ctx.fillStyle = '#200c19';
                ctx.beginPath(); ctx.arc(p.x, p.y, unit * 5, 0, Math.PI * 2);
                ctx.fill(); ctx.stroke();
            }
        }
        ctx.restore();
    }

    // Compare and color sampling are display-only. They never enter the recording.
    function preview(frame) {
        const now = performance.now();
        if (now - lastUI >= 110) {
            $('scene-gpu-note').hidden = !!window.shaderFX?.ready;
            if (!el.hidden) paintUI(videoEl?.elt, now);
            lastUI = now;
        }
        if (el.hidden || !videoLoaded || !videoEl?.elt || !videoW || !videoH) return;
        const source = videoEl.elt;
        if (source.readyState < 2) return;
        // The stage frame: in a sequence it keeps the first clip's shape at every cut.
        const sx = Math.max(0, frameX), sy = Math.max(0, frameY);
        const sw = Math.min(frameX + frameW, frame.width) - sx;
        const sh = Math.min(frameY + frameH, frame.height) - sy;
        if (sw <= 0 || sh <= 0) return;
        const w = Math.round(sw), h = Math.round(sh);
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const mirror = usingWebcam && _currentFacingMode === 'user';
        colorPickMap = {sx, sy, sw, sh, mirror, original: picking};
        if (!comparing && !inspecting && !picking) ctx.drawImage(frame, sx, sy, sw, sh, 0, 0, w, h);
        else {
            ctx.save();
            ctx.fillStyle = '#000';   // bars around a clip of another shape
            ctx.fillRect(0, 0, w, h);
            if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
            ctx.drawImage(source, mirror ? sx + sw - videoX - videoW : videoX - sx, videoY - sy, videoW, videoH);
            ctx.restore();
            if (inspecting && !picking) paintTargets();
        }
    }

    function previewPosition(event) {
        if (!colorPickMap || !videoLoaded || !enabled) return null;
        const { sx, sy, sw, sh } = colorPickMap;
        const r = canvas.getBoundingClientRect();
        const fit = Math.min(r.width / canvas.width, r.height / canvas.height);
        const u = (event.clientX - r.left - r.width / 2) / (canvas.width * fit) + .5;
        const v = (event.clientY - r.top - r.height / 2) / (canvas.height * fit) + .5;
        if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
        return { x: sx + u * sw, y: sy + v * sh };
    }
    // Draw the ROI on the real composition, including on a mirrored webcam.
    let start = null;
    canvas.addEventListener('pointerdown', e => {
        if (currentSection !== 'track' || !_roiEnabled || picking || !points.selected || currentMode === 14) return;
        const p = previewPosition(e);
        if (!p) return;
        start = screenToVideoCoords(p.x, p.y);
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
        if (!start) return;
        const p = previewPosition(e);
        if (!p) return;
        const end = screenToVideoCoords(p.x, p.y);
        if (Math.abs(end.x - start.x) < 10 || Math.abs(end.y - start.y) < 10) return;
        _roiRect = { x1: Math.min(start.x, end.x), x2: Math.max(start.x, end.x),
            y1: Math.min(start.y, end.y), y2: Math.max(start.y, end.y) };
        $('btn-clear-roi').style.display = '';
    });
    canvas.addEventListener('lostpointercapture', () => { start = null; });
    function selectColor(e) {
        if (currentSection !== 'track' || !videoLoaded || !colorPickMap || !enabled) return;
        if (currentMode === 14) {
            const p = previewPosition(e);
            if (!p) return;
            runMaskSegmentation(p.x, p.y, e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace');
            return;
        }
        if (!picking && !(currentMode === 5 && !_roiEnabled)) return;
        const { sx, sy, sw, sh, mirror } = colorPickMap;
        const rect = canvas.getBoundingClientRect(), v = videoEl.elt;
        const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
        const u = (e.clientX - rect.left - rect.width / 2) / (canvas.width * scale) + .5;
        const t = (e.clientY - rect.top - rect.height / 2) / (canvas.height * scale) + .5;
        if (u < 0 || u >= 1 || t < 0 || t >= 1) return;
        const vx = (sx + u * sw - videoX) / videoW;
        const vy = (sy + t * sh - videoY) / videoH;
        if (vx < 0 || vx >= 1 || vy < 0 || vy >= 1) return;   // a bar, not the picture
        // Sample the displayed source frame, even if playback advanced before the click.
        let data;
        if (picking && colorPickMap.original) {
            data = ctx.getImageData(Math.floor(u * canvas.width), Math.floor(t * canvas.height), 1, 1).data;
        } else {
            const pixel = document.createElement('canvas');
            pixel.width = pixel.height = 1;
            const c = pixel.getContext('2d');
            const x = Math.floor(vx * v.videoWidth), y = Math.floor(vy * v.videoHeight);
            c.drawImage(v, mirror ? v.videoWidth - 1 - x : x, y, 1, 1, 0, 0, 1, 1);
            data = c.getImageData(0, 0, 1, 1).data;
        }
        const hex = '#' + Array.from(data.slice(0, 3), n => n.toString(16).padStart(2, '0')).join('');
        if (points.selected) points.setColor(hex);
        else config.color = hex;
        setPicking(false);
        sync();
    }

    // Looks stack. Over the boxes any of them can be removed. On their own the
    // last one stays, so tracking keeps something to show.
    function toggleLook(name) {
        const current = enabled ? active() : [];
        const has = current.includes(name);
        if (has && !points.selected && current.length === 1) return;
        config.looks = has ? current.filter(n => n !== name) : [...current, name];
        player.reset();
        inspect(false);
        setCompare(false);
        if (!enabled) setEnabled(true);
        sync();
    }
    for (const b of by('[data-look]')) b.addEventListener('click', () => toggleLook(b.dataset.look));
    // Deselecting Wire, Windows or Fragments leaves the added looks on their own.
    function soloLayers() {
        if (!layered()) return false;
        setTrackingMode(23);
        return true;
    }
    function clearLayers() { config.looks = []; player.reset(); sync(); }
    for (const b of by('[data-ink]')) {
        const ink = palettes[b.dataset.ink];
        b.style.setProperty('--ink1', ink[0]); b.style.setProperty('--ink2', ink[1]);
        b.addEventListener('click', () => { config.palette = b.dataset.ink; sync(); });
    }
    // Custom ink: any color, turned into a set of three.
    function setInk(hex) {
        config.ink = hex;
        palettes.custom = HODRenderer.inkFrom(hex);
        $('scene-ink-pick').style.setProperty('--ink1', hex);
    }
    $('scene-ink').addEventListener('input', e => { setInk(e.target.value); config.palette = 'custom'; sync(); });
    for (const k of ranges) {
        const slider = $('scene-' + k);
        slider.addEventListener('input', () => { config[k] = +slider.value; sync(); });
    }
    follows.addEventListener('change', () => {
        config.mode = follows.value;
        if (config.mode !== 'hands' && ['pinch', 'span'].includes(config.input)) config.input = 'movement';
        sync();
    });
    input.addEventListener('change', () => {
        config.input = input.value;
        if (['pinch', 'span'].includes(config.input)) config.mode = 'hands';
        sync();
    });
    $('scene-bridge').onchange = e => { config.bridge = e.target.checked; sync(); };
    $('scene-targets').onclick = () => inspect(!inspecting);
    $('scene-color').oninput = e => { config.color = e.target.value; sync(); };
    $('scene-pick').onclick = () => setPicking(!picking);
    canvas.addEventListener('click', selectColor);
    $('scene-store').onclick = () => {
        try {
            localStorage.setItem(key, JSON.stringify(config));
            $('scene-recall').disabled = !recall();
            word($('scene-saved'), 'Saved in this browser. Only the look and controls are stored.');
        } catch (_) { word($('scene-saved'), 'This browser blocked saving.'); }
    };
    $('scene-recall').disabled = !recall();
    $('scene-recall').onclick = () => {
        const saved = recall();
        if (!saved) return word($('scene-saved'), 'No saved look in this browser.');
        config = saved; inspect(false); setCompare(false); setEnabled(true); sync();
        word($('scene-saved'), 'Recalled the saved look.');
    };
    $('scene-reset').onclick = () => {
        config = { ...defaults }; inspect(false); setCompare(false); setEnabled(true); sync();
        word($('scene-saved'), 'Back to the starting look. Your saved look is unchanged.');
    };
    $('bt-mic').onclick = async () => {
        if (micActive || micRequest) { stopMicrophone(); notice(''); return; }
        notice('');
        const result = await startMicrophone();
        if (result === false) notice('Microphone unavailable. Check permission or add a song.');
    };
    $('scene-compare').onclick = () => setCompare(!comparing);
    $('scene-camera').onclick = () => { ++request; awaitsPlayback = false; notice(''); ui.webcamBtn.click(); };
    $('scene-sound').onclick = videoSound;
    $('frame-load-demo').onclick = () => demo('hands');
    $('scene-start').onclick = () => demo();
    // Samples menu: a short list under the button.
    const menu = $('scene-samples'), menuBtn = $('scene-demo');
    for (const s of SAMPLES) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.textContent = s.name;
        item.onclick = () => { closeSamples(); demo(undefined, s); };
        menu.append(item);
    }
    function closeSamples(focus) {
        if (menu.hidden) return;
        menu.hidden = true;
        menuBtn.setAttribute('aria-expanded', 'false');
        if (focus) menuBtn.focus();
    }
    menuBtn.onclick = () => {
        const open = menu.hidden;
        menu.hidden = !open;
        menuBtn.setAttribute('aria-expanded', String(open));
        if (open) menu.firstElementChild.focus();
    };
    document.addEventListener('pointerdown', e => { if (!menu.contains(e.target) && e.target !== menuBtn) closeSamples(); });
    menu.addEventListener('keydown', e => {
        const items = [...menu.children], i = items.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSamples(true); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
        }
    });
    $('scene-play').onclick = () => togglePlay();
    $('scene-scrub').oninput = e => {
        if (!videoLoaded || usingWebcam) return;
        const time = +e.target.value / 1000 * videoDuration;
        seekSeq(time);
        if (audioElement && audioLoaded && !videoAudioActive && !micActive) {
            audioElement.currentTime = Math.max(0, getAudioTimeForVideo(time));
        }
    };
    $('videoUpload').addEventListener('change', e => {
        if (e.target.files.length) { ++request; awaitsPlayback = false; notice(''); }
    }, true);
    new MutationObserver(() => {
        if (!window.HODWorkspace) return;
        if (document.body.classList.contains('patch-open')) close();
        else if (el.hidden) open();
    }).observe(document.body, {attributes: true, attributeFilter: ['class']});
    for (const label of document.querySelectorAll('#hod-scenes label[role="button"], #ob-file')) {
        label.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); label.click(); }
        });
    }
    el.addEventListener('keydown', e => {
        if (e.key === 'Escape') { setPicking(false); setCompare(false); inspect(false); }
    });
    // p5 listens at window level. Editing tracking controls must not also place an ROI
    // or sample a color in another workspace.
    for (const event of ['mousedown', 'mouseup', 'pointerdown', 'wheel']) {
        el.addEventListener(event, e => {
            // The timeline owns its pointer-capture and drag listeners.
            if (!e.target.closest('#timeline-container, .studio-tool')) e.stopPropagation();
        });
    }
    window.HODScenes = { open, close, demo, loaded, failed, usesHands, render, preview,
        endInspect, trackChanged, report: notice, soloLayers, clearLayers,
        get layered() { return layered(); },
        get lookName() { return lookNames(active()); },
        togglePicker() { setPicking(!picking); } };
})();
