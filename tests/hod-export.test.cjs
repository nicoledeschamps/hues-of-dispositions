const test = require('node:test');
const assert = require('node:assert');
const X = require('../hod-export.js');

test('source keeps the video size, even numbers', () => {
  assert.deepStrictEqual(X.outputSize('source', 1081, 1921), { w: 1082, h: 1922 });
});
test('1080p sets the short side and keeps the shape (portrait and wide)', () => {
  assert.deepStrictEqual(X.outputSize('1080', 720, 1280), { w: 1080, h: 1920 });
  assert.deepStrictEqual(X.outputSize('1080', 3840, 2160), { w: 1920, h: 1080 });
  assert.deepStrictEqual(X.outputSize('720', 1920, 1080), { w: 1280, h: 720 });
});
test('4K never goes past 3840 on the long side', () => {
  const s = X.outputSize('4k', 1080, 1920);
  assert.ok(Math.max(s.w, s.h) <= 3840);
  assert.strictEqual(s.w / 2 % 1, 0);
});
test('no size without a video', () => { assert.strictEqual(X.outputSize('source', 0, 0), null); });
test('chosen format is tried first, with a fallback', () => {
  assert.strictEqual(X.pickMime('mp4', (m) => m.startsWith('video/mp4')), 'video/mp4;codecs=avc1,opus');
  assert.strictEqual(X.pickMime('mp4', (m) => m.startsWith('video/webm')), 'video/webm;codecs=vp9,opus');
  assert.strictEqual(X.pickMime('webm', () => true), 'video/webm;codecs=vp9,opus');
});
test('quality changes the bitrate', () => {
  const d = X.bitrate('draft', 1920, 1080), h = X.bitrate('high', 1920, 1080), m = X.bitrate('max', 1920, 1080);
  assert.ok(d < h && h < m);
});
test('30 fps pacer takes every other 60 fps frame', () => {
  const due = X.makePacer(30); let n = 0;
  for (let i = 0; i < 120; i++) if (due(i * 1000 / 60)) n++;
  assert.ok(n >= 59 && n <= 61, String(n));
});
test('60 fps pacer takes every frame', () => {
  const due = X.makePacer(60); let n = 0;
  for (let i = 0; i < 120; i++) if (due(i * 1000 / 60)) n++;
  assert.ok(n >= 118, String(n));
});
