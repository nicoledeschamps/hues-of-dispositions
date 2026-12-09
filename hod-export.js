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

  const api = { SIZES, QUALITY, outputSize, mimeOrder, pickMime, bitrate, clampFps, makePacer };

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
    };
  };

  // Record / Stop and Save, everywhere they appear.
  api.syncButtons = function (recording, hasTake) {
    const rec = $('export-record-btn');
    if (rec) { rec.textContent = recording ? 'STOP' : 'RECORD'; rec.classList.toggle('recording', !!recording); rec.setAttribute('aria-pressed', String(!!recording)); }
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
