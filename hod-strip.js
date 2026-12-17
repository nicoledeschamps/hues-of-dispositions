// A silent decoder samples only a locally loaded file. Never seek the stage,
// request a second camera, or keep a copy of the user's camera frames.
window.HODStrip = (function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const tray = $('timeline-container'), film = $('tl-film'), state = $('tl-film-state');
    const settings = $('tl-settings'), options = $('tl-options');
    const samples = 24;
    // Thumbnails per clip address. A sequence decodes its clips one at a time.
    const reels = new Map();      // url -> { duration, frames: [] }
    let decoder = null, decoding = '', key = '', wait, clipKey = '';
    let lastStamp = -1;

    function stamp(time) {
        const ms = Math.max(0, Math.round((time || 0) * 1000));
        if (lastStamp === ms || tray.classList.contains('hidden')) return;
        lastStamp = ms;
        const two = n => String(n).padStart(2, '0');
        $('tl-stamp').textContent = two(Math.floor(ms / 60000)) + ':' + two(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0');
    }

    function stopDecoder() {
        clearTimeout(wait);
        decoding = '';
        if (!decoder) return;
        const video = decoder;
        decoder = null;
        video.onloadedmetadata = video.onseeked = video.onerror = null;
        video.removeAttribute('src');
        video.load();
    }

    function release() {
        stopDecoder();
        reels.clear();
        key = clipKey = '';
        film.width = 1;
        state.hidden = false;
        renderClips([]);
        settings.setAttribute('aria-expanded', 'false');
        options.hidden = true;
        tray.classList.remove('trimming');
        $('tl-range').setAttribute('aria-pressed', 'false');
    }

    // The clips on the Video row, in timeline order: one for a single video.
    function list() {
        const video = videoLoaded && !usingWebcam && videoEl?.elt;
        if (!video) return [];
        const local = url => url && /^(blob:|data:video\/)/.test(url) ? url : '';
        if (window.HODSequence?.many) return HODSequence.clips.map(c => ({ ...c, url: local(c.url) }));
        const url = local(video.currentSrc || video.src);
        return url ? [{ id: 0, name: '', url, start: 0, duration: videoDuration, in: 0 }] : [];
    }

    function paint() {
        const clips = list();
        if (!clips.length || !film.clientWidth || !videoDuration) return;
        const vr = getVisibleTimeRange();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.round(film.clientWidth * dpr), h = Math.round(film.clientHeight * dpr);
        const start = vr.start + (tlRulerMode === 'audio' ? audioOffset : 0);
        const ready = clips.map(c => (reels.get(c.url)?.frames.length || 0) + ':' + c.start + ':' + c.duration + ':' + c.in).join(',');
        const next = [w, h, start, vr.duration, ready].join('|');
        if (!h || key === next) return;
        key = next;
        film.width = w;
        film.height = h;
        const ctx = film.getContext('2d');
        const n = Math.ceil(w / (h * 1.73));
        let drawn = false;
        for (let i = 0; i < n; i++) {
            const time = start + (i + .5) / n * vr.duration;
            const clip = clips.find(c => time >= c.start && time < c.start + c.duration);
            const reel = clip && reels.get(clip.url);
            if (!reel || !reel.frames.length) continue;
            const k = Math.floor((clip.in + time - clip.start) / reel.duration * samples);
            if (k >= reel.frames.length) continue;
            const x = Math.round(i * w / n);
            ctx.drawImage(reel.frames[Math.max(0, k)], x, 0, Math.round((i + 1) * w / n) - x - 1, h);
            drawn = true;
        }
        // A dark seam marks each cut.
        ctx.fillStyle = '#0d0e12';
        for (const c of clips.slice(1)) {
            const x = (c.start - start) / vr.duration * w;
            if (x > 0 && x < w) ctx.fillRect(Math.round(x) - dpr, 0, 2 * dpr, h);
        }
        if (drawn) state.hidden = true;
    }

    // Decode the next clip that has no thumbnails yet.
    function pump() {
        if (decoder) return;
        const todo = list().find(c => c.url && !reels.has(c.url));
        if (todo) decode(todo.url);
    }

    function decode(url) {
        const v = document.createElement('video');
        const reel = { duration: 0, frames: [] };
        reels.set(url, reel);
        decoder = v;
        decoding = url;
        v.muted = v.playsInline = true;
        v.preload = 'auto';
        const finish = () => { stopDecoder(); pump(); };
        const fail = () => {
            if (v !== decoder) return;
            if (!reel.frames.length && list().length < 2) state.textContent = 'Preview unavailable';
            finish();
        };
        const sample = () => {
            clearTimeout(wait);
            if (reel.frames.length === samples) { finish(); return; }
            wait = setTimeout(fail, 6000);
            v.currentTime = (reel.frames.length + .5) / samples * reel.duration;
        };
        v.onloadedmetadata = () => {
            if (v !== decoder) return;
            if (!Number.isFinite(v.duration) || v.duration <= 0) { fail(); return; }
            reel.duration = v.duration;
            sample();
        };
        v.onseeked = () => {
            if (v !== decoder) return;
            if (!v.videoWidth || !v.videoHeight) { fail(); return; }
            const frame = document.createElement('canvas');
            frame.width = 156;
            frame.height = 90;
            const scale = Math.max(frame.width / v.videoWidth, frame.height / v.videoHeight);
            const w = v.videoWidth * scale, h = v.videoHeight * scale;
            frame.getContext('2d').drawImage(v, (frame.width - w) / 2, (frame.height - h) / 2, w, h);
            reel.frames.push(frame);
            paint();
            sample();
        };
        v.onerror = fail;
        wait = setTimeout(fail, 6000);
        v.src = url;
    }

    // Each clip of a sequence gets a block: drag its chip to reorder, × removes it.
    const lane = document.createElement('div');
    lane.id = 'tl-clips';
    film.after(lane);
    const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

    function renderClips(clips) {
        const shift = tlRulerMode === 'audio' ? -audioOffset : 0;
        if (lane.dataset.trimming) return;   // a handle is being dragged; its block updates itself
        const next = clips.map(c => [c.id, c.start, c.duration].join(':')).join(',') + '|' +
            [getVisibleTimeRange().start, getVisibleTimeRange().duration, shift].join(':');
        if (next === clipKey) return;
        clipKey = next;
        const focused = document.activeElement?.closest?.('.tl-clip')?.dataset.id;
        lane.replaceChildren();
        // One video still gets its block, so its ends can be trimmed.
        const seq = window.HODSequence;
        if (!seq?.many) {
            if (!seq || seq.clips.length !== 1 || clips.length !== 1) return;
            clips = seq.clips;
        }
        const single = clips.length === 1;
        clips.forEach((c, i) => {
            const block = document.createElement('div');
            block.className = 'tl-clip';
            block.dataset.id = c.id;
            block.style.left = timeToPercent(c.start + shift) + '%';
            block.style.width = (timeToPercent(c.start + c.duration + shift) - timeToPercent(c.start + shift)) + '%';
            const chip = document.createElement('button');
            chip.className = 'tl-clip-chip';
            chip.type = 'button';
            chip.title = single ? 'Drag either edge to trim. Alt+arrows trim its end, Alt+Shift+arrows its start.'
                : 'Drag to reorder. Arrow keys move it, Alt+arrows trim its end, Alt+Shift+arrows its start, Delete removes it.';
            chip.setAttribute('aria-label', 'Clip ' + (i + 1) + ' of ' + clips.length + ', ' + c.name + ', ' + clock(c.duration));
            chip.textContent = (i + 1) + '  ' + c.name.replace(/\.[^.]+$/, '') + '  ' + clock(c.duration);
            const remove = document.createElement('button');
            remove.className = 'tl-clip-remove';
            remove.type = 'button';
            remove.textContent = '×';
            remove.setAttribute('aria-label', 'Remove clip ' + (i + 1) + ', ' + c.name);
            remove.hidden = single;   // the only clip can't be removed; choose another video instead
            remove.onclick = () => { tlSaveState(); HODSequence.remove(i); };
            chip.onkeydown = e => {
                const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                if (dir && e.altKey) {
                    e.preventDefault(); e.stopPropagation();
                    tlSaveState();
                    if (e.shiftKey) HODSequence.trim(i, c.in + dir * 0.1, c.out);
                    else HODSequence.trim(i, c.in, c.out + dir * 0.1);
                    lane.querySelector('[data-id="' + c.id + '"] .tl-clip-chip')?.focus();
                    return;
                }
                const to = dir ? i + dir : null;
                if (to !== null && to >= 0 && to < clips.length) {
                    e.preventDefault(); e.stopPropagation();
                    tlSaveState(); HODSequence.move(i, to);
                    lane.querySelector('[data-id="' + c.id + '"] .tl-clip-chip')?.focus();
                } else if (e.key === 'Delete' || e.key === 'Backspace') {
                    e.preventDefault(); e.stopPropagation();
                    tlSaveState(); HODSequence.remove(i);
                }
            };
            chip.onpointerdown = e => drag(e, block, i, clips);
            const ends = ['in', 'out'].map(side => {
                const grip = document.createElement('div');
                grip.className = 'tl-clip-trim tl-clip-trim-' + side;
                grip.title = side === 'in' ? 'Drag to trim the start' : 'Drag to trim the end';
                grip.onpointerdown = e => trimDrag(e, block, i, c, side);
                return grip;
            });
            block.append(...ends, chip, remove);
            lane.append(block);
        });
        if (focused) lane.querySelector('[data-id="' + focused + '"] .tl-clip-chip')?.focus();
    }

    function drag(e, block, from, clips) {
        if (e.button) return;
        e.preventDefault();
        const chip = e.currentTarget, x0 = e.clientX, rect = lane.getBoundingClientRect();
        const vr = getVisibleTimeRange(), shift = tlRulerMode === 'audio' ? -audioOffset : 0;
        let moved = false;
        chip.setPointerCapture(e.pointerId);
        chip.onpointermove = ev => {
            const dx = ev.clientX - x0;
            if (!moved && Math.abs(dx) < 4) return;
            moved = true;
            block.classList.add('dragging');
            block.style.transform = 'translateX(' + dx + 'px)';
        };
        const done = ev => {
            chip.onpointermove = chip.onpointerup = chip.onpointercancel = null;
            block.classList.remove('dragging');
            block.style.transform = '';
            if (!moved || ev.type === 'pointercancel') return;
            // Drop where the clip's middle lands among the other clips' middles.
            const c = clips[from];
            const mid = c.start + c.duration / 2 + (ev.clientX - x0) / rect.width * vr.duration;
            let to = clips.filter((o, j) => j !== from && o.start + o.duration / 2 < mid).length;
            if (to !== from) { tlSaveState(); HODSequence.move(from, to); }
        };
        chip.onpointerup = chip.onpointercancel = done;
    }

    // Drag a block's edge to trim that clip. The frame at the edge shows on the stage.
    function trimDrag(e, block, i, c, side) {
        if (e.button) return;
        e.preventDefault(); e.stopPropagation();
        const grip = e.currentTarget, x0 = e.clientX, rect = lane.getBoundingClientRect();
        const vr = getVisibleTimeRange(), perPx = vr.duration / rect.width;
        const left0 = parseFloat(block.style.left), width0 = parseFloat(block.style.width);
        let saved = false;
        grip.setPointerCapture(e.pointerId);
        lane.dataset.trimming = '1';
        block.classList.add('trimming');
        grip.onpointermove = ev => {
            const dt = (ev.clientX - x0) * perPx;
            if (!saved && Math.abs(ev.clientX - x0) > 1) { tlSaveState(); saved = true; }
            if (!saved) return;
            if (side === 'in') HODSequence.trim(i, c.in + dt, c.out);
            else HODSequence.trim(i, c.in, c.out + dt);
            const now = HODSequence.clips[i];
            // The block keeps its start; only its edge moves while dragging.
            const pct = (now.duration - c.duration) / vr.duration * 100;
            block.style.width = (width0 + pct) + '%';
            block.style.left = left0 + '%';
            seekSeq(side === 'in' ? now.start : now.start + now.duration - 0.04);
        };
        const done = () => {
            grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
            delete lane.dataset.trimming;
            block.classList.remove('trimming');
            clipKey = '';
            refresh();
        };
        grip.onpointerup = grip.onpointercancel = done;
    }

    function refresh() {
        if (!tray.offsetWidth || !film.clientWidth) return;
        const video = videoLoaded && !usingWebcam && videoEl?.elt;
        const range = $('tl-range');
        range.disabled = !video || !videoDuration;
        range.title = range.disabled ? 'Choose a video file to record a range' : 'Choose a range to record';
        const clips = list();
        // Forget thumbnails of clips that are gone (a new video, or the camera).
        const urls = new Set(clips.map(c => c.url).filter(Boolean));
        for (const url of reels.keys()) {
            if (urls.has(url)) continue;
            if (url === decoding) stopDecoder();
            reels.delete(url);
            key = '';
        }
        if (!urls.size) {
            if (reels.size || clipKey) release();
            const label = usingWebcam ? 'Live camera' : video ? 'Video' : 'Add a video';
            state.hidden = false;
            if (state.textContent !== label) state.textContent = label;
        } else if (![...urls].some(u => reels.get(u)?.frames.length)) {
            state.hidden = false;
            state.textContent = 'Reading frames…';
        }
        $('tl-fade').hidden = !(window.HODSequence && HODSequence.clips.length > 1);
        pump();
        paint();
        renderClips(clips);
        stamp(getTimelineCurrentTime());
    }

    function init() {
        const add = $('tl-effect-add');
        const groups = new Map();
        for (const [id, cfg] of Object.entries(FX_UI_CONFIG)) {
            const name = FX_CATEGORIES[id] || 'Other';
            if (!groups.has(name)) {
                const group = document.createElement('optgroup');
                group.label = name.charAt(0).toUpperCase() + name.slice(1);
                groups.set(name, group);
                add.append(group);
            }
            const option = new Option(cfg.label, id);
            option.disabled = !!document.querySelector('#fx-card-grid [data-effect="' + id + '"][aria-disabled="true"]');
            groups.get(name).append(option);
        }
        add.onchange = () => {
            if (!add.value) return;
            const id = add.value;
            add.value = '';
            const time = Math.min(getTimelineCurrentTime(), Math.max(0, getTimelineDuration() - .1));
            addTimelineSegmentAt(id, time);
        };
        const close = () => {
            options.hidden = true;
            settings.setAttribute('aria-expanded', 'false');
        };
        settings.onclick = () => {
            options.hidden = !options.hidden;
            settings.setAttribute('aria-expanded', String(!options.hidden));
        };
        document.addEventListener('pointerdown', e => {
            if (!options.hidden && !options.contains(e.target) && !settings.contains(e.target)) close();
        });
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || options.hidden) return;
            e.stopImmediatePropagation();
            close();
            settings.focus();
        }, true);
        const fadeBtn = $('tl-fade');
        fadeBtn.setAttribute('aria-pressed', String(!!window.HODSequence?.fade));
        fadeBtn.onclick = () => {
            HODSequence.setFade(!HODSequence.fade);
            fadeBtn.setAttribute('aria-pressed', String(HODSequence.fade));
        };
        $('tl-range').onclick = () => {
            const active = tray.classList.toggle('trimming');
            $('tl-range').setAttribute('aria-pressed', String(active));
        };
        for (const [id, step] of [['tl-in', 1], ['tl-out', -1]]) {
            $(id).onclick = () => {
                const slider = $('tl-zoom-slider');
                slider.value = Number(slider.value) + step * Math.max(.5, Math.round(slider.value / 2) / 2);
                slider.dispatchEvent(new Event('input', { bubbles: true }));
            };
        }
        new MutationObserver(() => {
            $('tl-btn-sync').setAttribute('aria-expanded', String(!$('tl-sync-row').classList.contains('hidden')));
        }).observe($('tl-sync-row'), { attributes: true, attributeFilter: ['class'] });
        // Keep labels and the playhead aligned while scrolling through stacked clips.
        $('tl-track-inner').addEventListener('scroll', e => {
            const inner = e.currentTarget;
            tray.style.setProperty('--tl-y', -inner.scrollTop + 'px');
            $('timeline-playhead').style.height = inner.scrollHeight + 'px';
        }, { passive: true });
    }

    return { init, stamp, refresh, release };
})();
