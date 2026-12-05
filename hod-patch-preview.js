/* Display-only framing: never resizes or changes the composition being recorded. */
function patchPreviewGeometry(source, targetWidth, targetHeight, fill) {
    const scale = (fill ? Math.max : Math.min)(targetWidth / source.w, targetHeight / source.h);
    const w = source.w * scale, h = source.h * scale;
    return { x:(targetWidth - w) / 2, y:(targetHeight - h) / 2, w, h, scale };
}

if (typeof document !== 'undefined') (() => {
    const stage = document.createElement('section');
    stage.id = 'patch-preview-stage'; stage.setAttribute('aria-label', 'Composition preview');
    stage.innerHTML = '<canvas id="patch-preview-canvas" aria-label="Live composition preview. Move the pointer to interact with particles."></canvas><div class="patch-preview-controls"><span>COMPOSITION</span><button type="button" id="patch-preview-fit" aria-pressed="true">Fit</button><button type="button" id="patch-preview-fill" aria-pressed="false">Fill</button><button type="button" id="patch-preview-focus" aria-pressed="false">Focus preview</button></div><p class="patch-preview-empty">Open Source to load a video or camera.</p>';
    document.body.append(stage);
    const canvas = stage.querySelector('canvas'), ctx = canvas.getContext('2d');
    const fitButton = stage.querySelector('#patch-preview-fit'), fillButton = stage.querySelector('#patch-preview-fill'), focusButton = stage.querySelector('#patch-preview-focus');
    let fill = false, mapping = null;
    const selectFit = value => {
        fill = value;
        fitButton.setAttribute('aria-pressed', String(!fill)); fillButton.setAttribute('aria-pressed', String(fill));
    };
    fitButton.onclick = () => selectFit(false);
    fillButton.onclick = () => selectFit(true);
    const focus = value => {
        document.body.classList.toggle('patch-preview-focused', value);
        focusButton.setAttribute('aria-pressed', String(value));
        focusButton.textContent = value ? 'Back to Patch' : 'Focus preview';
        if (!value) focusButton.focus();
    };
    focusButton.onclick = () => focus(!document.body.classList.contains('patch-preview-focused'));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && document.body.classList.contains('patch-preview-focused')) { e.preventDefault(); focus(false); }
    });
    new MutationObserver(() => {
        if (!document.body.classList.contains('patch-open') && document.body.classList.contains('patch-preview-focused')) focus(false);
    }).observe(document.body, {attributes:true, attributeFilter:['class']});
    const renderPreview = () => {
        requestAnimationFrame(renderPreview);
        if (!document.body.classList.contains('patch-open') || document.body.classList.contains('patch-graph-expanded')) return;
        const rect = canvas.getBoundingClientRect(), ratio = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.round(rect.width * ratio), h = Math.round(rect.height * ratio);
        if (!w || !h) return;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        ctx.fillStyle = '#080809'; ctx.fillRect(0, 0, w, h);
        const ready = typeof videoLoaded !== 'undefined' && videoLoaded && typeof p5Canvas !== 'undefined' && p5Canvas && videoW > 0 && videoH > 0;
        stage.querySelector('.patch-preview-empty').hidden = !!ready;
        if (!ready) { mapping = null; return; }
        // Crop only the video rectangle already present in the composition. Clamp zoomed views
        // to recorded pixels so off-canvas areas cannot introduce transparent padding.
        const sx = p5Canvas.width / width, sy = p5Canvas.height / height;
        const left = Math.max(0, videoX), top = Math.max(0, videoY);
        const source = { x:left, y:top, w:Math.min(width, videoX + videoW) - left, h:Math.min(height, videoY + videoH) - top };
        if (source.w <= 0 || source.h <= 0) { mapping = null; return; }
        const dest = patchPreviewGeometry(source, w, h, fill);
        ctx.drawImage(p5Canvas, source.x * sx, source.y * sy, source.w * sx, source.h * sy, dest.x, dest.y, dest.w, dest.h);
        mapping = { source, dest, ratio };
    };
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointerleave', 'pointercancel']) {
        canvas.addEventListener(type, event => {
            if (!mapping) return;
            const rect = canvas.getBoundingClientRect(), original = p5Canvas.getBoundingClientRect();
            const { source, dest, ratio } = mapping;
            const x = ((event.clientX - rect.left) * ratio - dest.x) / dest.scale;
            const y = ((event.clientY - rect.top) * ratio - dest.y) / dest.scale;
            const outside = x < 0 || y < 0 || x > source.w || y > source.h;
            p5Canvas.dispatchEvent(new PointerEvent(outside ? 'pointerleave' : type, {
                clientX:original.left + (source.x + x) / width * original.width,
                clientY:original.top + (source.y + y) / height * original.height,
                pointerId:event.pointerId, pointerType:event.pointerType, buttons:event.buttons, button:event.button
            }));
        }, {passive:true});
    }
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) canvas.addEventListener(type, event => event.stopPropagation());
    renderPreview();
})();
if (typeof module !== 'undefined') module.exports = { patchPreviewGeometry };
