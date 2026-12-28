// The Layers tab: looks, boxes, the stack of whatever is chosen, and picking things up on the picture.
window.HODLayersUI = (function () {
    'use strict';
    const M = window.HODLayersModel, L = window.HODLayers, Scene = window.HODScene, $ = id => document.getElementById(id);
    const MODE = { face: 17, hand: 22, motion: 3, light: 6, dark: 7, vivid: 9, edges: 8 };
    const FOLLOW = { none: 'Stays where I put it', face: 'Follows a face', hand: 'Follows hands', motion: 'Follows movement', light: 'Follows bright areas', dark: 'Follows dark areas', vivid: 'Follows colors', edges: 'Follows edges' };
    const INKS = { oxblood: 'Oxblood', cobalt: 'Cobalt', midnight: 'Midnight', garden: 'Garden', ember: 'Ember', silver: 'Silver', own: 'My own color' };
    const WAVES = { spikes: 'Spikes', threads: 'Threads' }, STYLES = { line: 'Thin boxes', retro: 'Retro windows', dot: 'Dots' };
    let on = 'whole', open = null, adding = false, search = '', back = null, hidBlobs = false, note = '', seen = '', fileFor = null;
    const state = () => L.state, chosen = () => on === 'whole' ? null : M.boxOf(state(), on);

    // ── small helpers for building the page ──
    function el(tag, props = {}, ...kids) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (v === undefined || v === null) continue;
            if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
            else if (k in node && k !== 'list') node[k] = v;
            else node.setAttribute(k, v);
        }
        node.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
        return node;
    }
    const button = (text, click, props = {}) => el('button', { type: 'button', onclick: click, ...props }, text);
    function pick(id, words, options, value, act) {
        return el('div', { className: 'ly-field' }, el('label', { htmlFor: id }, words),
            el('select', { id, onchange: e => act(e.target.value) }, Object.entries(options).map(([v, n]) => new Option(n, v, false, v === String(value)))));
    }
    function slide(id, words, min, max, value, act, unit = '%') {
        const out = el('output', {}, Math.round(value) + unit);
        return el('div', { className: 'ly-slide' }, el('label', { htmlFor: id }, words), out,
            el('input', { id, type: 'range', min, max, value, oninput: e => { out.textContent = e.target.value + unit; act(Number(e.target.value)); } }));
    }
    const tick = (id, words, value, act) => el('label', { className: 'ly-tick', htmlFor: id }, el('input', { id, type: 'checkbox', checked: value, onchange: e => act(e.target.checked) }), words);
    function ink(id, words, value, fallback, act) {
        return el('div', { className: 'ly-field' }, el('label', { htmlFor: id }, words), el('span', { className: 'ly-ink' },
            el('input', { id, type: 'color', value: value || fallback, oninput: e => act(e.target.value, true), onchange: () => draw() }),
            value ? button('Same as the look', () => act('', false)) : null));
    }
    const say = words => { note = words; const n = $('ly-note'); if (n) n.textContent = words; };
    const fxName = id => FX_UI_CONFIG[id]?.label || id;
    const tracking = () => currentMode !== 0;

    // ── changing things ──
    const setBox = (part, quiet) => { const b = chosen(); if (b) L.change(M.patch(state(), b.id, part), quiet); };
    // A cut-out remembers the spot it turns around.
    function setTurn(id, deg, step) {
        const i = get(id), turn = M.turnTo(deg, step), o = i.piece === 'subject' && i.o.px === undefined ? { o: { ...i.o, px: Scene.src.cx, py: Scene.src.cy } } : {};
        L.change(M.patch(state(), id, { turn, ...o }), true);
        const s = $('ly-turn');
        if (s && picked(get(id))) { s.value = turn; s.previousElementSibling.textContent = turn + '°'; }
    }
    const turnSlide = item => slide('ly-turn', 'Turn', -180, 180, item.turn || 0, v => setTurn(item.id, v), '°');
    const setLayer = (layer, part, quiet) => L.change(on === 'whole' ? M.patch(state(), layer.id, part) : M.setInBox(state(), on, layer.id, part), quiet);
    function select(what) { on = what; open = null; adding = false; draw(); }
    function chooseLook(id) {
        const had = !!state().look;
        if (id && !had && tracking() && blobsVisible) { blobsVisible = false; hidBlobs = true; }
        if (!id && hidBlobs) { blobsVisible = true; hidBlobs = false; }
        on = 'whole'; open = null; adding = false; note = '';
        L.change(M.choose(state(), id));
        updateLayerStates();
    }
    function addBox() {
        const { state: next, box } = M.addBox(state(), state().look ? { feed: 'main', frame: 'retro' } : {});
        if (!box) return say('Eight boxes is the most. Remove one to add another.');
        on = box.n; open = null; adding = false;
        L.change(next);
    }
    async function feed(value) {
        const b = chosen();
        if (!b) return;
        if (value === 'add') { fileFor = b.n; $('ly-file').click(); draw(); return; }
        if (value === 'camera') { say('Waiting for your camera.'); const wrong = await L.useCamera(); say(wrong); if (wrong) { draw(); return; } }
        const now = M.boxOf(state(), b.n);
        if (now) L.change(M.patch(state(), now.id, { feed: value, aim: value === 'main' && !!now.aim }));
    }
    async function takeFile(e) {
        const file = e.target.files[0], n = fileFor;
        e.target.value = '';
        if (!file || !M.boxOf(state(), n)) return;
        say('Opening ' + file.name.slice(0, 30) + '…');
        const id = await L.addFile(file), b = M.boxOf(state(), n);
        say(id ? 'It plays only on this device. Nothing is uploaded.' : 'That file would not open. Try an MP4 video, or a JPG or PNG photo.');
        if (id && b) L.change(M.patch(state(), b.id, { feed: id }));
    }
    function add(kind, what) {
        adding = false; note = '';
        if (on === 'whole') {
            if (kind === 'fx') {
                if (!activeEffects.has(what)) selectFxEffect(what, { edit: true });
                hiddenEffects.delete(what);
                HODWorkspace.browse();
                L.syncEffects();
                L.change({ ...M.move(state(), 'fx:' + what, state().items.length) });
                L.refreshEffects();
                return;
            }
            if (kind === 'find') { setTrackingMode(MODE[what]); blobsVisible = true; hidBlobs = false; if (state().ordered) L.change(M.move(state(), 'track', state().items.length)); updateLayerStates(); draw(); return; }
            const item = kind === 'px' ? { kind: 'px', pixels: what } : { kind: 'piece', piece: what, o: Scene.START[what] };
            const made = M.addTop(state(), item);
            open = made.item.id;
            L.change(made.state);
            return;
        }
        const layer = kind === 'fx' ? { kind: 'fx', fx: what, params: L.startParams(what) } : kind === 'px' ? { kind: 'px', pixels: what } :
            { kind: 'find', find: what, count: what === 'face' ? 2 : what === 'hand' ? 2 : 4, size: 100, style: 'line', join: true, color: '' };
        const made = M.addToBox(state(), on, layer);
        if (!made.item) return say('Eight layers is the most for one box.');
        open = kind === 'find' ? made.item.id : null;
        L.change(made.state);
    }
    function remove(item) {
        if (item.kind === 'track') { setTrackingMode(0); draw(); return; }
        if (item.kind === 'fx' && on === 'whole') { activeEffects.delete(item.fx); hiddenEffects.delete(item.fx); L.refreshEffects(); L.syncEffects(); draw(); return; }
        if (item.kind === 'box') { if (on === item.n) on = 'whole'; }
        if (open === item.id) open = null;
        L.change(on === 'whole' ? M.drop(state(), item.id) : M.dropFromBox(state(), on, item.id));
    }
    const isOff = item => item.kind === 'track' ? !blobsVisible : item.kind === 'fx' && on === 'whole' ? hiddenEffects.has(item.fx) : !!item.hidden;
    function eye(item) {
        if (item.kind === 'track') { blobsVisible = !blobsVisible; hidBlobs = false; updateLayerStates(); draw(); }
        else if (item.kind === 'fx' && on === 'whole') { hiddenEffects.has(item.fx) ? hiddenEffects.delete(item.fx) : hiddenEffects.add(item.fx); L.refreshEffects(); draw(); }
        else setLayer(item, { hidden: !item.hidden });
    }
    function settings(item) {
        if (item.kind === 'box') return select(item.n);
        if (item.kind === 'track') { back = { on, id: item.id }; window.switchSection('track'); return; }
        if (item.kind !== 'fx') { open = open === item.id ? null : item.id; return draw(); }
        back = { on, id: item.id };
        if (on === 'whole') { window.switchSection('create'); selectFxEffect(item.fx, { edit: true }); }
        else {
            if (!L.edit(on, item.id)) return;
            window.switchSection('create');
            switchFxView('effects');
            currentViewedEffect = item.fx;
            HODWorkspace.tune(item.fx);
            showFxParams(item.fx);
            $('studio-fx-name').textContent = fxName(item.fx) + ' in ' + chosen().name;
            document.body.classList.add('ly-box-fx');
        }
        showBack();
        $('ly-back').focus({ preventScroll: true });
    }
    function escape() {
        if (!$('ly-back').hidden) goBack();
        else if (currentSection === 'layers' && adding) { adding = false; draw(); $('ly-add').focus({ preventScroll: true }); }
        else return false;
        return true;
    }
    function goBack() { window.switchSection('layers'); }
    function showBack() {
        const pane = back && ['create', 'track'].includes(currentSection) ? $('studio-' + currentSection) : null, b = $('ly-back');
        b.hidden = !pane;
        if (pane) pane.querySelector('.sc-title').prepend(b);
    }
    // Called whenever a tab opens.
    function enter(section, previous) {
        if (previous === 'create' && section !== 'create' && document.body.classList.contains('ly-box-fx')) {
            document.body.classList.remove('ly-box-fx');
            L.stopEditing();
            currentViewedEffect = null;
            HODWorkspace.browse();
            hideFxParams();
        }
        if (section === 'layers') { const from = back; back = null; if (from) on = from.on; draw(); if (from) document.querySelector(`#ly-stack [data-id="${CSS.escape(from.id)}"] .ly-set`)?.focus({ preventScroll: true }); }
        else if (!back || previous !== 'layers') back = null;
        showBack();
    }

    // ── the page ──
    function looks() {
        const now = state().look, names = Object.entries(M.LOOKS);
        return el('div', { className: 'ly-looks', role: 'group', 'aria-label': 'Looks' },
            names.map(([id, l], i) => el('button', { type: 'button', id: 'ly-look-' + id, 'aria-pressed': String(now === id), onclick: () => chooseLook(id) },
                el('i', { style: `background-position:0 ${i * 100 / (names.length - 1)}%`, 'aria-hidden': 'true' }), l.name)),
            button('No look', () => chooseLook(null), { id: 'ly-look-none', className: 'ly-none', 'aria-pressed': String(!now) }));
    }
    function chips() {
        return el('div', { className: 'ly-chips', role: 'group', 'aria-label': 'Layers on' },
            button('Whole thing', () => select('whole'), { id: 'ly-on-whole', 'aria-pressed': String(on === 'whole') }),
            M.boxes(state()).map(b => button('Box ' + b.n, () => select(b.n), { id: 'ly-on-' + b.n, 'aria-pressed': String(on === b.n), title: b.name })),
            button('+ Box', addBox, { id: 'ly-add-box', disabled: M.boxes(state()).length >= M.MOST_BOXES }));
    }
    const audioOpen = new Set();
    function audioPanel(item) {
        const A = HODLayerAudio, targets = A.controls(item), names = Object.keys(targets);
        const root = el('div', { className: 'ly-audio-list' });
        let list = A.routes(item).slice();
        const fresh = enabled => ({ ...A.defaults, enabled,
            target: names.find(t => !list.some(c => c.target === t)) || names[0],
            band: Object.keys(A.bands).find(b => !list.some(c => c.band === b)) || 'bass' });
        if (!list.length) list.push({ ...fresh(false), band: 'bass' });
        function commit() {
            const part = { audio: list };
            const active = list.some(c => c.enabled);
            if (item.kind === 'box' && active) {
                part.swell = false;
                if ($('ly-swell')) $('ly-swell').checked = false;
            }
            if (item.kind === 'box' || on === 'whole') {
                const next = M.patch(state(), item.id, part);
                const order = item.kind === 'fx' && active;
                L.change(order ? { ...next, ordered: true } : next, true);
                if (order) $('group-fxlayer').hidden = true;
            } else setLayer(item, part, true);
        }
        function rebuild(focus) {
            root.replaceChildren(...list.map(connection));
            const panel = root.children[focus];
            if (panel) {
                panel.open = true;
                panel.querySelector('summary').focus({ preventScroll: true });
                panel.scrollIntoView({ block: 'nearest' });
            }
        }
        function connection(cfg, i) {
            const key = item.id + '/' + i;
            const id = 'ly-audio-' + item.id.replace(':', '-') + '-' + i + '-';
            const meter = el('meter', { min: 0, max: 1, value: 0, 'aria-label': 'Audio response ' + (i + 1) });
            const title = el('span'), hint = el('p', { className: 'ly-note' });
            const panel = el('details', { className: 'ly-audio', open: audioOpen.has(key) },
                el('summary', {}, list.length > 1 ? 'Sync ' + (i + 1) : 'Audio Sync', title, meter));
            panel.ontoggle = () => {
                if (!panel.isConnected) return;
                if (panel.open) audioOpen.add(key); else audioOpen.delete(key);
            };
            function label() {
                panel.classList.toggle('ly-linked', cfg.enabled);
                title.textContent = cfg.enabled ? A.bands[cfg.band] + ' → ' + targets[cfg.target] : 'Off';
            }
            function update(field, value) {
                cfg = { ...cfg, [field]: value };
                list = list.map((c, n) => n === i ? cfg : c);
                commit();
                label();
                panel.refreshMeter();
            }
            label();
            const remove = () => {
                list = list.filter((_, n) => n !== i);
                commit();
                rebuild(Math.min(i, list.length - 1));
            };
            const add = () => {
                list = [...list, fresh(true)];
                commit();
                rebuild(list.length - 1);
            };
            panel.append(el('div', { className: 'ly-inline' },
                tick(id + 'on', 'Enable audio sync', cfg.enabled, v => update('enabled', v)),
                pick(id + 'band', 'Frequency', A.bands, cfg.band, v => update('band', v)),
                pick(id + 'target', 'Target', targets, cfg.target, v => update('target', v)),
                slide(id + 'intensity', 'Intensity', 0, 100, cfg.intensity, v => update('intensity', v)),
                slide(id + 'threshold', 'Threshold', 0, 99, cfg.threshold, v => update('threshold', v)),
                slide(id + 'attack', 'Attack', 0, 500, cfg.attack, v => update('attack', v), ' ms'),
                slide(id + 'release', 'Release', 0, 1500, cfg.release, v => update('release', v), ' ms'), hint,
                el('div', { className: 'ly-sync-actions' },
                    button('+ Add Audio Sync', add, { className: 'ly-sync-add' }),
                    list.length > 1 ? button('Remove', remove, { className: 'ly-quiet', 'aria-label': 'Remove sync ' + (i + 1) }) : null)));
            panel.refreshMeter = () => {
                const playing = videoLoaded && A.live;
                meter.value = playing && cfg.enabled ? A.amount(item, i) : 0;
                if (!panel.open) return;
                const text = !cfg.enabled ? 'Enable sync to make this layer respond.' : !playing ? 'Play a video with sound on, add a song or use the mic in Audio.' :
                    cfg.target === 'opacity' ? 'Louder sounds fade this layer out. Fast changes can flash.' :
                    'Shorter attack responds faster. Longer release holds the movement. Fast changes can flash.';
                if (hint.textContent !== text) hint.textContent = text;
            };
            panel.refreshMeter();
            return panel;
        }
        rebuild();
        return root;
    }
    setInterval(() => {
        if (currentSection === 'layers' && !document.hidden) {
            for (const panel of document.querySelectorAll('#ly-body .ly-audio')) panel.refreshMeter();
        }
    }, 80);
    function boxControls(b) {
        const file = L.feedName(b.feed), feeds = { behind: 'What is behind it', main: 'Main video', camera: 'My camera', ...(file ? { [b.feed]: file } : {}), ...(b.feed === 'empty' ? { empty: 'Nothing yet' } : {}), add: 'Add a video or photo…' };
        return el('div', { className: 'ly-box' },
            pick('ly-feed', 'Plays', feeds, b.feed, feed),
            pick('ly-follow', 'Place', FOLLOW, b.follow, v => setBox({ follow: v, fx: 0, fy: 0 })),
            pick('ly-frame', 'Frame', M.FRAMES, b.frame, v => setBox({ frame: v })),
            ink('ly-color', 'Color', b.color, b.frame === 'line' ? '#f0e8df' : L.inksOf('')[2], (v, live) => setBox({ color: v }, live)),
            slide('ly-size', 'Size', 10, 100, b.w * 100, v => { const now = chosen(), k = v / 100 / now.w; setBox({ w: v / 100, h: Math.min(1, Math.max(.06, now.h * k)) }, true); }),
            ['behind', 'empty'].includes(b.feed) ? null : slide('ly-zoom', 'Zoom', 100, 600, b.zoom * 100, v => setBox({ zoom: v / 100 }, true)),
            turnSlide(b),
            tick('ly-swell', 'Swells with the bass', b.swell, v => setBox({ swell: v, audio: v && chosen().audio ? HODLayerAudio.routes(chosen()).map(c => ({ ...c, enabled: false })) : chosen().audio })),
            audioPanel(b),
            button('Remove box ' + b.n, () => remove(b), { id: 'ly-remove-box', className: 'ly-quiet' }));
    }
    function inline(item) {
        const id = 'ly-in', set = (part, quiet) => setLayer(item, part, quiet), now = () => (on === 'whole' ? state().items : chosen().stack).find(i => i.id === item.id);
        const o = (part, quiet) => set({ o: { ...now().o, ...part } }, quiet);
        if (item.kind === 'px') return el('div', { className: 'ly-inline' },
            pick(id + '-px', 'Style', M.PIXEL, item.pixels, v => set({ pixels: v })), ink(id + '-ink', 'Color', item.color, L.inksOf('')[2], (v, live) => set({ color: v }, live)));
        if (item.kind === 'find') return el('div', { className: 'ly-inline' },
            pick(id + '-find', 'Track', M.FIND, item.find, v => set({ find: v })), pick(id + '-style', 'Looks like', STYLES, item.style, v => set({ style: v })),
            slide(id + '-count', 'How many', 1, 8, item.count, v => set({ count: v }, true), ''), slide(id + '-size', 'Size', 20, 300, item.size, v => set({ size: v }, true)),
            tick(id + '-join', item.find === 'face' ? 'Draw lines on the face' : 'Join them with lines', item.join, v => set({ join: v })), ink(id + '-ink', 'Color', item.color, '#ff6b4a', (v, live) => set({ color: v }, live)),
            ['face', 'hand'].includes(item.find) && !['main', 'behind'].includes(chosen()?.feed) ? el('p', { className: 'ly-note' }, 'Faces and hands are found in the main video only. Set this box to play the main video.') : null);
        const p = item.piece, rows = [];
        if (p === 'signal') rows.push(
            pick(id + '-wave', 'Style', WAVES, item.o.threads ? 'threads' : 'spikes', v => o({ threads: v === 'threads' })),
            slide(id + '-big', 'Height', 0, 100, item.o.big * 100, v => o({ big: v / 100 }, true)),
            slide(id + '-mic', 'Mic sensitivity', 0, 300, item.o.micSensitivity ?? 100, v => o({ micSensitivity: v }, true)),
            el('p', { className: 'ly-note' }, 'Raise it for quieter sounds. Only this wave changes. Recording volume stays the same.'));
        if (p === 'subject') rows.push(slide(id + '-drift', 'Blows away', 0, 100, item.o.drift * 100, v => o({ drift: v / 100 }, true)));
        if (p === 'title') rows.push(el('div', { className: 'ly-field' }, el('label', { htmlFor: id + '-word' }, 'Word'), el('input', { id: id + '-word', type: 'text', maxLength: 14, value: state().word, oninput: e => L.change({ ...state(), word: e.target.value }, true) })));
        if (p === 'ground') rows.push(pick(id + '-c', 'Shade', { 0: 'Light', 3: 'Soft', 2: 'Main color', 1: 'Dark' }, item.o.c, v => o({ c: Number(v) })), tick(id + '-stars', 'Stars', item.o.stars, v => o({ stars: v })));
        else rows.push(ink(id + '-ink', 'Color', item.color, L.inksOf('')[2], (v, live) => set({ color: v }, live)));
        if (Scene.bounds(p, item.o, state().word)) rows.push(turnSlide(item), el('p', { className: 'ly-note' }, 'Drag it on the picture to move it. Pull the square corner to resize it and the round one to turn it.'));
        return el('div', { className: 'ly-inline' }, rows);
    }
    function nameOf(item) {
        if (item.kind === 'fx') return fxName(item.fx);
        if (item.kind === 'track') return 'Blob tracking';
        if (item.kind === 'box') return 'Box ' + item.n;
        if (item.kind === 'px') return M.PIXEL[item.pixels];
        if (item.kind === 'find') return 'Track: ' + M.FIND[item.find].toLowerCase();
        return M.PIECES[item.piece];
    }
    const hint = item => item.kind === 'box' ? item.name !== 'Box ' + item.n ? item.name + ' ›' : 'Open ›' : 'Settings ›';
    function row(item, list) {
        const name = nameOf(item), off = isOff(item), inside = open === item.id && !['fx', 'box', 'track'].includes(item.kind);
        const grip = button('⠿', null, { className: 'ly-grip', 'aria-label': `Move ${name}. Press the up or down arrow.` });
        grip.addEventListener('pointerdown', e => dragRow(e, item, list));
        grip.addEventListener('keydown', e => { const by = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (!by) return; e.preventDefault(); e.stopPropagation(); const at = list.indexOf(item) - by; if (at >= 0 && at < list.length) { place(item, list, at); document.querySelector(`#ly-stack [data-id="${CSS.escape(item.id)}"] .ly-grip`)?.focus(); } });
        return el('li', { className: 'ly-row' + (off ? ' ly-off' : ''), 'data-id': item.id },
            el('div', { className: 'ly-line' }, grip, el('b', {}, name), button(hint(item), () => settings(item), { className: 'ly-set', 'aria-label': `${name}: ${hint(item).replace(' ›', '')}`, 'aria-expanded': ['fx', 'box', 'track'].includes(item.kind) ? null : String(inside) }),
                button(off ? 'Show' : 'Hide', () => eye(item), { className: 'ly-eye', 'aria-label': (off ? 'Show ' : 'Hide ') + name }), button('×', () => remove(item), { className: 'ly-x', 'aria-label': 'Remove ' + name })),
            inside ? inline(item) : null, audioPanel(item));
    }
    // list is shown top first; the model counts from the bottom, and may hold rows that are not shown.
    function place(item, list, at) {
        const order = list.filter(i => i !== item), above = order[at - 1], under = order[at];
        const full = on === 'whole' ? state().items : chosen().stack, rest = full.filter(i => i.id !== item.id);
        const to = under ? rest.findIndex(i => i.id === under.id) + 1 : above ? rest.findIndex(i => i.id === above.id) : 0;
        if (on === 'whole' && HODPatch.isActive()) HODPatch.deactivate();
        L.change(on === 'whole' ? M.move(state(), item.id, to) : M.moveInBox(state(), on, item.id, to));
    }
    function dragRow(e, item, list) {
        if (e.button) return;
        e.preventDefault();
        const rows = [...$('ly-stack').children].filter(r => r.dataset.id), mine = rows.find(r => r.dataset.id === item.id), grip = e.currentTarget;
        let at = list.indexOf(item);
        grip.focus({ preventScroll: true });
        grip.setPointerCapture(e.pointerId);
        mine.classList.add('ly-moving');
        const move = ev => {
            const others = rows.filter(r => r !== mine);
            at = others.filter(r => { const b = r.getBoundingClientRect(); return ev.clientY > b.top + b.height / 2; }).length;
            rows.forEach(r => r.classList.remove('ly-before', 'ly-after'));
            if (others[at]) others[at].classList.add('ly-before'); else others.at(-1)?.classList.add('ly-after');
        };
        const end = ev => {
            for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.removeEventListener(n, f);
            rows.forEach(r => r.classList.remove('ly-before', 'ly-after', 'ly-moving'));
            if (ev.type === 'pointerup' && at !== list.indexOf(item)) place(item, list, at);
        };
        for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.addEventListener(n, f);
    }
    function stack() {
        const b = chosen(), list = (b ? [...b.stack] : state().items.filter(i => i.kind !== 'track' || tracking())).reverse();
        const last = b ? L.feedName(b.feed) || { behind: 'What is behind it', main: 'Main video', camera: 'My camera', empty: 'Nothing yet' }[b.feed] || 'Main video' : 'Your video';
        return el('ul', { id: 'ly-stack' }, list.map(i => row(i, list)), el('li', { className: 'ly-row ly-base' }, el('div', { className: 'ly-line' }, el('b', {}, last))));
    }
    const thumb = id => { const i = HODLooks.stills.indexOf(id); return i < 0 ? '' : `background-position:${(i % 9) * 100 / 8}% ${Math.floor(i / 9) * 100 / 11}%`; };
    function chooser() {
        const b = chosen(), group = (words, kind, entries) => el('section', {}, el('h4', {}, words), el('div', { className: 'ly-options' }, Object.entries(entries).map(([v, n]) => button(n, () => add(kind, v)))));
        const ids = Object.keys(FX_UI_CONFIG).filter(id => EFFECT_FN_MAP[id] && (!b || !L.WHOLE_ONLY.has(id)) && (b || !activeEffects.has(id))).sort((x, y) => fxName(x).localeCompare(fxName(y)));
        const cards = el('div', { className: 'ly-fx' }, ids.map(id => el('button', { type: 'button', 'data-name': (fxName(id) + ' ' + (FX_SEARCH_NAMES[id] || '')).toLowerCase(), onclick: () => add('fx', id), title: FX_HINTS[id] || '' },
            el('i', { style: thumb(id), 'aria-hidden': 'true' }), el('span', {}, fxName(id)), HODFlash.FLASH_FX[id] ? el('small', {}, 'may flash') : null)));
        const filter = () => { const q = search.trim().toLowerCase(); let n = 0; for (const c of cards.children) { c.hidden = !!q && !c.dataset.name.includes(q); n += c.hidden ? 0 : 1; } none.hidden = n > 0; };
        const none = el('p', { className: 'ly-note', hidden: true }, 'No effect has that name.');
        const box = el('input', { id: 'ly-search', type: 'text', placeholder: 'Search effects…', autocomplete: 'off', value: search, 'aria-label': 'Search effects', oninput: e => { search = e.target.value; filter(); } });
        const page = el('div', { id: 'ly-chooser' }, button('‹ Back to layers', () => { adding = false; draw(); }, { id: 'ly-chooser-back', className: 'ly-quiet' }), el('h3', {}, b ? 'Add to ' + (b.name === 'Box ' + b.n ? 'box ' + b.n : b.name + ' (box ' + b.n + ')') : 'Add to the whole thing'),
            group('Track something', 'find', M.FIND), group('Big pixels', 'px', M.PIXEL), b ? null : group('Pieces', 'piece', M.PIECES),
            el('section', {}, el('h4', {}, 'Effects'), box, cards, none, b ? el('p', { className: 'ly-note' }, 'A few effects need the whole picture, like the body and hand ones. Find those under Whole thing.') : null));
        filter();
        return page;
    }
    function colors() {
        const used = state().items.some(i => ['piece', 'px'].includes(i.kind) || i.kind === 'box' && (i.frame === 'retro' || i.stack.some(l => l.kind === 'px')));
        if (!used) return null;
        return el('div', { className: 'ly-colors' }, pick('ly-inks', 'Colors', INKS, state().inks, v => L.change({ ...state(), inks: v })),
            state().inks === 'own' ? el('div', { className: 'ly-field' }, el('label', { htmlFor: 'ly-own' }, 'My color'), el('input', { id: 'ly-own', type: 'color', value: state().own, oninput: e => L.change({ ...state(), own: e.target.value }, true), onchange: () => draw() })) : null);
    }
    function keep() {
        return el('div', { className: 'ly-keep' }, button('Save layers', () => { try { L.save(); draw(); say('Saved in this browser. Your own videos and photos are not kept.'); } catch (_) { say('Saving is blocked in this browser.'); } }, { id: 'ly-save' }),
            button('Bring back', () => { on = 'whole'; open = null; const ok = L.recall(); if (ok) hidBlobs = !!state().look && !blobsVisible; say(ok ? 'Your saved layers are back.' : 'Nothing saved yet.'); draw(); }, { id: 'ly-recall', disabled: !L.saved() }),
            state().look ? button('Reset this look', () => { on = 'whole'; open = null; L.change(M.fresh(state(), state().look)); }, { id: 'ly-fresh' }) : null);
    }
    function draw() {
        if (on !== 'whole' && !chosen()) on = 'whole';
        seen = signature();
        const pane = $('studio-layers'), focus = document.activeElement?.closest?.('#studio-layers') ? document.activeElement.id : '', top = pane.scrollTop;
        const b = chosen(), L1 = state().look && M.LOOKS[state().look].name;
        $('ly-body').replaceChildren(...(adding ? [chooser()] : [
            el('h3', {}, 'Looks'), looks(), colors(),
            el('h3', {}, L1 ? 'What’s in ' + L1 : 'Layers on'), chips(), b ? boxControls(b) : null, stack(),
            button('+ Add a layer', () => { adding = true; search = ''; draw(); $('studio-layers').scrollTop = 0; $('ly-chooser-back').focus({ preventScroll: true }); }, { id: 'ly-add' }), keep()
        ]).filter(Boolean));
        $('ly-note').textContent = note;
        $('ly-more').hidden = adding;
        $('group-fxlayer').hidden = state().ordered;
        pane.scrollTop = top;
        if (focus) $(focus)?.focus({ preventScroll: true });
        handles();
    }

    // ── picking things up on the picture ──
    const stage = () => $('ly-stage');
    function view() {
        const c = $('scene-canvas'), k = Math.min(c.clientWidth / c.width, c.clientHeight / c.height);
        return { k, x: (c.clientWidth - c.width * k) / 2 - Math.max(0, frameX) * k, y: (c.clientHeight - c.height * k) / 2 - Math.max(0, frameY) * k };
    }
    const movable = () => state().items.filter(i => !i.hidden && (i.kind === 'box' || i.kind === 'piece' && Scene.bounds(i.piece, i.o, state().word)));
    function handles() {
        const list = movable(), focus = document.activeElement?.dataset?.hit;
        stage().replaceChildren(...list.map(i => {
            const hit = button('', null, { className: 'ly-hit' + (picked(i) ? ' ly-picked' : ''), 'data-hit': i.id, 'aria-label': `${nameOf(i)}. Drag to move. Arrow keys move it, shift and arrow keys resize it, the bracket keys turn it.` });
            hit.append(el('span', { className: 'ly-corner', title: 'Resize' }), el('span', { className: 'ly-spin', title: 'Turn' }));
            hit.addEventListener('pointerdown', e => dragPiece(e, i.id));
            hit.addEventListener('keydown', e => nudge(e, i.id));
            return hit;
        }));
        if (focus) stage().querySelector(`[data-hit="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
        follow();
    }
    const picked = i => i.kind === 'box' ? on === i.n : on === 'whole' && open === i.id;
    const get = id => state().items.find(i => i.id === id);
    function choose(item) { const was = picked(item); if (item.kind === 'box') { on = item.n; open = null; } else { on = 'whole'; open = item.id; } adding = false; if (!was) draw(); }
    function shift(id, dx, dy) { // in pixels of the drawing
        const i = get(id), F = L.frame();
        if (i.kind === 'piece') { const k = L.sheetRect().k; return L.change(M.patch(state(), id, { o: Scene.shift(i.piece, i.o, dx / k, dy / k) }), true); }
        const lim = v => Math.max(0, Math.min(1, v)), far = v => Math.max(-1, Math.min(1, v));
        L.change(M.patch(state(), id, i.follow === 'none' ? { x: lim(i.x + dx / F.w), y: lim(i.y + dy / F.h) } : { fx: far(i.fx + dx / F.w), fy: far(i.fy + dy / F.h) }), true);
    }
    function resize(id, dw, dh, pinned) {
        const i = get(id), F = L.frame(), u = Math.sqrt(F.w * F.h) / 360;
        if (i.kind === 'piece') { const r = L.rectOf(id); if (r) L.change(M.patch(state(), id, { o: Scene.grow(i.piece, i.o, Math.max(.8, Math.min(1.25, 1 + (dw + dh) / (r.w + r.h)))) }), true); return; }
        const w = Math.max(.08, Math.min(1, i.w + dw / (480 * u))), h = Math.max(.08, Math.min(1, i.h + dh / (270 * u)));
        const d = M.turned((w - i.w) * 480 * u / 2, (h - i.h) * 270 * u / 2, i.turn || 0), lim = v => Math.max(0, Math.min(1, v));
        const held = pinned && i.follow === 'none' ? { x: lim(i.x + d.x / F.w), y: lim(i.y + d.y / F.h) } : {};
        L.change(M.patch(state(), id, { w, h, ...held }), true);
    }
    function dragPiece(e, id) {
        if (e.button) return;
        e.preventDefault();
        const corner = e.target.className === 'ly-corner', spinning = e.target.className === 'ly-spin', v = view(), k = v.k, stageAt = stage().getBoundingClientRect(), start = L.rectOf(id), was = get(id).turn || 0;
        const angle = ev => Math.atan2(ev.clientY - stageAt.top - v.y - start.py * k, ev.clientX - stageAt.left - v.x - start.px * k) * 180 / Math.PI, from = start ? angle(e) : 0;
        choose(get(id));
        const hit = stage().querySelector(`[data-hit="${CSS.escape(id)}"]`);
        hit.focus({ preventScroll: true });
        hit.setPointerCapture(e.pointerId);
        let x = e.clientX, y = e.clientY;
        const move = ev => {
            if (spinning) { if (start) setTurn(id, was + angle(ev) - from, ev.shiftKey ? 15 : 0); return; }
            const dx = (ev.clientX - x) / k, dy = (ev.clientY - y) / k; x = ev.clientX; y = ev.clientY; if (!dx && !dy) return;
            const d = M.turned(dx, dy, -(get(id).turn || 0));
            corner ? resize(id, d.x, d.y, true) : shift(id, dx, dy);
        };
        const end = () => { for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) hit.removeEventListener(n, f); draw(); };
        for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) hit.addEventListener(n, f);
    }
    function nudge(e, id) {
        const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], step = L.frame().w / 100;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); choose(get(id)); return; }
        if (e.key === '[' || e.key === ']') { e.preventDefault(); e.stopPropagation(); choose(get(id)); setTurn(id, (Math.round((get(id).turn || 0) / 5) + (e.key === ']' ? 1 : -1)) * 5, 5); return; }
        if (!way) return;
        e.preventDefault(); e.stopPropagation();
        e.shiftKey ? resize(id, way[0] * step, way[1] * step) : shift(id, way[0] * step, way[1] * step);
    }
    // Keep the outlines on the boxes, which may be following something.
    function follow() {
        const show = currentSection === 'layers' && videoLoaded && !document.body.classList.contains('patch-open');
        stage().hidden = !show;
        if (!show) return;
        const v = view();
        for (const hit of stage().children) {
            const r = L.rectOf(hit.dataset.hit);
            hit.hidden = !r;
            if (r) hit.style.cssText = `left:${v.x + r.x * v.k}px;top:${v.y + r.y * v.k}px;width:${r.w * v.k}px;height:${r.h * v.k}px;transform-origin:${(r.px - r.x) * v.k}px ${(r.py - r.y) * v.k}px;transform:rotate(${r.turn}deg)`;
        }
    }
    const loop = () => { if (currentSection === 'layers' || !stage().hidden) follow(); requestAnimationFrame(loop); };

    // Effects and tracking are also switched elsewhere: presets, Patch, the timeline, other tabs.
    const signature = () => [[...activeEffects], [...hiddenEffects], currentMode, blobsVisible, state().items.map(i => i.id)].join('|');
    function status() {
        L.syncEffects();
        if (currentSection === 'layers' && signature() !== seen && !document.querySelector('.ly-moving')) draw();
    }
    function start() {
        $('ly-back').onclick = goBack;
        $('ly-file').onchange = takeFile;
        L.watch(() => { if (currentSection === 'layers') draw(); });
        draw();
        requestAnimationFrame(loop);
    }
    return { start, enter, escape, status, draw, select, chooseLook, get on() { return on; } };
})();
