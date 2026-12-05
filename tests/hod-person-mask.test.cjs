const {test} = require('node:test');
const assert = require('node:assert/strict');
const {resamplePersonMask, createPersonMaskTracker} = require('../hod-person-mask.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
test('person confidence defines the silhouette independently of image brightness', () => {
    const field = resamplePersonMask(new Float32Array([0, 1, 1, 0]), 2, 2, 25);
    assert.equal(field[0], 0); assert.equal(field[127], 1);
    assert.equal(field[127 * 128], 1); assert.equal(field[field.length - 1], 0);
    assert.equal(resamplePersonMask(new Float32Array([NaN]), 1, 1, 25)[0], 0);
});
test('edge threshold removes uncertainty while keeping confident foreground; buffer is reused', () => {
    const output = new Float32Array(128 * 128);
    assert.equal(resamplePersonMask(new Float32Array([.5, 1]), 2, 1, 90, output), output);
    assert.equal(output[0], 0); assert.equal(output[127], 1);
    assert.equal(resamplePersonMask(new Float32Array([.5]), 1, 1, 0)[0], 1);
});
test('lazy detector throttles inference, copies transient masks, and distinguishes an empty scene', async () => {
    let calls = 0, closed = 0, pixels = new Float32Array([1]);
    const tracker = createPersonMaskTracker(async () => ({
        segment(image, callback) { calls++; callback({confidenceMasks:[{width:1,height:1,getAsFloat32Array:()=>pixels}]}); },
        close() { closed++; }
    }));
    assert.equal(tracker.update({}, 0, 25), null);
    assert.equal(tracker.state().status, 'loading'); await flush();
    const result = tracker.update({}, 1, 25); assert.equal(result[0], 1);
    pixels[0] = 0; assert.equal(result[0], 1);
    tracker.update({}, 60, 25); assert.equal(calls, 1);
    tracker.update({}, 130, 25); assert.equal(tracker.state().status, 'empty');
    tracker.dispose(); assert.equal(closed, 1); assert.equal(tracker.state().status, 'idle');
});
test('disposing during model load closes late result; failure is explicit without repeated loading', async () => {
    let resolveModel, closed = 0;
    const tracker = createPersonMaskTracker(() => new Promise(resolve => { resolveModel = resolve; }));
    tracker.update({}, 0, 25); await flush(); tracker.dispose();
    resolveModel({close() { closed++; }}); await flush(); assert.equal(closed, 1);
    let attempts = 0;
    const failing = createPersonMaskTracker(async () => { attempts++; throw Error('offline'); });
    failing.update({}, 0, 25); await flush();
    assert.equal(failing.state().status, 'error'); assert.equal(failing.state().error, 'offline');
    failing.update({}, 1000, 25); await flush(); assert.equal(attempts, 1);
});
