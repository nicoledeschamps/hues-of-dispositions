/* Orbit studio bridge. When hues of dispositions is opened from orbit (in orbit's frame, same site),
   a finished recording can be added to your orbit page as a piece, using orbit's own pinPiece.
   Opened on its own, the button explains how to get there. Nothing here changes the engine. */
(function () {
  'use strict';
  const orbit = (() => { try { return window.parent !== window && window.parent.OrbitingAccount ? window.parent.OrbitingAccount : null; } catch (_) { return null; } })();
  const $ = (id) => document.getElementById(id);
  let who = 'friends', busy = false, addedBlob = null;

  function pickFormat(w, h) { const r = w / h; return r > 1.2 ? 'wide' : r < 0.85 ? 'vertical' : 'square'; }

  function grabStill() {
    return new Promise((done) => {
      const src = document.getElementById('defaultCanvas0');
      if (!src || !src.width) { done(null); return; }
      // just the video, not the black around it (same area the screenshot button saves)
      let sx = 0, sy = 0, sw = src.width, sh = src.height;
      try {
        const pd = typeof pixelDensity === 'function' ? pixelDensity() : 1;
        if (isFinite(videoW) && videoW > 0 && isFinite(videoH) && videoH > 0) {
          sx = Math.max(0, Math.round(videoX * pd)); sy = Math.max(0, Math.round(videoY * pd));
          sw = Math.min(Math.round(videoW * pd), src.width - sx); sh = Math.min(Math.round(videoH * pd), src.height - sy);
        }
      } catch (_) { /* no video drawn yet: use the whole canvas */ }
      const scale = Math.min(1, 720 / Math.max(sw, sh));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(sw * scale), height: Math.round(sh * scale) });
      const cx = c.getContext('2d'); cx.fillStyle = '#08090d'; cx.fillRect(0, 0, c.width, c.height);
      try { cx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height); c.toBlob((b) => done(b), 'image/jpeg', 0.85); } catch (_) { done(null); }
    });
  }

  function videoSize(blob) {
    return new Promise((done) => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'metadata';
      v.onloadedmetadata = () => { done({ w: v.videoWidth || 16, h: v.videoHeight || 9 }); URL.revokeObjectURL(v.src); };
      v.onerror = () => done({ w: 16, h: 9 });
      v.src = URL.createObjectURL(blob);
    });
  }

  function setWho(next) {
    who = ['everyone', 'friends', 'me'].includes(next) ? next : 'friends';
    document.querySelectorAll('#orbit-add-who [data-who]').forEach((b) => b.classList.toggle('active', b.dataset.who === who));
  }

  async function add() {
    const note = $('orbit-add-note'), btn = $('orbit-add-btn');
    if (busy) return;
    if (!orbit || !orbit.pinPiece) { note.textContent = 'open hues of dispositions from orbit studio to add it · or save it and add it in my photos'; return; }
    const blob = typeof lastRecordedBlob !== 'undefined' ? lastRecordedBlob : null;
    if (!blob) { note.textContent = 'record something first · then add it to your orbit'; return; }
    if (blob === addedBlob) { note.textContent = 'this one is already in your orbit · record again to add another'; return; }
    busy = true; btn.disabled = true; btn.textContent = 'ADDING…';
    try {
      const still = await grabStill();
      const { w, h } = await videoSize(blob);
      await orbit.pinPiece({ video: blob, still, format: pickFormat(w, h), shape: 'hues of dispositions', mood: '', who },
        (sent, total) => { btn.textContent = `ADDING… ${Math.round((sent / total) * 100)}%`; });
      note.textContent = { everyone: 'added · everyone can see it on your page', friends: 'added · your friends see it on your page', me: 'added · only you see it' }[who];
      addedBlob = blob; btn.disabled = false; btn.textContent = 'ADDED TO YOUR ORBIT ✓';
    } catch (err) {
      btn.disabled = false; btn.textContent = 'ADD TO YOUR ORBIT';
      note.textContent = (err && err.message) || 'it didn’t add · try again';
    } finally { busy = false; }
  }

  function build() {
    const save = $('export-save-btn');
    if (!save || $('orbit-add')) return;
    const box = document.createElement('div');
    box.id = 'orbit-add';
    box.style.cssText = 'margin-top:12px;border-top:1px solid rgba(124,64,80,0.2);padding-top:12px';
    box.innerHTML =
      '<div class="slider-card-label">Your orbit</div>' +
      '<button class="selector-btn" id="orbit-add-btn" style="width:100%;margin:8px 0;background:rgba(124,64,80,0.3);border-color:rgba(211,154,168,0.5)">ADD TO YOUR ORBIT</button>' +
      '<div id="orbit-add-who" class="btn-row" style="display:flex;gap:4px">' +
        '<button class="selector-btn" data-who="everyone" style="flex:1">everyone</button>' +
        '<button class="selector-btn" data-who="friends" style="flex:1">friends</button>' +
        '<button class="selector-btn" data-who="me" style="flex:1">only me</button>' +
      '</div>' +
      '<p id="orbit-add-note" style="margin:8px 0 0;font-size:10px;line-height:1.5;color:#a9afb7;text-transform:none">' +
        (orbit ? 'record, then add it · it lands on your orbit page as a piece' : 'opens from orbit studio · records you add land on your orbit page') + '</p>';
    // Leave the same space and order for recording, output and projection
    // in the local editor and in the same-origin Orbit frame.
    const panel = $('studio-export');
    if (panel) panel.append(box);
    else save.insertAdjacentElement('afterend', box);
    $('orbit-add-btn').onclick = add;
    box.querySelectorAll('[data-who]').forEach((b) => { b.onclick = () => setWho(b.dataset.who); });
    setWho('friends');
    setInterval(() => { const b = typeof lastRecordedBlob !== 'undefined' ? lastRecordedBlob : null; const btn = $('orbit-add-btn'); if (addedBlob && b && b !== addedBlob && !busy && btn.textContent !== 'ADD TO YOUR ORBIT') btn.textContent = 'ADD TO YOUR ORBIT'; }, 1000);

    // inside orbit: a way back
    if (orbit) {
      // inside the brand corner, so the top bar keeps its three columns; on phones it takes the H.O.D. mark's place
      const corner = document.querySelector('.tb-brand');
      if (corner && !$('orbit-back')) {
        const back = document.createElement('button');
        back.id = 'orbit-back'; back.className = 'tb-btn'; back.textContent = '← orbit'; back.title = 'Back to orbit';
        back.style.cssText = 'width:auto;padding:0 10px;margin-left:10px;font-size:11px;white-space:nowrap';
        back.onclick = () => window.parent.postMessage({ orbitStudio: 'close' }, location.origin);
        corner.append(back);
        document.body.classList.add('in-orbit');
        const css = document.createElement('style');
        css.textContent = '@media (max-width:600px){body.in-orbit #top-bar .tb-brand::after,body.in-orbit #top-bar .tb-brand-mark{display:none}body.in-orbit #orbit-back{margin-left:0}}';
        document.head.append(css);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.HodOrbit = { connected: () => Boolean(orbit), add };
})();
