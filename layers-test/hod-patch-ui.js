/* Patch workspace: native controls, typed ports, and the same composition as Stack. */
(() => {
    'use strict';
    const P = HODPatch, M = HODPatchModel;
    const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    let open = false, selected = 'source', pending = null, zoom = 1, signature = '', drag = null;
    const history = [], future = [];
    const panel = document.createElement('section');
    panel.id = 'hod-patch'; panel.hidden = true; panel.setAttribute('aria-label', 'Patch workspace');
    panel.innerHTML = `<header class="patch-bar"><div class="patch-heading"><span class="patch-kicker">COMPOSITION / 01</span><h2>Patch</h2></div><div class="patch-tools"><label class="patch-add-label"><span class="sr-only">Add an effect node</span><select id="patch-add"><option value="">+ Add effect</option></select></label><button id="patch-undo" title="Undo patch edit">Undo</button><button id="patch-redo" title="Redo patch edit">Redo</button><button id="patch-layout">Arrange</button><button id="patch-stack" title="Stop using the patch order; effects run in the normal stack order again" hidden>Use normal order</button><button id="patch-save">Save file</button><label class="patch-file">Open file<input id="patch-file" type="file" accept=".json,application/json"></label><button id="patch-close" aria-label="Close Patch workspace">✕</button></div></header><div class="patch-body"><div class="patch-canvas-wrap"><div class="patch-canvas" tabindex="0" aria-label="Node canvas. Scroll to explore. Connect an output port, then an input port."><div class="patch-world"><svg class="patch-wires" aria-label="Connections"></svg><div class="patch-nodes"></div></div></div><div class="patch-canvas-footer"><span><i class="patch-dot"></i> Image <i class="patch-dot audio"></i> Audio modulation</span><div><button id="patch-zoom-out" aria-label="Zoom out">−</button><output id="patch-zoom">100%</output><button id="patch-zoom-in" aria-label="Zoom in">+</button></div></div></div><aside class="patch-inspector" aria-label="Selected node settings"></aside></div><footer class="patch-status" role="status" aria-live="polite"></footer>`;
    document.body.append(panel);
    const audioInput = document.createElement('input');
    audioInput.id = 'patch-audio-upload'; audioInput.type = 'file'; audioInput.accept = 'audio/*'; audioInput.className = 'patch-audio-input';
    panel.append(audioInput);
    const $ = selector => panel.querySelector(selector);
    const canvas = $('.patch-canvas'), world = $('.patch-world'), nodes = $('.patch-nodes'), svg = $('.patch-wires'), inspector = $('.patch-inspector');
    const toggle = document.createElement('button'); toggle.id = 'patch-toggle'; toggle.type = 'button'; toggle.textContent = '⌘ Patch'; toggle.setAttribute('aria-controls', 'hod-patch'); toggle.setAttribute('aria-expanded', 'false');
    document.querySelector('.tb-actions').prepend(toggle);
    function status(text) { $('.patch-status').textContent = text; }
    function remember() { history.push(P.snapshot()); if (history.length > 40) history.shift(); future.length = 0; $('#patch-undo').disabled = false; $('#patch-redo').disabled = true; }
    function change(fn, message) { try { const before = P.snapshot(); fn(); history.push(before); if (history.length > 40) history.shift(); future.length = 0; P.save(); draw(); if (message) status(message); } catch (error) { status(error.message); } }
    function setOpen(value) {
        open = value; panel.hidden = !open; document.body.classList.toggle('patch-open', open); toggle.setAttribute('aria-expanded', String(open));
        // Opening only looks: the normal stack stays in charge until something is wired or moved here.
        if (open) { P.preview(); draw(); fit(); status(P.isActive() ? 'Patch order is in use. "Use normal order" goes back to the stack.' : 'Showing your current stack. Connect white ports to change the image order; connect a pink band to an effect’s audio port.'); }
        else toggle.focus();
    }
    toggle.onclick = () => setOpen(!open); $('#patch-close').onclick = () => setOpen(false);
    const add = $('#patch-add');
    for (const id of P.catalog().sort((a,b) => P.label(a).localeCompare(P.label(b)))) { const option = document.createElement('option'); option.value = id; option.textContent = P.label(id); add.append(option); }
    add.onchange = () => { if (add.value) { const id = add.value; change(() => P.add(id), `${P.label(id)} added to the image chain.`); selected = id; draw(); const node = nodes.querySelector(`[data-node="${id}"]`); node?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } add.value = ''; };
    function select(id) { selected = id; inspector.scrollTop = 0; nodes.querySelectorAll('.patch-node').forEach(el => el.classList.toggle('selected', el.dataset.node === id)); drawInspector(); }
    function port(id, direction, type, text, band) {
        return `<button class="patch-port ${type}" data-id="${esc(id)}" data-direction="${direction}" data-type="${type}" ${band ? `data-band="${band}"` : ''} aria-label="${esc(`${P.label(id)} ${text} ${direction}`)}" title="${esc(text)}"><i></i><span>${esc(text)}</span></button>`;
    }
    function showMode() {
        const on = P.isActive();
        $('#patch-stack').hidden = !on;
        toggle.textContent = on ? '⌘ Patch · on' : '⌘ Patch';
        toggle.title = on ? 'Effects are running in the patch order' : 'Open Patch';
    }
    function draw() {
        const keepFocus = nodes.contains(document.activeElement);   // rebuilding the nodes must not drop keyboard focus out of Patch
        if (P.isActive()) P.sync(); else P.preview(); showMode(); const graph = P.graph(), chain = M.order(graph);
        nodes.innerHTML = graph.nodes.map(n => `<article class="patch-node ${n.id === selected ? 'selected' : ''} ${n.bypass ? 'bypassed' : ''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px"><button class="patch-node-head" data-select="${esc(n.id)}"><span class="patch-node-type">${n.kind === 'source' ? '01 / SOURCE' : n.kind === 'output' ? '03 / OUTPUT' : '02 / EFFECT'}</span><strong>${esc(n.id === 'source' ? 'Video input' : n.id === 'output' ? 'Composition' : P.label(n.id))}</strong><span class="patch-node-state">${n.kind === 'effect' ? n.bypass ? 'Bypassed' : chain.includes(n.id) ? 'In image chain' : 'Disconnected' : n.kind === 'source' ? 'Current video / camera' : 'Preview + recording'}</span></button><div class="patch-image-ports">${n.kind !== 'source' ? port(n.id,'in','image','Image') : '<span></span>'}${n.kind !== 'output' ? port(n.id,'out','image','Image') : '<span></span>'}</div>${n.kind === 'effect' && numericParams(n.id).length ? `<div class="patch-mod-port">${port(n.id,'in','audio','Audio → parameter')}</div>` : ''}</article>`).join('') + `<article class="patch-node patch-audio-node ${selected === 'audio' ? 'selected' : ''}" data-node="audio" style="left:60px;top:190px"><button class="patch-node-head" data-select="audio"><span class="patch-node-type">MODULATION / AUDIO</span><strong>Frequency bands</strong><span class="patch-node-state">${esc(audioLoaded ? (!micActive && !videoAudioActive && window._audioFileName ? window._audioFileName : 'Audio source ready') : 'Upload an audio file below')}</span></button><div class="patch-audio-bands">${['kick','bass','vocal','hats','full'].map(b => port('audio','out','audio',b,b)).join('')}</div><div class="patch-audio-controls"><label class="patch-file" for="patch-audio-upload">${window._audioFileName ? 'Replace audio' : '+ Upload audio'}</label><button class="patch-audio-play" ${!audioElement || audioElement.readyState < 2 || micActive || videoAudioActive ? 'disabled' : ''}>${audioPlaying ? 'Pause audio' : 'Play audio'}</button></div></article>`;
        const width = Math.max(1100, ...graph.nodes.map(n => n.x + 300)), height = Math.max(650, ...graph.nodes.map(n => n.y + 260));
        world.style.width = `${width}px`; world.style.height = `${height}px`; world.style.zoom = zoom;
        svg.setAttribute('width', width); svg.setAttribute('height', height);
        add.querySelectorAll('option').forEach(option => { if (option.value) option.disabled = activeEffects.has(option.value); });
        $('#patch-undo').disabled = !history.length; $('#patch-redo').disabled = !future.length;
        drawWires(); drawInspector(); signature = stateSignature();
        if (keepFocus) nodes.querySelector(`[data-select="${CSS.escape(selected)}"]`)?.focus({ preventScroll: true });
    }
    function endpoint(id, direction, type, band) {
        const element = [...nodes.querySelectorAll('.patch-port')].find(el => el.dataset.id === id && el.dataset.direction === direction && el.dataset.type === type && (!band || el.dataset.band === band));
        if (!element) return null;
        const dot = element.querySelector('i').getBoundingClientRect(), base = world.getBoundingClientRect();
        return { x: (dot.x + dot.width/2 - base.x)/zoom, y: (dot.y + dot.height/2 - base.y)/zoom };
    }
    function path(a,b) { const d = Math.max(65, Math.abs(b.x-a.x)*.45); return `M${a.x},${a.y} C${a.x+d},${a.y} ${b.x-d},${b.y} ${b.x},${b.y}`; }
    function drawWires() {
        svg.replaceChildren();
        function wire(a,b,audio,onRemove,label) {
            if (!a || !b) return;
            const line = document.createElementNS('http://www.w3.org/2000/svg','path'); line.setAttribute('d',path(a,b)); line.setAttribute('class', audio ? 'patch-wire audio' : 'patch-wire'); line.setAttribute('tabindex','0'); line.setAttribute('role','button'); line.setAttribute('aria-label',`${label}. Disconnect`);
            line.onclick = onRemove; line.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Delete') { e.preventDefault(); onRemove(); } }; svg.append(line);
        }
        for (const edge of P.graph().edges) wire(endpoint(edge.from,'out','image'),endpoint(edge.to,'in','image'),false, () => change(() => P.setGraph({ ...P.graph(), edges:P.graph().edges.filter(e => e !== edge) }), 'Image wire removed. Disconnected effects do not render.'), `${P.label(edge.from)} to ${P.label(edge.to)}`);
        for (const n of P.graph().nodes) {
            const cfg = fxAudioSync[n.id]; if (n.kind !== 'effect' || !cfg?.enabled) continue;
            wire(endpoint('audio','out','audio',cfg.band),endpoint(n.id,'in','audio'),true, () => change(() => P.disconnectAudio(n.id), 'Audio wire removed; parameter baseline restored.'), `${cfg.band} to ${P.label(n.id)}`);
        }
    }
    function numericParams(id) { return (FX_PARAM_MAP[id] || []).map((p,index) => ({ index, name:p.v, value:p.g() })).filter(p =>
        typeof p.value === 'number' && FX_PARAM_MAP[id][p.index].modulate !== false &&
        (id !== 'feedback' || (feedbackStyle === 'subject' ? p.index === 6 : p.index < 4)) &&
        (id !== 'datamosh' || (datamoshStyle === 'live' ? p.index === 5 : p.index < 4)) &&
        (id !== 'timewarp' || p.index === (timewarpMode === 'delay' ? 5 : 0))); }
    function audioForm(id) {
        const cfg = fxAudioSync[id], params = numericParams(id);
        if (!params.length) return '';
        return `<div class="patch-inspector-section"><h3>Audio modulation</h3><p>One audio wire per effect. Choose its target here.</p><label>Parameter<select id="patch-audio-param">${params.map(p => `<option value="${p.index}" ${cfg?.paramIndex === p.index ? 'selected' : ''}>${esc(p.name.replace(/([a-z])([A-Z])/g,'$1 $2'))}</option>`).join('')}</select></label><label>Frequency<select id="patch-audio-band"><option value="">Disconnected</option>${['kick','bass','vocal','hats','full'].map(b => `<option ${cfg?.enabled && cfg.band === b ? 'selected' : ''}>${b}</option>`).join('')}</select></label>${cfg?.enabled ? ['sensitivity','threshold','release'].map(k => `<label>${k}<input type="range" data-audio-setting="${k}" min="0" max="100" value="${cfg[k]}"><output>${cfg[k]}</output></label>`).join('') : ''}</div>`;
    }
    function drawInspector() {
        const n = P.graph().nodes.find(n => n.id === selected);
        if (!n || n.kind !== 'effect') {
            inspector.innerHTML = `<span class="patch-kicker">${selected === 'audio' ? 'MODULATION' : 'PATCH NOTES'}</span><h3>${selected === 'audio' ? 'Let sound move it.' : 'Build your signal.'}</h3><p>Add an effect, then connect its white image ports. The path ending at Composition is what renders.</p><ol><li>Click an output port.</li><li>Click a matching input port.</li><li>Select a node to shape its effect.</li></ol><p>Pink wires connect a frequency band to one numeric parameter. Upload audio on the Frequency bands node, or choose microphone/video audio in the Audio tab.</p><button id="patch-go-audio">Open Audio controls ↗</button><p class="patch-fine">Drag node headers to arrange. Scroll to pan. Select a wire to disconnect it. Patch stays active when you close this workspace.</p>${!shaderFX.ready ? '<p class="patch-fine">GPU effects need WebGL. CPU effects remain available.</p>' : ''}`;
            $('#patch-go-audio').onclick = () => { setOpen(false); window.switchSection('audio'); }; return;
        }
        inspector.innerHTML = `<span class="patch-kicker">EFFECT / INSPECTOR</span><h3>${esc(P.label(n.id))}</h3><div class="patch-inspector-actions"><button id="patch-bypass" aria-pressed="${n.bypass}">${n.bypass ? 'Enable effect' : 'Bypass'}</button><button id="patch-remove">Remove</button></div><div id="patch-parameters"></div>${audioForm(n.id)}<div class="patch-inspector-section"><h3>Image order</h3><div class="patch-inspector-actions"><button id="patch-earlier">← Earlier</button><button id="patch-later">Later →</button></div><p>${M.order(P.graph()).includes(n.id) ? 'Connected to Composition.' : 'This effect is bypassed or outside the output path.'}</p></div>`;
        const controls = FX_UI_CONFIG[n.id].controls || [];
        for (const c of controls) {
            if (c.when && !c.when()) continue;
            if (!['slider','color','selector','toggle','text'].includes(c.type)) continue;
            const label = document.createElement('label'); label.textContent = c.label || c.type;
            let input;
            if (c.type === 'selector') { input = document.createElement('select'); for (const o of c.opts || []) { const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; input.append(opt); } input.value = document.querySelector(`#${c.cid} .active`)?.dataset.value || input.options[0]?.value; }
            else { input = document.createElement('input'); input.type = c.type === 'slider' ? 'range' : c.type === 'toggle' ? 'checkbox' : c.type; if (c.type === 'text') { input.maxLength = c.maxLength || 24; input.onkeydown = e => e.stopPropagation(); } const original = document.getElementById(c.sid || c.cid || c.tid); if (c.type === 'slider') { input.min = c.min; input.max = c.max; input.step = c.step || 1; } if (original) { input.value = original.value; input.checked = original.checked; } }
            // The original range already shows the user's value in slider units.
            // Reading back the live signal here would also lose the tenths scale.
            if (c.type !== 'slider') {
                const actual = P.controlValue(n.id,c);
                if (actual !== undefined) { input.value = actual; if (c.type === 'toggle') input.checked = !!actual; }
            }
            const output = document.createElement('output'); output.textContent = input.type === 'range' ? input.value : '';
            input.onfocus = () => { input.dataset.before = JSON.stringify(P.snapshot()); };
            input.oninput = () => {
                const original = document.getElementById(c.sid || c.cid || c.tid);
                if (c.type === 'selector') document.querySelector(`#${c.cid} [data-value="${CSS.escape(input.value)}"]`)?.click();
                else if (original) { original.value = input.value; original.checked = input.checked; original.dispatchEvent(new Event(c.type === 'toggle' ? 'change' : 'input', { bubbles:true })); }
                else c.setter(c.type === 'slider' ? Number(input.value) : c.type === 'toggle' ? input.checked : input.value);
                output.textContent = input.type === 'range' ? input.value : '';
            };
            input.onchange = () => { if (input.dataset.before) history.push(JSON.parse(input.dataset.before)); future.length = 0; P.save(); $('#patch-undo').disabled = !history.length; if (['timewarp','datamosh','feedback'].includes(n.id) && c.type === 'selector') drawInspector(); };
            label.append(input,output); $('#patch-parameters').append(label);
        }
        $('#patch-bypass').onclick = () => change(() => P.bypass(n.id));
        $('#patch-remove').onclick = () => { change(() => P.remove(n.id), 'Effect removed. Its neighbours have been reconnected.'); selected = 'source'; draw(); };
        if ($('#patch-audio-band')) {
            const reconnect = () => change(() => { const band = $('#patch-audio-band').value; if (band) P.audio(n.id,band,Number($('#patch-audio-param').value)); else P.disconnectAudio(n.id); }, 'Audio mapping updated.');
            $('#patch-audio-band').onchange = reconnect; $('#patch-audio-param').onchange = reconnect;
            panel.querySelectorAll('[data-audio-setting]').forEach(input => { input.onfocus = remember; input.oninput = () => { fxAudioSync[n.id][input.dataset.audioSetting] = Number(input.value); input.nextElementSibling.textContent = input.value; syncFxAudioSyncUI(n.id); }; input.onchange = () => { _saveFxAudioSync(); P.save(); }; });
        }
        function move(offset) {
            const order = M.order(P.graph(),true), index = order.indexOf(n.id), target = index + offset;
            if (index < 0 || target < 0 || target >= order.length) return;
            [order[index],order[target]] = [order[target],order[index]];
            change(() => { const ids = ['source',...order,'output']; P.setGraph({ ...P.graph(), edges:ids.slice(1).map((id,i) => ({from:ids[i],to:id})) }); }, 'Image render order updated.');
        }
        $('#patch-earlier').onclick = () => move(-1); $('#patch-later').onclick = () => move(1);
    }
    audioInput.onchange = e => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            document.getElementById('audio-src-file')?.click();
            handleAudioFile(e);
            const element = audioElement;
            status(`Loading ${file.name}…`);
            element.addEventListener('canplaythrough', () => {
                if (audioElement !== element) return;
                draw(); status(`${file.name} ready. Connect a pink frequency port to an effect.`);
            }, { once:true });
            element.addEventListener('error', () => {
                if (audioElement === element) { draw(); status('This audio file could not be decoded. Try an MP3, WAV, or OGG file.'); }
            }, { once:true });
            draw();
        } catch (error) { status(`Audio could not be loaded: ${error.message}`); }
        finally { audioInput.value = ''; }
    };
    async function togglePatchAudio() {
        if (!audioElement || micActive || videoAudioActive) return;
        try {
            if (audioElement.paused) { initAudioContext(); await audioElement.play(); audioPlaying = true; }
            else { audioElement.pause(); audioPlaying = false; }
            const button = nodes.querySelector('.patch-audio-play');
            if (button) button.textContent = audioPlaying ? 'Pause audio' : 'Play audio';
        } catch (_) { status('Audio playback was blocked. Press Play audio to try again.'); }
    }
    nodes.onclick = e => {
        if (e.target.closest('.patch-audio-play')) { togglePatchAudio(); return; }
        const portButton = e.target.closest('.patch-port');
        if (portButton) {
            const p = portButton.dataset;
            if (p.direction === 'out') { pending = { id:p.id, type:p.type, band:p.band }; status(`Connect ${p.band || P.label(p.id)} to a ${p.type === 'audio' ? 'pink audio' : 'white image'} input. Escape cancels.`); return; }
            if (!pending) { status('Choose an output port first.'); return; }
            if (pending.type !== p.type) { status('Image and audio ports have different signal types.'); return; }
            const from = pending;
            let message = 'Connection created.';
            if (p.type === 'image') {
                const name = id => id === 'source' ? 'Video input' : id === 'output' ? 'Composition' : P.label(id);
                const cut = P.graph().edges.filter(e => (e.to === p.id || e.from === from.id) && !(e.from === from.id && e.to === p.id));
                if (cut.length) message = `Connected ${name(from.id)} → ${name(p.id)}. This replaced ${cut.map(e => `${name(e.from)} → ${name(e.to)}`).join(' and ')} (Undo brings it back).`;
            }
            change(() => { if (p.type === 'image') P.setGraph(M.connect(P.graph(),from.id,p.id)); else { const index = fxAudioSync[p.id]?.paramIndex ?? numericParams(p.id)[0]?.index; P.audio(p.id,from.band,index); selected = p.id; } }, message); pending = null; return;
        }
        const head = e.target.closest('[data-select]'); if (head) select(head.dataset.select);
    };
    nodes.onpointerdown = e => {
        const head = e.target.closest('.patch-node-head'); if (!head || e.button !== 0) return;
        const id = head.dataset.select, n = P.graph().nodes.find(n => n.id === id); if (!n) return;
        select(id); drag = { id, x:e.clientX, y:e.clientY, startX:n.x, startY:n.y, before:P.snapshot(), moved:false, el:head.closest('.patch-node') }; head.setPointerCapture(e.pointerId);
    };
    nodes.onpointermove = e => {
        if (!drag) return; const n = P.graph().nodes.find(n => n.id === drag.id);
        const dx = (e.clientX-drag.x)/zoom, dy = (e.clientY-drag.y)/zoom;
        if (Math.abs(dx)+Math.abs(dy) < 4 && !drag.moved) return;
        drag.moved = true; n.x = Math.max(12,drag.startX+dx); n.y = Math.max(12,drag.startY+dy); drag.el.style.left = `${n.x}px`; drag.el.style.top = `${n.y}px`; drawWires();
    };
    function endDrag() { if (!drag) return; const moved = drag.moved; if (moved) { history.push(drag.before); future.length = 0; P.save(); } drag = null; if (moved) draw(); }
    nodes.onpointerup = endDrag; nodes.onpointercancel = endDrag;
    function undo() { if (!history.length) return; future.push(P.snapshot()); P.restore(history.pop()); draw(); status('Undid patch edit.'); }
    function redo() { if (!future.length) return; history.push(P.snapshot()); P.restore(future.pop()); draw(); status('Redid patch edit.'); }
    panel.onkeydown = e => {
        e.stopPropagation();
        const typing = e.target.matches('input, select, textarea, [contenteditable]');
        const cmd = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
        if (e.key === 'Escape') { if (pending) { pending = null; status('Connection cancelled.'); } else setOpen(false); }
        else if (cmd && !typing && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (cmd && !typing && key === 'y') { e.preventDefault(); redo(); }
        else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && !e.target.closest('.patch-wires')) {
            const n = P.graph().nodes.find(n => n.id === selected);
            if (n && n.kind === 'effect') { e.preventDefault(); const name = P.label(n.id); selected = 'source'; change(() => P.remove(n.id), `${name} removed. Its neighbours have been reconnected.`); }
        }
    };
    panel.onkeyup = e => e.stopPropagation();
    $('#patch-undo').onclick = undo;
    $('#patch-redo').onclick = redo;
    $('#patch-stack').onclick = () => change(() => P.deactivate(), 'Back to the normal effect order. Your patch layout is kept; wire something here to use it again.');
    $('#patch-layout').onclick = () => change(() => { P.setGraph(M.arrange(P.graph())); canvas.scrollTo(0,0); fit(); }, 'Nodes arranged in render order.');
    // Opening Patch: shrink the view so the whole chain fits across (never below 50%).
    function fit() {
        const graph = P.graph(), width = Math.max(...graph.nodes.map(n => n.x + 260));
        const room = canvas.clientWidth - 24;
        setZoom(room > 0 && width > room ? room / width : 1); canvas.scrollTo(0, 0);
    }
    function setZoom(value) { zoom = Math.max(.5,Math.min(1.5,value)); world.style.zoom = zoom; $('#patch-zoom').textContent = `${Math.round(zoom*100)}%`; drawWires(); }
    $('#patch-zoom-out').onclick = () => setZoom(zoom-.1); $('#patch-zoom-in').onclick = () => setZoom(zoom+.1);
    $('#patch-save').onclick = () => { const url = URL.createObjectURL(new Blob([JSON.stringify(P.snapshot(),null,2)],{type:'application/json'})); const a=document.createElement('a'); a.href=url; a.download='hues-patch.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); status('Patch saved with effect settings and audio mappings. Media is not included.'); };
    $('#patch-file').onchange = async e => { const file=e.target.files[0]; if (!file) return; try { if (file.size > 1024*1024) throw Error('Patch files must be smaller than 1 MB.'); const value=JSON.parse(await file.text()); change(()=>P.restore(value),'Patch opened. Load its video or audio separately.'); } catch(error) { status(error.message); } e.target.value=''; };
    function stateSignature() { return JSON.stringify([audioLoaded,window._audioFileName,micActive,videoAudioActive,P.graph(),[...activeEffects],[...hiddenEffects],Object.entries(fxAudioSync).map(([id,c])=>[id,c.enabled,c.band,c.paramIndex])]); }
    setInterval(() => {
        if (document.hidden) return;
        if (!open) { if (P.isActive()) { P.sync(); showMode(); } return; }   // closed: only keep a patch that's in use in step
        const audioPlay = nodes.querySelector('.patch-audio-play'); if (audioPlay) audioPlay.textContent = audioPlaying ? 'Pause audio' : 'Play audio';
        if (P.isActive()) P.sync(); else P.preview();
        if (open && !drag && !panel.contains(document.activeElement) && stateSignature() !== signature) draw(); else if (open && !drag && stateSignature() !== signature && !document.activeElement?.matches('input,select')) draw();
    }, 300);
    // A saved patch is available explicitly, so opening the app never replaces a current stack.
    let saved = null; try { saved = localStorage.getItem('hod-patch-v1'); } catch (_) {}
    if (saved) { const load=document.createElement('button'); load.textContent='Restore saved'; load.onclick=()=>{ try { change(()=>P.restore(JSON.parse(saved)),'Saved patch restored.'); } catch(error) { status(error.message); } }; $('.patch-tools').insertBefore(load,$('#patch-save')); }
})();
