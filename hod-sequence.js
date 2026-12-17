// Clips that play one after another on one timeline. The first clip is the
// ordinary video from handleFile. With the timeline open, + Video adds clips at
// the end. seqTime()/seekSeq() in hod-core.js map timeline time onto the clip
// that is playing; videoEl always points at that clip.
window.HODSequence = (function () {
    'use strict';
    let clips = [];          // { el, url, name, duration, start }
    let index = 0;

    const many = () => clips.length > 1;
    const loops = () => loopMode === 'loop' || loopMode === 'through';
    const current = () => clips[index];
    const timelineOpen = () => !document.getElementById('timeline-container')?.classList.contains('hidden');

    // Starts, total length and native looping follow the clip list.
    function layout() {
        let t = 0;
        for (const c of clips) { c.start = t; t += c.duration || 0; }
        if (many()) {
            videoDuration = t;
            // One clip loops by itself. In a sequence the last clip hands back to the first.
            for (const c of clips) c.el.elt.loop = false;
        } else if (clips[0]) clips[0].el.elt.loop = loops();
        if (typeof renderTimelineSegments === 'function') renderTimelineSegments();
        if (typeof refreshTimeline === 'function') refreshTimeline();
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
        clips = [{ el, url: currentVideoUrl, name, duration: el.elt.duration || 0, start: 0 }];
        index = 0;
        watch(clips[0]);
    }

    // Remove every clip element except the one retireVideoSource is about to retire.
    function reset() {
        for (const c of clips) {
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
        clips = [];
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
        const clip = { el, url, name: file.name, duration: 0, start: 0 };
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
        if (next.el !== prev) {
            const playing = keepPlaying || videoPlaying || !prev.elt.paused;
            prev.elt.pause();
            videoEl = next.el;
            index = i;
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
        }
    }

    function ended(clip) {
        if (!many() || clip.el !== videoEl) return;
        const i = clips.indexOf(clip);
        if (i < clips.length - 1) return go(i + 1, 0, true);
        if (loops()) return go(0, 0, true);
        // Play once: stop on the last frame, as a single clip does.
        videoPlaying = false;
        if (typeof syncPlayIcon === 'function') syncPlayIcon(false);
    }

    function time() {
        if (!many() || !current()) return videoEl ? videoEl.time() : 0;
        return current().start + videoEl.elt.currentTime;
    }

    function seek(t) {
        if (!many()) { if (videoEl) videoEl.time(t); return; }
        let i = clips.findIndex(c => c.duration && t < c.start + c.duration);
        if (i < 0) {
            // Past the end: the last frame of the last clip that has a length.
            i = clips.length - 1;
            while (i > 0 && !clips[i].duration) i--;
        }
        const c = clips[i];
        go(i, Math.max(0, Math.min(t - c.start, Math.max(0, (c.duration || 0) - 0.001))));
    }

    return {
        begin, reset, append, canAppend, time, seek, layout,
        get many() { return many(); },
        get clips() { return clips.map(c => ({ name: c.name, start: c.start, duration: c.duration })); },
        get index() { return index; }
    };
})();
