/* Person segmentation is local. Only the model/runtime are fetched from the CDN. */
function resamplePersonMask(data, maskWidth, maskHeight, separation, output) {
    const field = output || new Float32Array(128 * 128);
    const cutoff = .2 + Math.max(0, Math.min(100, separation)) * .006;
    for (let y = 0; y < 128; y++) {
        const sy = Math.min(maskHeight - 1, Math.floor((y + .5) / 128 * maskHeight));
        for (let x = 0; x < 128; x++) {
            const sx = Math.min(maskWidth - 1, Math.floor((x + .5) / 128 * maskWidth));
            const value = data[sy * maskWidth + sx];
            const t = Number.isFinite(value) ? Math.max(0, Math.min(1, (value - cutoff + .08) / .16)) : 0;
            field[y * 128 + x] = t * t * (3 - 2 * t);
        }
    }
    return field;
}

function createPersonMaskTracker(loadModel) {
    let model = null, loading = false, epoch = 0, lastRun = -Infinity;
    let status = 'idle', field = null, error = '';
    return {
        update(image, time, separation) {
            if (!model) {
                if (!loading && status !== 'error') {
                    loading = true; status = 'loading';
                    const request = ++epoch;
                    Promise.resolve().then(loadModel).then(next => {
                        if (request !== epoch) { next.close(); return; }
                        model = next; loading = false; status = 'ready';
                    }).catch(reason => {
                        if (request !== epoch) return;
                        loading = false; status = 'error'; error = String(reason?.message || reason);
                    });
                }
                return null;
            }
            if (time - lastRun < 120) return field;
            lastRun = time;
            try {
                model.segment(image, result => {
                    // SelfieSegmenter has one confidence channel: foreground/person.
                    const mask = result.confidenceMasks?.[0];
                    if (!mask) throw Error('No person confidence mask returned.');
                    field = resamplePersonMask(mask.getAsFloat32Array(), mask.width, mask.height, separation, field);
                    let visible = 0;
                    for (const value of field) if (value > .5) visible++;
                    status = visible > 30 ? 'tracking' : 'empty';
                });
            } catch (reason) {
                model.close(); model = null; field = null;
                status = 'error'; error = String(reason?.message || reason);
            }
            return field;
        },
        invalidate() {
            field = null;
            lastRun = -Infinity;
            if (model) status = 'ready';
        },
        state() { return { status, error, lastRun }; },
        dispose() {
            epoch++; model?.close(); model = null; field = null;
            loading = false; status = 'idle'; lastRun = -Infinity;
        }
    };
}

if (typeof window !== 'undefined') {
    window.HODPersonMask = createPersonMaskTracker(async () => {
        const { ImageSegmenter, FilesetResolver } = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs');
        const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
        return ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath:'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
                delegate:'CPU'
            },
            runningMode:'IMAGE', outputConfidenceMasks:true, outputCategoryMask:false
        });
    });
    let lastUsed = 0;
    window.sampleMotionPerson = image => {
        lastUsed = performance.now();
        return window.HODPersonMask.update(image,lastUsed,50);
    };
    window.updateParticlePersonMask = (image, now, separation) => {
        lastUsed = now;
        const mask = window.HODPersonMask.update(image, now, separation);
        const state = window.HODPersonMask.state();
        const messages = {
            loading:'Loading person detection… Contrast preview shown while loading.',
            ready:'Person detection ready.',
            tracking:'Person silhouette detected. Background separation adjusts the edge.',
            empty:'No person detected. Face the camera and keep your upper body in view, or choose Contrast for objects.',
            error:'Person detection unavailable. Using contrast separation; reload to retry.'
        };
        const message = messages[state.status] || 'Starting person detection…';
        for (const target of [document.querySelector('#fx-params-particlesphere'), document.querySelector('.patch-inspector:has(#patch-parameters)')]) {
            if (!target || (target.classList.contains('patch-inspector') && !target.querySelector('#patch-parameters select option[value="subject"]'))) continue;
            let label = target.querySelector('.particle-person-status');
            if (!label) {
                label = document.createElement('p'); label.className = 'particle-person-status'; label.setAttribute('role', 'status');
                if (target.classList.contains('patch-inspector')) target.querySelector('h3').after(label);
                else target.prepend(label);
            }
            if (label.textContent !== message) label.textContent = message;
        }
        return mask;
    };
    // Stop retaining the WASM task once the filter is unused. Late loads are closed too.
    setInterval(() => {
        if (lastUsed && performance.now() - lastUsed > 5000) {
            window.HODPersonMask.dispose(); lastUsed = 0;
            document.querySelectorAll('.particle-person-status').forEach(el => el.remove());
        }
    }, 2000);
    window.addEventListener('pagehide', () => window.HODPersonMask.dispose());
}
if (typeof module !== 'undefined') module.exports = { resamplePersonMask, createPersonMaskTracker };
