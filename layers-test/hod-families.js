// One card per idea. Effects that do the same job share a card, and a Type row switches between them.
// Every effect keeps its own id, settings and drawing code, so saved pieces, presets, timelines and
// Patch files that name any of them (or two at once) still load and look the same.
// To fold another look-alike in, add it to a family here. The first in each family is the card people see.
const FX_FAMILIES = [
    [['spansort','Stretch'], ['pxsort','Sort'], ['pxsortgpu','Shift']],
    [['wave','Wave'], ['ripple','Ripple'], ['modulate','Both ways']],
    [['streams','Streams'], ['flowfield','Warp']],
    [['radblur','Strong'], ['circblur','Soft']],
    [['halftone','Print'], ['dots','Overlay']],
    [['depthecho','Hall'], ['gestures','Gestures']],
    [['tidepools','Pools'], ['aperture','Aperture']],
];
const FX_SEARCH_NAMES = {};   // the names people knew, so search still finds them

const fxFamily = id => FX_FAMILIES.find(f => f.some(([member]) => member === id));
const fxHome = id => fxFamily(id)?.[0][0] || id;
const fxMembers = id => fxFamily(id)?.map(([member]) => member) || [id];
const fxFolded = id => fxHome(id) !== id;
// The card opens whichever type is in use, else the one on show, else the first.
function fxCardTarget(id) {
    const members = fxMembers(id);
    return members.find(m => m === currentViewedEffect && activeEffects.has(m)) ||
        members.find(m => activeEffects.has(m)) || id;
}

for (const family of FX_FAMILIES) {
    const home = family[0][0], name = FX_UI_CONFIG[home].label;
    for (const [id,type] of family) {
        FX_SEARCH_NAMES[id] = FX_UI_CONFIG[id].label;
        if (id === home) continue;
        FX_UI_CONFIG[id].label = name + ' \u00b7 ' + type;
        FX_CATEGORIES[id] = FX_CATEGORIES[home];
    }
}

// Swap one type for another in the same place in the stack and in Patch.
// If an older piece uses both at once, both stay on and this only changes which one is shown.
function switchFxType(from, to) {
    if (from === to) return;
    if (activeEffects.has(from) && !activeEffects.has(to)) {
        const order = [...activeEffects].map(id => id === from ? to : id), hidden = hiddenEffects.delete(from);
        releaseFxControl(from, fxAudioSync[from]);
        activeEffects.clear();
        for (const id of order) activeEffects.add(id);
        if (hidden) hiddenEffects.add(to);
        HODPatch.swap(from, to);   // after the stack: Patch drops anything that is not in it
    }
    selectFxEffect(to, { edit: true });
    document.querySelector('#fx-params-' + to + ' .fx-type-btn.active')?.focus({ preventScroll: true });
}

function fxTypeRow(id) {
    const row = document.createElement('div');
    row.className = 'fx-type-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Type');
    for (const [member,type] of fxFamily(id)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'fx-type-btn' + (member === id ? ' active' : '');
        button.dataset.type = member;
        button.textContent = type;
        button.title = FX_HINTS[member] || '';
        button.setAttribute('aria-pressed', String(member === id));
        button.addEventListener('click', () => switchFxType(id, member));
        row.append(button);
    }
    return row;
}
