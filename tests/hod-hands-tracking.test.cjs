const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// hod-hands.js is a browser global script; load only its pure tracking core.
const src = fs.readFileSync(path.join(__dirname, '..', 'hod-hands.js'), 'utf8');
const start = src.indexOf('// ── HAND TRACKING CORE');
const end = src.indexOf('// ── END HAND TRACKING CORE');
assert.ok(start > 0 && end > start, 'hand tracking core markers present');
const ctx = {};
vm.runInNewContext(src.slice(start, end) +
    '\nthis.api = {HAND_TRACK_CFG, matchHandsToTracks, stepHandTracks, stepGestureHold, handDetectInterval};', ctx);
const {HAND_TRACK_CFG, stepHandTracks, stepGestureHold, handDetectInterval, matchHandsToTracks} = ctx.api;

const det = (x, y, handedness = 'Unknown', handedScore = 0) => ({palm: {x, y}, handedness, handedScore});

test('two hands keep their slots when detections arrive in swapped order', () => {
    let s = stepHandTracks([], [det(0.2, 0.5, 'Left', 0.95), det(0.8, 0.5, 'Right', 0.95)], 0, 1, 2);
    const leftId = s.tracks.find(t => t.palm.x < 0.5).id;
    // MediaPipe returns them in the other order and both moved a little.
    s = stepHandTracks(s.tracks, [det(0.78, 0.52, 'Right', 0.95), det(0.23, 0.49, 'Left', 0.95)], 50, s.nextId, 2);
    assert.equal(s.tracks.length, 2);
    assert.equal(s.matched[1].id, leftId);
    assert.equal(s.matched[1].slot, 0);
    assert.equal(s.matched[0].slot, 1);
});

test('confident handedness breaks ties when hands cross close together', () => {
    const tracks = [
        {id: 1, slot: 0, palm: {x: 0.48, y: 0.5}, handedness: 'Left', handedScore: 0.95, lastSeen: 0},
        {id: 2, slot: 1, palm: {x: 0.52, y: 0.5}, handedness: 'Right', handedScore: 0.95, lastSeen: 0}
    ];
    // Positions alone would swap them; labels say otherwise.
    const a = matchHandsToTracks(tracks, [det(0.47, 0.5, 'Right', 0.9), det(0.53, 0.5, 'Left', 0.9)], HAND_TRACK_CFG);
    assert.deepEqual(Array.from(a), [1, 0]);
    // Low-confidence labels are ignored → nearest position wins.
    const b = matchHandsToTracks(tracks, [det(0.47, 0.5, 'Right', 0.3), det(0.53, 0.5, 'Left', 0.3)], HAND_TRACK_CFG);
    assert.deepEqual(Array.from(b), [0, 1]);
});

test('one missed search does not make a hand vanish; it disappears after the grace period', () => {
    let s = stepHandTracks([], [det(0.5, 0.5)], 0, 1, 2);
    const id = s.tracks[0].id;
    s = stepHandTracks(s.tracks, [], 60, s.nextId, 2);
    assert.equal(s.tracks.length, 1);
    assert.equal(s.tracks[0].stale, true);
    s = stepHandTracks(s.tracks, [det(0.52, 0.5)], 120, s.nextId, 2);
    assert.equal(s.tracks[0].id, id, 'same hand picked back up');
    assert.equal(s.tracks[0].stale, false);
    s = stepHandTracks(s.tracks, [], 200, s.nextId, 2);
    assert.equal(s.tracks.length, 1);
    s = stepHandTracks(s.tracks, [], 120 + HAND_TRACK_CFG.graceMs + 1, s.nextId, 2);
    assert.equal(s.tracks.length, 0);
});

test('a far-away detection is a new hand in a free slot, capped at maxHands', () => {
    let s = stepHandTracks([], [det(0.1, 0.1)], 0, 1, 2);
    s = stepHandTracks(s.tracks, [det(0.9, 0.9)], 50, s.nextId, 2);
    assert.equal(s.tracks.length, 2, 'old hand held in grace + new hand');
    assert.deepEqual(Array.from(s.tracks, t => t.slot), [0, 1]);
    assert.notEqual(s.tracks[0].id, s.tracks[1].id);
    s = stepHandTracks(s.tracks, [det(0.1, 0.1), det(0.9, 0.9), det(0.5, 0.5)], 60, s.nextId, 2);
    assert.equal(s.tracks.length, 2);
});

test('a gesture needs the pose held ~0.2 s and fires once per hold', () => {
    const hold = HAND_TRACK_CFG.holdMs;
    let st = null, fires = 0;
    const feed = (pose, t) => { const r = stepGestureHold(st, pose, t, hold); st = r.state; if (r.fire) fires++; return r; };
    feed('fist', 0);
    assert.equal(fires, 0, 'single frame never fires');
    feed('fist', hold - 10);
    assert.equal(fires, 0);
    const r = feed('fist', hold + 5);
    assert.equal(fires, 1); assert.equal(r.gesture, 'fist');
    for (let t = hold + 50; t < 2000; t += 50) feed('fist', t);
    assert.equal(fires, 1, 'holding does not repeat');
    feed('unknown', 2000); feed('fist', 2040); feed('fist', 2400);
    assert.equal(fires, 1, 'a one-frame flicker does not re-fire');
    feed('peace', 2500); feed('peace', 2500 + hold);
    assert.equal(fires, 2, 'a new held pose fires');
});

test('a one-frame pose blip never fires', () => {
    let st = null, fires = 0;
    for (const [pose, t] of [['unknown', 0], ['fist', 50], ['unknown', 100], ['unknown', 400]]) {
        const r = stepGestureHold(st, pose, t, HAND_TRACK_CFG.holdMs); st = r.state; if (r.fire) fires++;
    }
    assert.equal(fires, 0);
});

test('searches less often with no hand in view', () => {
    assert.ok(handDetectInterval(0) > 1);
    assert.ok(handDetectInterval(0) >= handDetectInterval(1));
});
