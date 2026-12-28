/* The piece: the part of the timeline that goes to your orbit.
   Sized so the recording stays under orbit's 80 MB limit, draggable along the timeline,
   and "record piece" records exactly that stretch. Pure helpers are tested in tests/hod-piece.test.cjs. */
(function (root) {
    'use strict';
    const LIMIT = 80 * 1024 * 1024, SAFE = 0.9, MIN = 1, MAX = 15;
    // Same target bitrate the recorder asks for; real files come out about 2.2x that (measured).
    function estimateBytes(w, h, seconds) { return Math.max(20e6, w * h * 16) / 8 * 2.2 * seconds; }
    function pieceSeconds(w, h, duration) {
        const perSecond = estimateBytes(w, h, 1);
        const fits = Math.floor(LIMIT * SAFE / perSecond);
        const len = Math.max(MIN, Math.min(MAX, fits));
        return duration > 0 ? Math.min(len, duration) : len;
    }
    function clampStart(start, len, duration) { return Math.max(0, Math.min(start, Math.max(0, duration - len))); }
    const api = { estimateBytes, pieceSeconds, clampStart };
    if (typeof module !== 'undefined') { module.exports = api; return; }
    root.HODPiece = api;

    // ---------- on the timeline ----------
    let start = 0, region = null, recording = false, dragFrom = null;
    const fmt = s => (Math.round(s * 10) / 10).toString().replace(/\.0$/, '');
    function ready() { return typeof videoLoaded !== 'undefined' && videoLoaded && videoDuration > 0 && videoEl && videoEl.elt; }
    // A sequence records at its frame, the first clip's size.
    function length() {
        const f = root.HODSequence?.many && root.HODSequence.frameSize;
        return pieceSeconds(f ? f.w : videoEl.elt.videoWidth || 1280, f ? f.h : videoEl.elt.videoHeight || 720, videoDuration);
    }
    function container() { return (typeof ui !== 'undefined' && (ui.tlTrackInner || ui.tlTrack)) || null; }

    function build(host) {
        region = document.createElement('div');
        region.className = 'tl-piece';
        region.innerHTML = '<div class="tl-piece-bar" title="Drag the range to choose where recording starts"><span class="tl-piece-label"></span><button type="button" class="tl-piece-rec">● Record range</button></div>';
        host.appendChild(region);
        const bar = region.querySelector('.tl-piece-bar');
        bar.addEventListener('pointerdown', (e) => {
            if (e.target.closest('.tl-piece-rec') || recording) return;
            e.preventDefault(); e.stopPropagation(); bar.setPointerCapture(e.pointerId);
            dragFrom = { x: e.clientX, start };
        });
        bar.addEventListener('pointermove', (e) => {
            if (!dragFrom) return;
            const vr = getVisibleTimeRange(), w = host.getBoundingClientRect().width || 1;
            start = clampStart(dragFrom.start + (e.clientX - dragFrom.x) / w * vr.duration, length(), videoDuration);
            place();
        });
        const end = (e) => { if (dragFrom) { dragFrom = null; try { bar.releasePointerCapture(e.pointerId); } catch (_) {} } };
        bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
        region.querySelector('.tl-piece-rec').onclick = (e) => { e.stopPropagation(); recordPiece(); };
    }

    function place() {
        const host = container();
        if (!host || !ready()) { if (region) region.hidden = true; return; }
        if (!region || region.parentElement !== host) { region?.remove(); build(host); }
        const len = length(); start = clampStart(start, len, videoDuration);
        const vr = getVisibleTimeRange(); if (vr.duration <= 0) { region.hidden = true; return; }
        const a = (start - vr.start) / vr.duration * 100, b = (start + len - vr.start) / vr.duration * 100;
        region.hidden = b <= 0 || a >= 100;
        region.style.left = a + '%'; region.style.width = (b - a) + '%';
        if (!recording) region.querySelector('.tl-piece-label').textContent = `Range · ${fmt(len)}s`;
    }

    function note(text) { const n = document.getElementById('orbit-add-note'); if (n) n.textContent = text; }

    function recordPiece() {
        if (recording || !ready() || root.HODLooks?.active || (typeof recordingPending !== "undefined" && recordingPending)) return;
        if (typeof isRecording !== 'undefined' && isRecording) { note('a recording is already running'); return; }
        const len = length(), from = start;
        recording = true; region.classList.add('is-recording');
        const label = region.querySelector('.tl-piece-label'), btn = region.querySelector('.tl-piece-rec');
        btn.disabled = true;
        // Start through the app's own play button so its state (and the song) follow, then line the song
        // up with the piece's start. The piece ends by video time, so a slow frame can't cut it short.
        if (videoEl.elt.paused && typeof togglePlay === 'function') togglePlay();
        seekSeq(from);
        const alignSong = () => {
            if (typeof audioElement === 'undefined' || !audioElement || typeof audioLoaded === 'undefined' || !audioLoaded) return;
            const at = typeof getAudioTimeForVideo === 'function' ? getAudioTimeForVideo(from) : from;
            if (at < 0) return;
            audioElement.currentTime = at;
            if (audioElement.paused) audioElement.play().then(() => { audioPlaying = true; }).catch(() => {});
        };
        let begun = false;
        const begin = () => {
            if (begun) return; begun = true;
            alignSong();
            startRecording({ inMemory: true });   // pieces are short (under 80 MB): no save dialog mid-piece
            const take = mediaRecorder;
            const began = performance.now();
            const tick = () => {
                // Stop only our own take. A manual stop or a replaced source
                // must not let the old timer interrupt the next recording.
                if (!isRecording || !videoEl?.elt || mediaRecorder !== take) {
                    recording = false;
                    region.classList.remove('is-recording');
                    btn.disabled = false;
                    place();
                    return;
                }
                const byVideo = seqTime() - from;
                const byClock = (performance.now() - began) / 1000;
                // video time is the truth; the clock is a backstop if the video stalls or loops
                const done = byVideo >= 0 && byVideo < len + 1 ? Math.max(byVideo, byClock - 1) : byClock;
                label.textContent = `recording · ${fmt(Math.max(0, len - done))}s`;
                if (done >= len) {
                    stopRecording();
                    recording = false; region.classList.remove('is-recording'); btn.disabled = false;
                    label.textContent = `Range · ${fmt(len)}s`;
                    note('piece recorded · add it to your orbit');
                    const exp = document.querySelector('.section-tab[data-section="export"]'); if (exp && !exp.classList.contains('active')) exp.click();
                    return;
                }
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        };
        // let the seek land before the first frame is captured
        videoEl.elt.addEventListener('seeked', begin, { once: true });
        setTimeout(begin, 600);
    }

    const css = document.createElement('style');
    css.textContent = `
      .tl-piece{position:absolute;top:0;bottom:0;z-index:2;pointer-events:none;background:rgba(211,154,168,.10);border-left:1px solid rgba(211,154,168,.7);border-right:1px solid rgba(211,154,168,.7)}
      .tl-piece-bar{pointer-events:auto;position:absolute;left:0;right:0;top:0;height:20px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 6px;background:rgba(124,64,80,.75);cursor:grab;font:10px 'Commit Mono',monospace;color:#edf1f4;white-space:nowrap;overflow:hidden}
      .tl-piece-bar:active{cursor:grabbing}
      .tl-piece-rec{font:10px 'Commit Mono',monospace;color:#edf1f4;background:transparent;border:1px solid rgba(237,241,244,.45);border-radius:3px;padding:1px 6px;cursor:pointer}
      .tl-piece-rec:hover{background:rgba(237,241,244,.12)}
      .tl-piece.is-recording{background:rgba(211,154,168,.18)}
      .tl-piece.is-recording .tl-piece-bar{background:#7c4050}`;
    document.head.append(css);
    setInterval(() => { if (!dragFrom) place(); }, 250);
    root.HODPiece.recordPiece = recordPiece;
    root.HODPiece.range = () => ({ start, length: ready() ? length() : 0 });
})(typeof window !== 'undefined' ? window : globalThis);
