// A silent decoder samples only a locally loaded file. Never seek the stage,
// request a second camera, or keep a copy of the user's camera frames.
window.HODStrip = (function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const tray = $('timeline-container'), film = $('tl-film'), state = $('tl-film-state');
    const settings = $('tl-settings'), options = $('tl-options');
    const frames = [];
    const samples = 24;
    let decoder = null, source = '', key = '', duration = 0, wait;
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
        if (!decoder) return;
        const video = decoder;
        decoder = null;
        video.onloadedmetadata = video.onseeked = video.onerror = null;
        video.removeAttribute('src');
        video.load();
    }

    function release() {
        stopDecoder();
        frames.length = 0;
        source = key = '';
        duration = 0;
        film.width = 1;
        state.hidden = false;
        settings.setAttribute('aria-expanded', 'false');
        options.hidden = true;
        tray.classList.remove('trimming');
        $('tl-range').setAttribute('aria-pressed', 'false');
    }

    function paint() {
        if (!frames.length || !film.clientWidth || !duration) return;
        const vr = getVisibleTimeRange();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.round(film.clientWidth * dpr), h = Math.round(film.clientHeight * dpr);
        const start = vr.start + (tlRulerMode === 'audio' ? audioOffset : 0);
        const next = [w, h, start, vr.duration, frames.length].join('|');
        if (!h || key === next) return;
        key = next;
        film.width = w;
        film.height = h;
        const ctx = film.getContext('2d');
        const n = Math.ceil(w / (h * 1.73));
        for (let i = 0; i < n; i++) {
            const time = start + (i + .5) / n * vr.duration;
            if (time < 0 || time >= duration) continue;
            const index = Math.min(frames.length - 1, Math.floor(time / duration * samples));
            const x = Math.round(i * w / n);
            ctx.drawImage(frames[index], x, 0, Math.round((i + 1) * w / n) - x - 1, h);
        }
        state.hidden = true;
    }

    function decode(url) {
        const v = document.createElement('video');
        decoder = v;
        v.muted = v.playsInline = true;
        v.preload = 'auto';
        const fail = () => {
            if (v !== decoder) return;
            if (!frames.length) state.textContent = 'Preview unavailable';
            stopDecoder();
        };
        const sample = () => {
            clearTimeout(wait);
            if (frames.length === samples) { stopDecoder(); return; }
            wait = setTimeout(fail, 6000);
            v.currentTime = (frames.length + .5) / samples * duration;
        };
        v.onloadedmetadata = () => {
            if (v !== decoder) return;
            if (!Number.isFinite(v.duration) || v.duration <= 0) { fail(); return; }
            duration = v.duration;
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
            frames.push(frame);
            paint();
            sample();
        };
        v.onerror = fail;
        wait = setTimeout(fail, 6000);
        v.src = url;
    }

    function refresh() {
        if (!tray.offsetWidth || !film.clientWidth) return;
        const video = videoLoaded && !usingWebcam && videoEl?.elt;
        const url = video && (video.currentSrc || video.src);
        const local = url && /^(blob:|data:video\/)/.test(url) ? url : '';
        const range = $('tl-range');
        range.disabled = !video || !videoDuration;
        range.title = range.disabled ? 'Choose a video file to record a range' : 'Choose a range to record';
        if (local !== source) {
            release();
            source = local;
            if (source) {
                state.textContent = 'Reading frames…';
                decode(source);
            }
        }
        if (!source) {
            const label = usingWebcam ? 'Live camera' : video ? 'Video' : 'Add a video';
            if (state.textContent !== label) state.textContent = label;
        }
        paint();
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
