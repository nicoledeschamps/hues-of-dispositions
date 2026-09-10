// Dedicated background clock for live projection. One pending frame at most.
// The main page acknowledges each completed frame before requesting the next.
let pendingTick = null;
self.onmessage = () => {
    if (pendingTick !== null) return;
    pendingTick = setTimeout(() => {
        pendingTick = null;
        self.postMessage('frame');
    }, 1000 / 30);
};
