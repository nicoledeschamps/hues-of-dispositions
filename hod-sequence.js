// Clips that play one after another on one timeline. The first clip is the
// ordinary video from handleFile. With the timeline open, + Video adds clips at
// the end. seqTime()/seekSeq() in hod-core.js map timeline time onto the clip
// that is playing; videoEl always points at that clip.
window.HODSequence = (function () {
    'use strict';
    let clips = [];          // { id, el, url, name, duration, start, in, out } (out 0 = to the end)
    let removed = [];        // taken out of the sequence but kept, so undo can bring them back
    let index = 0, nextId = 1;
    let shape = [];          // each clip's place at the last layout, so effects can follow their clip

    // Crossfade: at a cut during playback the outgoing clip keeps playing underneath and
    // dissolves away over FADE seconds of the incoming clip. Off unless the person turns it on.
    const FADE = 0.5;
    const FADE_KEY = 'hod-clip-fade';
    let fadeOn = (() => { try { return localStorage.getItem(FADE_KEY) === 'on'; } catch (_) { return false; } })();
    let fading = null;       // { el, muted } the clip dissolving away
    function endFade() {
        if (!fading) return;
        const f = fading;
        fading = null;
        f.el.elt.pause();
        f.el.elt.muted = f.muted;
    }

    // A clip plays from its in point to its out point (both in its own seconds).
    const inOf = c => c.in || 0;
    const outOf = c => c.out || c.duration || 0;
    const len = c => Math.max(0, outOf(c) - inOf(c));
    const trimmed = c => !!c && (inOf(c) > 0.001 || (!!c.out && c.out < (c.duration || 0) - 0.001));
    // Sequence mode: several clips, or one clip trimmed (it then loops between its points).
    const many = () => clips.length > 1 || trimmed(clips[0]);
    const loops = () => loopMode === 'loop' || loopMode === 'through';
    const current = () => clips[index];
    const timelineOpen = () => !document.getElementById('timeline-container')?.classList.contains('hidden');

    // Starts, total length and native looping follow the clip list.
    function layout() {
        let t = 0;
        for (const c of clips) { c.start = t; t += len(c); }
        const now = clips.map(c => ({ id: c.id, start: c.start, in: inOf(c), len: len(c) }));
        if (typeof rippleSegments === 'function') rippleSegments(shape, now);
        shape = now;
        if (many()) {
            videoDuration = t;
            // One clip loops by itself. In a sequence the last clip hands back to the first.
            for (const c of clips) c.el.elt.loop = false;
        } else if (clips[0]) {
            if (clips[0].duration) videoDuration = len(clips[0]);
            clips[0].el.elt.loop = loops();
        }
        if (typeof renderTimelineSegments === 'function') renderTimelineSegments();
        if (typeof refreshTimeline === 'function') refreshTimeline();
        if (typeof rebuildSequenceSound === 'function') rebuildSequenceSound();
    }

    function watch(clip) {
        const el = clip.el.elt;
        el.addEventListener('ended', () => ended(clip));
        el.addEventListener('loadedmetadata', () => {
            clip.duration = el.duration;
            layout();
        });
        if (el.duration) clip.duration = el.duration;
    }

    // handleFile made a new first clip. Any earlier list was retired with the old video.
    function begin(el, name) {
        clips = [{ id: nextId++, el, url: currentVideoUrl, name, duration: el.elt.duration || 0, start: 0 }];
        removed = [];
        shape = [];
        index = 0;
        watch(clips[0]);
    }

    // Remove every clip element except the one retireVideoSource is about to retire.
    function reset() {
        for (const c of [...clips, ...removed]) {
            if (c.el === videoEl) continue;
            const media = c.el.elt;
            media.pause();
            media.removeAttribute('src');
            // p5 puts the address in <source> children; a revoked one would be requested again.
            media.querySelectorAll('source').forEach(node => node.remove());
            media.load();
            c.el.remove();
            if (c.url && c.url !== currentVideoUrl) URL.revokeObjectURL(c.url);
        }
        // The playing clip's address may not be the one retireVideoSource revokes.
        const playing = current();
        if (playing && playing.url && playing.url !== currentVideoUrl) {
            const old = currentVideoUrl;
            currentVideoUrl = playing.url;
            if (old && clips.some(c => c.url === old)) URL.revokeObjectURL(old);
        }
        endFade();
        clips = [];
        removed = [];
        shape = [];
        index = 0;
    }

    function canAppend() {
        return timelineOpen() && videoLoaded && !usingWebcam && !!videoEl && clips.length > 0;
    }

    function append(file) {
        const url = URL.createObjectURL(file);
        const el = createVideo(url);
        el.hide();
        el.volume(0);
        el.elt.muted = true;
        el.elt.preload = 'auto';
        el.elt.setAttribute('playsinline', '');
        const clip = { id: nextId++, el, url, name: file.name, duration: 0, start: 0 };
        clips.push(clip);
        watch(clip);
        el.elt.addEventListener('seeked', () => { if (el === videoEl) resetShaderHistory(); });
        el.elt.addEventListener('error', () => {
            const i = clips.indexOf(clip);
            if (i < 0) return;
            if (el === videoEl) go(0, 0);
            clips.splice(clips.indexOf(clip), 1);
            index = clips.findIndex(c => c.el === videoEl);
            el.remove();
            URL.revokeObjectURL(url);
            layout();
            window.HODScenes?.report(file.name + ' could not be read. Try an MP4 or WebM.');
        }, { once: true });
        layout();
        window.HODScenes?.report('Added ' + file.name + ' as clip ' + clips.length + '.');
    }

    // Move playback to clip i at its own time `local`. A cut always keeps playing;
    // a seek keeps whatever the video was doing, judged by the element itself.
    function go(i, local, keepPlaying) {
        const next = clips[i];
        if (!next) return;
        const prev = videoEl;
        // A seek, or coming back to the clip that is fading, ends the fade.
        if (fading && (!keepPlaying || fading.el === next.el)) endFade();
        if (next.el !== prev) {
            const playing = keepPlaying || videoPlaying || !prev.elt.paused;
            if (fadeOn && keepPlaying && playing) {
                endFade();
                fading = { el: prev, muted: prev.elt.muted };
                prev.elt.muted = true;
            } else {
                prev.elt.pause();
            }
            videoEl = next.el;
            index = i;
            if (typeof ui !== 'undefined' && ui.fileName) { ui.fileName.innerText = next.name; ui.fileName.title = next.name; }
            // The song follows timeline time through the time-update handler.
            const tick = window._timeupdateHandler;
            if (tick) {
                prev.elt.removeEventListener('timeupdate', tick);
                next.el.elt.addEventListener('timeupdate', tick);
                window._timeupdateVideoEl = next.el.elt;
            }
            if (typeof moveVideoAudio === 'function') moveVideoAudio(prev.elt, next.el.elt);
            next.el.elt.currentTime = local;
            if (playing) next.el.elt.play().catch(() => {});
            resetShaderHistory();
        } else {
            videoEl.elt.currentTime = local;
            if (keepPlaying && videoEl.elt.paused) videoEl.elt.play().catch(() => {});
        }
    }

    function ended(clip) {
        if (!many() || clip.el !== videoEl) return;
        const i = clips.indexOf(clip);
        if (i < clips.length - 1) return go(i + 1, inOf(clips[i + 1]), true);
        if (loops()) return go(0, inOf(clips[0]), true);
        // Play once: stop on the last frame, as a single clip does.
        videoPlaying = false;
        if (typeof syncPlayIcon === 'function') syncPlayIcon(false);
    }

    // After the list changes, keep the clip that was playing; if it was taken out,
    // continue with the clip that now sits in its place.
    function settle(playing, at) {
        endFade();
        layout();
        const i = clips.indexOf(playing);
        if (i >= 0) { index = i; return; }
        const next = Math.min(at, clips.length - 1);
        go(next, inOf(clips[next]));
        playing.el.elt.pause();
    }

    function move(from, to) {
        if (from === to || !clips[from] || to < 0 || to >= clips.length) return;
        const playing = current();
        const [c] = clips.splice(from, 1);
        clips.splice(to, 0, c);
        settle(playing, index);
    }

    function remove(i) {
        if (clips.length < 2 || !clips[i]) return;
        const playing = current(), at = index;
        const [c] = clips.splice(i, 1);
        c.el.elt.pause();
        removed.push(c);
        settle(playing, at);
    }

    // Trim clip i to play from `a` to `b` of its own seconds. Keeps at least 0.3 s.
    function trim(i, a, b) {
        const c = clips[i];
        if (!c || !c.duration) return;
        const MIN = 0.3;
        const ms = v => Math.round(v * 1000) / 1000;
        a = ms(Math.max(0, Math.min(a, c.duration - MIN)));
        b = ms(Math.min(c.duration, Math.max(b, a + MIN)));
        c.in = a < 0.001 ? 0 : a;
        c.out = b > c.duration - 0.001 ? 0 : b;
        layout();
        if (c === current()) {
            const local = videoEl.elt.currentTime;
            if (local < inOf(c) || local > outOf(c)) videoEl.elt.currentTime = Math.min(Math.max(local, inOf(c)), outOf(c) - 0.001);
        }
    }

    // Called every frame: native 'ended' only fires at a file's real end, not at an out point.
    function tick() {
        const c = current();
        if (!many() || !c || !videoEl || c.el !== videoEl || videoEl.elt.paused) return;
        if (videoEl.elt.currentTime >= outOf(c) - 0.02) ended(c);
    }

    // Undo and redo hand back each clip's id with its trim: [id, in, out].
    const order = () => clips.map(c => [c.id, c.in || 0, c.out || 0]);
    function setOrder(list) {
        if (!Array.isArray(list) || JSON.stringify(list) === JSON.stringify(order())) return;
        const entries = list.map(e => Array.isArray(e) ? e : [e, 0, 0]);   // older snapshots: ids only
        const all = [...clips, ...removed];
        const next = entries.map(([id]) => all.find(c => c.id === id)).filter(Boolean);
        if (!next.length) return;
        for (const [id, a, b] of entries) {
            const c = all.find(x => x.id === id);
            if (c) { c.in = a || 0; c.out = b || 0; }
        }
        const playing = current(), at = index;
        clips = next;
        removed = all.filter(c => !next.includes(c));
        for (const c of removed) c.el.elt.pause();
        settle(playing, at);
    }

    // The fading clip and how much of it still shows, for draw(); null when nothing fades.
    // The fade follows the incoming clip's own time, so it pauses with playback.
    function fadeLayer() {
        if (!fading) return null;
        const c = current();
        const k = c && c.el === videoEl ? (videoEl.elt.currentTime - inOf(c)) / FADE : 1;
        if (!(k < 1)) { endFade(); return null; }
        const el = fading.el.elt;
        if (videoEl.elt.paused && !el.paused) el.pause();
        else if (!videoEl.elt.paused && el.paused && !el.ended) el.play().catch(() => {});
        return { el, alpha: Math.min(1, 1 - k) };
    }

    function setFade(on) {
        fadeOn = !!on;
        if (!fadeOn) endFade();
        try { localStorage.setItem(FADE_KEY, fadeOn ? 'on' : 'off'); } catch (_) {}
    }

    function time() {
        if (!many() || !current()) return videoEl ? videoEl.time() : 0;
        const c = current();
        return c.start + Math.max(0, Math.min(len(c), videoEl.elt.currentTime - inOf(c)));
    }

    function seek(t) {
        if (!many()) { if (videoEl) videoEl.time(t); return; }
        let i = clips.findIndex(c => len(c) && t < c.start + len(c));
        if (i < 0) {
            // Past the end: the last frame of the last clip that has a length.
            i = clips.length - 1;
            while (i > 0 && !len(clips[i])) i--;
        }
        const c = clips[i];
        go(i, inOf(c) + Math.max(0, Math.min(t - c.start, Math.max(0, len(c) - 0.001))));
    }

    return {
        begin, reset, append, canAppend, time, seek, layout, move, remove, order, setOrder, trim, tick, fadeLayer, setFade,
        get fade() { return fadeOn; },
        get many() { return many(); },
        // The first clip's shape is the shape of the whole sequence.
        get frameRatio() { const e = clips[0]?.el.elt; return e && e.videoWidth ? e.videoWidth / e.videoHeight : 0; },
        get frameSize() { const e = clips[0]?.el.elt; return e && e.videoWidth ? { w: e.videoWidth, h: e.videoHeight } : null; },
        get clips() { return clips.map(c => ({ id: c.id, name: c.name, url: c.url, start: c.start, duration: len(c),
            in: inOf(c), out: outOf(c), full: c.duration || 0 })); },
        get index() { return index; }
    };
})();
