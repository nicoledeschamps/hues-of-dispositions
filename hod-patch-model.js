/* Pure image-chain operations shared by the Patch editor and its renderer. */
(function (root) {
    'use strict';
    const clone = value => JSON.parse(JSON.stringify(value));
    const empty = () => ({ version: 1, nodes: [{ id: 'source', kind: 'source', x: 60, y: 40 }, { id: 'output', kind: 'output', x: 350, y: 40 }], edges: [{ from: 'source', to: 'output' }] });
    function connect(graph, from, to) {
        const a = graph.nodes.find(n => n.id === from), b = graph.nodes.find(n => n.id === to);
        if (!a || !b || from === to || a.kind === 'output' || b.kind === 'source') throw Error('Connect an image output to an image input.');
        const next = clone(graph);
        next.edges = next.edges.filter(e => e.to !== to && e.from !== from);
        next.edges.push({ from, to });
        for (const node of next.nodes) {
            const seen = new Set(); let id = node.id;
            while (id) {
                if (seen.has(id)) throw Error('That connection would create a loop.');
                seen.add(id); id = next.edges.find(e => e.from === id)?.to;
            }
        }
        return next;
    }
    function order(graph, includeBypassed = false) {
        const ids = [], seen = new Set(); let id = 'output';
        while (id !== 'source') {
            if (seen.has(id)) return [];
            seen.add(id);
            const edge = graph.edges.find(e => e.to === id);
            if (!edge) return [];
            id = edge.from;
            const node = graph.nodes.find(n => n.id === id);
            if (!node) return [];
            if (node.kind === 'effect' && (includeBypassed || !node.bypass)) ids.unshift(id);
        }
        return ids;
    }
    function remove(graph, id) {
        if (id === 'source' || id === 'output') return graph;
        const next = clone(graph), before = next.edges.find(e => e.to === id), after = next.edges.find(e => e.from === id);
        next.nodes = next.nodes.filter(n => n.id !== id);
        next.edges = next.edges.filter(e => e.from !== id && e.to !== id);
        if (before && after) next.edges.push({ from: before.from, to: after.to });
        return next;
    }
    function insert(graph, id) {
        if (graph.nodes.some(n => n.id === id)) return graph;
        const next = clone(graph), last = next.edges.find(e => e.to === 'output');
        next.nodes.push({ id, kind: 'effect', x: 60 + (next.nodes.length - 1) * 240, y: 40, bypass: false });
        if (last) next.edges = next.edges.filter(e => e !== last).concat([{ from: last.from, to: id }, { from: id, to: 'output' }]);
        next.nodes.find(n => n.id === 'output').x += 240;
        return next;
    }
    function validate(value, catalog) {
        if (!value || value.version !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.edges) || value.nodes.length > 100 || value.edges.length > 100) throw Error('Unsupported patch file.');
        const graph = empty(); graph.nodes = []; graph.edges = [];
        const ids = new Set();
        for (const n of value.nodes) {
            if (!n || typeof n.id !== 'string' || ids.has(n.id) || !['source', 'output', 'effect'].includes(n.kind) || (n.kind === 'effect' ? !catalog.includes(n.id) : n.id !== n.kind)) throw Error('Unknown or duplicate node.');
            if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || Math.abs(n.x) > 20000 || Math.abs(n.y) > 20000) throw Error('Invalid node position.');
            ids.add(n.id); graph.nodes.push({ id: n.id, kind: n.kind, x: n.x, y: n.y, bypass: !!n.bypass });
        }
        if (!ids.has('source') || !ids.has('output')) throw Error('Patch needs Video and Output nodes.');
        for (const e of value.edges) {
            if (!e || graph.edges.some(v => v.from === e.from || v.to === e.to)) throw Error('An image port accepts one wire.');
            const next = connect(graph, e.from, e.to); graph.edges = next.edges;
        }
        return graph;
    }
    // Left to right in render order (Video, effects, Composition), then any loose effects after it.
    function arrange(graph) {
        const next = clone(graph), chain = order(next, true);
        const ids = ['source', ...chain, 'output', ...next.nodes.filter(n => n.kind === 'effect' && !chain.includes(n.id)).map(n => n.id)];
        ids.forEach((id, i) => { const n = next.nodes.find(n => n.id === id); if (n) { n.x = 60 + i * 240; n.y = 40; } });
        return next;
    }
    const api = { empty, connect, order, remove, insert, arrange, validate, clone };
    if (typeof module !== 'undefined') module.exports = api;
    else root.HODPatchModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
