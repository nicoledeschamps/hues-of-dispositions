/* Workspace presentation stays independent of the image graph and renderer. */
(() => {
    'use strict';
    const panel = document.getElementById('hod-patch');
    if (!panel) return;
    const body = document.body;
    const tools = document.createElement('nav');
    tools.className = 'patch-workspace-tools';
    tools.setAttribute('aria-label', 'Patch workspace layout');
    tools.innerHTML = '<span>WORKSPACE</span><button type="button" data-panel="left" aria-pressed="false">Source</button><button type="button" data-panel="right" aria-pressed="false">Effects</button><button type="button" id="patch-timeline" aria-pressed="false">Timeline</button><button type="button" id="patch-expand" aria-pressed="false">Expand graph</button><span class="patch-layout-hint">Drag the divider above to resize preview</span>';
    panel.querySelector('.patch-bar').after(tools);
    const divider = document.createElement('div');
    divider.id = 'patch-preview-divider';
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', 'Preview height');
    divider.setAttribute('aria-orientation', 'horizontal');
    divider.setAttribute('aria-valuemin', '15');
    divider.setAttribute('aria-valuemax', '65');
    divider.setAttribute('aria-valuenow', '35');
    body.append(divider);
    let height = 35, active = false, previousAria = [];
    const setHeight = value => {
        height = Math.max(15, Math.min(65, value));
        body.style.setProperty('--patch-preview-size', height + 'dvh');
        divider.setAttribute('aria-valuenow', String(Math.round(height)));
    };
    const measureToolbar = () => body.style.setProperty('--patch-toolbar-bottom', (document.getElementById('top-bar').getBoundingClientRect().bottom + 8) + 'px');
    const syncLayout = () => {
        const next = body.classList.contains('patch-open');
        if (next === active) return;
        active = next;
        if (active) {
            previousAria = ['left-panel', 'right-panel'].map(id => document.getElementById(id).getAttribute('aria-hidden'));
            window._closeAllDrawers?.();
            measureToolbar();
        } else {
            window._closeAllDrawers?.();
            ['left-panel', 'right-panel'].forEach((id, i) => {
                const el = document.getElementById(id);
                if (previousAria[i] == null) el.removeAttribute('aria-hidden');
                else el.setAttribute('aria-hidden', previousAria[i]);
            });
            body.classList.remove('patch-graph-expanded', 'patch-show-timeline');
            tools.querySelectorAll('[aria-pressed]').forEach(el => el.setAttribute('aria-pressed', 'false'));
            document.getElementById('patch-expand').textContent = 'Expand graph';
        }
    };
    new MutationObserver(syncLayout).observe(body, { attributes:true, attributeFilter:['class'] });
    new ResizeObserver(measureToolbar).observe(document.getElementById('top-bar'));
    for (const side of ['left', 'right']) {
        const drawer = document.getElementById(side + '-panel');
        const button = tools.querySelector('[data-panel="' + side + '"]');
        button.onclick = () => {
            if (drawer.classList.contains('drawer-open')) document.getElementById('close-' + side + '-panel').click();
            else document.getElementById('drawer-toggle-' + side).click();
        };
        new MutationObserver(() => button.setAttribute('aria-pressed', String(drawer.classList.contains('drawer-open')))).observe(drawer, {attributes:true, attributeFilter:['class']});
    }
    document.getElementById('patch-expand').onclick = e => {
        const expanded = body.classList.toggle('patch-graph-expanded');
        e.currentTarget.setAttribute('aria-pressed', String(expanded));
        e.currentTarget.textContent = expanded ? 'Show preview' : 'Expand graph';
    };
    document.getElementById('patch-timeline').onclick = e => {
        e.currentTarget.setAttribute('aria-pressed', String(body.classList.toggle('patch-show-timeline')));
    };
    divider.onpointerdown = e => {
        if (e.button !== 0) return;
        divider.setPointerCapture(e.pointerId);
    };
    divider.onpointermove = e => {
        if (divider.hasPointerCapture(e.pointerId)) setHeight((e.clientY - parseFloat(body.style.getPropertyValue('--patch-toolbar-bottom'))) / window.innerHeight * 100);
    };
    divider.onpointerup = e => { if (divider.hasPointerCapture(e.pointerId)) divider.releasePointerCapture(e.pointerId); };
    divider.onkeydown = e => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        setHeight(e.key === 'Home' ? 15 : e.key === 'End' ? 65 : height + (e.key === 'ArrowUp' ? -2 : 2));
    };
    setHeight(height);
    syncLayout();
})();
