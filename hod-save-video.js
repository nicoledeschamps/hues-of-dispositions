// A full save uses the same canvas, sound and recording library as a live take.
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const record = $('export-record-btn');
    const button = $('save-full'), help = $('save-help'), progress = $('save-progress');
    let job = null, result = '', source;
    function show(message) {
        if (help.textContent !== message) help.textContent = message;
    }
    function refresh() {
        if (job) return;
        if (source !== videoEl?.elt) { source = videoEl?.elt; result = ''; }
        const live = usingWebcam;
        const ready = videoLoaded && (live || (Number.isFinite(videoDuration) && videoDuration > 0));
        const busy = recordingPending || isRecording;
        button.disabled = busy || live || !ready || !!window.HODLooks?.active;
        record.hidden = false;
        if (button.textContent !== 'Save full video') button.textContent = 'Save full video';
        const disk = HODExport.settings().toFile;
        const sound = orbitSongIsTheSound() ? 'Your Orbit song plays separately. The file will be silent.' :
            !audioLoaded ? 'For the original audio, turn on Video sound first.' :
            micActive ? 'Includes microphone audio.' : videoAudioActive ? 'Includes video sound.' : 'Includes your audio track.';
        show(busy ? (isRecording ? 'Stop when you’re done. Find the clip in Recordings.' : 'Choose where to save your video.') :
            !ready ? 'Load a video or start your camera to record.' :
            window.HODLooks?.active ? 'Keep or close the preview first.' :
            result || (live ? 'Use Record live for your camera. ' + (micActive ? 'Mic is on.' : 'Turn on Mic to include your voice.') :
                (disk ? 'Choose a file location when prompted. ' : 'Find live takes in Recordings. Full videos download automatically. ') +
                'Keep this tab open. ' + sound));
    }
    record.addEventListener('click', () => {
        result = '';
        queueMicrotask(refresh);
    });
    function prepare(begin, file) {
        const task = job = { mode: loopMode, done: false };
        record.hidden = true;
        recordingPending = true;
        button.disabled = true;
        show('Preparing the first frame…');
        if (videoPlaying) togglePlay();
        seekSeq(0);
        const first = videoEl.elt, started = performance.now();
        function ready() {
            if (first !== videoEl?.elt || performance.now() - started > 10000) {
                file?.writable.abort().catch(() => {});
                recordingPending = false;
                job = null;
                result = 'Could not load the first frame. Try again.';
                refresh();
                return;
            }
            if (first.seeking || first.readyState < 2) return requestAnimationFrame(ready);
            recordingPending = false;
            begin();
            if (!isRecording) {
                job = null;
                result = 'Recording could not start. Check your video settings.';
                refresh();
                return;
            }
            // One pass through the sequence, even when the soundtrack ends first.
            loopMode = 'export';
            togglePlay();
            task.recorder = mediaRecorder;
            task.recorder.addEventListener('stop', () => {
                loopMode = task.mode;
                if (videoEl?.elt && !usingWebcam) videoEl.elt.loop = !window.HODSequence?.many && ['loop', 'through'].includes(loopMode);
                if (job === task) { button.disabled = true; show('Finishing the file…'); }
            }, { once: true });
            button.disabled = false;
            button.textContent = 'Stop early';
            progress.hidden = false;
            progress.value = 0;
            let last = 0, moved = performance.now();
            function tick() {
                if (job !== task || !isRecording || mediaRecorder !== task.recorder) return;
                const time = seqTime();
                if (time !== last) moved = performance.now();
                last = time;
                progress.value = 100 * time / videoDuration;
                show('Saving ' + Math.floor(progress.value) + '% · Keep this tab open. The video stops automatically.');
                task.done = time >= videoDuration - .025 && (videoEl.elt.ended || !videoPlaying || time >= videoDuration);
                if (task.done || !videoPlaying || performance.now() - moved > 10000) {
                    if (videoPlaying) togglePlay();
                    else {
                        // A trimmed sequence can mark itself stopped before its media pauses.
                        videoEl?.elt.pause();
                        if (audioLoaded && audioElement) { audioElement.pause(); audioPlaying = false; }
                    }
                    stopRecording();
                    return;
                }
                requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(ready);
    }
    function finish(blob, name, error) {
        const complete = job?.done && !error;
        source = videoEl?.elt;
        progress.hidden = true;
        job = null;
        if (!blob && !name) result = 'No video was saved. Try again with a lower resolution.';
        else if (!complete) result = name ? 'Stopped early. Partial video saved to ' + name : 'Stopped early. Find the partial clip in Recordings.';
        else if (name) result = 'Saved to ' + name + '.';
        else {
            saveRecording();
            result = 'Download requested. If it didn’t start, open Recordings and choose Download.';
        }
        refresh();
    }
    button.onclick = () => {
        if (isRecording && job) { if (videoPlaying) togglePlay(); stopRecording(); return; }
        if (job || recordingPending || isRecording || usingWebcam) return;
        result = '';
        startRecording({ full: { prepare, finish } });
        refresh();
    };
    new MutationObserver(refresh).observe($('studio-export'), { attributes: true, attributeFilter: ['hidden'] });
    setInterval(() => { if (!$('studio-export').hidden) refresh(); }, 350);
})();
