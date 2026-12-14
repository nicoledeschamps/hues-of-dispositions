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
      const song = typeof lastRecordedSong !== 'undefined' && lastRecordedSong ? lastRecordedSong : null;
      await orbit.pinPiece({ video: blob, still, format: pickFormat(w, h), shape: 'hues of dispositions', mood: '', who, song },
        (sent, total) => { btn.textContent = `ADDING… ${Math.round((sent / total) * 100)}%`; });
      note.textContent = { everyone: 'added · everyone can see it on your page', friends: 'added · your friends see it on your page', me: 'added · only you see it' }[who]
        + (song ? ` · ♪ ${song.name || 'your song'} plays beside it` : '');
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

  // --- Songs from your orbit (the Spotify and Apple Music songs in your rings), as the sound to move to ---
  const orbitWin = (() => { try { return orbit ? window.parent : null; } catch (_) { return null; } })();
  const orbitSongs = () => { try { return orbit && orbit.songClip ? orbitWin.OrbitMoods?.studioSongs?.() || [] : []; } catch (_) { return []; } };
  let songAsk = 0;

  function closeSongs() { const box = $('orbit-songs'); if (box) box.hidden = true; const b = $('orbit-songs-btn'); if (b) b.setAttribute('aria-expanded', 'false'); }

  async function pickSong(song, button) {
    const ask = ++songAsk, note = $('orbit-songs-note');
    button.disabled = true; note.textContent = `finding the preview for ${song.name || 'this song'}…`;
    try {
      const clip = await orbit.songClip(song);
      if (ask !== songAsk) return;
      if (!clip) { note.textContent = `${song.name || 'this song'} has no preview · pick another`; return; }
      if (typeof micActive !== 'undefined' && micActive && typeof stopMicrophone === 'function') stopMicrophone();
      if (typeof videoAudioActive !== 'undefined' && videoAudioActive && typeof stopVideoAudio === 'function') stopVideoAudio();
      await useOrbitSong(song, clip);
      if (ask !== songAsk) return;
      closeSongs();
      if (window.HODExport) HODExport.say(`♪ ${song.name || 'your song'} · it moves the picture, but stays out of recordings: on your orbit page it plays beside the piece`);
    } catch (_) {
      if (ask === songAsk) note.textContent = 'that preview didn’t load · try again or pick another';
    } finally { button.disabled = false; }
  }

  function openSongs() {
    const box = $('orbit-songs'), list = $('orbit-songs-list'), note = $('orbit-songs-note');
    const songs = orbitSongs(), now = window._hodOrbitSong;
    list.innerHTML = '';
    note.textContent = songs.length ? '30-second previews · they move the picture but stay out of the file · on your orbit page the song plays beside your piece'
      : 'no songs in your orbit yet · add a spotify or apple music link to a ring, then come back';
    songs.forEach((song) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'orbit-song';
      b.setAttribute('aria-pressed', String(!!now && now.provider === song.provider && now.id === song.id));
      const name = document.createElement('span'); name.textContent = song.name || 'a song';
      const from = document.createElement('small'); from.textContent = song.provider === 'spotify' ? 'spotify' : 'apple music';
      b.append(name, from); b.onclick = () => pickSong(song, b);
      list.append(b);
    });
    box.hidden = false; $('orbit-songs-btn').setAttribute('aria-expanded', 'true');
  }

  function buildSongs() {
    const row = $('studio-sound-source');
    if (!row || $('orbit-songs-btn') || !orbit || !orbit.songClip || typeof useOrbitSong !== 'function') return;
    const btn = document.createElement('button');
    btn.id = 'orbit-songs-btn'; btn.type = 'button'; btn.textContent = 'From your orbit';
    btn.title = 'Move to a song from your orbit (Spotify or Apple Music preview). It stays out of recordings.';
    btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'orbit-songs');
    const add = row.querySelector('label[for="audioUpload"]');
    if (add) add.after(btn); else row.prepend(btn);
    const box = document.createElement('div');
    box.id = 'orbit-songs'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Songs from your orbit');
    box.innerHTML = '<div class="orbit-songs-head"><span>Songs from your orbit</span><button type="button" id="orbit-songs-close" aria-label="Close">×</button></div>'
      + '<div id="orbit-songs-list"></div><p id="orbit-songs-note"></p>';
    row.style.position = 'relative';
    row.append(box);
    btn.onclick = (e) => { e.stopPropagation(); box.hidden ? openSongs() : closeSongs(); };
    $('orbit-songs-close').onclick = closeSongs;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) closeSongs(); });
    document.addEventListener('pointerdown', (e) => { if (!box.hidden && !box.contains(e.target) && e.target !== btn) closeSongs(); });
    const css = document.createElement('style');
    css.textContent = '#orbit-songs{position:absolute;top:calc(100% + 6px);right:0;z-index:30;width:300px;max-height:340px;display:flex;flex-direction:column;'
      + 'background:#13151a;border:1px solid rgba(211,154,168,.35);border-radius:8px;box-shadow:0 12px 30px rgba(0,0,0,.5);padding:10px;font:12px/1.4 Inter,sans-serif;color:#edf1f4}'
      + '#orbit-songs[hidden]{display:none}'
      + '.orbit-songs-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-weight:600}'
      + '#hod-scenes #orbit-songs-close{flex:none;width:28px;height:28px;padding:0;background:none;border:0;color:#a9afb7;font-size:18px;line-height:1;cursor:pointer;min-width:28px;min-height:28px}'
      + '#orbit-songs-list{overflow:auto;display:flex;flex-direction:column;gap:4px}'
      + '#hod-scenes #orbit-songs .orbit-song{flex:none;display:flex;justify-content:space-between;gap:10px;align-items:center;text-align:left;width:100%;min-height:34px;padding:6px 9px;'
      + 'background:#1b1e24;border:1px solid #2c3038;border-radius:5px;color:#edf1f4;cursor:pointer;font:inherit}'
      + '#orbit-songs .orbit-song span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.orbit-song small{color:#a9afb7;font-size:10px;flex:none}'
      + '.orbit-song:hover,.orbit-song:focus-visible{border-color:rgba(211,154,168,.6)}'
      + '.orbit-song[aria-pressed="true"]{background:rgba(124,64,80,.35);border-color:rgba(211,154,168,.7)}'
      + '#orbit-songs-note{margin:8px 0 0;color:#a9afb7;font-size:10.5px}';
    document.head.append(css);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { build(); buildSongs(); }); else { build(); buildSongs(); }
  window.HodOrbit = { connected: () => Boolean(orbit), add, openSongs, songs: orbitSongs };
})();
