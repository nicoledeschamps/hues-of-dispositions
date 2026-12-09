// Local image collection for the EMAIL blob style. No uploads or persisted file access.
const HODEmailBlobs = (() => {
    const controls = document.getElementById('email-blob-controls');
    const status = document.getElementById('email-blob-status');
    const input = document.getElementById('email-blob-files');
    let cards = [];
    let selectedIndex = 0;
    let primaryPoint = null;
    let lastPosition = null;
    let holdPosition = false;
    let generation = 0;
    let loading = false;
    let attemptedLocal = false;
    let widthPercent = 32;

    function showSelection() {
        const count = document.getElementById('email-blob-current');
        count.textContent = cards.length ? `Picture ${selectedIndex + 1} of ${cards.length}` : 'No picture selected';
        document.getElementById('email-blob-prev').disabled = cards.length < 2;
        document.getElementById('email-blob-next').disabled = cards.length < 2;
    }

    function advance(direction) {
        if (!cards.length) return;
        selectedIndex = (selectedIndex + direction + cards.length) % cards.length;
        showSelection();
    }

    function release(items) {
        items.forEach(card => { card.width = 0; card.height = 0; });
    }

    async function decode(entry) {
        const url = entry.file ? URL.createObjectURL(entry.file) : entry.url;
        try {
            const img = new Image();
            img.src = url;
            await img.decode();
            const crop = entry.crop || [0, 0, img.naturalWidth, img.naturalHeight];
            const [x, y, w, h] = crop;
            if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
                x + w > img.naturalWidth || y + h > img.naturalHeight) throw new Error('Invalid image bounds');
            const scale = Math.min(1, 1024 / Math.max(w, h));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            canvas.getContext('2d').drawImage(img, x, y, w, h, 0, 0, canvas.width, canvas.height);
            return canvas;
        } finally {
            if (entry.file) URL.revokeObjectURL(url);
        }
    }

    async function load(entries, token) {
        const pending = [];
        let failed = 0;
        try {
            // Decode sequentially to bound peak memory for large email collections.
            for (let i = 0; i < entries.length; i++) {
                if (token !== generation) return;
                try { pending.push(await decode(entries[i])); } catch (_) { failed++; }
                if (token === generation) status.textContent = `Loading pictures ${i + 1}/${entries.length}…`;
            }
            if (token !== generation) return;
            if (pending.length) {
                release(cards);
                cards = pending.splice(0);
                selectedIndex = 0;
                showSelection();
            }
            status.textContent = cards.length
                ? `${cards.length} pictures ready${failed ? ` · ${failed} images could not load` : ''}`
                : 'No images loaded. Choose PNG, JPEG, or WebP files.';
        } finally {
            release(pending);
            if (token === generation) loading = false;
        }
    }

    async function loadLocal() {
        attemptedLocal = true;
        const token = ++generation;
        loading = true;
        status.textContent = 'Loading…';
        try {
            const response = await fetch('local-email-blobs/manifest.json', { cache: 'no-store' });
            if (!response.ok) throw new Error('Collection unavailable');
            const manifest = await response.json();
            if (!Array.isArray(manifest) || !manifest.length) throw new Error('Empty collection');
            const entries = manifest.slice(0, 200).map(entry => {
                if (typeof entry.file !== 'string' || !/^[\w.-]+\.png$/i.test(entry.file)) throw new Error('Invalid filename');
                return { url: 'local-email-blobs/' + encodeURIComponent(entry.file), crop: entry.crop };
            });
            if (token === generation) await load(entries, token);
        } catch (_) {
            if (token === generation) {
                loading = false;
                status.textContent = `Use LOAD IMAGES to choose your pictures.${cards.length ? ` ${cards.length} pictures still ready.` : ''}`;
            }
        }
    }

    input.addEventListener('change', () => {
        const files = Array.from(input.files).filter(file => /\.(png|jpe?g|webp)$/i.test(file.name))
            .sort((a, b) => a.name.localeCompare(b.name));
        input.value = '';
        if (!files.length) return;
        if (files.length > 200) {
            status.textContent = 'Choose up to 200 images at a time. The current collection is unchanged.';
            return;
        }
        loading = true;
        void load(files.map(file => ({ file })), ++generation);
    });
    document.getElementById('email-blob-reload').addEventListener('click', loadLocal);
    // The private local collection never ships with the app; its button only appears where the files exist.
    fetch('local-email-blobs/manifest.json', { method: 'HEAD', cache: 'no-store' })
        .then(r => { if (r.ok) document.getElementById('email-blob-reload').hidden = false; })
        .catch(() => {});
    document.getElementById('email-blob-prev').addEventListener('click', () => advance(-1));
    document.getElementById('email-blob-next').addEventListener('click', () => advance(1));
    document.getElementById('email-blob-hold').addEventListener('click', event => {
        holdPosition = !holdPosition;
        event.currentTarget.setAttribute('aria-pressed', String(holdPosition));
        event.currentTarget.classList.toggle('active', holdPosition);
    });
    document.getElementById('email-blob-size').addEventListener('input', event => {
        widthPercent = Number(event.target.value);
        document.getElementById('email-blob-size-value').textContent = `${widthPercent}%`;
    });
    document.getElementById('blob-style-buttons-main').addEventListener('click', event => {
        const button = event.target.closest('[data-value]');
        if (!button) return;
        controls.hidden = button.dataset.value !== 'email';
        const persistence = document.getElementById('persistence-toggle');
        if (!controls.hidden && !persistence.checked) persistence.click();
        if (!controls.hidden && !attemptedLocal && !cards.length && !loading && !document.getElementById('email-blob-reload').hidden) void loadLocal();
    });

    function drawFrame(points) {
        if (!cards.length) return;
        if (!holdPosition) {
            const current = primaryPoint && points.find(point => point === primaryPoint ||
                (Number.isInteger(primaryPoint.id) && point.id === primaryPoint.id));
            primaryPoint = current || points.find(point => point.state !== 'lost' && point.state !== 'expired') || null;
            if (primaryPoint) lastPosition = { x: primaryPoint.posicao.x, y: primaryPoint.posicao.y };
        }
        const card = cards[selectedIndex];
        const area = { x: Math.max(0, videoX), y: Math.max(0, videoY),
            w: Math.min(width, videoX + videoW) - Math.max(0, videoX),
            h: Math.min(height, videoY + videoH) - Math.max(0, videoY) };
        if (area.w <= 0 || area.h <= 0) return;
        const cardWidth = Math.max(1, Math.min(area.w * widthPercent / 100, area.h * 0.9 * card.width / card.height));
        const cardHeight = cardWidth * card.height / card.width;
        const position = lastPosition || { x: area.x + area.w / 2, y: area.y + area.h / 2 };
        const x = Math.max(area.x, Math.min(area.x + area.w - cardWidth, position.x - cardWidth / 2));
        const y = Math.max(area.y, Math.min(area.y + area.h - cardHeight, position.y - cardHeight / 2));
        drawingContext.save();
        try {
            // Layer opacity is applied by the main draw loop. ZOOM border alpha is not card opacity.
            drawingContext.drawImage(card, x, y, cardWidth, cardHeight);
        } finally {
            drawingContext.restore();
        }
    }

    showSelection();
    return Object.freeze({ drawFrame });
})();
