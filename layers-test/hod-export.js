/* Export: the Render Settings (size, format, frame rate, quality) and the Record / Save buttons.
   hod-core.js asks this file what size, format and bitrate to record at, and whether to send a frame now.
   The pure helpers are exported for node tests; the button wiring only runs in a browser. */
(function (root) {
  'use strict';

  const SIZES = { source: 0, 720: 720, 1080: 1080, '4k': 2160 };   // short side in pixels (0 = the video's own size)
  const QUALITY = { draft: 6, high: 16, max: 28 };                   // bits per pixel per second
  const MIN_BITRATE = { draft: 4e6, high: 20e6, max: 40e6 };
  const MAX_SIDE = 3840;

  const even = (n) => Math.max(2, Math.round(n / 2) * 2);

  // Output size for a source of srcW x srcH. A preset sets the short side and keeps the shape.
  function outputSize(choice, srcW, srcH) {
    if (!(srcW > 0) || !(srcH > 0)) return null;
    const shortSide = SIZES[choice] || 0;
    let scale = shortSide ? shortSide / Math.min(srcW, srcH) : 1;
    scale = Math.min(scale, MAX_SIDE / Math.max(srcW, srcH));
    return { w: even(srcW * scale), h: even(srcH * scale) };
  }

  // Formats to try, the chosen one first. The browser picks the first it supports.
  function mimeOrder(format) {
    const mp4 = ['video/mp4;codecs=avc1,opus', 'video/mp4'];
    const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return format === 'mp4' ? mp4.concat(webm) : webm.concat(mp4);
  }

  function pickMime(format, isSupported) {
    const list = mimeOrder(format);
    return list.find((m) => { try { return isSupported(m); } catch (_) { return false; } }) || 'video/webm';
  }

  function bitrate(quality, w, h) {
    const q = QUALITY[quality] ? quality : 'high';
    return Math.max(MIN_BITRATE[q], Math.round(w * h * QUALITY[q]));
  }

  function clampFps(n) { n = Math.round(Number(n)); return Number.isFinite(n) ? Math.min(60, Math.max(15, n)) : 30; }

  // Frame pacing: send a frame only when a whole frame interval has passed, so 30 fps from a 60 fps screen
  // takes every other frame. Keeps a running clock so the rate stays even.
  function makePacer(fps) {
    const gap = 1000 / clampFps(fps);
    let next = -Infinity;
    return function due(now) {
      if (now + 1 < next) return false;   // 1 ms slack for timer jitter
      next = (next === -Infinity || now - next > gap) ? now + gap : next + gap;
      return true;
    };
  }

  // ---------- long takes ----------
  // A take kept in memory can crash the tab (about 1 GB a minute at 4K), so in-memory takes stop by themselves
  // at MEMORY_LIMIT. Where the browser can write files (Chrome/Edge), the take goes straight to a file instead.
  const MEMORY_LIMIT = 1.5 * 1024 * 1024 * 1024;
  const TIMESLICE_MS = 1000;   // the recorder hands over a chunk every second (checked: no dropped frames or seams)
  const AUDIO_BPS = 128000;

  // How many seconds fit in memory at this video bitrate (an estimate; the real size is checked as chunks arrive).
  function memorySeconds(videoBps, limit) {
    const bytesPerSec = ((Number(videoBps) || 0) + AUDIO_BPS) / 8;
    return Math.max(1, Math.floor((limit || MEMORY_LIMIT) / bytesPerSec));
  }
  function aboutTime(sec) {
    if (sec < 90) return 'about ' + Math.round(sec) + ' s';
    if (sec < 5400) return 'about ' + Math.round(sec / 60) + ' min';
    return 'about ' + (sec / 3600).toFixed(1) + ' h';
  }
  const mb = (bytes) => (bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : (bytes / 1048576).toFixed(1) + ' MB');

  // Where a take's chunks go. With a writable (a file the person picked) each chunk is written to disk in order
  // and nothing piles up in memory; without one, chunks are kept and onLimit fires once when they pass the limit.
  // finish() resolves to { blob, bytes, error }: blob only for in-memory takes.
  function makeTakeSink(opts) {
    const o = opts || {};
    const writable = o.writable || null;
    const limit = o.limit || MEMORY_LIMIT;
    const chunks = [];
    let bytes = 0, written = 0, failed = null, limited = false, done = false;
    let queue = Promise.resolve();
    const fail = (e) => { if (!failed) { failed = e || new Error('write failed'); if (o.onError) o.onError(failed); } };
    return {
      toFile: !!writable,
      get bytes() { return bytes; },
      get error() { return failed; },
      add(data) {
        if (!data || !data.size || done || failed) return;
        bytes += data.size;
        if (writable) {
          queue = queue.then(() => (failed ? null : Promise.resolve(writable.write(data)).then(() => { written += data.size; }))).catch(fail);
        } else {
          chunks.push(data);
          if (!limited && bytes >= limit) { limited = true; if (o.onLimit) o.onLimit(bytes); }
        }
      },
      async finish(type) {
        done = true;
        if (!writable) {
          const blob = new Blob(chunks, { type: type || 'video/webm' });
          chunks.length = 0;
          return { blob, bytes, error: null };
        }
        await queue;
        if (failed) {
          // Keep what reached the disk: closing saves it (abort would throw the whole file away).
          if (written > 0) { try { await writable.close(); return { blob: null, bytes: written, error: failed, kept: true }; } catch (_) { /* fall through */ } }
          try { await writable.abort(); } catch (_) { /* already gone */ }
          return { blob: null, bytes: 0, error: failed, kept: false };
        }
        try { await writable.close(); } catch (e) { try { await writable.abort(); } catch (_) {} return { blob: null, bytes: 0, error: e, kept: false }; }
        return { blob: null, bytes, error: null, kept: true };
      },
    };
  }

  function takeName(ext, d) {
    d = d || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `hues-of-dispositions-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext || 'webm'}`;
  }

  const api = { SIZES, QUALITY, MEMORY_LIMIT, TIMESLICE_MS, outputSize, mimeOrder, pickMime, bitrate, clampFps, makePacer,
    memorySeconds, aboutTime, mb, makeTakeSink, takeName };

  if (typeof document === 'undefined') { if (typeof module !== 'undefined') module.exports = api; return; }

  // ---------- browser: read the Render Settings ----------
  const $ = (id) => document.getElementById(id);
  const chosen = (groupId, fallback) => {
    const b = document.querySelector('#' + groupId + ' .selector-btn.active');
    return b ? b.dataset.value : fallback;
  };
  api.settings = function () {
    return {
      size: chosen('export-res-buttons', 'source'),
      format: chosen('export-format-buttons', 'webm'),
      fps: clampFps($('val-export-fps') && $('val-export-fps').value !== '' ? $('val-export-fps').value : ($('slider-export-fps') ? $('slider-export-fps').value : 30)),   // the typed box keeps exact values the slider's steps would round
      quality: chosen('export-quality-buttons', 'high'),
      toFile: api.canSaveWhileRecording() && !!($('export-to-file') && $('export-to-file').checked),
    };
  };

  // Chrome and Edge can write a file as it records; Safari and Firefox keep the take in memory.
  api.canSaveWhileRecording = function () { return typeof window.showSaveFilePicker === 'function' && window.isSecureContext !== false; };

  // Ask where to save the take. Must run straight from the Record click (the picker needs that click).
  // Resolves to { writable, name, handle }, or null if the person closed the picker.
  api.openTakeFile = async function (ext) {
    const type = ext === 'mp4' ? 'video/mp4' : 'video/webm';
    let handle;
    try {
      handle = await window.showSaveFilePicker({ suggestedName: takeName(ext), types: [{ description: ext.toUpperCase() + ' video', accept: { [type]: ['.' + ext] } }] });
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      throw e;
    }
    return { writable: await handle.createWritable(), name: handle.name, handle };
  };

  // Record / Stop and Save, everywhere they appear.
  api.syncButtons = function (recording, hasTake) {
    const rec = $('export-record-btn');
    if (rec) { rec.textContent = recording ? 'Stop recording' : 'Record live'; rec.classList.toggle('recording', !!recording); rec.setAttribute('aria-pressed', String(!!recording)); }
    const save = $('export-save-btn');
    if (save) save.disabled = !hasTake || !!recording;
    const tbSave = $('tb-save');
    if (tbSave) tbSave.disabled = !hasTake || !!recording;
    const note = $('export-note');
    if (note && recording) note.textContent = 'recording · press STOP when you are done';
    // Settings can't change mid-take: the size and format are fixed when recording starts.
    ['export-res-buttons', 'export-format-buttons', 'export-quality-buttons'].forEach((id) => {
      document.querySelectorAll('#' + id + ' .selector-btn').forEach((b) => { b.disabled = !!recording; });
    });
    const toFile = $('export-to-file'); if (toFile) toFile.disabled = !!recording;
    const fps = $('slider-export-fps'); if (fps) fps.disabled = !!recording;
    const fpsVal = $('val-export-fps'); if (fpsVal) fpsVal.disabled = !!recording;
  };

  api.say = function (text) { const note = $('export-note'); if (note) note.textContent = text || ''; };

  function wire() {
    ['export-res-buttons', 'export-format-buttons', 'export-quality-buttons'].forEach((id) => {
      const row = $(id); if (!row) return;
      row.addEventListener('click', (e) => {
        const b = e.target.closest('.selector-btn'); if (!b || b.disabled) return;
        row.querySelectorAll('.selector-btn').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    const slider = $('slider-export-fps'), num = $('val-export-fps');
    if (slider && num) {
      slider.addEventListener('input', () => { num.value = slider.value; });
      num.addEventListener('change', () => { const v = clampFps(num.value); num.value = v; slider.value = v; });
    }
    // "save to a file while recording": on by default where the browser can do it, hidden where it can't
    const rec = $('export-record-btn');
    let toFileRow = $('export-to-file-row');
    if (rec && !toFileRow) {
      toFileRow = document.createElement('label');
      toFileRow.id = 'export-to-file-row'; toFileRow.className = 'checkbox-label hint-text';
      toFileRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin:8px 0 0';
      toFileRow.innerHTML = '<input type="checkbox" id="export-to-file" checked> save to a file while recording';
      $('studio-capture').prepend(toFileRow);
    }
    if (toFileRow) {
      toFileRow.hidden = !api.canSaveWhileRecording();
      toFileRow.title = 'You pick the file when you start saving. The video is written as it records, so long takes are safe.';
    }
    // a short status line under the Output buttons
    const save = $('export-save-btn');
    if (save && !$('export-note')) {
      const note = document.createElement('span');
      note.id = 'export-note'; note.className = 'hint-text'; note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
      note.style.cssText = 'display:block;margin:4px 0 0';
      save.insertAdjacentElement('afterend', note);
    }
    api.syncButtons(false, false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  root.HODExport = api;
})(typeof window !== 'undefined' ? window : globalThis);
