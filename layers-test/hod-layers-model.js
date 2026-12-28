// What is on screen, as a list of layers from the bottom up. Nothing here draws or touches the page:
// every change returns a new state.
(function (root) {
    'use strict';
    const MOST_BOXES = 8, MOST_STACK = 8;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const HEX = /^#[0-9a-f]{6}$/i;
    const PIXEL = { crop: 'Dithered', flip: 'Negative', drawn: 'Sketch', contour: 'Map lines', late: 'A second late', globe: 'Planet picture', star: 'Star', bars: 'Sound bars' };
    const FIND = { face: 'Face', hand: 'Hands', motion: 'Movement', light: 'Bright areas', dark: 'Dark areas', vivid: 'Colors', edges: 'Edges' };
    const PIECES = { ground: 'Background', planet: 'Planet', marks: 'Small marks', signal: 'Sound wave', subject: 'Cut-out of you', title: 'Big word' };
    const FRAMES = { retro: 'Retro window', line: 'Thin line', none: 'No frame' };
    const HOLD = 'none';

    // ── the seven looks, in a 480 x 270 picture ──
    const w = (x, y, wide, high, look, name, z = .6, more = {}) => ({ x, y, w: wide, h: high, look, name, z, ...more });
    const LOOKS = {
        peel: { name: 'Peel', ground: 0, signal: { threads: true, cx: 96, cy: 158, half: 84, amp: 52 }, subject: { dx: 92, dy: 14, k: .95 },
            windows: [w(388, 74, 80, 128, 'star', 'Bass'), w(14, 26, 92, 54, 'crop', 'Close', 1.1), w(296, 214, 74, 36, 'bars', 'Sound')],
            marks: [{ k: 'lines', x: 130, y: 8, w: 150, n: 5 }, { k: 'glyphs', x: 300, y: 9, n: 14 }, { k: 'dots', x: 14, y: 226, r: 4, c: 9 }, { k: 'meter', x: 92, y: 228, w: 92 }, { k: 'plus', x: 372, y: 46 }, { k: 'glyphs', x: 392, y: 236, n: 12 }] },
        pulse: { name: 'Pulse', ground: 0, signal: { cx: 238, cy: 136, half: 200, amp: 112, c: 2 },
            windows: [w(38, 16, 128, 66, 'crop', 'You', .62), w(336, 14, 92, 58, 'star', 'Bass'), w(368, 170, 88, 66, 'contour', 'Map'), w(74, 196, 86, 46, 'late', 'Late', .5), w(404, 58, 62, 58, 'globe', 'World'), w(236, 212, 78, 38, 'flip', 'Night', .5)],
            marks: [{ k: 'stairs', x: 8, y: 196 }, { k: 'dots', x: 440, y: 126, r: 5, c: 5 }, { k: 'code', x: 12, y: 8, w: 18, h: 60 }, { k: 'glyphs', x: 190, y: 10, n: 18 }] },
        horizon: { name: 'Horizon', ground: 2, shade: 1, planet: true, signal: { cx: 240, cy: 178, half: 190, amp: 128, c: 0, down: .34, braid: .42 },
            windows: [w(14, 50, 82, 140, 'crop', 'You', 1), w(366, 18, 96, 104, 'flip', 'Negative', .8), w(116, 196, 74, 52, 'late', 'Late', .5)],
            marks: [{ k: 'cross', x: 240, y: 134 }, { k: 'glyphs', x: 252, y: 14, n: 12 }, { k: 'glyphs', x: 252, y: 23, n: 12 }, { k: 'glyphs', x: 252, y: 32, n: 12 }, { k: 'meter', x: 378, y: 236, w: 88 }] },
        desktop: { name: 'Desktop', ground: 1, stars: true, behind: true, title: { at: 'center', y: 8, c: 3 }, subject: { dx: 38, dy: 52, k: .82 },
            windows: [w(104, 52, 262, 168, 'star', 'Starlight'), w(12, 32, 80, 58, 'drawn', 'Sketch', .5), w(380, 40, 86, 92, 'flip', 'Negative', .55), w(14, 168, 82, 70, 'contour', 'Map', .5), w(384, 172, 80, 66, 'globe', 'World')],
            marks: [{ k: 'code', x: 104, y: 248, w: 120 }, { k: 'glyphs', x: 240, y: 249, n: 20 }] },
        poster: { name: 'Poster', ground: 0, title: { at: 'right', y: 12, c: 2, stripe: true }, subject: { dx: -92, dy: 58, k: .86 },
            windows: [w(250, 58, 172, 112, 'crop', 'Live', .75), w(376, 184, 90, 62, 'globe', 'Home'), w(14, 12, 92, 58, 'late', 'Late', .45), w(236, 206, 96, 38, 'bars', 'Sound')],
            marks: [{ k: 'code', x: 436, y: 64, w: 30, h: 100 }, { k: 'dots', x: 342, y: 206, r: 6, c: 4 }, { k: 'glyphs', x: 14, y: 254, n: 22 }] },
        follow: { name: 'Follow', pixels: 'crop',
            windows: [w(186, 98, 108, 74, 'flip', 'One', 1.4), w(194, 102, 92, 66, 'contour', 'Two', 1.3), w(198, 104, 84, 62, 'crop', 'Three', 2.2), w(201, 107, 78, 56, 'drawn', 'Four', 1.2), w(205, 104, 70, 62, 'globe', 'Five')].map(o => ({ ...o, follow: 'motion' })),
            marks: [{ k: 'glyphs', x: 14, y: 10, n: 20 }, { k: 'meter', x: 378, y: 240, w: 88 }] },
        duo: { name: 'Side by side', ground: 0,
            windows: [w(14, 36, 220, 160, 'crop', 'One', .6), w(246, 36, 220, 160, 'crop', 'Two', .6, { feed: 'empty' })],
            marks: [{ k: 'glyphs', x: 14, y: 14, n: 24 }, { k: 'meter', x: 14, y: 232, w: 120 }, { k: 'code', x: 330, y: 238, w: 134, h: 14 }, { k: 'plus', x: 240, y: 240 }] }
    };

    const blank = () => ({ look: null, word: 'Hues', inks: 'oxblood', own: '#7c2338', ordered: false, next: 1, items: [{ id: 'track', kind: 'track' }], kept: {} });
    const boxOf = (state, n) => state.items.find(i => i.kind === 'box' && i.n === n) || null;
    const boxes = state => state.items.filter(i => i.kind === 'box').sort((a, b) => a.n - b.n);
    const freeNumber = state => { let n = 1; while (boxOf(state, n)) n++; return n; };
    const patch = (state, id, part) => ({ ...state, items: state.items.map(i => i.id === id ? { ...i, ...part } : i) });
    const drop = (state, id) => ({ ...state, items: state.items.filter(i => i.id !== id || i.kind === 'track') });
    const make = (state, item) => ({ state: { ...state, next: state.next + 1 }, item: { ...item, id: item.kind + ':' + state.next } });

    function newBox(n, more = {}) {
        return { kind: 'box', n, name: 'Box ' + n, x: .5, y: .5, w: .34, h: .4, feed: 'behind', zoom: 1, follow: HOLD, fx: 0, fy: 0, frame: 'line', color: '', swell: false, stack: [], ...more };
    }
    // A new box lands beside the others, never exactly on top of one.
    function addBox(state, more = {}) {
        const list = boxes(state);
        if (list.length >= MOST_BOXES) return { state, box: null };
        const n = freeNumber(state), at = [[.5, .5], [.27, .36], [.73, .36], [.27, .68], [.73, .68], [.5, .28], [.5, .72], [.15, .5]][(n - 1) % 8];
        const { state: next, item } = make(state, newBox(n, { x: at[0], y: at[1], ...more }));
        return { state: { ...next, items: [...next.items, item] }, box: item };
    }
    function addTop(state, item) {
        const made = make(state, item);
        return { state: { ...made.state, ordered: true, items: [...made.state.items, made.item] }, item: made.item };
    }
    function addToBox(state, n, layer) {
        const box = boxOf(state, n);
        if (!box || box.stack.length >= MOST_STACK) return { state, item: null };
        const { state: next, item } = make(state, layer);
        return { state: patch(next, box.id, { stack: [...box.stack, item] }), item };
    }
    const setInBox = (state, n, id, part) => patch(state, boxOf(state, n)?.id, { stack: (boxOf(state, n)?.stack || []).map(l => l.id === id ? { ...l, ...part } : l) });
    const dropFromBox = (state, n, id) => patch(state, boxOf(state, n)?.id, { stack: (boxOf(state, n)?.stack || []).filter(l => l.id !== id) });
    function shifted(list, id, to) {
        const from = list.findIndex(i => i.id === id);
        if (from < 0) return list;
        const rest = list.filter(i => i.id !== id), at = clamp(to, 0, rest.length);
        return [...rest.slice(0, at), list[from], ...rest.slice(at)];
    }
    // to: the new place counted from the bottom.
    const move = (state, id, to) => ({ ...state, ordered: true, items: shifted(state.items, id, to) });
    const moveInBox = (state, n, id, to) => patch(state, boxOf(state, n)?.id, { stack: shifted(boxOf(state, n)?.stack || [], id, to) });

    // Effects are switched on and off all over the app. Keep one row for each that is on.
    // fx: effects that are on, in the order the app draws them. over: the app draws them above the tracking.
    function sync(state, fx, over) {
        const want = new Set(fx), rows = state.items.filter(i => i.kind === 'fx'), have = rows.map(i => i.fx);
        const same = state.ordered ? have.length === fx.length && have.every(f => want.has(f)) : null;
        if (same) return state;
        const bare = state.ordered ? state.items.filter(i => i.kind !== 'fx' || want.has(i.fx)) : state.items.filter(i => i.kind !== 'fx');
        const add = fx.filter(f => !state.ordered || !have.includes(f)).map(f => ({ id: 'fx:' + f, kind: 'fx', fx: f }));
        const track = bare.findIndex(i => i.kind === 'track'), at = state.look ? bare.length : over ? track + 1 : track;
        const items = [...bare.slice(0, at), ...add, ...bare.slice(at)];
        return items.length === state.items.length && items.every((i, k) => i.id === state.items[k].id) ? state : { ...state, items };
    }
    // Layers under the tracked boxes, and layers over them.
    function halves(state) {
        const at = state.items.findIndex(i => i.kind === 'track');
        return { below: state.items.slice(0, at), above: state.items.slice(at + 1) };
    }

    // ── choosing a look ──
    function windowBox(o, n) {
        const shape = o.w / o.h, whole = Math.min(480, 270 * shape);
        return newBox(n, { name: o.name, x: (o.x + o.w / 2) / 480, y: (o.y + 9 + o.h / 2) / 270, w: o.w / 480, h: o.h / 270, feed: o.feed || 'main',
            zoom: clamp(whole / (o.w / o.z), 1, 6), aim: true, follow: o.follow || HOLD, frame: 'retro', swell: true, look: true });
    }
    function build(state, id) {
        const L = LOOKS[id];
        let next = state;
        const items = [], add = item => { const m = make(next, { ...item, look: true }); next = m.state; items.push(m.item); };
        const windows = () => {
            const used = new Set(state.items.filter(i => i.kind === 'box').map(i => i.n));
            for (const o of L.windows) {
                let n = 1; while (used.has(n)) n++;
                used.add(n);
                const pixels = make(next, { kind: 'px', pixels: o.look });
                next = pixels.state;
                add({ ...windowBox(o, n), stack: [pixels.item] });
            }
        };
        if (L.pixels) add({ kind: 'px', pixels: L.pixels });
        else add({ kind: 'piece', piece: 'ground', o: { c: L.ground, shade: L.shade ?? null, stars: !!L.stars } });
        if (L.planet) add({ kind: 'piece', piece: 'planet', o: {} });
        add({ kind: 'piece', piece: 'marks', o: { list: L.marks } });
        if (L.behind) windows();
        if (L.signal) add({ kind: 'piece', piece: 'signal', o: { up: 1, down: 1, braid: .34, c: 'fg', threads: false, big: .5, ...L.signal } });
        if (L.subject) add({ kind: 'piece', piece: 'subject', o: { drift: .5, ...L.subject } });
        if (!L.behind) windows();
        if (L.title) add({ kind: 'piece', piece: 'title', o: { x: 24, s: 6, stripe: false, ...L.title } });
        return { state: next, items };
    }
    const fromLook = i => i.look === true;
    // Swaps the look's own pieces. Boxes and effects people added stay. A look keeps how it was arranged.
    function choose(state, id) {
        const mine = state.items.filter(i => !fromLook(i)), kept = state.look ? { ...state.kept, [state.look]: state.items.filter(fromLook) } : state.kept;
        const calm = { ...state, kept, items: mine };
        if (!id || !LOOKS[id]) return { ...calm, look: null };
        const old = kept[id], clash = old?.some(i => i.kind === 'box' && boxOf(calm, i.n)), free = MOST_BOXES - boxes(calm).length;
        const made = old && !clash ? { state: calm, items: old } : build(calm, id);
        let room = free;
        const items = made.items.filter(i => i.kind !== 'box' || room-- > 0);
        return { ...made.state, look: id, ordered: true, items: [...items, ...mine] };
    }
    const fresh = (state, id) => { const { [id]: _, ...kept } = state.kept; return choose({ ...state, look: null, kept, items: state.items.filter(i => !fromLook(i)) }, id); };

    // Where a box sits, in pixels of the frame. Sizes keep their shape on tall and wide videos alike.
    function rect(box, F, spot) {
        const u = Math.sqrt(F.w * F.h) / 360, wide = Math.min(F.w, box.w * 480 * u), high = Math.min(F.h, box.h * 270 * u);
        const show = spot ? spot.show : 1, cx = F.x + ((spot ? spot.x + box.fx : box.x)) * F.w, cy = F.y + ((spot ? spot.y + box.fy : box.y)) * F.h;
        const bar = box.frame === 'retro' ? 11 * Math.max(1, Math.min(F.w, F.h) / 270) : 0;
        const x = clamp(cx - wide / 2, F.x, F.x + F.w - wide), y = clamp(cy - high / 2, F.y + Math.min(bar, F.h - high), F.y + F.h - high);
        const open = show * show * (3 - 2 * show), h = Math.round(high * open);
        return { x: Math.round(x), y: Math.round(y + (high - h) / 2), w: Math.round(wide), h, show };
    }
    // Turning: whole degrees, -180 to 180. Close to straight or square snaps there.
    function turnTo(deg, step = 0) {
        let d = ((deg + 180) % 360 + 360) % 360 - 180;
        if (step) d = Math.round(d / step) * step;
        else for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(d - q) <= 3) d = q;
        return Math.round(d) + 0;
    }
    // The point (x, y) turned by deg around (cx, cy).
    function turned(x, y, deg, cx = 0, cy = 0) {
        const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = x - cx, dy = y - cy;
        return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
    }
    // The part of a picture (iw x ih) that fills a w x h box, zoomed around a point 0..1.
    function crop(iw, ih, wide, high, zoom, cx = .5, cy = .5) {
        const k = Math.min(iw / wide, ih / high) / Math.max(1, zoom), cw = wide * k, ch = high * k;
        return { x: clamp(cx * iw - cw / 2, 0, iw - cw), y: clamp(cy * ih - ch / 2, 0, ih - ch), w: cw, h: ch };
    }

    // ── reading a saved arrangement: anything odd means no arrangement at all ──
    const num = (v, a, b) => Number.isFinite(v) && v >= a && v <= b, text = (v, n = 40) => typeof v === 'string' && v.length <= n;
    const plainFx = v => text(v) && /^[a-z0-9]+$/i.test(v);
    function goodLayer(l) {
        if (!l || !text(l.id)) return false;
        if (l.color !== undefined && l.color !== '' && !HEX.test(l.color)) return false;
        if (l.kind === 'px') return Object.hasOwn(PIXEL, l.pixels);
        if (l.kind === 'fx') return plainFx(l.fx) && (l.params === undefined || Array.isArray(l.params) && l.params.length < 60 && l.params.every(p => p === null || ['boolean', 'number'].includes(typeof p) || text(p, 100)));
        if (l.kind === 'find') return Object.hasOwn(FIND, l.find) && num(l.count, 1, 8) && num(l.size, 20, 300) && ['line', 'retro', 'dot'].includes(l.style) && typeof l.join === 'boolean';
        return false;
    }
    const goodMark = m => m && ['stairs', 'dots', 'glyphs', 'code', 'cross', 'plus', 'meter', 'lines'].includes(m.k) && Object.entries(m).every(([k, v]) => k === 'k' || num(v, -1000, 1000));
    function goodPiece(i) {
        if (!Object.hasOwn(PIECES, i.piece) || !i.o || typeof i.o !== 'object') return false;
        return Object.entries(i.o).every(([k, v]) => k === 'list' ? Array.isArray(v) && v.length <= 20 && v.every(goodMark) : v === null || typeof v === 'boolean' || text(v, 10) || num(v, -2000, 2000));
    }
    function goodItem(i) {
        if (!i || !text(i.id)) return false;
        if (i.kind === 'track') return i.id === 'track';
        if (i.turn !== undefined && !num(i.turn, -180, 180)) return false;
        if (i.kind === 'piece') return goodPiece(i) && (!i.color || HEX.test(i.color));
        if (i.kind !== 'box') return goodLayer(i);
        return Number.isInteger(i.n) && num(i.n, 1, 99) && text(i.name) && num(i.x, -1, 2) && num(i.y, -1, 2) && num(i.w, .02, 1.5) && num(i.h, .02, 1.5) && text(i.feed) &&
            num(i.zoom, 1, 6) && (i.follow === HOLD || Object.hasOwn(FIND, i.follow)) && num(i.fx, -2, 2) && num(i.fy, -2, 2) && Object.hasOwn(FRAMES, i.frame) &&
            (i.color === '' || HEX.test(i.color)) && Array.isArray(i.stack) && i.stack.length <= MOST_STACK && i.stack.every(goodLayer);
    }
    function validAudio(item) {
        const list = Array.isArray(item.audio) ? item.audio : item.audio === undefined ? [] : [item.audio];
        return list.every(a => a && typeof a.enabled === 'boolean' &&
            ['kick','bass','vocal','hats','full'].includes(a.band) && text(a.target, 90) &&
            (['size','turn','x','y','opacity'].includes(a.target) || item.kind === 'fx' && /^param:\w+$/.test(a.target)) &&
            num(a.threshold, 0, 99) && num(a.intensity, 0, 100) && num(a.attack, 0, 500) && num(a.release, 0, 1500)) &&
            (item.kind !== 'box' || item.stack.every(validAudio));
    }
    function restore(saved) {
        if (!saved || !Array.isArray(saved.items) || saved.items.length > 60 || !saved.items.every(goodItem) || !saved.items.every(validAudio)) return null;
        if (saved.items.filter(i => i.kind === 'track').length !== 1 || new Set(saved.items.map(i => i.id)).size !== saved.items.length) return null;
        if (saved.look !== null && !Object.hasOwn(LOOKS, saved.look) || !text(saved.word, 14) || !text(saved.inks, 20) || !HEX.test(saved.own) || !num(saved.next, 1, 1e6)) return null;
        // Files stay on the device and are not saved: those boxes show the main video again.
        const feed = f => ['main', 'behind', 'empty'].includes(f) ? f : 'main';
        return { ...blank(), ...saved, ordered: !!saved.ordered, kept: {}, items: saved.items.map(i => i.kind === 'box' ? { ...i, feed: feed(i.feed) } : i) };
    }

    const api = { LOOKS, PIXEL, FIND, PIECES, FRAMES, MOST_BOXES, MOST_STACK, blank, boxOf, boxes, patch, drop, newBox, addBox, addTop, addToBox, setInBox, dropFromBox, move, moveInBox, sync, halves, choose, fresh, rect, crop, turnTo, turned, restore };
    if (typeof module === 'object') module.exports = api;
    else root.HODLayersModel = api;
})(globalThis);
