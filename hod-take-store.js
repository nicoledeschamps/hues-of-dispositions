// Store media separately so opening the shelf reads only names and thumbnails.
window.HODTakeStore = (() => {
    'use strict';
    let database;
    function open() {
        if (!database) database = new Promise((resolve, reject) => {
            const req = indexedDB.open('hod-recordings-v1', 1);
            req.onupgradeneeded = () => {
                req.result.createObjectStore('takes', { keyPath: 'id' });
                req.result.createObjectStore('media');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return database;
    }
    async function transaction(mode, run) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['takes', 'media'], mode);
            tx.onabort = () => reject(tx.error || Error('Storage unavailable'));
            try {
                const request = run(tx.objectStore('takes'), tx.objectStore('media'));
                tx.oncomplete = () => resolve(request?.result);
            } catch (error) { tx.abort(); reject(error); }
        });
    }
    const range = id => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
    const list = () => transaction('readonly', takes => takes.getAll());
    const save = (row, data, index) => transaction('readwrite', (takes, media) => {
        if (data) media.put(data, [row.id, index]);
        takes.put(row);
    });
    const remove = id => transaction('readwrite', (takes, media) => {
        media.delete(range(id));
        takes.delete(id);
    });
    async function load(row) {
        const parts = await transaction('readonly', (_, media) => media.getAll(range(row.id)));
        if (!parts.length) throw Error('This recording is no longer available.');
        if (row.file) {
            const handle = parts[0];
            if (handle.requestPermission && await handle.requestPermission({ mode: 'read' }) !== 'granted') {
                throw Error('Allow read access to preview this file.');
            }
            const file = await handle.getFile();
            if (file.size !== row.bytes || file.lastModified !== row.modified) throw Error('The original file has changed.');
            return file;
        }
        return new Blob(parts, { type: row.type });
    }
    return { list, save, remove, load };
})();
