window.HODRecordings = (() => {
    'use strict';
    const db = window.HODTakeStore, $ = id => document.getElementById(id);
    const modal = $('takes'), video = $('take-video'), list = $('takes-list');
    const temporary = new Map(), pending = new Set();
    let rows = [], selected, url, generation = 0, latest, loaded = false;
    const status = message => { $('takes-status').textContent = message; };
    const note = message => { $('takes-note').textContent = message; };
    const count = () => { $('takes-count').textContent = rows.length + '  ›'; };
    const duration = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
    const size = n => n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
    const desc = r => [duration(r.ms), r.width + ' × ' + r.height, size(r.bytes)].join(' · ');
    const clean = name => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim().replace(/\.(mp4|webm)$/i, '');
    function thumb(source) {
        try {
            const c = document.createElement('canvas');
            const scale = 240 / Math.max(source.width, source.height);
            c.width = Math.max(1, Math.round(source.width * scale));
            c.height = Math.max(1, Math.round(source.height * scale));
            c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
            return c.toDataURL('image/jpeg', .78);
        } catch (_) { return ''; }
    }
    async function refresh() {
        let stored = [];
        try { stored = await db.list(); }
        catch (_) { status('Browser storage unavailable. Download your takes before leaving.'); }
        // A different tab may still be writing a checkpoint. Show it only after its lock is gone.
        let held = new Set();
        if (stored.some(r => r.partial) && window.navigator?.locks?.query) {
            try { held = new Set((await navigator.locks.query()).held.map(lock => lock.name)); }
            catch (_) { /* Some embedded browsers cannot inspect locks. */ }
        }
        const byId = new Map(stored.filter(r => !pending.has(r.id) && !held.has('hod-take-' + r.id)).map(r => [r.id, r]));
        for (const [id, take] of temporary) byId.set(id, take.row);
        rows = Array.from(byId.values()).sort((a, b) => b.created - a.created);
        count();
        if (!loaded && rows.length) status(rows.length + ' available from earlier sessions.');
        loaded = true;
    }
    function begin(settings, source) {
        const created = Date.now(), start = performance.now();
        const id = window.crypto?.randomUUID?.() || created + '-' + Math.random().toString(36).slice(2);
        let unlock;
        if (!settings.file && window.navigator?.locks?.request) {
            const done = new Promise(resolve => { unlock = resolve; });
            navigator.locks.request('hod-take-' + id, () => done).catch(() => {});
        }
        const row = { ...settings, id, created, name: settings.file ? clean(settings.file) :
            'Take ' + new Date(created).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            bytes: 0, partial: true };
        pending.add(id);
        let queue = Promise.resolve(), failed = false, index = 0;
        function chunk(data) {
            if (!data?.size || failed) return;
            if (!row.thumb) row.thumb = thumb(source);
            if (settings.file) return;
            row.bytes += data.size;
            row.ms = performance.now() - start;
            const snapshot = { ...row }, number = index++;
            queue = queue.then(() => !failed && db.save(snapshot, data, number)).catch(() => {
                failed = true;
                status('Recovery paused. Download this take after stopping.');
            });
        }
        function stopped() {
            row.ms = performance.now() - start;
            if (!row.thumb) row.thumb = thumb(source);
            status('Finishing recording…');
        }
        async function finish(blob, handle, partial) {
            latest = id;
            row.bytes = blob.size;
            row.modified = blob.lastModified;
            row.partial = partial;
            await queue;
            try {
                if (failed) throw Error();
                await db.save(row, handle, 0);
                status(handle ? 'Saved to disk and linked in Recordings.' : 'Saved in Recordings on this browser.');
            } catch (_) {
                temporary.set(id, { row, blob });
                status(handle ? 'Saved to disk. Library link available only in this tab.' : 'Only in this tab. Download before leaving.');
            } finally {
                unlock?.();
                pending.delete(id);
                await refresh();
                if (modal.open) render();
            }
        }
        return { chunk, stopped, finish, cancel() { unlock?.(); pending.delete(id); status('No playable take was returned.'); } };
    }
    function release() {
        generation++;
        video.pause();
        video.removeAttribute('src');
        video.removeAttribute('poster');
        video.load();
        if (url) URL.revokeObjectURL(url);
        url = null;
    }
    function render() {
        $('takes-empty').hidden = !!rows.length;
        $('take-view').hidden = !selected;
        list.replaceChildren();
        for (const r of rows) {
            const btn = document.createElement('button'), image = document.createElement('img');
            image.alt = '';
            if (r.thumb) image.src = r.thumb;
            const words = document.createElement('span'), name = document.createElement('strong'), info = document.createElement('small');
            name.textContent = r.name;
            info.textContent = desc(r);
            words.append(name, info);
            btn.append(image, words);
            btn.setAttribute('aria-pressed', String(r.id === selected?.id));
            btn.onclick = () => select(r);
            list.append(btn);
        }
    }
    async function select(row) {
        release();
        const token = generation;
        selected = row;
        render();
        note('');
        if (!row) return;
        $('take-name').value = row.name;
        $('take-info').textContent = [desc(row), row.ext.toUpperCase(), row.fps + ' fps target', row.quality + ' quality',
            row.audio ? 'Audio track' : 'Silent', row.file ? 'Linked file' : temporary.has(row.id) ? 'This tab only' : 'In this browser'].join(' · ');
        $('take-download').disabled = true;
        video.poster = row.thumb || '';
        if (row.partial) note('Recovered part of a recording. The last seconds may be missing or unplayable.');
        try {
            const blob = temporary.get(row.id)?.blob || await db.load(row);
            if (token !== generation) return;
            url = URL.createObjectURL(blob);
            video.src = url;
            $('take-download').disabled = false;
        } catch (_) {
            if (token === generation) note(row.file ? 'Select the take to allow file access. If the file moved or changed, open the original on disk.' : 'Could not open this recording.');
        }
    }
    video.onerror = () => { if (url) note('Preview unavailable. Try downloading this recording.'); };
    $('takes-open').onclick = async () => {
        if (isRecording || pending.size) { status('Finish recording before opening the library.'); return; }
        if (videoPlaying && !usingWebcam) togglePlay();
        else if (audioPlaying && audioElement) audioElement.pause();
        await refresh();
        modal.showModal();
        select(rows[0]);
    };
    $('takes-close').onclick = () => modal.close();
    modal.onclose = () => { release(); selected = null; };
    modal.addEventListener('keydown', e => e.stopPropagation());
    $('take-form').onsubmit = async event => {
        event.preventDefault();
        const name = clean($('take-name').value);
        if (!name) { note('Enter a name.'); return; }
        const row = selected, next = { ...row, name };
        try {
            if (temporary.has(row.id)) temporary.get(row.id).row = next;
            else await db.save(next);
            Object.assign(row, next);
            if (row === selected) {
                $('take-name').value = name;
                render();
                note(row.file ? 'Renamed in the library. The original file keeps its name.' : 'Renamed.');
            }
        } catch (_) { note('Could not save the new name.'); }
    };
    $('take-download').onclick = () => {
        if (!url) return;
        const a = document.createElement('a');
        a.href = url;
        a.download = clean(selected.name) + '.' + selected.ext;
        document.body.append(a);
        a.click();
        a.remove();
    };
    $('take-delete').onclick = async () => {
        const row = selected;
        if (!confirm('Delete “' + row.name + '” from Recordings? ' + (row.file ? 'The original stays on disk.' : 'This removes the browser copy permanently.'))) return;
        try {
            await db.remove(row.id);
        } catch (_) {
            if (!temporary.has(row.id)) { note('Could not delete this recording.'); return; }
        }
        temporary.delete(row.id);
        if (latest === row.id) {
            lastRecordedBlob = lastRecordedSong = null;
            lastRecordedSavedAs = '';
            HODExport.syncButtons(false, false);
        }
        rows = rows.filter(r => r.id !== row.id);
        count();
        select(rows[0]);
        status('');
    };
    window.addEventListener('beforeunload', e => {
        if (pending.size || [...temporary.values()].some(t => !t.row.file)) {
            e.preventDefault();
            e.returnValue = true;
        }
    });
    function estimate() {
        const cfg = HODExport.settings();
        const v = videoLoaded && videoEl?.elt;
        const frame = window.HODSequence?.many ? HODSequence.frameSize : null;
        const dims = v && HODExport.outputSize(cfg.size, frame?.w || v.videoWidth, frame?.h || v.videoHeight);
        const type = HODExport.pickMime(cfg.format, m => MediaRecorder.isTypeSupported(m));
        const fallback = type.startsWith('video/' + cfg.format) ? '' : 'Uses ' + type.split(/[;/]/)[1].toUpperCase() + ' in this browser. ';
        const rate = dims && HODExport.bitrate(cfg.quality, dims.w, dims.h);
        const text = fallback + (rate ? 'Estimated ' + size(rate * 60 / 8) + ' per minute at the target bitrate.' : 'Choose a video to estimate file size.');
        if ($('take-estimate').textContent !== text) $('take-estimate').textContent = text;
    }
    const rail = $('studio-export');
    rail.addEventListener('input', () => queueMicrotask(estimate));
    rail.addEventListener('click', () => queueMicrotask(estimate));
    setInterval(() => { if (!rail.hidden) estimate(); }, 500);
    refresh();
    function latestName() {
        const row = rows.find(r => r.id === latest);
        return row && clean(row.name) + '.' + row.ext;
    }
    return {
        begin, latestName,
        get saving() { return pending.size > 0; },
        get tabOnly() { return [...temporary.values()].some(t => !t.row.file); }
    };
})();
