const {test} = require('node:test');
const assert = require('node:assert/strict');
const {patchPreviewGeometry} = require('../hod-patch-preview.js');
test('Fit preserves a portrait frame without shrinking empty composition margins', () => {
    const source = {x:400,y:0,w:480,h:720};
    const box = patchPreviewGeometry(source, 1280, 300, false);
    assert.equal(box.h, 300); assert.equal(box.w, 200); assert.equal(box.x, 540); assert.equal(box.y, 0);
    assert.deepEqual(source, {x:400,y:0,w:480,h:720});
});
test('Fill crops symmetrically without stretching and display coordinates map back to source', () => {
    const box = patchPreviewGeometry({w:640,h:480}, 800, 300, true);
    assert.equal(box.w,800); assert.equal(box.h,600); assert.equal(box.y,-150);
    assert.equal((150 - box.y) / box.scale, 240);
    assert.equal((400 - box.x) / box.scale, 320);
});
