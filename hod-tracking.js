// ══════════════════════════════════════════
// SECTION: TRACKING (blob-tracking.js)
// Point tracking, line drawing, point info display
// ══════════════════════════════════════════

// ── PERFORMANCE (Tier 4) ─────────────────
// The freeze cache below is the only cache. A second, unkeyed candidate
// list used to survive a seek or a change of colour on a paused frame.
let _trackingSource = null, _trackingMode = 0, _trackingTime = -1;
let _trackingSeek = 0;
function noteTrackingSeek() { _trackingSeek++; }
let _seenSeek = 0;
const FACE_MIN_DETECT_MS = 250; // at most 4 face reads a second: each costs ~45 ms on the main thread (Nicole, 2026-12-17)
const FACE_DETECT_MAX_SIDE = 640; // longest side of the face detection copy; the face model shrinks its input far below this
let _faceLastDetectMs = -Infinity;

// Pause freeze: while the video is paused, blobs stay exactly as last derived —
// no per-frame re-shuffle/re-match churn (which made blobs pulse while paused).
// Changing any tracking param re-derives once, then re-freezes.
let _pauseFreezeSig = null;
let _pauseFreezePoints = null;

const componentModes = { 1: 'hue', 2: 'hue', 3: 'motion', 5: 'hue', 6: 'light', 7: 'dark',
    8: 'edges', 9: 'vivid', 10: 'warm', 11: 'cool', 13: 'hue', 21: 'contrast' };
const components = new HODShapes.Tracker();
let onePerShape = false;
let shapeMinimum = .0006;
let joinShapeGaps = false;
let shapeActive = false;

function bindShapeControls() {
    const toggle = document.getElementById('shape-enabled');
    const area = document.getElementById('shape-min');
    document.getElementById('shape-bridge').addEventListener('change', event => {
        joinShapeGaps = event.target.checked;
        _lastMotionFrameId = null;
    });
    toggle.addEventListener('change', () => {
        onePerShape = toggle.checked;
        document.getElementById('shape-options').hidden = !onePerShape;
        _pauseFreezeSig = _lastMotionFrameId = null;
        updateShapeMode();
    });
    area.addEventListener('input', () => {
        shapeMinimum = Number(area.value) / 10000;
        document.getElementById('shape-area').textContent = (shapeMinimum * 100).toFixed(2) + '%';
        _lastMotionFrameId = null;
    });
}

function updateShapeMode() {
    const active = onePerShape && !!componentModes[currentMode];
    if (active !== shapeActive) {
        shapeActive = active;
        document.body.classList.toggle('shape-active', shapeActive);
        _pauseFreezeSig = _lastMotionFrameId = null;
        _persistentBlobs = []; trackedPoints = [];
        components.clear();
    }
    if (onePerShape && !active) {
        const status = document.getElementById('shape-status');
        if (status.textContent !== 'Use Color, Motion, Bright or Dark for shape boxes.') {
            status.textContent = 'Use Color, Motion, Bright or Dark for shape boxes.';
        }
    }
}

// Keep the existing picture styles, line styles, trails and region shaders.
// Position the box on the measured bounds and keep the centroid separately.
function trackComponents() {
    const w = videoEl.width, h = videoEl.height, v = videoEl.elt;
    if (!w || !h || !v || v.seeking) return;
    const hue = currentMode === 1 ? 210 : currentMode === 2 ? 0 :
        currentMode === 13 ? (customHue + 180) % 360 : customHue;
    const roi = _roiEnabled && _roiRect ? [_roiRect.x1 / w, _roiRect.y1 / h, _roiRect.x2 / w, _roiRect.y2 / h] : null;
    const shapes = components.video(v, { mode: componentModes[currentMode], hue,
        sensitivity: paramValues[1], limit: Math.floor(paramValues[0]), minArea: shapeMinimum,
        smoothing: _blobSmoothing, roi, outlines: false, bridge: joinShapeGaps
    }, usingWebcam ? performance.now() : Math.round(v.currentTime * 1000));
    const old = new Map(_persistentBlobs.map(b => [b.id, b]));
    const sx = w / components.w, sy = h / components.h;
    _persistentBlobs = shapes.map(s => {
        const c = videoToScreenCoords((s.left + s.right) * .5 * sx, (s.top + s.bottom) * .5 * sy);
        const ink = color(...s.rgb);
        const b = old.get(s.id) || new PersistentBlob(c.x, c.y, ink, 0, s.id);
        b.prevPos.set(b._tx ?? c.x, b._ty ?? c.y);
        b._tx = c.x; b._ty = c.y;
        b.cor = ink; b.brightness = _fastBrightness(ink);
        b._fade = b._fadeTarget = 1;
        b.velocity.set(c.x - b.prevPos.x, c.y - b.prevPos.y);
        b.age = s.age; b.state = 'active'; b.matchedThisFrame = true;
        b.width = (s.right - s.left) * videoW / components.w;
        b.height = (s.bottom - s.top) * videoH / components.h;
        b.centroid = videoToScreenCoords(s.cx * sx, s.cy * sy);
        b.area = s.area;
        if (!videoPlaying) b.posicao.set(c.x, c.y);
        if (_persistenceEnabled) {
            b.trail.push({ x: c.x, y: c.y });
            if (b.trail.length > _trailLength) b.trail.shift();
        }
        return b;
    });
    trackedPoints = _persistentBlobs.filter(b => b.age >= _minBlobAge);
    const n = trackedPoints.length;
    const status = document.getElementById('shape-status');
    const text = n + (n === 1 ? ' shape' : ' shapes') + ' in view. Quantity sets the limit, up to 32.';
    if (status.textContent !== text) status.textContent = text;
}

function _pausedTrackingSig() {
    let roi = (_roiEnabled && _roiRect) ? _roiRect.x1 + ',' + _roiRect.y1 + ',' + _roiRect.x2 + ',' + _roiRect.y2 : '';
    return [globalThis.HODPoints?.revision, currentMode === 22 ? _handSample : 0, _trackingSeek, shapeActive, shapeMinimum, joinShapeGaps, videoEl?.elt?.currentTime, videoX, videoY, videoW, videoH,
            window.mpFaceLandmarkerReady, maskReady, maskClickNorm?.x, maskClickNorm?.y,
            _bgRefFrame ? 1 : 0, currentMode, customHue, paramValues[0], paramValues[1], paramValues[4], paramValues[6],
            _clusterEnabled, _clusterEps, _clusterMinPts, _dedupRadius, _persistenceEnabled,
            _blobSmoothing, _maxMoveDistance, _minBlobAge, _persistDuration, _reviveEnabled, roi].join('|');
}

// 4A: Adaptive grid resolution — coarser scan when fewer blobs needed
function adaptiveGridSize(w) {
    let baseGrid = w > 1280 ? 36 : 22;
    if (typeof _adaptiveQuality !== 'undefined' && _adaptiveQuality > 0) {
        baseGrid += _adaptiveQuality * 8;
    }
    if (currentMode === 12) baseGrid += 6; // Flicker stays useful on a coarser scan.
    let q = paramValues[0];
    if (q <= 10) return baseGrid * 2;       // few blobs → coarse scan
    if (q >= 80) return max(12, baseGrid - 5); // many blobs → fine scan
    return baseGrid;
}

// 4C: Spatial hash for fast neighbor lookup when >50 blobs
function buildSpatialHash(blobs, cellSize, px, py) {
    let grid = {};
    for (let i = 0; i < blobs.length; i++) {
        let b = blobs[i];
        if (b.state === 'expired') continue;
        let cx = Math.floor((px?.[i] ?? b._tx ?? b.posicao.x) / cellSize);
        let cy = Math.floor((py?.[i] ?? b._ty ?? b.posicao.y) / cellSize);
        let key = cx + ',' + cy;
        if (!grid[key]) grid[key] = [];
        grid[key].push(i);
    }
    return grid;
}

function spatialHashNeighbors(grid, x, y, cellSize) {
    let cx = Math.floor(x / cellSize);
    let cy = Math.floor(y / cellSize);
    let result = [];
    for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
            let key = (cx + dx) + ',' + (cy + dy);
            if (grid[key]) {
                for (let idx of grid[key]) result.push(idx);
            }
        }
    }
    return result;
}

// Fisher-Yates shuffle — O(n), unbiased (replaces sort(() => Math.random() - 0.5))
function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        let j = Math.floor(Math.random() * (i + 1));
        let tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
}

// ── STABLE BLOB PICKING (pure; unit-tested in tests/hod-tracking-stable.test.cjs) ──
// Blobs used to be re-picked at random from all matching pixels on every tracking
// tick, so boxes jumped around. Instead: matching grid cells are grouped into
// connected shapes (largest first); each shape gets a box at its centre, and the
// remaining slots are shared out between shapes by size and placed at fixed spots
// *within* each shape (e.g. a third of the way across it). When the shape moves,
// those spots move with it, so boxes ride along instead of staying put on screen
// while the shape slides underneath them. Same input → same picks.

// Deterministic pseudo-random in [0,1) for an integer pair (replaces Math.random picks).
function stableHash01(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

function _candRGB(c) {
    if (c && c.levels) return c.levels;
    if (Array.isArray(c)) return c;
    return [0, 0, 0];
}

// Group candidates that sit on a regular grid into 8-connected shapes.
// Returns [{x, y, n, rgb:[r,g,b], idx:[candidate indices]}], largest shape first.
function groupGridCells(cands, gridSize) {
    const n = cands.length;
    if (!n || !(gridSize > 0)) return [];
    const key = (gx, gy) => gx * 65536 + gy;
    const at = new Map();
    for (let i = 0; i < n; i++) at.set(key(Math.round(cands[i].x / gridSize), Math.round(cands[i].y / gridSize)), i);
    const seen = new Uint8Array(n);
    const groups = [];
    for (let i = 0; i < n; i++) {
        if (seen[i]) continue;
        seen[i] = 1;
        const stack = [i], idx = [];
        let sx = 0, sy = 0, sxx = 0, syy = 0, sr = 0, sg = 0, sb = 0;
        while (stack.length) {
            const j = stack.pop();
            idx.push(j);
            const cj = cands[j], rgb = _candRGB(cj.c);
            sx += cj.x; sy += cj.y; sxx += cj.x * cj.x; syy += cj.y * cj.y; sr += rgb[0]; sg += rgb[1]; sb += rgb[2];
            const gx = Math.round(cj.x / gridSize), gy = Math.round(cj.y / gridSize);
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                if (!dx && !dy) continue;
                const k = at.get(key(gx + dx, gy + dy));
                if (k !== undefined && !seen[k]) { seen[k] = 1; stack.push(k); }
            }
        }
        const m = idx.length;
        const mx = sx / m, my = sy / m;
        groups.push({ x: mx, y: my, n: m, rgb: [sr / m, sg / m, sb / m], idx,
            sdx: Math.sqrt(Math.max(0, sxx / m - mx * mx)), sdy: Math.sqrt(Math.max(0, syy / m - my * my)) });
    }
    groups.sort((a, b) => b.n - a.n || a.y - b.y || a.x - b.x);
    return groups;
}

// Van der Corput / Halton sequence: well-spread fractions in [0,1) — index 1 → 1/2, 2 → 1/4, 3 → 3/4 …
function _halton(i, base) {
    let f = 1, r = 0;
    while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
    return r;
}

function _cellBefore(a, b) { return !b || a.y < b.y || (a.y === b.y && a.x < b.x); }

// Choose up to numPoints positions from cands ([{x,y,c}]) in a repeatable way.
// opts: { gridSize (0 = not on a grid), prev: [{x,y}] existing blob positions in the
//         same coordinates, visible ones first, {lost:true} = hidden), maxDist (continuity
//         search radius), byIndex (candidate
//         index is its identity, e.g. face landmarks), makeColor(rgb) for shape colour }
// Returns [{x, y, c}] (shapes first, then followers, then fill).
function selectStableCandidates(cands, numPoints, opts) {
    opts = opts || {};
    const n = cands.length;
    if (numPoints <= 0 || n === 0) return [];
    if (opts.byIndex) {
        // Identity = index: always the same subset, in a fixed scattered order.
        if (numPoints >= n) return cands.slice();
        const order = [];
        for (let i = 0; i < n; i++) order.push(i);
        order.sort((a, b) => stableHash01(a, 7919) - stableHash01(b, 7919));
        return order.slice(0, numPoints).sort((a, b) => a - b).map(i => cands[i]);
    }
    const grid = opts.gridSize > 0 ? opts.gridSize : 0;
    const picks = [];
    const used = new Uint8Array(n);
    const minSep = grid ? grid * 0.9 : 0;
    const minSep2 = minSep * minSep;
    // Spacing check through a grid of buckets (cell = minSep), so it only looks at nearby picks:
    // checking every pick against every candidate made quantity 100 cost ~5x more per tick.
    const buckets = new Map();
    let bucketed = 0;
    const bkey = (cx, cy) => cx * 73856093 ^ cy * 19349663;
    const tooClose = (x, y) => {
        if (!minSep) return false;
        for (; bucketed < picks.length; bucketed++) {
            const pk = picks[bucketed], key = bkey(Math.floor(pk.x / minSep), Math.floor(pk.y / minSep));
            const list = buckets.get(key); if (list) list.push(pk); else buckets.set(key, [pk]);
        }
        const cx = Math.floor(x / minSep), cy = Math.floor(y / minSep);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
            const list = buckets.get(bkey(gx, gy)); if (!list) continue;
            for (let k = 0; k < list.length; k++) {
                const dx = list[k].x - x, dy = list[k].y - y;
                if (dx * dx + dy * dy < minSep2) return true;
            }
        }
        return false;
    };

    // 1. Real shapes: one point per connected group, biggest first. A shape that
    //    already has a blob on it counts double, so similar-sized shapes don't
    //    trade places (and boxes) from one tick to the next.
    const prev = opts.prev || [];
    const maxD = opts.maxDist > 0 ? opts.maxDist : 0;
    if (grid) {
        let groups = groupGridCells(cands, grid);
        if (prev.length && maxD && groups.length > numPoints) {
            const maxD2 = maxD * maxD;
            const score = new Map();
            for (const gr of groups) {
                let held = false;
                for (let p = 0; p < prev.length && !held; p++) {
                    if (prev[p].lost) continue;
                    const dx = prev[p].x - gr.x, dy = prev[p].y - gr.y;
                    held = dx * dx + dy * dy <= maxD2;
                }
                score.set(gr, held ? gr.n * 4 + 2 : gr.n);
            }
            groups = groups.slice().sort((a, b) => score.get(b) - score.get(a) || b.n - a.n || a.y - b.y || a.x - b.x);
        }
        const chosen = [];
        for (let g = 0; g < groups.length && picks.length < numPoints; g++) {
            const gr = groups[g];
            if (gr.n === 1) { used[gr.idx[0]] = 1; picks.push(cands[gr.idx[0]]); continue; }
            const c = opts.makeColor ? opts.makeColor(gr.rgb) : cands[gr.idx[0]].c;
            picks.push({ x: gr.x, y: gr.y, c });
            chosen.push(gr);
        }
        if (picks.length >= numPoints) return picks;
        // 2. Riders: share the remaining slots between the chosen shapes by size. A shape's
        //    k-th extra box sits at a fixed spot relative to the shape's centre and
        //    spread, so it moves smoothly with the shape (not in whole grid steps); it
        //    takes the colour of the nearest matching cell, and snaps to that cell if
        //    the spot itself is off the shape.
        //    Shares are proportional to cells per shape (largest remainder), capped at the cells it has.
        const extra = chosen.map(() => 0);
        let left = numPoints - picks.length;
        while (left > 0) {
            let capSum = 0;
            for (let g = 0; g < chosen.length; g++) capSum += chosen[g].n - 1 - extra[g];
            if (capSum <= 0) break;
            const share = chosen.map((gr, g) => left * (gr.n - 1 - extra[g]) / capSum);
            let given = 0;
            for (let g = 0; g < chosen.length; g++) { const f = Math.floor(share[g]); extra[g] += f; given += f; }
            const order = chosen.map((_, g) => g).filter(g => extra[g] < chosen[g].n - 1)
                .sort((a, b) => (share[b] % 1) - (share[a] % 1) || a - b);
            for (let q = 0; q < order.length && given < left; q++) { extra[order[q]]++; given++; }
            left -= given;
            if (!given) break;
        }
        // Cell lookup so each box only searches the cells around its spot.
        const cellAt = new Map(), groupOf = new Int32Array(n).fill(-1);
        for (let i = 0; i < n; i++) cellAt.set(Math.round(cands[i].x / grid) * 65536 + Math.round(cands[i].y / grid), i);
        for (let g = 0; g < chosen.length; g++) for (const i of chosen[g].idx) groupOf[i] = g;
        const RIDE_REACH = 3; // cells searched around each spot
        for (let g = 0; g < chosen.length; g++) {
            const gr = chosen[g];
            if (extra[g] * 2 > gr.n - 1) {
                // Boxes cover most of this shape: use its cells in a fixed order (the shape is
                // filled, so boxes go wherever it goes), skipping the per-spot search.
                const cells = gr.idx.filter(i => !used[i])
                    .sort((a, b) => stableHash01(cands[a].x, cands[a].y) - stableHash01(cands[b].x, cands[b].y));
                for (let q = 0; q < cells.length && q < extra[g]; q++) { used[cells[q]] = 1; picks.push(cands[cells[q]]); }
                continue;
            }
            for (let k = 1; k <= extra[g]; k++) {
                // 1.6 standard deviations ≈ 90% of the way to the edge of an even shape.
                const tx = gr.x + (_halton(k, 2) - 0.5) * 2 * 1.6 * gr.sdx;
                const ty = gr.y + (_halton(k, 3) - 0.5) * 2 * 1.6 * gr.sdy;
                const cx = Math.round(tx / grid), cy = Math.round(ty / grid);
                let best = -1, bestD2 = Infinity, bestFar = -1, bestFarD2 = Infinity;
                const look = (gx, gy) => {
                    const i = cellAt.get(gx * 65536 + gy);
                    if (i === undefined || used[i] || groupOf[i] !== g) return;
                    const ex = cands[i].x - tx, ey = cands[i].y - ty, d2 = ex * ex + ey * ey;
                    // Ties break by position (not input order), so the same cells give the same picks.
                    if (d2 < bestD2 || (d2 === bestD2 && _cellBefore(cands[i], cands[best]))) { bestD2 = d2; best = i; }
                    if ((d2 < bestFarD2 || (d2 === bestFarD2 && _cellBefore(cands[i], cands[bestFar]))) && !tooClose(cands[i].x, cands[i].y)) { bestFarD2 = d2; bestFar = i; }
                };
                let stopAt = RIDE_REACH;
                for (let r = 0; r <= stopAt; r++) {
                    if (r === 0) look(cx, cy);
                    else {
                        for (let d = -r; d <= r; d++) { look(cx + d, cy - r); look(cx + d, cy + r); }
                        for (let d = -r + 1; d <= r - 1; d++) { look(cx - r, cy + d); look(cx + r, cy + d); }
                    }
                    // One more ring after the first well-spaced hit settles the nearest one.
                    if (bestFar >= 0 && stopAt > r + 1) stopAt = r + 1;
                }
                const pick = bestFar >= 0 ? bestFar : best;
                if (pick < 0) continue; // spot is off the shape (e.g. a ring's hole): the fill step uses the slot
                used[pick] = 1;
                const pd2 = pick === best ? bestD2 : bestFarD2, near = grid * 0.75;
                picks.push(pd2 <= near * near && !tooClose(tx, ty) ? { x: tx, y: ty, c: cands[pick].c } : cands[pick]);
            }
        }
    }
    if (picks.length >= numPoints) return picks;

    // 2b. Without a grid (clustered points): keep each existing blob on the point nearest to it.
    if (!grid && prev.length && maxD && numPoints < n) {
        const maxD2 = maxD * maxD;
        for (let p = 0; p < prev.length && picks.length < numPoints; p++) {
            const px = prev[p].x, py = prev[p].y;
            if (tooClose(px, py)) continue;
            let best = -1, bestD2 = maxD2;
            for (let i = 0; i < n; i++) {
                if (used[i]) continue;
                const ex = cands[i].x - px, ey = cands[i].y - py, d2 = ex * ex + ey * ey;
                if (d2 < bestD2) { bestD2 = d2; best = i; }
            }
            if (best >= 0 && !tooClose(cands[best].x, cands[best].y)) { used[best] = 1; picks.push(cands[best]); }
        }
    }
    if (picks.length >= numPoints) return picks;

    // 3. Fill: remaining cells in a fixed per-position order (spread out first).
    const rest = [];
    for (let i = 0; i < n; i++) if (!used[i]) rest.push(i);
    rest.sort((a, b) => stableHash01(cands[a].x, cands[a].y) - stableHash01(cands[b].x, cands[b].y));
    const skipped = [];
    for (let r = 0; r < rest.length && picks.length < numPoints; r++) {
        const i = rest[r];
        if (tooClose(cands[i].x, cands[i].y)) { skipped.push(i); continue; }
        used[i] = 1; picks.push(cands[i]);
    }
    for (let r = 0; r < skipped.length && picks.length < numPoints; r++) picks.push(cands[skipped[r]]);
    return picks;
}

// Per-frame easing of a blob's drawn position toward its tracked position, and of
// its opacity toward visible (tracked) / hidden (lost). Returns the new values.
function easeBlobDisplay(disp, target, fade, fadeTarget, k, fadeIn, fadeOut) {
    const x = disp.x + (target.x - disp.x) * k;
    const y = disp.y + (target.y - disp.y) * k;
    let f = fade;
    if (fadeTarget > f) f = Math.min(fadeTarget, f + fadeIn);
    else if (fadeTarget < f) f = Math.max(fadeTarget, f - fadeOut);
    return { x, y, fade: f };
}
// ── END STABLE BLOB PICKING ──

// ── CANDIDATE DEDUP (Tier 2) ─────────────
// Retro windows are big, so they behave a little differently from small boxes: they keep apart,
// glide to where the action went instead of closing and opening, and wait a moment before closing.
const RETRO_REACH = .3, RETRO_SPEED = .4, RETRO_WAIT = 6; // of the picture's width; widths a second; checks
const _retroWindows = () => blobStyle === 'retro' && !(globalThis.HODPoints?.partsOn);
function spreadPicks(picks, gapX, gapY, most) {
    const kept = [];
    for (const p of picks) {
        if (kept.length >= most) break;
        if (!kept.some(q => Math.abs(q.x - p.x) < gapX && Math.abs(q.y - p.y) < gapY)) kept.push(p);
    }
    return kept;
}

// Merge candidates within _dedupRadius pixels — reduces noise before matching
function dedupCandidates(candidates, radius) {
    if (radius <= 0 || candidates.length === 0) return candidates;
    let used = new Uint8Array(candidates.length);
    let merged = [];
    let r2 = radius * radius;
    for (let i = 0; i < candidates.length; i++) {
        if (used[i]) continue;
        let sumX = candidates[i].x, sumY = candidates[i].y;
        let cr = red(candidates[i].c), cg = green(candidates[i].c), cb = blue(candidates[i].c);
        let count = 1;
        used[i] = 1;
        for (let j = i + 1; j < candidates.length; j++) {
            if (used[j]) continue;
            let dx = candidates[j].x - candidates[i].x;
            let dy = candidates[j].y - candidates[i].y;
            if (dx * dx + dy * dy <= r2) {
                sumX += candidates[j].x; sumY += candidates[j].y;
                cr += red(candidates[j].c); cg += green(candidates[j].c); cb += blue(candidates[j].c);
                count++;
                used[j] = 1;
            }
        }
        merged.push(new CandidatePoint(
            Math.round(sumX / count), Math.round(sumY / count),
            color(cr / count, cg / count, cb / count)
        ));
    }
    return merged;
}

// ── DBSCAN CLUSTERING (Tier 3D) ──────────
// Standard DBSCAN on candidate points — returns cluster centroids
function dbscanCluster(candidates, eps, minPts) {
    let n = candidates.length;
    if (n === 0) return candidates;
    let labels = new Int16Array(n); // 0=unvisited, -1=noise, >0=cluster ID
    let eps2 = eps * eps;
    let clusterId = 0;

    function regionQuery(idx) {
        let neighbors = [];
        let px = candidates[idx].x, py = candidates[idx].y;
        for (let j = 0; j < n; j++) {
            let dx = candidates[j].x - px, dy = candidates[j].y - py;
            if (dx * dx + dy * dy <= eps2) neighbors.push(j);
        }
        return neighbors;
    }

    for (let i = 0; i < n; i++) {
        if (labels[i] !== 0) continue;
        let neighbors = regionQuery(i);
        if (neighbors.length < minPts) {
            labels[i] = -1; // noise
            continue;
        }
        clusterId++;
        labels[i] = clusterId;
        let seed = neighbors.slice();
        for (let si = 0; si < seed.length; si++) {
            let qi = seed[si];
            if (labels[qi] === -1) labels[qi] = clusterId;
            if (labels[qi] !== 0) continue;
            labels[qi] = clusterId;
            let qNeighbors = regionQuery(qi);
            if (qNeighbors.length >= minPts) {
                for (let nn of qNeighbors) {
                    if (labels[nn] === 0 || labels[nn] === -1) seed.push(nn);
                }
            }
        }
    }

    // Build centroids from clusters
    let clusters = {};
    for (let i = 0; i < n; i++) {
        let lbl = labels[i];
        if (lbl <= 0) continue; // skip noise
        if (!clusters[lbl]) clusters[lbl] = { sx: 0, sy: 0, sr: 0, sg: 0, sb: 0, count: 0 };
        let cl = clusters[lbl];
        cl.sx += candidates[i].x; cl.sy += candidates[i].y;
        cl.sr += red(candidates[i].c); cl.sg += green(candidates[i].c); cl.sb += blue(candidates[i].c);
        cl.count++;
    }
    let result = [];
    for (let lbl in clusters) {
        let cl = clusters[lbl];
        result.push(new CandidatePoint(
            Math.round(cl.sx / cl.count), Math.round(cl.sy / cl.count),
            color(cl.sr / cl.count, cl.sg / cl.count, cl.sb / cl.count)
        ));
    }
    return result;
}

// ── BLOB PERSISTENCE MATCHING (Tier 1+2) ─────────────
// Greedy nearest-neighbor matching — O(n*m) with early cutoff
// Converts candidates to screen coords, matches against existing PersistentBlobs,
// handles state machine (new→active→lost→expired), populates trackedPoints[]
// Each blob keeps its tracked position in _tx/_ty; posicao is the drawn position,
// eased toward it every frame by updateBlobMotion() so boxes glide instead of hop.
const BLOB_FADE_IN = 1 / 6;    // per frame: ~0.1 s to appear
const BLOB_FADE_OUT = 1 / 12;  // per frame: ~0.2 s to disappear
let _blobMotionFrame = -1;     // last frameCount updateBlobMotion() ran on

// Same value as p5 brightness() (HSB/HSL-independent: max channel, 0-100) without
// allocating a color object; falls back to p5 for non-RGB inputs.
function _fastBrightness(c) {
    if (c && c.levels) return Math.max(c.levels[0], c.levels[1], c.levels[2]) / 255 * 100;
    return brightness(c);
}

function _blobTrack(b) {
    if (b._tx === undefined) { b._tx = b.posicao.x; b._ty = b.posicao.y; b._fade = 0; }
    return b;
}

let _blobCapBase = 10;
function matchAndUpdateBlobs(candidates, numPoints, blobVarLevel) {
    const motion = globalThis.HODPoints?.motion;
    const now = motion ? performance.now() : 0;
    let picked = candidates.slice(0, numPoints);

    // Convert to screen coords
    let screenCandidates = [];
    for (let i = 0; i < picked.length; i++) {
        let sc = videoToScreenCoords(picked[i].x, picked[i].y);
        screenCandidates.push({ x: sc.x, y: sc.y, c: picked[i].c, feature: picked[i].feature, used: false });
    }

    let maxDist = _retroWindows() ? Math.max(_maxMoveDistance, videoW * RETRO_REACH) : _maxMoveDistance;
    let maxDist2 = maxDist * maxDist;

    // Reset match flags
    for (let b of _persistentBlobs) { _blobTrack(b); b.matchedThisFrame = false; }

    // Build distance pairs (blob index, candidate index, dist2) against each blob's
    // predicted position (tracked position + last velocity). Blobs on screen are
    // matched before lost ones (otherwise a lost blob sitting nearby steals the
    // detection and the two swap every tick), then closest first. Only the few best
    // blobs per candidate are kept, so dense scenes don't build huge pair lists.
    // 4C: Use spatial hash when >50 blobs for O(n) instead of O(n*m)
    const PAIRS_PER_CAND = 4;
    let pairs = [];
    const blobs = _persistentBlobs;
    const px = new Float64Array(blobs.length), py = new Float64Array(blobs.length), tier = new Uint8Array(blobs.length);
    for (let bi = 0; bi < blobs.length; bi++) {
        const b = blobs[bi];
        // Carry a moving point across brief gaps for matching. Never
        // extrapolate a landmark or let an old velocity drift indefinitely.
        const coast = b.state === 'lost' && b.feature == null && b.age >= 2 && b.lostFrames <= 2;
        const lead = motion && b.feature == null ? motion.prediction / 100 : 1;
        const steps = (coast ? b.lostFrames + 1 : b.state === 'active' ? 1 : 0) * lead;
        px[bi] = b._tx + steps * b.velocity.x;
        py[bi] = b._ty + steps * b.velocity.y;
        tier[bi] = b.state === 'lost' ? 1 : 0;
    }
    let hash = blobs.length > 50 ? buildSpatialHash(blobs, maxDist, px, py) : null;
    let best = [];
    for (let ci = 0; ci < screenCandidates.length; ci++) {
        const cx = screenCandidates[ci].x, cy = screenCandidates[ci].y;
        let near = hash ? spatialHashNeighbors(hash, cx, cy, maxDist) : null;
        let cnt = near ? near.length : blobs.length;
        best.length = 0;
        for (let k = 0; k < cnt; k++) {
            const bi = near ? near[k] : k;
            if (blobs[bi].state === 'expired') continue;
            if (blobs[bi].feature !== screenCandidates[ci].feature) continue;
            const dx = px[bi] - cx, dy = py[bi] - cy, d2 = dx * dx + dy * dy;
            if (d2 > maxDist2 && screenCandidates[ci].feature == null) continue;
            const tr = tier[bi];
            // keep `best` sorted, at most PAIRS_PER_CAND long
            let at = best.length;
            while (at > 0 && (best[at - 1].tier > tr || (best[at - 1].tier === tr && best[at - 1].d2 > d2))) at--;
            if (at >= PAIRS_PER_CAND) continue;
            best.splice(at, 0, { bi, ci, d2, tier: tr });
            if (best.length > PAIRS_PER_CAND) best.pop();
        }
        for (let k = 0; k < best.length; k++) pairs.push(best[k]);
    }

    pairs.sort((a, b) => a.tier - b.tier || a.d2 - b.d2 || a.bi - b.bi || a.ci - b.ci);

    // Greedy assignment — no double matching
    let usedBlobs = new Set();
    let usedCands = new Set();
    for (let pair of pairs) {
        if (usedBlobs.has(pair.bi) || usedCands.has(pair.ci)) continue;
        let blob = _persistentBlobs[pair.bi];
        let cand = screenCandidates[pair.ci];

        // Save previous position for velocity
        blob.prevPos.set(blob._tx, blob._ty);

        // EMA smoothing (Tier 2)
        // MediaPipe already smooths its landmarks. A second moving average
        // makes fast gestures appear to miss the fingertips.
        let sm = cand.feature != null && !_persistenceEnabled ? 0 : _blobSmoothing;
        if (sm > 0) {
            // Dampen small detector changes, but follow deliberate motion quickly.
            if (cand.feature == null && sm < 1) {
                const travel = Math.hypot(cand.x - blob._tx, cand.y - blob._ty);
                const motion = Math.min(1, travel / Math.max(1, maxDist * .35));
                sm += sm * (1 - sm) * (1 - 2 * motion);
            }
            blob._tx = lerp(cand.x, blob._tx, sm);
            blob._ty = lerp(cand.y, blob._ty, sm);
            // Color smoothing — only when close (prevents muddy blending on jumps)
            if (pair.d2 < maxDist2 * 0.25) {
                // .levels avoids p5's red()/green()/blue(), which build a new color each call
                let cl = _candRGB(cand.c), bl = _candRGB(blob.cor);
                blob.cor = color(lerp(cl[0], bl[0], sm), lerp(cl[1], bl[1], sm), lerp(cl[2], bl[2], sm));
            } else {
                blob.cor = cand.c;
            }
        } else {
            blob._tx = cand.x;
            blob._ty = cand.y;
            blob.cor = cand.c;
        }

        // Velocity (Tier 2) — byproduct of persistence
        const ticks = blob.lostFrames + 1;
        blob.velocity.set((blob._tx - blob.prevPos.x) / ticks, (blob._ty - blob.prevPos.y) / ticks);

        blob.brightness = _fastBrightness(blob.cor);
        blob.state = 'active';
        blob.lostFrames = 0;
        blob.age++;
        blob.matchedThisFrame = true;

        // Trail (for Tier 3, pre-wired)
        if (_persistenceEnabled) {
            blob.trail.push({ x: blob._tx, y: blob._ty });
            if (blob.trail.length > _trailLength) blob.trail.shift();
        }

        usedBlobs.add(pair.bi);
        usedCands.add(pair.ci);
    }

    // Unmatched existing blobs → lost
    for (let bi = 0; bi < _persistentBlobs.length; bi++) {
        let blob = _persistentBlobs[bi];
        if (blob.matchedThisFrame || blob.state === 'expired') continue;
        if (motion && !blob.lostFrames) blob._missAt = now;
        blob.lostFrames++;
        let maxLost = _reviveEnabled ? Math.max(_persistDuration, _reviveTime) : _persistDuration;
        // Fast detection can use up the frame budget before a timed fade ends.
        const holding = motion && blob.age >= 2 && now - blob._missAt < motion.holdMs + motion.fadeMs;
        if (blob.lostFrames > maxLost && !holding) {
            blob.state = 'expired';
        } else {
            blob.state = 'lost';
        }
    }

    // ── REVIVAL PASS ──────────────────────────
    if (_reviveEnabled) {
        let revDist2 = _reviveDistance * _reviveDistance;
        let revivePairs = [];

        for (let bi = 0; bi < _persistentBlobs.length; bi++) {
            let blob = _persistentBlobs[bi];
            if (blob.state !== 'lost' || blob.lostFrames > _reviveTime) continue;

            for (let ci = 0; ci < screenCandidates.length; ci++) {
                if (usedCands.has(ci)) continue;
                let cand = screenCandidates[ci];
                if (blob.feature !== cand.feature) continue;
                let dx = blob._tx - cand.x;
                let dy = blob._ty - cand.y;
                let d2 = dx * dx + dy * dy;
                if (d2 > revDist2) continue;

                let candBri = brightness(cand.c);
                let briDiff = Math.abs((blob.brightness || 50) - candBri) / 100;
                if (briDiff > _reviveAreaDiff) continue;

                revivePairs.push({ bi, ci, d2, briDiff });
            }
        }

        revivePairs.sort((a, b) => a.d2 - b.d2 || a.briDiff - b.briDiff);

        let usedReviveBlobs = new Set();
        for (let pair of revivePairs) {
            if (usedReviveBlobs.has(pair.bi) || usedCands.has(pair.ci)) continue;

            let blob = _persistentBlobs[pair.bi];
            let cand = screenCandidates[pair.ci];

            blob.prevPos.set(blob._tx, blob._ty);
            blob._tx = cand.x;
            blob._ty = cand.y;
            blob.cor = cand.c;
            blob.brightness = brightness(cand.c);
            blob.velocity.set(cand.x - blob.prevPos.x, cand.y - blob.prevPos.y);
            blob.state = 'active';
            blob.lostFrames = 0;
            blob.matchedThisFrame = true;
            blob.age++;
            blob.reviveFlash = 15;
            blob.reviveCount++;

            if (_trailEnabled) {
                blob.trail.push({ x: blob._tx, y: blob._ty });
                if (blob.trail.length > _trailLength) blob.trail.shift();
            }

            usedReviveBlobs.add(pair.bi);
            usedCands.add(pair.ci);
        }
    }

    // Unmatched candidates → new blobs (fade in from 0)
    for (let ci = 0; ci < screenCandidates.length; ci++) {
        if (usedCands.has(ci)) continue;
        let cand = screenCandidates[ci];
        let newBlob = _blobTrack(new PersistentBlob(cand.x, cand.y, cand.c, blobVarLevel, _nextBlobId++));
        newBlob.feature = cand.feature;
        _persistentBlobs.push(newBlob);
    }

    // Remove expired blobs; hard cap
    _persistentBlobs = _persistentBlobs.filter(b => b.state !== 'expired');
    // Floor of 10 so a tick with no detections (e.g. MOTION between frames) lets
    // blobs fade out / be picked up again instead of wiping them all at once.
    // Cap from the last tick that found something, so one empty tick can't cut the pool.
    if (numPoints > 0) _blobCapBase = numPoints;
    let hardCap = Math.max(numPoints, _blobCapBase, 10) * 3;
    if (_persistentBlobs.length > hardCap) {
        // A dense old frame must not evict a new visible subject.
        _persistentBlobs.sort((a, b) => Number(a.state === 'lost') - Number(b.state === 'lost') || b.age - a.age);
        _persistentBlobs.length = hardCap;
    }

    // Tick down revive flash counters
    for (let blob of _persistentBlobs) {
        if (blob.reviveFlash > 0) blob.reviveFlash--;
    }

    // If nothing is easing blobs per frame (e.g. draw loop not running), snap.
    const easing = typeof frameCount !== 'undefined' && frameCount - _blobMotionFrame <= 2;
    for (let blob of _persistentBlobs) {
        const hold = _retroWindows() ? RETRO_WAIT : blob.feature == null && blob.age >= 2 ? 2 : 0;
        if (blob.state !== 'lost') blob._missAt = undefined;
        blob._fadeTarget = blob.state === 'lost' && blob.lostFrames > hold ? 0 : 1;
        if (motion && blob.state === 'lost') {
            blob._fadeTarget = blob.age >= 2 && now - blob._missAt < motion.holdMs ? 1 : 0;
        }
        if (!easing) {
            blob.posicao.set(blob._tx, blob._ty);
            blob._fade = blob._fadeTarget;
        }
    }

    // Populate trackedPoints from persistent blobs (lost ones stay while fading out)
    trackedPoints = [];
    for (let blob of _persistentBlobs) {
        if (blob.age < _minBlobAge) continue;
        if (blob.state === 'lost' && blob._fade <= 0.01) continue;
        trackedPoints.push(blob); // PersistentBlob is superset of TrackedPoint
    }
}

// Runs once per drawn frame (called from drawLines/drawHeatmap, whichever comes
// first): glide drawn positions toward tracked ones and fade blobs in/out.
function updateBlobMotion() {
    if (typeof frameCount === 'undefined' || _blobMotionFrame === frameCount) return;
    _blobMotionFrame = frameCount;
    if (!_persistentBlobs || _persistentBlobs.length === 0) { globalThis.HODPoints?.faceMotion(); return; }
    // Reach the new tracked position within about one tracking tick.
    const tickMs = typeof paramValues !== 'undefined' ? map(paramValues[5], 0, 100, 0, 1000) : 80;
    const motion = globalThis.HODPoints?.motion;
    const now = motion ? performance.now() : 0;
    const elapsed = Math.max(1, deltaTime || 16);
    // Stability controls the visible glide independently of detector smoothing.
    const k = motion ? 1 - Math.pow(motion.stability / 100, elapsed / 16.67) :
        Math.min(1, 42 / Math.max(16.7, tickMs));
    const retro = _retroWindows(), step = videoW * RETRO_SPEED * Math.min(.05, (deltaTime || 16) / 1000);
    for (let b of _persistentBlobs) {
        if (b._tx === undefined) continue;
        let x = b._tx, y = b._ty, fadeElapsed = elapsed;
        if (motion && b.state === 'lost' && b._missAt !== undefined) {
            const missing = now - b._missAt;
            const hold = b.age >= 2 ? motion.holdMs : 0;
            b._fadeTarget = missing < hold ? 1 : 0;
            // A slow frame may straddle the end of the hold.
            fadeElapsed = Math.min(elapsed, Math.max(0, missing - hold));
            // Only project the display. Leave measured coordinates intact for matching.
            const lead = Math.min(2, Math.min(hold, missing) / Math.max(16, tickMs)) * motion.prediction / 100;
            x = Math.max(videoX, Math.min(videoX + videoW, x + lead * b.velocity.x));
            y = Math.max(videoY, Math.min(videoY + videoH, y + lead * b.velocity.y));
        }
        const fadeOut = motion ? (motion.fadeMs ? fadeElapsed / motion.fadeMs : 1) : BLOB_FADE_OUT;
        const e = easeBlobDisplay(b.posicao, { x, y }, b._fade,
            b._fadeTarget ?? 1, b.feature != null ? 1 : retro ? k * .5 : k, motion ? elapsed / 100 : BLOB_FADE_IN, fadeOut);
        const dx = e.x - b.posicao.x, dy = e.y - b.posicao.y, far = Math.hypot(dx, dy);
        if (retro && far > step) { e.x = b.posicao.x + dx * step / far; e.y = b.posicao.y + dy * step / far; }
        b.posicao.x = e.x; b.posicao.y = e.y; b._fade = e.fade;
        if (retro) globalThis.HODPoints?.keepIn(b);
    }
    globalThis.HODPoints?.faceMotion();
}

// Shared tail of every tracking mode: pick blobs stably, then match/persist them.
// Persistence off still matches (so boxes follow things); it only disables
// trails, IDs and velocity read-outs, as before.
function _emitBlobs(candidates, numPoints, blobVarLevel, gridSize, byIndex) {
    const controls = globalThis.HODPoints;
    if (controls) numPoints = controls.limit(numPoints, candidates.length);
    let prev = [];
    if (!byIndex && _persistentBlobs.length && typeof screenToVideoCoords === 'function') {
        // Blobs on screen keep their place first (oldest first); lost ones only
        // get leftover slots, so they can't steal a cell from a visible blob.
        let rank = b => (b.state === 'lost' ? 1 : 0);
        let ordered = _persistentBlobs.filter(b => b.state !== 'expired')
            .sort((a, b) => rank(a) - rank(b) || b.age - a.age || a.id - b.id);
        for (let b of ordered) {
            _blobTrack(b);
            let v = screenToVideoCoords(b._tx, b._ty);
            prev.push({ x: v.x, y: v.y, lost: b.state === 'lost' });
        }
    }
    const scale = (typeof videoW !== 'undefined' && videoW > 0 && videoEl) ? videoEl.width / videoW : 1;
    const windows = !byIndex && _retroWindows(), most = numPoints;
    if (windows) numPoints = Math.min(candidates.length, numPoints * 6);
    let picks = selectStableCandidates(candidates, numPoints, {
        gridSize: byIndex ? 0 : gridSize,
        prev,
        maxDist: _maxMoveDistance * scale,
        byIndex: !!byIndex,
        makeColor: rgb => color(rgb[0], rgb[1], rgb[2])
    });
    if (controls && controls.wander && !byIndex) {
        // Wander stays in source coordinates. Never offset a finger or facial feature.
        const amplitude = Math.min(videoEl.width, videoEl.height) * .024 * controls.wander;
        const phase = videoEl.elt.currentTime * 7;
        picks = picks.map((p, i) => ({
            x: Math.max(0, Math.min(videoEl.width - 1, p.x + amplitude * Math.sin(phase + i))),
            y: Math.max(0, Math.min(videoEl.height - 1, p.y + amplitude * Math.cos(phase + i * 1.8))),
            c: p.c
        }));
    }
    if (windows) {
        const wide = Math.min(videoW, videoH) * Math.max(1, paramValues[4]) * .0058 * scale;
        picks = spreadPicks(picks, wide * .95, wide * .8, most);
    }
    if (_dedupRadius > 0) picks = dedupCandidates(picks, _dedupRadius);
    matchAndUpdateBlobs(picks, picks.length, blobVarLevel);
    // Keep the same random proportions for the life of a point. Changing
    // size or modulating variation must also resize existing markers.
    const size = map(paramValues[4], 0, 100, 0.3, 5);
    // With the Size switch on, the beat spreads box sizes further apart.
    const variation = blobVarLevel / 100 + (window.HODPoints?.vary || 0) * .9;
    for (const b of trackedPoints) {
        if (controls && !controls.classic) {
            if (controls.partsOn) continue; // sized to the part of the face, in faceMotion()
            // Retro windows need room for a picture, and are wider than they are tall.
            const retro = blobStyle === 'retro';
            const sizePx = Math.min(videoW, videoH) * Math.max(1, paramValues[4]) * (retro ? .0058 : .0024);
            b.width = Math.max(2, sizePx * Math.exp((stableHash01(b.id, 28) * 2 - 1) * variation * 1.1));
            b.height = Math.max(2, b.width * (retro ? .72 : 1) * Math.exp((stableHash01(b.id, 19) * 2 - 1) * variation * .75));
            continue;
        }
        const factor = axis => Math.exp((stableHash01(b.id, axis) * 2 - 1) * variation * 1.7);
        b.width = Math.max(2, size * 11 * factor(1));
        b.height = Math.max(2, size * (11 + b.brightness * .3) * factor(2));
    }
}

function trackPoints() {
    updateShapeMode();
    const source = videoEl?.elt;
    const time = source?.currentTime || 0;
    const changed = source !== _trackingSource;
    if (changed) {
        _trackingSource?.removeEventListener?.('seeked', noteTrackingSeek);
        source?.addEventListener?.('seeked', noteTrackingSeek);
        _trackingSource = source;
        _bgRefFrame = null;
        _heatmapCanvas = _heatmapCtx = null;
        if (maskReady) exitMaskMode();
    }
    if (changed || currentMode !== _trackingMode || time < _trackingTime ||
        _seenSeek !== _trackingSeek || (!videoPlaying && time !== _trackingTime)) {
        _trackingMode = currentMode;
        components.clear();
        if (detailProbe) { detailProbe.scan.reset(); detailProbe.previous = null; }
        globalThis.HODPoints?.reset();
        _seenSeek = _trackingSeek;
        _pauseFreezeSig = _pauseFreezePoints = _lastMotionFrameId = null;
        prevGridPixels = {}; flickerScores = {};
        _persistentBlobs = []; trackedPoints = []; _nextBlobId = 1;
        faceLandmarkCache = smoothedLandmarks = null;
        _faceLastDetectMs = -Infinity;
    }
    _trackingTime = time;
    if (!videoPlaying && videoLoaded && currentMode !== 0) {
        let sig = _pausedTrackingSig();
        if (sig === _pauseFreezeSig && _pauseFreezePoints) {
            trackedPoints = _pauseFreezePoints; // frozen — skip all re-derivation
            return;
        }
        // A changed detector or view needs a fresh result, not a blend
        // with unrelated positions from a previous edit.
        if (_pauseFreezeSig !== null) {
            _persistentBlobs = [];
            _faceLastDetectMs = -Infinity;
        }
        _derivePoints();
        _pauseFreezeSig = sig;
        _pauseFreezePoints = trackedPoints;
        return;
    }
    _pauseFreezeSig = null;
    _pauseFreezePoints = null;
    // MOTION / FLICKER compare this frame with the last one. When the video hasn't shown a new
    // frame since the last tick, that comparison finds nothing and every box would blink out and
    // back (a 4-6 Hz pulse). Keep the boxes as they are until a new frame arrives.
    if (currentMode === 3 || currentMode === 12) {
        const id = _videoFrameId();
        if (id !== null && id === _lastMotionFrameId) return;
        _lastMotionFrameId = id;
    }
    _derivePoints();
}

let _lastMotionFrameId = null;
// Something that changes whenever the video shows a new frame (decoded-frame count where the
// browser has it, otherwise the playback time). null = can't tell, so always track.
function _videoFrameId() {
    const v = typeof videoEl !== 'undefined' && videoEl && videoEl.elt;
    if (!v) return null;
    try {
        const q = v.getVideoPlaybackQuality && v.getVideoPlaybackQuality();
        if (q && q.totalVideoFrames > 0) return 'f' + q.totalVideoFrames;
    } catch (e) {}
    return Number.isFinite(v.currentTime) ? 't' + v.currentTime : null;
}

// Reuse the original stable picker, matching, IDs, trails, heatmap and effects.
// The new detectors produce candidates only. The canvas still draws each box once.
let detailProbe = null;
function trackDetails() {
    const v = videoEl.elt;
    if (!v || v.readyState < 2 || !v.videoWidth || v.seeking) return;
    if (!detailProbe) {
        const canvas = document.createElement('canvas');
        detailProbe = { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), scan: new HODShapes.Scanner() };
    }
    const {canvas, ctx, scan} = detailProbe;
    const k = Math.min(1, 288 / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(1, Math.round(v.videoWidth * k)), h = Math.max(1, Math.round(v.videoHeight * k));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; scan.reset(); }
    ctx.drawImage(v, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const sx = videoEl.width / w, sy = videoEl.height / h;
    const hands = currentMode === 22;
    const pts = [];
    function add(x, y, rgb, key) {
        if (_roiEnabled && _roiRect && (x < _roiRect.x1 || x > _roiRect.x2 || y < _roiRect.y1 || y > _roiRect.y2)) return;
        const c = new CandidatePoint(x, y, color(rgb[0], rgb[1], rgb[2]));
        if (key != null) c.feature = key;
        pts.push(c);
    }
    let grid = 0;
    if (hands) {
        for (const p of HODPointPlayer.landmarks('fingers', _handResults, HODPoints.finger)) {
            const j = (Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w))) * 4;
            add(p.x * videoEl.width, p.y * videoEl.height, rgba.subarray(j, j + 3), p.key);
        }
    } else {
        const mode = currentMode === 20 ? 'texture' : componentModes[currentMode];
        const found = HODPointPlayer.cells(scan, rgba, w, h, { mode, sensitivity: paramValues[1] });
        // A cut must not carry IDs, trails or an exposure response across shots.
        const gray = scan.gray;
        if (detailProbe.previous?.length === gray.length) {
            let delta = 0;
            for (let j = 0; j < gray.length; j += 17) delta += Math.abs(gray[j] - detailProbe.previous[j]);
            if (delta * 17 > 47 * gray.length) {
                _persistentBlobs = [];
                HODPoints.clearTrails();
                if (mode === 'motion') { scan.background.set(gray); found.points.length = 0; }
            }
        } else detailProbe.previous = new Uint8Array(gray.length);
        detailProbe.previous.set(gray);
        grid = found.grid * sx;
        for (const p of found.points) add(p.x * sx, p.y * sy, p.c);
    }
    const clustered = !hands && _clusterEnabled && pts.length;
    const candidates = clustered ? dbscanCluster(pts, _clusterEps, _clusterMinPts) : pts;
    const q = Math.floor(paramValues[0]);
    const requested = q <= 10 ? q : Math.floor(11 + (q - 11) * (candidates.length - 11) / 89);
    _emitBlobs(candidates, Math.max(0, Math.min(requested, candidates.length)), paramValues[6], clustered ? 0 : grid, hands);
    if (hands) trackedPoints = trackedPoints.filter(p => p.state !== 'lost');
}

function _derivePoints() {
    trackedPoints = [];
    // trackPoints skips this work entirely on an unchanged paused frame.
    if (currentMode === 0 || currentMode === 23 || !videoLoaded) return;

    if (shapeActive) { trackComponents(); return; }
    if ((currentMode >= 20 && currentMode <= 22) || (currentMode === 3 && globalThis.HODPoints && !HODPoints.classic)) {
        trackDetails();
        return;
    }

    // FACE LANDMARK modes (EYES=15, LIPS=16, FACE=17) — uses MediaPipe landmarks but needs pixel data for color sampling
    if (currentMode >= 15 && currentMode <= 17) {
        // Use offscreen canvas for color sampling instead of p5's heavyweight loadPixels()
        const vid = videoEl.elt;
        if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return;
        if (!window._mpFaceCanvas) window._mpFaceCanvas = document.createElement('canvas');
        const fc = window._mpFaceCanvas;
        // The face model works on a small picture anyway, so detect on a copy no wider than
        // FACE_DETECT_MAX_SIDE; colours are looked up in it with faceAt() below.
        const faceScale = Math.min(1, FACE_DETECT_MAX_SIDE / Math.max(vid.videoWidth, vid.videoHeight));
        const fcW = Math.max(1, Math.round(vid.videoWidth * faceScale)), fcH = Math.max(1, Math.round(vid.videoHeight * faceScale));
        if (fc.width !== fcW || fc.height !== fcH) { fc.width = fcW; fc.height = fcH; }
        if (!window._mpFaceCtx) window._mpFaceCtx = fc.getContext('2d', { willReadFrequently: true });
        window._mpFaceCtx.drawImage(vid, 0, 0, fcW, fcH);

        if (!window.mpFaceLandmarkerReady || !window.mpFaceLandmarker) {
            if (!window._faceWarnThrottle || Date.now() - window._faceWarnThrottle > 3000) {
                window._faceWarnThrottle = Date.now();
                console.warn('[FaceTrack] Not ready:', {
                    ready: window.mpFaceLandmarkerReady,
                    instance: !!window.mpFaceLandmarker,
                    initError: window.mpFaceInitError || 'none'
                });
            }
            return;
        }

        const w = videoEl.width, h = videoEl.height;
        // Index into the small face canvas for a point (x, y) in video pixels.
        const faceAt = (x, y) => (Math.min(fcH - 1, Math.floor(y * fcH / h)) * fcW + Math.min(fcW - 1, Math.floor(x * fcW / w))) * 4;

        // This runs once per tracking tick (~12×/s by default), not once per frame, so
        // counting calls (every 4th) meant only ~3 face updates a second. Throttle by
        // time instead: at most one detection per FACE_MIN_DETECT_MS.
        faceDetectFrame++;
        const _faceNow = performance.now();
        // Windows and lines drawn on the face do their own smoothing (faceMotion() in hod-points.js).
        const onFace = globalThis.HODPoints?.partsOn || globalThis.HODPoints?.joinsFace;
        const smoothing = onFace ? 0 : LANDMARK_SMOOTH;
        if (_faceNow - _faceLastDetectMs >= FACE_MIN_DETECT_MS) {
            faceDetectFrame = 0;
            _faceLastDetectMs = _faceNow;
            try {
                // Reuse offscreen canvas already drawn above for color sampling
                const ts = performance.now();
                const result = window.mpFaceLandmarker.detectForVideo(fc, ts);
                if (!window._faceDetectCount) window._faceDetectCount = 0;
                window._faceDetectCount++;
                if (result && result.faceLandmarks && result.faceLandmarks.length > 0) {
                    window._faceDetectErrors = 0; // Reset error counter on success
                    if (window.mpFaceInitError && window.mpFaceInitError.startsWith('Detection failing')) {
                        window.mpFaceInitError = null; // Clear transient error
                    }
                    let rawLandmarks = result.faceLandmarks;

                    // EMA smoothing: blend new detections with previous positions
                    if (smoothedLandmarks && smoothedLandmarks.length === rawLandmarks.length) {
                        for (let fi = 0; fi < rawLandmarks.length; fi++) {
                            let raw = rawLandmarks[fi];
                            let sm = smoothedLandmarks[fi];
                            if (sm.length === raw.length) {
                                for (let li = 0; li < raw.length; li++) {
                                    sm[li] = {
                                        x: sm[li].x * smoothing + raw[li].x * (1 - smoothing),
                                        y: sm[li].y * smoothing + raw[li].y * (1 - smoothing),
                                        z: sm[li].z * smoothing + raw[li].z * (1 - smoothing)
                                    };
                                }
                            } else {
                                smoothedLandmarks[fi] = raw.map(l => ({x: l.x, y: l.y, z: l.z}));
                            }
                        }
                    } else {
                        // First detection or face count changed — initialize smoothed
                        smoothedLandmarks = rawLandmarks.map(face =>
                            face.map(l => ({x: l.x, y: l.y, z: l.z}))
                        );
                    }
                    faceLandmarkCache = smoothedLandmarks;
                    if (onFace) globalThis.HODPoints.faceRead(fc);
                } else {
                    // A successful empty detection is a real absence, not a dropped frame.
                    faceLandmarkCache = smoothedLandmarks = null;
                    _persistentBlobs = [];
                }
            } catch (e) {
                if (!window._faceDetectErrors) window._faceDetectErrors = 0;
                window._faceDetectErrors++;
                if (window._faceDetectErrors <= 5 || window._faceDetectErrors % 30 === 0) {
                    console.warn('[FaceTrack] Detection error #' + window._faceDetectErrors + ':', e.message || e);
                }
                // After 10 consecutive errors, clear stale cache and signal error
                if (window._faceDetectErrors >= 10) {
                    faceLandmarkCache = null;
                    smoothedLandmarks = null;
                    window.mpFaceInitError = 'Detection failing: ' + (e.message || 'unknown error');
                }
            }
        }

        const partBoxes = globalThis.HODPoints?.partsOn; // these ride out a missed read, then fade
        if (!partBoxes && (!faceLandmarkCache || faceLandmarkCache.length === 0)) return;

        // Select landmark indices based on mode
        let indices = null;
        if (currentMode === 15) indices = FACE_EYES_INDICES;
        else if (currentMode === 16) indices = FACE_LIPS_INDICES;
        // mode 17 (FACE) uses all landmarks — indices stays null

        // On the new looks, place the first boxes directly on useful features,
        // not between a pair of randomly selected face vertices.
        if (globalThis.HODPoints && (!HODPoints.classic || partBoxes)) {
            const mode = currentMode === 15 ? 'eyes' : currentMode === 16 ? 'lips' : 'face';
            const pixels = window._mpFaceCtx.getImageData(0, 0, fcW, fcH).data;
            const candidates = [];
            for (const p of partBoxes ? HODPoints.facePoints() : HODPointPlayer.landmarks(mode, faceLandmarkCache)) {
                const x = Math.min(w - 1, Math.floor(p.x * w)), y = Math.min(h - 1, Math.floor(p.y * h));
                if (_roiEnabled && _roiRect && (x < _roiRect.x1 || x > _roiRect.x2 || y < _roiRect.y1 || y > _roiRect.y2)) continue;
                const j = faceAt(x, y);
                const c = new CandidatePoint(x, y, color(pixels[j], pixels[j + 1], pixels[j + 2]));
                c.feature = p.key;
                candidates.push(c);
            }
            _emitBlobs(candidates, candidates.length, paramValues[6], 0, true);
            if (!partBoxes) trackedPoints = trackedPoints.filter(p => p.state !== 'lost');
            return;
        }

        // Get pixel data from offscreen canvas for color sampling (avoids p5 loadPixels)
        const _facePixelData = window._mpFaceCtx.getImageData(0, 0, fcW, fcH).data;

        let candidates = [];
        for (let faceIdx = 0; faceIdx < faceLandmarkCache.length; faceIdx++) {
            const landmarks = faceLandmarkCache[faceIdx];
            let landmarkList = indices
                ? indices.filter(i => i < landmarks.length).map(i => landmarks[i])
                : landmarks;
            if (!indices && landmarkList.length > 140) {
                const stride = Math.ceil(landmarkList.length / 140);
                landmarkList = landmarkList.filter((_, i) => i % stride === 0);
            }

            for (const lm of landmarkList) {
                // MediaPipe landmarks are normalized [0,1]
                let vx = Math.floor(lm.x * w);
                let vy = Math.floor(lm.y * h);
                vx = Math.max(0, Math.min(w - 1, vx));
                vy = Math.max(0, Math.min(h - 1, vy));

                // Sample pixel color from offscreen canvas
                let idx = faceAt(vx, vy);
                let r = _facePixelData[idx], g = _facePixelData[idx + 1], b = _facePixelData[idx + 2];
                candidates.push(new CandidatePoint(vx, vy, color(r, g, b)));
            }
        }

        // Spectrum param: add interpolated points between landmarks for density
        let spectrum = map(paramValues[1], 0, 100, 0, 70);
        if (spectrum > 20 && candidates.length > 1) {
            let extras = [];
            let numExtras = Math.floor(map(spectrum, 20, 70, 0, candidates.length * 2));
            for (let i = 0; i < numExtras; i++) {
                // Fixed per-slot pairs (not Math.random) so in-between points don't re-pick each tick
                let a = candidates[Math.floor(stableHash01(i, 1) * candidates.length)];
                let b_pt = candidates[Math.floor(stableHash01(i, 2) * candidates.length)];
                let t = stableHash01(i, 3);
                let mx = Math.floor(a.x + (b_pt.x - a.x) * t);
                let my = Math.floor(a.y + (b_pt.y - a.y) * t);
                mx = Math.max(0, Math.min(w - 1, mx));
                my = Math.max(0, Math.min(h - 1, my));
                let idx = faceAt(mx, my);
                let r = _facePixelData[idx], g = _facePixelData[idx + 1], b_v = _facePixelData[idx + 2];
                extras.push(new CandidatePoint(mx, my, color(r, g, b_v)));
            }
            candidates.push(...extras);
        }

        let quantityLevel = paramValues[0];
        let numPoints = (quantityLevel <= 10) ? floor(quantityLevel) : floor(map(quantityLevel, 11, 100, 11, candidates.length));
        numPoints = min(numPoints, candidates.length);
        _emitBlobs(candidates, numPoints, paramValues[6], 0, true);
        return;
    }

    // MASK mode: AI re-segmentation — use mask directly for blob placement
    if (currentMode === 14 && maskReady && maskSegData && maskClickNorm) {
        videoEl.loadPixels();
        if (videoEl.pixels.length === 0) return;
        const w = videoEl.width, h = videoEl.height;

        // Adaptive re-segmentation: interval adjusts based on centroid drift
        maskFrameCount++;
        if (maskFrameCount >= maskResegInterval && window.mpSegmenterReady) {
            maskFrameCount = 0;
            maskSegmentWithPoint(maskClickNorm.x, maskClickNorm.y, false, 'replace');
        }

        // Use current mask to generate blob candidates
        let gridSize = adaptiveGridSize(w);
        let candidates = [];
        const scaleX = maskSegW / w;
        const scaleY = maskSegH / h;

        for (let y = 0; y < h; y += gridSize) {
            for (let x = 0; x < w; x += gridSize) {
                let mx = Math.min(Math.floor(x * scaleX), maskSegW - 1);
                let my = Math.min(Math.floor(y * scaleY), maskSegH - 1);
                let maskVal = maskSegData[my * maskSegW + mx];
                if (maskVal > 0) {
                    // Soft density: probabilistically thin blobs at feathered edges
                    if (maskConfData) {
                        let conf = maskConfData[my * maskSegW + mx];
                        if (conf < 0.8 && stableHash01(x, y) > conf) continue;
                    }
                    let idx = (x + y * w) * 4;
                    let r = videoEl.pixels[idx], g = videoEl.pixels[idx+1], b = videoEl.pixels[idx+2];
                    candidates.push(new CandidatePoint(x, y, color(r, g, b)));
                }
            }
        }

        let quantityLevel = paramValues[0];
        let numPoints = (quantityLevel <= 10) ? floor(quantityLevel) : floor(map(quantityLevel, 11, 100, 11, candidates.length));
        numPoints = min(numPoints, candidates.length);
        _emitBlobs(candidates, numPoints, paramValues[6], gridSize, false);
        return;
    }

    // BG SUB mode (19): detect pixels differing from captured reference frame
    if (currentMode === 19) {
        videoEl.loadPixels();
        if (videoEl.pixels.length === 0 || !_bgRefFrame) return;
        // Reference frame stale after a source/resolution change → mismatched length yields
        // NaN distances and silent failure. Drop it so a fresh capture is required.
        if (_bgRefFrame.length !== videoEl.pixels.length) { _bgRefFrame = null; return; }
        const w = videoEl.width, h = videoEl.height;
        let gridSize = adaptiveGridSize(w);
        let threshold = map(paramValues[1], 0, 100, 80, 10); // spectrum controls threshold
        let candidates = [];
        for (let y = 0; y < h; y += gridSize) {
            for (let x = 0; x < w; x += gridSize) {
                if (_roiEnabled && _roiRect) {
                    if (x < _roiRect.x1 || x > _roiRect.x2 || y < _roiRect.y1 || y > _roiRect.y2) continue;
                }
                let idx = (x + y * w) * 4;
                let dr = videoEl.pixels[idx] - _bgRefFrame[idx];
                let dg = videoEl.pixels[idx+1] - _bgRefFrame[idx+1];
                let db = videoEl.pixels[idx+2] - _bgRefFrame[idx+2];
                let dist = Math.sqrt(dr*dr + dg*dg + db*db);
                if (dist > threshold) {
                    candidates.push(new CandidatePoint(x, y, color(videoEl.pixels[idx], videoEl.pixels[idx+1], videoEl.pixels[idx+2])));
                }
            }
        }
        let clustered = _clusterEnabled && candidates.length > 0;
        if (clustered) candidates = dbscanCluster(candidates, _clusterEps, _clusterMinPts);
        let quantityLevel = paramValues[0];
        let numPoints = (quantityLevel <= 10) ? floor(quantityLevel) : floor(map(quantityLevel, 11, 100, 11, candidates.length));
        numPoints = min(numPoints, candidates.length);
        _emitBlobs(candidates, numPoints, paramValues[6], clustered ? 0 : gridSize, false);
        return;
    }

    // Pixel modes. Only a temporal detector needs a second frame of samples.
    videoEl.loadPixels();
    if (videoEl.pixels.length === 0) return;
    let candidates = [];
    const spectrum = map(paramValues[1], 0, 100, 0, 70);
    const w = videoEl.width, h = videoEl.height;
    const gridSize = adaptiveGridSize(w);
    const newGridPixels = {};

    for (let y = 0; y < h; y += gridSize) {
        for (let x = 0; x < w; x += gridSize) {
            if (_roiEnabled && _roiRect) {
                if (x < _roiRect.x1 || x > _roiRect.x2 || y < _roiRect.y1 || y > _roiRect.y2) continue;
            }
            let index = (x + y * w) * 4;
            let r = videoEl.pixels[index], g = videoEl.pixels[index+1], b = videoEl.pixels[index+2];
            let c = color(r, g, b);
            let hVal = hue(c), sVal = saturation(c), bVal = brightness(c);
            let validColor = false;

            if (currentMode === 1 && hVal > 100 && hVal < 260 && sVal > 20 && bVal > 20 && abs(hVal - 210) <= spectrum) validColor = true;
            else if (currentMode === 2 && sVal > 20 && bVal > 20) {
                let redDist = hVal > 180 ? 360 - hVal : hVal;
                if (redDist <= max(spectrum, 15)) validColor = true;
            }

            // MOTION: compare to previous frame — RGB distance exceeds threshold
            else if (currentMode === 3) {
                let key = x + ',' + y;
                newGridPixels[key] = { r: r, g: g, b: b };
                let prev = prevGridPixels[key];
                if (prev) {
                    let dist = Math.sqrt((r - prev.r) ** 2 + (g - prev.g) ** 2 + (b - prev.b) ** 2);
                    let motionThresh = map(spectrum, 0, 70, 10, 180);
                    if (dist > motionThresh) validColor = true;
                }
            }

            // SKIN: detect skin tones
            else if (currentMode === 4) {
                let hueTol = map(spectrum, 0, 70, 0, 25);
                let skinLow = -hueTol;
                let skinHigh = 50 + hueTol;
                let inHue = (hVal >= 0 && hVal <= skinHigh) || (skinLow < 0 && hVal >= (360 + skinLow));
                if (inHue && sVal >= 15 && sVal <= 75 && bVal >= 30 && bVal <= 90) {
                    validColor = true;
                }
            }

            // CUSTOM: track user-selected hue within spectrum tolerance
            else if (currentMode === 5) {
                let hueDist = abs(hVal - customHue);
                if (hueDist > 180) hueDist = 360 - hueDist;
                if (hueDist <= spectrum && sVal > 15 && bVal > 15) validColor = true;
            }

            // BRIGHT: track brightest pixels
            else if (currentMode === 6) {
                let briThresh = map(spectrum, 0, 70, 95, 40);
                if (bVal > briThresh) validColor = true;
            }

            // DARK: track darkest pixels
            else if (currentMode === 7) {
                let darkThresh = map(spectrum, 0, 70, 5, 50);
                if (bVal < darkThresh && bVal > 0) validColor = true;
            }

            // EDGE: gradient magnitude between neighboring pixels
            else if (currentMode === 8) {
                if (x + 1 < w && y + 1 < h) {
                    let idxR = ((x + 1) + y * w) * 4;
                    let idxB = (x + (y + 1) * w) * 4;
                    let gx = Math.abs(r - videoEl.pixels[idxR]) + Math.abs(g - videoEl.pixels[idxR+1]) + Math.abs(b - videoEl.pixels[idxR+2]);
                    let gy = Math.abs(r - videoEl.pixels[idxB]) + Math.abs(g - videoEl.pixels[idxB+1]) + Math.abs(b - videoEl.pixels[idxB+2]);
                    let gradient = (gx + gy) / 6;
                    let edgeThresh = map(spectrum, 0, 70, 80, 10);
                    if (gradient > edgeThresh) validColor = true;
                }
            }

            // CHROMA: track most saturated pixels
            else if (currentMode === 9) {
                let satThresh = map(spectrum, 0, 70, 80, 20);
                if (sVal > satThresh && bVal > 15) validColor = true;
            }

            // WARM: reds, oranges, yellows (hue 0-60° + 300-360°)
            else if (currentMode === 10) {
                let warmTol = map(spectrum, 0, 70, 0, 30);
                if ((hVal <= 60 + warmTol || hVal >= 300 - warmTol) && sVal > 15 && bVal > 15) validColor = true;
            }

            // COOL: blues, greens, purples (hue 150-270°)
            else if (currentMode === 11) {
                let coolTol = map(spectrum, 0, 70, 0, 40);
                if (hVal >= 150 - coolTol && hVal <= 270 + coolTol && sVal > 15 && bVal > 15) validColor = true;
            }

            // FLICKER: pixels that change rapidly over multiple frames
            else if (currentMode === 12) {
                let key = x + ',' + y;
                newGridPixels[key] = { r: r, g: g, b: b };
                let prev = prevGridPixels[key];
                if (prev) {
                    let dist = Math.sqrt((r - prev.r) ** 2 + (g - prev.g) ** 2 + (b - prev.b) ** 2);
                    if (dist > 25) {
                        flickerScores[key] = Math.min((flickerScores[key] || 0) + 0.35, 1.0);
                    } else {
                        flickerScores[key] = (flickerScores[key] || 0) * 0.7;
                    }
                }
                let flickThresh = map(spectrum, 0, 70, 0.3, 0.8);
                if ((flickerScores[key] || 0) > flickThresh) validColor = true;
            }

            // INVERT: complement of custom hue
            else if (currentMode === 13) {
                let invertHue = (customHue + 180) % 360;
                let hueDist = abs(hVal - invertHue);
                if (hueDist > 180) hueDist = 360 - hueDist;
                if (hueDist <= spectrum && sVal > 15 && bVal > 15) validColor = true;
            }

            if (validColor) candidates.push(new CandidatePoint(x, y, c));

        }
    }
    prevGridPixels = newGridPixels;
    let clustered = _clusterEnabled && candidates.length > 0;
    if (clustered) candidates = dbscanCluster(candidates, _clusterEps, _clusterMinPts);
    let quantityLevel = paramValues[0];
    let numPoints = (quantityLevel <= 10) ? floor(quantityLevel) : floor(map(quantityLevel, 11, 100, 11, candidates.length));
    numPoints = min(numPoints, candidates.length);
    _emitBlobs(candidates, numPoints, paramValues[6], clustered ? 0 : gridSize, false);
}

function drawHeatmap() {
    updateBlobMotion(); // per-frame glide/fade (drawHeatmap runs every frame)
    if (!activeVizModes.has(15)) return;
    // Lazy-init offscreen canvas
    if (!_heatmapCanvas || _heatmapCanvas.width !== width || _heatmapCanvas.height !== height) {
        _heatmapCanvas = document.createElement('canvas');
        _heatmapCanvas.width = width;
        _heatmapCanvas.height = height;
        _heatmapCtx = _heatmapCanvas.getContext('2d');
        _heatmapCtx.fillStyle = 'black';
        _heatmapCtx.fillRect(0, 0, width, height);
    }
    // Fade existing heatmap (decay)
    _heatmapCtx.globalCompositeOperation = 'source-over';
    _heatmapCtx.fillStyle = `rgba(0,0,0,${1 - _heatmapDecay})`;
    _heatmapCtx.fillRect(0, 0, width, height);

    // Add bright dots at each tracked point
    _heatmapCtx.globalCompositeOperation = 'lighter';
    for (let p of trackedPoints) {
        let r = red(p.cor), g = green(p.cor), b = blue(p.cor);
        let gradient = _heatmapCtx.createRadialGradient(p.posicao.x, p.posicao.y, 0, p.posicao.x, p.posicao.y, 20);
        gradient.addColorStop(0, `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},0.6)`);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        _heatmapCtx.fillStyle = gradient;
        _heatmapCtx.fillRect(p.posicao.x - 20, p.posicao.y - 20, 40, 40);
    }

    // Composite onto main canvas with additive blending
    drawingContext.save();
    drawingContext.globalCompositeOperation = 'lighter';
    drawingContext.globalAlpha = 0.7;
    drawingContext.drawImage(_heatmapCanvas, 0, 0);
    drawingContext.restore();
}

function drawTrails() {
    if (!_trailEnabled || !_persistenceEnabled || _persistentBlobs.length === 0) return;
    noFill();
    for (let blob of _persistentBlobs) {
        if (blob.trail.length < 2 || blob.state === 'expired') continue;
        let r = red(blob.cor), g = green(blob.cor), b = blue(blob.cor);
        let len = min(blob.trail.length, _trailLength);
        let startIdx = blob.trail.length - len;
        beginShape();
        for (let i = startIdx; i < blob.trail.length; i++) {
            let t = (i - startIdx) / (len - 1); // 0=oldest, 1=newest
            let alpha = t * _trailOpacity * 255;
            let weight = 0.5 + t * 2.5;
            stroke(r, g, b, alpha);
            strokeWeight(weight);
            vertex(blob.trail[i].x, blob.trail[i].y);
        }
        endShape();
    }
}

function drawLines() {
    updateBlobMotion(); // lines are drawn before drawHeatmap — keep them in step
    if (globalThis.HODPoints?.joinsFace) return; // the face has its own lines, part to part
    if (trackedPoints.length < 2) return;
    let opacity = map(paramValues[2], 0, 100, 0, 255);
    let c = color(lineColor);
    let lr = red(c), lg = green(c), lb = blue(c);
    stroke(lr, lg, lb, opacity);
    strokeWeight(lineWeight);
    noFill();
    if (lineDashed) drawingContext.setLineDash([8, 4]);

    const turn = globalThis.HODPoints?.turn || 0;
    if (turn || connectionMode === 'near') {
        const points = trackedPoints.filter(p => p.state !== 'lost').slice(0, 160);
        const link = (p, q) => {
            stroke(lr, lg, lb, opacity * Math.min(_blobFade(p), _blobFade(q)));
            line(p.posicao.x, p.posicao.y, q.posicao.x, q.posicao.y);
        };
        if (turn) {
            points.sort((p, q) => stableHash01(p.id, turn) - stableHash01(q.id, turn));
            for (let i = 1; i < points.length; i++) link(points[i - 1], points[i]);
        } else {
            const near = new Map();
            for (const p of points) {
                let best = Infinity, target;
                for (const q of points) if (q !== p) {
                    const d = (p.posicao.x - q.posicao.x) ** 2 + (p.posicao.y - q.posicao.y) ** 2;
                    if (d < best) { best = d; target = q; }
                }
                if (target && near.get(target) !== p) link(p, target);
                near.set(p, target);
            }
        }
    } else if (connectionMode === 'mesh' && window.HODShapes) {
        const points = trackedPoints.filter(p => p.state !== 'lost').slice(0, 160);
        const xy = points.map(p => [p.posicao.x, p.posicao.y]);
        HODShapes.edges(xy, (a, b) => {
            stroke(lr, lg, lb, opacity * Math.min(_blobFade(points[a]), _blobFade(points[b])));
            line(xy[a][0], xy[a][1], xy[b][0], xy[b][1]);
        });
    } else if (connectionMode === 'hub') {
        // All lines route through canvas center
        let cx = width / 2, cy = height / 2;
        for (let p of trackedPoints) {
            line(p.posicao.x, p.posicao.y, cx, cy);
        }
    } else if (connectionMode === 'web') {
        // Connect nearby blobs (constellation/web look)
        let maxD = Math.min(width, height) * 0.3;
        let pts = trackedPoints;
        let len = Math.min(pts.length, 80); // cap for perf
        for (let i = 0; i < len; i++) {
            for (let j = i + 1; j < len; j++) {
                let dx = pts[i].posicao.x - pts[j].posicao.x;
                let dy = pts[i].posicao.y - pts[j].posicao.y;
                let d = Math.sqrt(dx*dx + dy*dy);
                if (d < maxD) {
                    let a = map(d, 0, maxD, opacity, 0) * Math.min(_blobFade(pts[i]), _blobFade(pts[j]));
                    stroke(lr, lg, lb, a);
                    line(pts[i].posicao.x, pts[i].posicao.y, pts[j].posicao.x, pts[j].posicao.y);
                }
            }
        }
    } else {
        // Chain mode (default — connect in point order)
        let curvatureLevel = lineStraight ? 0 : paramValues[3];
        beginShape();
        if (curvatureLevel === 0) {
            for (let p of trackedPoints) vertex(p.posicao.x, p.posicao.y);
        } else {
            let expFactor = pow(curvatureLevel / 100.0, 2.5);
            let chaosAmp = map(expFactor, 0, 1, 0, 120);
            let breakAmp = map(curvatureLevel, 60, 100, 0, 40);
            let timeFactor = frameCount * 0.01;
            curveVertex(trackedPoints[0].posicao.x, trackedPoints[0].posicao.y);
            for (let p of trackedPoints) {
                let nX1 = noise(p.posicao.x * 0.005, p.posicao.y * 0.005, timeFactor);
                let nY1 = noise(p.posicao.x * 0.005, p.posicao.y * 0.005, timeFactor + 100);
                let oX1 = map(nX1, 0, 1, -chaosAmp, chaosAmp);
                let oY1 = map(nY1, 0, 1, -chaosAmp, chaosAmp);
                let nX2 = noise(p.posicao.x * 0.1, p.posicao.y * 0.1, timeFactor + 200);
                let nY2 = noise(p.posicao.x * 0.1, p.posicao.y * 0.1, timeFactor + 300);
                let oX2 = map(nX2, 0, 1, -breakAmp, breakAmp);
                let oY2 = map(nY2, 0, 1, -breakAmp, breakAmp);
                curveVertex(p.posicao.x + oX1 + oX2, p.posicao.y + oY1 + oY2);
            }
            let last = trackedPoints[trackedPoints.length - 1];
            curveVertex(last.posicao.x, last.posicao.y);
        }
        endShape();
    }

    if (lineDashed) drawingContext.setLineDash([]);
}

function _blobFade(p) {
    return (p && p._fade !== undefined) ? p._fade : 1;
}

function drawPointInfo(p) {
    if (activeVizModes.size === 0) return;
    let f = _blobFade(p);
    if (f <= 0.01) return;
    if (f < 0.999) {
        // Fade labels with their box. globalAlpha isn't cached by p5, so set/restore it directly.
        let ctx = drawingContext, ga = ctx.globalAlpha;
        ctx.globalAlpha = ga * f;
        try { _drawPointInfoBody(p); } finally { ctx.globalAlpha = ga; }
        return;
    }
    _drawPointInfoBody(p);
}

// Draw labels on the composition so the preview, projector and capture agree.
// Sizes use a 720-pixel short edge. A larger export preserves their proportions.
const blobTagBounds = [];
function drawBlobTag(ctx, info, settings, x, y) {
    const unit = Math.max(1, Math.min(videoW, videoH)) / 720;
    const size = (settings?.size || 18) * unit;
    const lines = [
        [info.brand?.toUpperCase(), .72, 600],
        [info.name, 1, 600],
        [[info.material, info.size].filter(Boolean).join(' · '), .72, 400],
        [info.price, .8, 600]
    ].filter(([value]) => value?.trim());
    if (!lines.length) return y;
    const left = Math.max(0, videoX), right = Math.min(width, videoX + videoW);
    const top = Math.max(0, videoY), bottom = Math.min(height, videoY + videoH);
    const pad = Math.max(2, size * .22);
    const available = Math.max(1, right - left - 2 * pad);
    const font = line => line[2] + ' ' + (size * line[1]) + 'px Inter, sans-serif';
    ctx.save();
    try {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        let w = 0, h = 0;
        for (const line of lines) {
            ctx.font = font(line);
            w = Math.max(w, Math.min(available, ctx.measureText(line[0]).width));
            h += size * line[1] * 1.2;
        }
        x = Math.max(left + pad, Math.min(right - pad - w, x));
        y = Math.max(top + pad, Math.min(bottom - pad - h, y - size * .7));
        // Try the other sides of a nearby point before printing over an existing
        // label. If the frame is full, preserve every label at its original size.
        const gap = 2 * pad + 2 * unit;
        const options = [[x, y], [x - w - gap, y], [x, y - h - gap], [x, y + h + gap],
            [x - w - gap, y - h - gap], [x - w - gap, y + h + gap]];
        for (const [tx, ty] of options) {
            if (tx < left + pad || tx + w > right - pad || ty < top + pad || ty + h > bottom - pad) continue;
            if (blobTagBounds.some(r => tx < r.x + r.w + gap && tx + w + gap > r.x &&
                ty < r.y + r.h + gap && ty + h + gap > r.y)) continue;
            x = tx;
            y = ty;
            break;
        }
        blobTagBounds.push({ x, y, w, h });
        if (settings?.background) {
            ctx.fillStyle = 'rgba(9, 8, 12, .82)';
            ctx.fillRect(x - pad, y - pad, w + 2 * pad, h + 2 * pad);
        } else {
            ctx.shadowColor = 'rgba(0, 0, 0, .85)';
            ctx.shadowBlur = Math.max(1, size * .14);
            ctx.shadowOffsetY = unit;
        }
        ctx.fillStyle = settings?.color || '#fff';
        for (const line of lines) {
            ctx.font = font(line);
            const step = size * line[1] * 1.2;
            ctx.fillText(line[0], x, y + step / 2, available);
            y += step;
        }
        return y + pad + 10;
    } finally { ctx.restore(); }
}

function _drawPointInfoBody(p) {

    let colorSquareSize = 24;
    const ink = globalThis.HODPoints?.tag?.color;
    let fontColor = ink ? color(ink) : color(255, 200);
    let offsetX = p.posicao.x + 12;
    let curY = p.posicao.y + 4;
    let modes = [...activeVizModes].sort((a, b) => a - b);

    for (let vizMode of modes) {
        fill(fontColor); noStroke(); textSize(11);

        if (vizMode === 0) { // XY
            text(`x${p.posicao.x.toFixed(0)},y${p.posicao.y.toFixed(0)}`, offsetX, curY);
            curY += 14;
        }
        else if (vizMode === 1) { // RGB
            let r = red(p.cor), g = green(p.cor), b = blue(p.cor);
            text(`R:${r.toFixed(0)} G:${g.toFixed(0)} B:${b.toFixed(0)}`, offsetX, curY);
            curY += 4;
            fill(p.cor); rectMode(CORNER);
            rect(offsetX, curY, colorSquareSize, colorSquareSize);
            curY += colorSquareSize + 6;
        }
        else if (vizMode === 2) { // COLOR (merged: hue + sat + bri + hex + palette)
            let _h = hue(p.cor).toFixed(0);
            let _s = saturation(p.cor).toFixed(0);
            let _b = brightness(p.cor).toFixed(0);
            let _rr = red(p.cor), _gg = green(p.cor), _bb = blue(p.cor);
            let _hex = '#' + [_rr, _gg, _bb].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
            text(`H:${_h}\u00B0 S:${_s}% B:${_b}%`, offsetX, curY);
            curY += 13;
            text(_hex, offsetX, curY);
            curY += 4;
            fill(p.cor); rectMode(CORNER);
            rect(offsetX, curY, 24, 12);
            curY += 18;
        }
        else if (vizMode === 3) { // TXT
            text(p.dynamicWord, offsetX, curY);
            curY += 14;
        }
        else if (vizMode === 8) { // TAG
            curY = drawBlobTag(drawingContext, productInfo, globalThis.HODPoints?.tag, offsetX, curY);
        }
        else if (vizMode === 14) { // ID (persistent blob ID)
            if (_persistenceEnabled && p.id !== undefined) {
                push();
                fill(0, 255, 200, 220); noStroke(); textSize(13); textStyle(BOLD);
                text(`#${p.id}`, offsetX, curY);
                textStyle(NORMAL);
                // Show state indicator
                if (p.state === 'lost') {
                    fill(255, 100, 100, 180); textSize(8);
                    text('LOST', offsetX + 40, curY);
                } else if (p.state === 'new') {
                    fill(100, 255, 100, 180); textSize(8);
                    text('NEW', offsetX + 40, curY);
                } else if (p.reviveFlash > 0) {
                    fill(255, 200, 0, 180); textSize(8);
                    text('REVIVED', offsetX + 40, curY);
                }
                pop();
                curY += 16;
            }
        }
        else if (vizMode === 13) { // VEL (velocity vectors)
            if (_persistenceEnabled && p.velocity) {
                push();
                let speed = p.velocity.mag();
                if (speed > 0.5) {
                    stroke(0, 255, 200, 180); strokeWeight(2); noFill();
                    let arrowLen = speed * 3;
                    let ax = p.posicao.x + p.velocity.x / speed * arrowLen;
                    let ay = p.posicao.y + p.velocity.y / speed * arrowLen;
                    line(p.posicao.x, p.posicao.y, ax, ay);
                    // Arrowhead
                    let angle = atan2(p.velocity.y, p.velocity.x);
                    let headLen = min(8, arrowLen * 0.3);
                    line(ax, ay, ax - headLen * cos(angle - 0.4), ay - headLen * sin(angle - 0.4));
                    line(ax, ay, ax - headLen * cos(angle + 0.4), ay - headLen * sin(angle + 0.4));
                }
                noStroke(); fill(0, 255, 200, 180); textSize(9);
                text(`${speed.toFixed(1)}px/f`, offsetX, curY);
                pop();
                curY += 14;
            }
        }
    }
}

// ── BLOB STYLE RENDERING ──────────────────────────

function drawBlobStyle(p, w, h, tbc, alpha, weight) {
    let f = _blobFade(p);
    if (f <= 0.01) return;
    if (f < 0.999) {
        // Fade in/out instead of popping (covers styles that ignore alpha, e.g. win2k).
        let ctx = drawingContext, ga = ctx.globalAlpha;
        ctx.globalAlpha = ga * f;
        try { _drawBlobStyleBody(p, w, h, tbc, alpha, weight); } finally { ctx.globalAlpha = ga; }
        return;
    }
    _drawBlobStyleBody(p, w, h, tbc, alpha, weight);
}

function _drawBlobStyleBody(p, w, h, tbc, alpha, weight) {
    let r = red(tbc), g = green(tbc), b = blue(tbc);
    let a = alpha !== undefined ? alpha : 255;
    let wt = weight || trackBoxWeight;
    let px = p.posicao.x, py = p.posicao.y;

    switch (blobStyle) {
        case 'email':    break; // A single email is drawn after the blob loop.
        case 'none':     break; // no border drawn
        case 'lframe':   _drawLFrame(px, py, w, h, r, g, b, a, wt); break;
        case 'crossed':
            stroke(r, g, b, a); strokeWeight(wt); noFill(); rectMode(CENTER);
            rect(px, py, w, h);
            strokeWeight(wt * .72);
            line(px - w / 2, py - h / 2, px + w / 2, py + h / 2);
            line(px - w / 2, py + h / 2, px + w / 2, py - h / 2);
            break;
        case 'xframe':   _drawXFrame(px, py, w, h, r, g, b, a, wt); break;
        case 'scope':    _drawScope(px, py, w, h, r, g, b, a, wt); break;
        case 'retro':    window.HODPoints?.retroFrame(drawingContext, p, w, h); break;
        case 'win2k':    _drawWin2K(px, py, w, h, r, g, b, a, wt, p); break;
        case 'grid':     _drawGrid(px, py, w, h, r, g, b, a, wt); break;
        case 'glow':     _drawGlow(px, py, w, h, r, g, b, a, wt); break;
        case 'particle': _drawParticleSpawn(px, py, r, g, b); break;
        case 'label2':   _drawLabel2(px, py, w, h, r, g, b, a, wt, p); break;
        case 'backdrop': _drawBackdrop(px, py, w, h, r, g, b, a); break;
        default: // box
            stroke(r, g, b, a); noFill(); strokeWeight(wt); rectMode(CENTER);
            rect(px, py, w, h);
    }
}

function _drawLFrame(px, py, w, h, r, g, b, a, wt) {
    let x1 = px - w/2, y1 = py - h/2;
    let x2 = px + w/2, y2 = py + h/2;
    let len = Math.min(w, h) * 0.25;
    stroke(r, g, b, a); strokeWeight(wt); noFill();
    // Top-left
    line(x1, y1, x1 + len, y1); line(x1, y1, x1, y1 + len);
    // Top-right
    line(x2, y1, x2 - len, y1); line(x2, y1, x2, y1 + len);
    // Bottom-left
    line(x1, y2, x1 + len, y2); line(x1, y2, x1, y2 - len);
    // Bottom-right
    line(x2, y2, x2 - len, y2); line(x2, y2, x2, y2 - len);
}

function _drawXFrame(px, py, w, h, r, g, b, a, wt) {
    let hw = w/2, hh = h/2;
    stroke(r, g, b, a); strokeWeight(wt); noFill();
    // Diagonals from corners
    line(px - hw, py - hh, px + hw, py + hh);
    line(px + hw, py - hh, px - hw, py + hh);
    // Center diamond
    let d = Math.min(w, h) * 0.15;
    line(px - d, py, px, py - d); line(px, py - d, px + d, py);
    line(px + d, py, px, py + d); line(px, py + d, px - d, py);
}

function _drawScope(px, py, w, h, r, g, b, a, wt) {
    let rad = Math.min(w, h) / 2;
    stroke(r, g, b, a); strokeWeight(wt); noFill();
    ellipse(px, py, rad * 2, rad * 2);
    // Crosshair with gap
    let ext = rad * 1.3, gap = rad * 0.3;
    line(px - ext, py, px - gap, py); line(px + gap, py, px + ext, py);
    line(px, py - ext, px, py - gap); line(px, py + gap, px, py + ext);
    // Tick marks
    let tk = rad * 0.1;
    strokeWeight(wt * 0.6);
    line(px - rad, py - tk, px - rad, py + tk);
    line(px + rad, py - tk, px + rad, py + tk);
    line(px - tk, py - rad, px + tk, py - rad);
    line(px - tk, py + rad, px + tk, py + rad);
    // Center dot
    fill(r, g, b, a); noStroke(); circle(px, py, 3);
}

function _drawWin2K(px, py, w, h, r, g, b, a, wt, pt) {
    // Enforce minimum size for Win2K chrome
    w = Math.max(w, 80); h = Math.max(h, 50);
    let ctx = drawingContext;
    let x = px - w/2, y = py - h/2;
    let titleH = Math.min(20, Math.max(14, h * 0.18));
    ctx.save();

    // Outer 3D raised border
    ctx.lineWidth = 1;
    // Highlight (top-left)
    ctx.strokeStyle = '#FFFFFF';
    ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y); ctx.lineTo(x + w, y); ctx.stroke();
    // Shadow (bottom-right)
    ctx.strokeStyle = '#404040';
    ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.stroke();
    // Inner highlight
    ctx.strokeStyle = '#D4D0C8';
    ctx.beginPath(); ctx.moveTo(x+1, y+h-1); ctx.lineTo(x+1, y+1); ctx.lineTo(x+w-1, y+1); ctx.stroke();
    // Inner shadow
    ctx.strokeStyle = '#808080';
    ctx.beginPath(); ctx.moveTo(x+w-1, y+1); ctx.lineTo(x+w-1, y+h-1); ctx.lineTo(x+1, y+h-1); ctx.stroke();

    // Title bar gradient (classic Windows 2000 blue)
    let grad = ctx.createLinearGradient(x+2, 0, x+w-2, 0);
    grad.addColorStop(0, '#0A246A');
    grad.addColorStop(1, '#A6CAF0');
    ctx.fillStyle = grad;
    ctx.fillRect(x+2, y+2, w-4, titleH);

    // Title text
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold ' + Math.round(titleH * 0.65) + 'px Tahoma, "MS Sans Serif", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let title = pt.dynamicWord || ('blob_' + Math.round(px) + '.exe');
    ctx.fillText(title, x+4, y+2+titleH/2, w-50);

    // Window buttons: close, maximize, minimize
    let bs = Math.min(titleH - 4, 14);
    let by = y + 2 + (titleH - bs) / 2;
    // Close (X)
    let bx = x + w - 4 - bs;
    _win2kButton(ctx, bx, by, bs);
    ctx.strokeStyle = '#000000'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx+3, by+3); ctx.lineTo(bx+bs-3, by+bs-3);
    ctx.moveTo(bx+bs-3, by+3); ctx.lineTo(bx+3, by+bs-3);
    ctx.stroke();
    // Maximize
    bx -= bs + 2;
    _win2kButton(ctx, bx, by, bs);
    ctx.strokeStyle = '#000000'; ctx.lineWidth = 1;
    ctx.strokeRect(bx+3, by+3, bs-6, bs-6);
    ctx.fillStyle = '#000000'; ctx.fillRect(bx+3, by+3, bs-6, 2);
    // Minimize
    bx -= bs + 2;
    _win2kButton(ctx, bx, by, bs);
    ctx.fillStyle = '#000000'; ctx.fillRect(bx+3, by+bs-5, bs-6, 2);

    // Client area background (semi-transparent gray)
    ctx.fillStyle = 'rgba(192,192,192,0.15)';
    ctx.fillRect(x+2, y+2+titleH, w-4, h-4-titleH);

    ctx.restore();
}

function _win2kButton(ctx, x, y, sz) {
    ctx.fillStyle = '#C0C0C0';
    ctx.fillRect(x, y, sz, sz);
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, y+sz); ctx.lineTo(x, y); ctx.lineTo(x+sz, y); ctx.stroke();
    ctx.strokeStyle = '#808080';
    ctx.beginPath(); ctx.moveTo(x+sz, y); ctx.lineTo(x+sz, y+sz); ctx.lineTo(x, y+sz); ctx.stroke();
}

function _drawGrid(px, py, w, h, r, g, b, a, wt) {
    let x1 = px - w/2, y1 = py - h/2;
    stroke(r, g, b, a); strokeWeight(wt); noFill(); rectMode(CORNER);
    rect(x1, y1, w, h);
    // 3×3 grid lines
    stroke(r, g, b, a * 0.4); strokeWeight(wt * 0.5);
    for (let i = 1; i < 3; i++) {
        let gx = x1 + (w * i / 3);
        let gy = y1 + (h * i / 3);
        line(gx, y1, gx, y1 + h);
        line(x1, gy, x1 + w, gy);
    }
    // Center crosshair
    stroke(r, g, b, a * 0.6); strokeWeight(wt * 0.3);
    let cx = px, cy = py, m = Math.min(w, h) * 0.08;
    line(cx - m, cy, cx + m, cy); line(cx, cy - m, cx, cy + m);
}

function _drawGlow(px, py, w, h, r, g, b, a, wt) {
    let ctx = drawingContext;
    ctx.save();
    ctx.shadowColor = 'rgba(' + r + ',' + g + ',' + b + ',' + (a/255) + ')';
    ctx.shadowBlur = Math.max(15, Math.min(w, h) * 0.3);
    ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    ctx.strokeStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + (a/255) + ')';
    ctx.lineWidth = wt;
    // Draw twice for stronger glow
    ctx.strokeRect(px - w/2, py - h/2, w, h);
    ctx.strokeRect(px - w/2, py - h/2, w, h);
    ctx.restore();
}

function _drawParticleSpawn(px, py, r, g, b) {
    if (_blobParticles.length < _MAX_PARTICLES) {
        for (let i = 0; i < 2; i++) {
            let angle = Math.random() * Math.PI * 2;
            let speed = 0.5 + Math.random() * 2;
            _blobParticles.push({
                x: px, y: py,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                life: 1.0,
                decay: 0.008 + Math.random() * 0.02,
                r: r, g: g, b: b,
                sz: 2 + Math.random() * 4
            });
        }
    }
}

function _updateBlobParticles() {
    let ctx = drawingContext;
    for (let i = _blobParticles.length - 1; i >= 0; i--) {
        let pt = _blobParticles[i];
        pt.x += pt.vx; pt.y += pt.vy;
        pt.vy += 0.02; // slight gravity
        pt.life -= pt.decay;
        if (pt.life <= 0) {
            _blobParticles[i] = _blobParticles[_blobParticles.length - 1];
            _blobParticles.pop();
            continue; // swapped element already processed (reverse loop)
        }
        ctx.fillStyle = 'rgba(' + pt.r + ',' + pt.g + ',' + pt.b + ',' + (pt.life * 0.8) + ')';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.sz * pt.life, 0, Math.PI * 2);
        ctx.fill();
    }
}

// ── LABEL2 style — pill chip with ID + coordinates ──────────
function _drawLabel2(px, py, w, h, r, g, b, a, wt, pt) {
    let ctx = drawingContext;
    ctx.save();
    let idText = '#' + (pt.id !== undefined ? pt.id : '?');
    let coordText = Math.round(px) + ',' + Math.round(py);
    let label = idText + '  ' + coordText;
    let fontSize = Math.max(11, Math.min(w, h) * 0.3);
    ctx.font = '600 ' + Math.round(fontSize) + 'px "Commit Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let tm = ctx.measureText(label);
    let padX = 10, padY = 5;
    let bgW = tm.width + padX * 2;
    let bgH = fontSize + padY * 2;
    let rad = bgH / 2; // pill radius
    // Pill background
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath();
    ctx.moveTo(px - bgW / 2 + rad, py - bgH / 2);
    ctx.lineTo(px + bgW / 2 - rad, py - bgH / 2);
    ctx.arcTo(px + bgW / 2, py - bgH / 2, px + bgW / 2, py, rad);
    ctx.arcTo(px + bgW / 2, py + bgH / 2, px + bgW / 2 - rad, py + bgH / 2, rad);
    ctx.lineTo(px - bgW / 2 + rad, py + bgH / 2);
    ctx.arcTo(px - bgW / 2, py + bgH / 2, px - bgW / 2, py, rad);
    ctx.arcTo(px - bgW / 2, py - bgH / 2, px - bgW / 2 + rad, py - bgH / 2, rad);
    ctx.closePath();
    ctx.fill();
    // Pill border
    ctx.strokeStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255 * 0.6) + ')';
    ctx.lineWidth = 1;
    ctx.stroke();
    // Text
    ctx.fillStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255) + ')';
    ctx.fillText(label, px, py + 1);
    ctx.restore();
}

// ── BACKDROP style — semi-transparent filled rectangle ──────
function _drawBackdrop(px, py, w, h, r, g, b, a) {
    let ctx = drawingContext;
    ctx.save();
    ctx.fillStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255 * 0.4) + ')';
    ctx.fillRect(px - w / 2, py - h / 2, w, h);
    // Subtle border
    ctx.strokeStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255 * 0.2) + ')';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - w / 2, py - h / 2, w, h);
    ctx.restore();
}
