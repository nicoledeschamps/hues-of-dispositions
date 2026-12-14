// Hand Tracking and Windows share one silent video. The hand frame draws into
// the actual composition, so it is present in captures as well as the preview.
window.HODFrame = (function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const mode = $('hand-frame-mode');
    const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
    const fold = $('studio-handframe');
    const fit = $('frame-fit'), opacity = $('frame-opacity'), edge = $('frame-edge');

    function draw(ctx, r) {
        const v = HODPoints.second;
        if (!v || !v.videoHeight || !handsEnabled || !r || !(r.w > 0 && r.h > 0)) return;
        const iw = v.videoWidth, ih = v.videoHeight;
        const mirror = HODPoints.secondLive;
        const u = Math.min(videoW, videoH) / 720;
        const { x, y, w, h } = r;
        ctx.save();
        try {
            ctx.beginPath();
            ctx.rect(videoX, videoY, videoW, videoH);
            ctx.clip();
            ctx.globalAlpha *= Number(opacity.value) / 100;
            ctx.translate(x + w / 2, y + h / 2);
            if (mirror) ctx.scale(-1, 1);
            if (fit.value === 'contain') {
                const scale = Math.min(w / iw, h / ih);
                ctx.fillStyle = '#000';
                ctx.fillRect(-w / 2, -h / 2, w, h);
                ctx.drawImage(v, -iw * scale / 2, -ih * scale / 2, iw * scale, ih * scale);
            } else {
                const cx = x + w / 2 - videoX;
                const crop = HODPointPlayer.crop(iw, ih, videoW, videoH, mirror ? videoW - cx : cx,
                    y + h / 2 - videoY, w, h, fit.value, 1);
                ctx.drawImage(v, crop.x, crop.y, crop.w, crop.h, -w / 2, -h / 2, w, h);
            }
            if (edge.checked) {
                const arm = Math.min(16 * u, w / 4, h / 4);
                ctx.strokeStyle = '#fff0f3';
                ctx.lineWidth = Math.max(1, 2 * u);
                ctx.beginPath();
                for (const i of [-1, 1]) for (const j of [-1, 1]) {
                    ctx.moveTo(i * (w / 2 - arm), j * h / 2);
                    ctx.lineTo(i * w / 2, j * h / 2);
                    ctx.lineTo(i * w / 2, j * (h / 2 - arm));
                }
                ctx.stroke();
            }
        } finally { ctx.restore(); }
    }

    function status() {
        put('frame-current', mode.selectedOptions[0]?.textContent || 'Off');
        const shared = mode.value === 'video';
        $('frame-video').hidden = !shared;
        $('frame-strength').hidden = shared || mode.value === 'off';
        if (!shared) return;
        const found = _handResults.filter(h => !h.stale);
        const count = found.filter(_isHandFramePose).length;
        const active = handsEnabled && _handFrameActive && count >= 2 && HODPoints.second;
        const message = !handsEnabled ? 'Turn on Hand Tracking to begin.' :
            !videoLoaded ? 'Choose a video or start the camera.' :
            window.mpHandInitError ? 'Hand detection is unavailable. Turn tracking off and on to retry.' :
            !window.mpHandLandmarkerReady ? 'Preparing hand detection…' :
            active ? 'Frame active · move your hands' :
            !HODPoints.second ? 'Waiting for the second video' :
            found.length < 2 ? found.length + ' of 2 hands in view' :
            count < 2 ? count + ' of 2 L shapes held' : 'Move your hands farther apart';
        put('frame-pose', message);
        $('frame-pose').classList.toggle('is-live', !!active);
        put('frame-name', $('pt-name').textContent || 'Sample reel');
        put('frame-state', $('pt-state').textContent);
        put('frame-boxes', $('tracking-toggle').checked ? 'Boxes on' : 'Boxes off');
        $('frame-boxes').setAttribute('aria-pressed', String($('tracking-toggle').checked));
        $('frame-sample').disabled = $('pt-sample').disabled;
        $('frame-video').querySelector('label[for="pt-file"]').setAttribute('aria-disabled', String($('pt-file').disabled));
    }

    function refreshSource() {
        HODPoints.syncSecond();
        status();
    }

    function init() {
        $('hand-toggle').addEventListener('change', refreshSource);
        mode.addEventListener('change', () => {
            if (mode.value === 'video' && !handsEnabled) {
                // A first-time video frame should show the clip cleanly. Keep
                // the style of an existing performance when linking Windows.
                $('hand-viz-buttons').querySelector('[data-value="off"]').click();
                $('hand-toggle').click();
            }
            refreshSource();
        });
        $('pt-to-hands').onclick = () => {
            window.switchSection('hands');
            fold.open = true;
            mode.value = 'video';
            mode.dispatchEvent(new Event('change', { bubbles: true }));
            mode.focus({ preventScroll: true });
            requestAnimationFrame(() => fold.scrollIntoView({ block: 'nearest' }));
        };
        $('frame-boxes').onclick = () => {
            $('tracking-toggle').click();
            status();
        };
        $('frame-sample').onclick = () => $('pt-sample').click();
        opacity.oninput = () => put('frame-val', opacity.value + '%');
        status();
    }

    return { init, draw, status };
})();
