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

// WCAG flashes on screen: pairs of opposing 10% changes. A change counts when the picture moved 10% or
// more within 300 ms (a slow fade is not a flash). Returns the most flashes seen in any one second.
function maxFlashesPerSecond(values) {
  const times = []; let last = 0, most = 0;
  values.forEach((v, f) => {
    let dir = 0;
    for (let k = 1; k <= 18 && f - k >= 0; k++) { const d = v - values[f - k]; if (Math.abs(d) >= 0.1) { dir = Math.sign(d); break; } }
    const t = f * 1000 / 60;
    if (dir && dir !== last) { times.push(t); last = dir; }
    while (times.length && t - times[0] > 1000) times.shift();
    most = Math.max(most, Math.floor(times.length / 2));
  });
  return most;
}
const strobe = (hz, lo, hi, n = 600) => { const half = 60 / hz / 2, frames = []; for (let f = 0; f < n; f++) frames.push(one(Math.floor(f / half) % 2 ? hi : lo)); return frames; };

test('an 8 Hz white/black strobe never shows more than 3 flashes a second, then settles', () => {
  const out = run(strobe(8, 0, 1, 240));
  assert.ok(maxFlashesPerSecond(out.map(o => o.luma)) <= 3);
  assert.ok(swing(out, 180) < 0.1, `swing ${swing(out, 180)}`);   // the last second wobbles under 10%
});

test('a small 8 Hz strobe (15%) is softened once it passes 3 flashes a second', () => {
  const out = run(strobe(8, 0.4, 0.55, 240));
  assert.ok(maxFlashesPerSecond(out.map(o => o.luma)) <= 3);
  assert.ok(swing(out, 120) < 0.1, `swing ${swing(out, 120)}`);
});

test('a 3 Hz strobe is within WCAG (3 flashes a second) and passes untouched', () => {
  const out = run(strobe(3, 0.2, 0.8, 240));
  assert.ok(out.every(o => o.hold === 0));
});

test('beat pulses at 2 a second pass at full strength', () => {
  // a box swells for 150 ms on each beat at 120 bpm, lighting its area by 30%
  const frames = []; for (let f = 0; f < 600; f++) frames.push(one(f % 30 < 9 ? 0.7 : 0.4));
  assert.ok(run(frames).every(o => o.hold === 0));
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

test('a cut and a quick cut back is one flash, which WCAG allows', () => {
  const frames = []; for (let f = 0; f < 60; f++) frames.push(one(f >= 10 && f < 16 ? 0.9 : 0.1)); // 100 ms
  assert.ok(run(frames).every(o => o.hold === 0));
});

test('after flicker stops the limit lets go without a jump', () => {
  const frames = [];
  for (let f = 0; f < 60; f++) frames.push(one(Math.floor(f / 4) % 2 ? 0.7 : 0.4)); // 1 s of flicker
  for (let f = 0; f < 240; f++) frames.push(one(0.4));                             // then still
  const out = run(frames);
  const f0 = out.findIndex(o => o.hold > 0);
  assert.ok(f0 > 0, 'flicker was never limited');
  for (let f = f0 + 1; f < out.length; f++) assert.ok(Math.abs(out[f].luma - out[f - 1].luma) <= 0.6 / 60 + 1e-6 || out[f].hold === 0 && Math.abs(out[f].luma - out[f - 1].luma) < 0.021, `jump at ${f}`);
  assert.ok(Math.abs(out.at(-1).luma - 0.4) < 1e-6, 'never caught up');
});

for (const hz of [2, 2.5, 3, 4, 6, 10, 15, 20, 30]) {
  for (const amp of [0.12, 0.2, 0.5, 1]) {
    test(`a ${hz} Hz strobe of ${amp * 100}% never shows more than 3 flashes in a second`, () => {
      const frames = strobe(hz, 0.5 - amp / 2, 0.5 + amp / 2);
      const out = run(frames);
      assert.ok(maxFlashesPerSecond(out.map(o => o.luma)) <= 3, `${maxFlashesPerSecond(out.map(o => o.luma))} flashes in a second`);
      if (hz <= 3) assert.ok(out.every(o => o.hold === 0), 'a strobe within WCAG was held');
      else assert.ok(swing(out, out.length - 60) < 0.1, `still swinging ${swing(out, out.length - 60)}`);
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
