const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../hod-piece.js');
test('piece length fits orbit (80 MB) for the video size, between 1 and 15 seconds', () => {
    const s = P.pieceSeconds(1080, 1440, 60);
    assert.ok(s >= 1 && s <= 15);
    assert.ok(P.estimateBytes(1080, 1440, s) <= 80 * 1024 * 1024 * 0.9);
    assert.equal(P.pieceSeconds(3840, 2160, 60), 2);            // 4K: only 2 seconds fit
    assert.ok(P.estimateBytes(3840, 2160, 2) <= 80 * 1024 * 1024 * 0.9);
    assert.equal(P.pieceSeconds(640, 360, 60), 13);             // small video: recorder never goes below 20 Mbps
    assert.equal(P.pieceSeconds(640, 360, 6.5), 6.5);           // never longer than the clip
});
test('piece start stays inside the clip', () => {
    assert.equal(P.clampStart(-2, 5, 20), 0);
    assert.equal(P.clampStart(18, 5, 20), 15);
    assert.equal(P.clampStart(4, 5, 20), 4);
    assert.equal(P.clampStart(3, 10, 6), 0);
});
