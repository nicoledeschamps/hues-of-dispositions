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

// ---------- long takes ----------
const fakeWritable = (opts = {}) => {
  const w = { written: [], closed: false, aborted: false };
  w.write = async (b) => { await new Promise((r) => setTimeout(r, opts.delay || 0)); if (opts.failAt != null && w.written.length === opts.failAt) throw new Error('disk full'); w.written.push(b); };
  w.close = async () => { w.closed = true; };
  w.abort = async () => { w.aborted = true; };
  return w;
};
const chunk = (n, tag) => { const b = new Blob([Buffer.alloc(n, tag || 1)]); return b; };

test('file take: every chunk is written in order, nothing kept, file closed on finish', async () => {
  const w = fakeWritable({ delay: 2 });
  const sink = X.makeTakeSink({ writable: w });
  const parts = [chunk(10, 1), chunk(20, 2), chunk(30, 3)];
  parts.forEach((p) => sink.add(p));
  sink.add(new Blob([]));                       // empty chunks are skipped
  const res = await sink.finish('video/webm');
  assert.strictEqual(sink.toFile, true);
  assert.deepStrictEqual(w.written, parts);
  assert.strictEqual(w.closed, true);
  assert.strictEqual(res.blob, null);
  assert.strictEqual(res.bytes, 60);
  assert.strictEqual(res.error, null);
});

test('file take: a failed write is reported once, what reached the disk is kept, later chunks are dropped', async () => {
  const w = fakeWritable({ failAt: 1 }); let errors = 0;
  const sink = X.makeTakeSink({ writable: w, onError: () => { errors++; } });
  sink.add(chunk(5)); sink.add(chunk(5)); sink.add(chunk(5));
  const res = await sink.finish('video/webm');
  sink.add(chunk(5));
  assert.strictEqual(errors, 1);
  assert.strictEqual(w.closed, true);      // closing keeps the first chunk; abort would discard it
  assert.strictEqual(w.aborted, false);
  assert.strictEqual(res.kept, true);
  assert.strictEqual(res.bytes, 5);        // counts only what was actually written
  assert.ok(res.error && /disk full/.test(res.error.message));
});

test('file take: a failure before anything was written saves nothing and says so', async () => {
  const w = fakeWritable({ failAt: 0 });
  const sink = X.makeTakeSink({ writable: w });
  sink.add(chunk(5)); sink.add(chunk(5));
  const res = await sink.finish('video/webm');
  assert.strictEqual(w.aborted, true);
  assert.strictEqual(res.kept, false);
  assert.strictEqual(res.bytes, 0);
});

test('memory take: one blob at the end, and the limit fires once', async () => {
  let hits = 0;
  const sink = X.makeTakeSink({ limit: 25, onLimit: () => { hits++; } });
  sink.add(chunk(10)); sink.add(chunk(10)); assert.strictEqual(hits, 0);
  sink.add(chunk(10)); sink.add(chunk(10));
  assert.strictEqual(hits, 1);
  const res = await sink.finish('video/mp4');
  assert.strictEqual(sink.toFile, false);
  assert.strictEqual(res.blob.size, 40);
  assert.strictEqual(res.blob.type, 'video/mp4');
});

test('memory limit is about 1.5 GB and the time estimate follows the bitrate', () => {
  assert.strictEqual(X.MEMORY_LIMIT, 1.5 * 1024 ** 3);
  const fourK = X.bitrate('high', 3840, 2160), hd = X.bitrate('high', 1920, 1080);
  assert.ok(X.memorySeconds(fourK) < X.memorySeconds(hd));
  assert.ok(X.memorySeconds(fourK) > 60 && X.memorySeconds(fourK) < 300, String(X.memorySeconds(fourK)));
  assert.strictEqual(X.aboutTime(45), 'about 45 s');
  assert.strictEqual(X.aboutTime(600), 'about 10 min');
});

test('take names carry the date and extension', () => {
  assert.strictEqual(X.takeName('mp4', new Date(2026, 0, 2, 3, 4, 5)), 'hues-of-dispositions-2026-01-02_030405.mp4');
});
test('sizes read as MB, or GB from 1 GB up', () => {
  assert.strictEqual(X.mb(1.5 * 1048576), '1.5 MB');
  assert.strictEqual(X.mb(X.MEMORY_LIMIT), '1.5 GB');
});
