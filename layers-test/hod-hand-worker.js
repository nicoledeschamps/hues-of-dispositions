// Use the same versioned file as a window client and a classic worker.
// Classic workers support the WASM loader's importScripts on older browsers.
(function (root) {
    'use strict';
    const moduleURL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';

    if (typeof document === 'undefined') {
        let detector = null;
        root.onmessage = async ({ data }) => {
            try {
                if (data.type === 'init') {
                    const tools = await import(moduleURL);
                    detector = await tools[data.task].createFromOptions(data.vision, {
                        ...data.options, baseOptions: { modelAssetPath: data.model, delegate: 'CPU' }
                    });
                    root.postMessage({ type: 'ready' });
                } else if (data.type === 'frame') {
                    const result = detector.detectForVideo(data.bitmap, data.time);
                    root.postMessage({ type: 'result', result });
                }
            } catch (error) {
                root.postMessage({ type: 'error', message: error.message || 'Hand detection failed' });
            } finally {
                data.bitmap?.close();
            }
        };
        return;
    }

    const url = document.currentScript.src || root.HODHandWorkerURL;
    root.HODHandWorker = {
        async create(vision, model, options, task = 'HandLandmarker') {
            if (!url || !root.Worker || !root.OffscreenCanvas || !root.createImageBitmap) return null;
            const worker = new Worker(url, { name: 'Hues ' + task });
            let pending = null, closed = false;
            function finish(error, result) {
                const task = pending;
                if (!task) return;
                pending = null;
                clearTimeout(task.timer);
                if (error) task.reject(error);
                else task.resolve(result);
            }
            function close() {
                if (closed) return;
                closed = true;
                worker.terminate();
                finish(new Error('Hand worker closed'));
            }
            worker.onerror = event => {
                event.preventDefault();
                finish(new Error(event.message || 'Hand worker failed'));
            };
            worker.onmessageerror = () => finish(new Error('Could not read hand results'));
            worker.onmessage = ({ data }) => {
                if (data.type === 'error') finish(new Error(data.message));
                else finish(null, data.result);
            };
            function submit(data, transfer, timeout) {
                if (closed || pending) throw new Error('Hand worker unavailable');
                return new Promise((resolve, reject) => {
                    const timer = setTimeout(() => finish(new Error('Hand worker timeout')), timeout);
                    pending = { resolve, reject, timer };
                    try { worker.postMessage(data, transfer); }
                    catch (error) { finish(error); }
                });
            }
            try {
                await submit({ type: 'init', vision, model, options, task }, [], 20000);
            } catch (err) {
                close();
                throw err;
            }
            let copying = false;
            return {
                kind: 'worker',
                get busy() { return copying || !!pending; },
                async detectForVideo(canvas, time) {
                    // No frame queue. The next free slot samples the newest video.
                    copying = true;
                    let bitmap;
                    try {
                        bitmap = await createImageBitmap(canvas);
                        return await submit({ type: 'frame', bitmap, time }, [bitmap], 2000);
                    } catch (err) {
                        bitmap?.close();
                        throw err;
                    } finally { copying = false; }
                },
                close
            };
        }
    };
})(globalThis);
