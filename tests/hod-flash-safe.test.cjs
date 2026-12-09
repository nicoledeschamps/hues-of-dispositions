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
