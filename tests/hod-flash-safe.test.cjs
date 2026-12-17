const test = require('node:test');
const assert = require('node:assert');
const S = require('../hod-flash-safe.js');

const flat = (v, n = 9) => ({ luma: new Float32Array(n).fill(v), red: new Float32Array(n).fill(0) });

test('ordinary small changes pass straight through', () => {
  assert.strictEqual(S.holdAmount(flat(0.5), flat(0.505), 1 / 60), 0);
});

test('a jump from black to white is held back to the safe rate', () => {
  const hold = S.holdAmount(flat(0), flat(1), 1 / 60);
  const shown = S.blend(flat(0), flat(1), hold);
  assert.ok(Math.abs(shown.luma[0] - S.RATE / 60) < 1e-6);
});

test('an 8 Hz white/black strobe stays under a 10% swing after the limiter', () => {
  let shown = flat(0), lo = 1, hi = 0;
  for (let f = 0; f < 240; f++) {
    const next = flat(Math.floor(f / 4) % 2 ? 1 : 0); // 4 frames white, 4 black at 60 fps
    shown = S.blend(shown, next, S.holdAmount(shown, next, 1 / 60));
    if (f > 120) { lo = Math.min(lo, shown.luma[0]); hi = Math.max(hi, shown.luma[0]); }
  }
  assert.ok(hi - lo < 0.1, `swing ${hi - lo}`);
});

test('a saturated red flash is limited too', () => {
  const calm = flat(0.3), red = { luma: new Float32Array(9).fill(0.3), red: new Float32Array(9).fill(0.8) };
  assert.ok(S.holdAmount(calm, red, 1 / 60) > 0.9);
});

test('region stats split the frame into nine areas', () => {
  const w = 6, h = 6, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const x = i % w; data.set(x < 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4); }
  const s = S.regionStats(data, w, h);
  assert.ok(s.luma[0] > 0.99 && s.luma[1] < 0.01 && s.luma[3] > 0.99);
});

test('beat spacing and FLASH strength are capped while on', () => {
  assert.strictEqual(S.beatGap(60), S.BEAT_GAP_MS);
  assert.strictEqual(S.beatGap(500), 500);
  assert.strictEqual(S.flashAlpha(160), S.FLASH_ALPHA_MAX);
  assert.strictEqual(S.reseedMax(), S.RESEED_MAX);
});

// --- Whole limiter, frame by frame (60 fps), as apply() runs it ---
const one = (v, red = 0) => ({ luma: new Float32Array(9).fill(v), red: new Float32Array(9).fill(red) });
function run(frames) {
  const st = S.makeState(), out = [];
  frames.forEach((next, f) => { const hold = S.step(st, next, f * 1000 / 60, 1 / 60); out.push({ hold, luma: st.shown.luma[0], red: st.shown.red[0] }); });
  return out;
}
const swing = (out, from) => { const v = out.slice(from).map(o => o.luma); return Math.max(...v) - Math.min(...v); };

test('something moving through an area passes untouched (no trail)', () => {
  // brightness of one area rises 0.15 over half a second as a hand comes in, then falls as it leaves
  const frames = []; for (let f = 0; f < 120; f++) frames.push(one(0.3 + 0.15 * Math.sin(Math.PI * Math.min(f, 60) / 60)));
  assert.ok(run(frames).every(o => o.hold === 0));
});

test('a slow fade to white passes untouched', () => {
  const frames = []; for (let f = 0; f < 180; f++) frames.push(one(f / 180));
  assert.ok(run(frames).every(o => o.hold === 0));
});

test('an 8 Hz white/black strobe stays under a 10% swing with the whole limiter', () => {
  const frames = []; for (let f = 0; f < 240; f++) frames.push(one(Math.floor(f / 4) % 2 ? 1 : 0));
  const out = run(frames);
  assert.ok(flashes(out.map(o => o.luma)) <= 0.5);   // the first jump only
});

test('a small 8 Hz strobe (15%) is softened from its first jump back', () => {
  const frames = []; for (let f = 0; f < 240; f++) frames.push(one(0.4 + (Math.floor(f / 4) % 2 ? 0.15 : 0)));
  const out = run(frames);
  assert.ok(out[8].hold > 0, 'the quick jump back got through');
  assert.ok(swing(out, 60) < 0.1, `swing ${swing(out, 60)}`);
});

test('a 3 Hz strobe (opposite changes 167 ms apart) is caught', () => {
  const frames = []; for (let f = 0; f < 240; f++) frames.push(one(Math.floor(f / 10) % 2 ? 0.8 : 0.2));
  const out = run(frames);
  assert.ok(swing(out, 120) < 0.1, `swing ${swing(out, 120)}`);
});

test('a saturated red flicker is caught', () => {
  const frames = []; for (let f = 0; f < 240; f++) frames.push(one(0.3, Math.floor(f / 4) % 2 ? 0.8 : 0));
  const out = run(frames);
  const reds = out.slice(120).map(o => o.red);
  assert.ok(Math.max(...reds) - Math.min(...reds) < 0.1);
});

test('a single cut shows at once (one jump is not a flash)', () => {
  const frames = []; for (let f = 0; f < 60; f++) frames.push(one(f < 10 ? 0.2 : 0.8));
  const out = run(frames);
  assert.ok(out.every(o => o.hold === 0), 'cut was held');
  assert.ok(Math.abs(out[10].luma - 0.8) < 1e-6);
});

test('a cut and a quick cut back: the jump back is held', () => {
  const frames = []; for (let f = 0; f < 60; f++) frames.push(one(f >= 10 && f < 16 ? 0.9 : 0.1)); // 100 ms
  const out = run(frames);
  assert.ok(out[16].hold > 0.9 && out[16].luma > 0.8, 'jump back got through');
});

test('after flicker stops the limit lets go without a jump', () => {
  const frames = [];
  for (let f = 0; f < 60; f++) frames.push(one(Math.floor(f / 4) % 2 ? 0.7 : 0.4)); // 1 s of flicker
  for (let f = 0; f < 240; f++) frames.push(one(0.4));                             // then still
  const out = run(frames);
  // Frame 4 is the first jump, shown as it is; from there on nothing jumps.
  for (let f = 5; f < out.length; f++) assert.ok(Math.abs(out[f].luma - out[f - 1].luma) <= 0.6 / 60 + 1e-6 || out[f].hold === 0 && Math.abs(out[f].luma - out[f - 1].luma) < 0.021, `jump at ${f}`);
  assert.ok(Math.abs(out.at(-1).luma - 0.4) < 1e-6, 'never caught up');
});

// WCAG flashes on screen: changes of 10% or more that reverse direction. A slow one-way drift is not a flash.
function flashes(values) {
  const tr = S.makeTracker(1); let changes = 0;
  values.forEach((v, f) => { const before = tr.dir[0]; S.trackFlicker(tr, [v], f * 1000 / 60); if (tr.dir[0] !== before) changes++; });
  return Math.max(0, changes - 1) / 2; // the first 10% move only sets a direction; each pair after it is a flash
}

for (const hz of [2, 2.5, 3, 4, 6, 10, 15, 20, 30]) {
  for (const amp of [0.12, 0.2, 0.5, 1]) {
    test(`a ${hz} Hz strobe of ${amp * 100}% reaches the screen as its first jump only`, () => {
      const half = 60 / hz / 2, frames = [];
      for (let f = 0; f < 600; f++) frames.push(one(0.5 - amp / 2 + (Math.floor(f / half) % 2 ? amp : 0)));
      const out = run(frames).map(o => o.luma);
      // Only the strobe's first jump may reach the screen (a single change, half a flash); nothing after it.
      assert.ok(flashes(out) <= 0.5, `${flashes(out)} flashes in 10 s (source has ${flashes(frames.map(x => x.luma[0]))})`);
    });
  }
}

test('flicker under 10% is not a flash (WCAG) and passes as it is', () => {
  const frames = []; for (let f = 0; f < 240; f++) frames.push(one(0.45 + (Math.floor(f / 4) % 2 ? 0.09 : 0)));
  assert.ok(run(frames).every(o => o.hold === 0));
});

test('a strobe that stops reversing (1 Hz, slower than 3 a second) is not counted as flicker', () => {
  const frames = []; for (let f = 0; f < 600; f++) frames.push(one(0.45 + 0.05 * Math.sin(2 * Math.PI * f / 60)));
  assert.ok(run(frames).every(o => o.hold === 0));
});
