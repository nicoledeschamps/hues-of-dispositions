const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// hod-tracking.js is a p5 global script; load only its pure picking core.
const src = fs.readFileSync(path.join(__dirname, '..', 'hod-tracking.js'), 'utf8');
const start = src.indexOf('// ── STABLE BLOB PICKING');
const end = src.indexOf('// ── END STABLE BLOB PICKING');
assert.ok(start > 0 && end > start, 'stable picking markers present');
const ctx = {};
vm.runInNewContext(src.slice(start, end) +
    '\nthis.api = {stableHash01, groupGridCells, selectStableCandidates, easeBlobDisplay};', ctx);
const {stableHash01, groupGridCells, selectStableCandidates, easeBlobDisplay} = ctx.api;

const G = 10;
const cell = (gx, gy, rgb = [255, 0, 0]) => ({x: gx * G, y: gy * G, c: {levels: rgb}});
// A filled w×h block of grid cells starting at (gx, gy).
const block = (gx, gy, w, h) => {
    const out = [];
    for (let y = gy; y < gy + h; y++) for (let x = gx; x < gx + w; x++) out.push(cell(x, y));
    return out;
};
const key = p => Math.round(p.x) + ',' + Math.round(p.y);

test('stableHash01 is deterministic and spread over [0,1)', () => {
    assert.equal(stableHash01(3, 4), stableHash01(3, 4));
    assert.notEqual(stableHash01(3, 4), stableHash01(4, 3));
    let lo = 0;
    for (let i = 0; i < 1000; i++) { const v = stableHash01(i, 0); assert.ok(v >= 0 && v < 1); if (v < 0.5) lo++; }
    assert.ok(lo > 400 && lo < 600);
});

test('matching cells are grouped into connected shapes, largest first', () => {
    const cands = [...block(0, 0, 2, 2), ...block(10, 10, 4, 3), cell(20, 0)];
    const groups = groupGridCells(cands, G);
    assert.equal(groups.length, 3);
    assert.deepEqual(Array.from(groups, g => g.n), [12, 4, 1]);
    assert.equal(groups[0].x, 115); assert.equal(groups[0].y, 110);
    // Diagonal neighbours join the same shape.
    assert.equal(groupGridCells([cell(0, 0), cell(1, 1)], G).length, 1);
});

test('the same candidates always give the same picks, whatever their order', () => {
    const cands = [...block(0, 0, 6, 6), ...block(20, 20, 5, 5)];
    const shuffled = cands.slice().reverse();
    const a = selectStableCandidates(cands, 8, {gridSize: G}).map(key);
    const b = selectStableCandidates(shuffled, 8, {gridSize: G}).map(key);
    assert.equal(a.length, 8);
    assert.deepEqual(a.slice().sort(), b.slice().sort());
    // First picks are the shape centres, biggest shape first.
    assert.equal(a[0], '25,25'); assert.equal(a[1], '220,220');
});

test('shape centres move smoothly with the shape instead of hopping between cells', () => {
    const at = dx => selectStableCandidates(block(dx, 0, 5, 5), 1, {gridSize: G})[0];
    assert.equal(at(0).x, 20);
    assert.equal(at(1).x, 30);
});

test('boxes ride on a moving shape instead of staying put on screen', () => {
    // A big 10x10 shape slides 3 cells right: every box must slide with it.
    const prevNear = [{x: 12, y: 71}, {x: 88, y: 9}];
    const a = selectStableCandidates(block(0, 0, 10, 10), 6, {gridSize: G, prev: prevNear, maxDist: 30});
    const b = selectStableCandidates(block(3, 0, 10, 10), 6, {gridSize: G, prev: prevNear, maxDist: 30});
    assert.equal(a.length, 6); assert.equal(b.length, 6);
    for (let i = 0; i < 6; i++) { assert.equal(b[i].x - a[i].x, 30); assert.equal(b[i].y, a[i].y); }
    // Spread over the shape, not bunched in one spot.
    const xs = Array.from(a, p => p.x), ys = Array.from(a, p => p.y);
    assert.ok(Math.max(...xs) - Math.min(...xs) >= 40 && Math.max(...ys) - Math.min(...ys) >= 40);
});

test('bigger shapes get more boxes; a k-th box keeps its spot as more are added', () => {
    const cands = [...block(0, 0, 12, 12), ...block(30, 30, 4, 4)];
    const picks = Array.from(selectStableCandidates(cands, 10, {gridSize: G}));
    const inBig = picks.filter(p => p.x < 200).length;
    assert.ok(inBig >= 7, 'big shape gets most boxes: ' + inBig);
    const five = Array.from(selectStableCandidates(block(0, 0, 12, 12), 5, {gridSize: G}), key);
    const eight = Array.from(selectStableCandidates(block(0, 0, 12, 12), 8, {gridSize: G}), key);
    assert.deepEqual(eight.slice(0, 5), five);
});

test('a ring-shaped shape (spots in its hole) still gets every box it asked for', () => {
    const ring = block(0, 0, 5, 5).filter(c => !(c.x >= 10 && c.x <= 30 && c.y >= 10 && c.y <= 30));
    const picks = Array.from(selectStableCandidates(ring, 8, {gridSize: G}));
    assert.equal(picks.length, 8);
    for (const p of picks) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

test('without a grid (clustered points), existing blobs keep their nearest point', () => {
    const pts = [{x: 0, y: 0}, {x: 50, y: 0}, {x: 100, y: 0}, {x: 150, y: 0}].map(p => ({x: p.x, y: p.y, c: {levels: [1, 2, 3]}}));
    const picks = Array.from(selectStableCandidates(pts, 2, {gridSize: 0, prev: [{x: 148, y: 2}, {x: 52, y: 1}], maxDist: 30}), key);
    assert.deepEqual(picks, ['150,0', '50,0']);
});

test('face landmarks (byIndex) always pick the same landmark subset', () => {
    const lm = Array.from({length: 100}, (_, i) => ({x: i, y: i * 2, c: null, i}));
    const a = selectStableCandidates(lm, 10, {byIndex: true}).map(p => p.i);
    const moved = lm.map(p => Object.assign({}, p, {x: p.x + 5}));
    const b = selectStableCandidates(moved, 10, {byIndex: true}).map(p => p.i);
    assert.deepEqual(a, b);
    assert.equal(new Set(a).size, 10);
});

test('never returns more than asked and handles empty input', () => {
    assert.deepEqual(Array.from(selectStableCandidates([], 5, {gridSize: G})), []);
    assert.equal(selectStableCandidates(block(0, 0, 3, 3), 0, {gridSize: G}).length, 0);
    assert.equal(selectStableCandidates(block(0, 0, 3, 3), 4, {gridSize: G}).length, 4);
    // Shape centre + every cell when there is room for all of them.
    assert.equal(selectStableCandidates(block(0, 0, 3, 3), 50, {gridSize: G}).length, 10);
});

test('drawn position glides toward the tracked one; opacity fades in and out', () => {
    let e = easeBlobDisplay({x: 0, y: 0}, {x: 100, y: 0}, 0, 1, 0.5, 1 / 6, 1 / 12);
    assert.equal(e.x, 50); assert.ok(Math.abs(e.fade - 1 / 6) < 1e-9);
    e = easeBlobDisplay({x: 50, y: 0}, {x: 100, y: 0}, 1, 0, 0.5, 1 / 6, 1 / 12);
    assert.equal(e.x, 75); assert.ok(Math.abs(e.fade - 11 / 12) < 1e-9);
    let f = 0;
    for (let i = 0; i < 20; i++) f = easeBlobDisplay({x: 0, y: 0}, {x: 0, y: 0}, f, 1, 1, 1 / 6, 1 / 12).fade;
    assert.equal(f, 1);
});
