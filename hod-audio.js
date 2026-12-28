// ══════════════════════════════════════════
// SECTION: AUDIO (blob-audio.js)
// Audio context, playback, energy analysis, sync,
// mini spectrum, debug panel
// ══════════════════════════════════════════

function initAudioContext() {
    if (!audioContext) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
    }
}

function handleAudioFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    window._hodOrbitSong = null; // your own file: it goes into recordings as before
    cancelOrbitSong();
    useSongBlob(file, file.name);
}

// A song from your orbit (hod-orbit.js): its 30-second preview, fetched as a file so beats and the timeline
// work the same as an uploaded song. While it is the sound, recordings leave it out (see startRecording):
// on your orbit page the piece plays it from Spotify or Apple beside the video instead.
async function useOrbitSong(song, clipUrl, isCurrent = () => true) {
    const res = await fetch(clipUrl, { credentials: 'omit' });
    if (!res.ok) throw new Error('preview ' + res.status);
    const blob = await res.blob();
    if (!isCurrent()) return false; // you picked something else while it loaded: that choice wins
    if (!blob.size || /^(text\/|application\/(json|xml))/.test(blob.type || '')) throw new Error('not audio'); // an error page, not a song
    const label = (song.name || 'a song') + ' · ' + (song.provider === 'spotify' ? 'spotify' : 'apple music') + ' preview';
    useSongBlob(blob, label);
    window._hodOrbitSong = { provider: song.provider, id: song.id, country: song.country || '', name: song.name || '', clip: clipUrl };
    return true;
}
// Any other sound you choose (a file, the mic, video sound) drops an orbit preview that is still loading.
function cancelOrbitSong() { if (window.HodOrbit && typeof window.HodOrbit.cancelSong === 'function') window.HodOrbit.cancelSong(); }
// Is a song from your orbit what drives (and would be heard in) a recording right now?
function orbitSongIsTheSound() {
    return !!window._hodOrbitSong && audioLoaded && !micActive && !(typeof videoAudioActive !== 'undefined' && videoAudioActive);
}

function useSongBlob(file, name) {
    initAudioContext();

    // Switching to a file source — tear down any live mic/video-audio first so their
    // streams and source-state flags don't stay active and desynced from the UI.
    if (micActive || micRequest) stopMicrophone();
    if (typeof videoAudioActive !== 'undefined' && videoAudioActive && typeof stopVideoAudio === 'function') stopVideoAudio();

    // Clean up previous
    if (audioElement) { audioElement.pause(); audioElement.remove(); }
    if (audioSource) { try { audioSource.disconnect(); } catch(e){} }
    if (audioAnalyser) { try { audioAnalyser.disconnect(); } catch(e){} }
    if (audioGainNode) { try { audioGainNode.disconnect(); } catch(e){} }
    if (audioObjectUrl) { URL.revokeObjectURL(audioObjectUrl); }

    ui.audioName.innerText = name;
    window._audioFileName = name;  // Save for restore after mic/video stop
    // Set tooltip for truncated names on both the container and the name element
    ui.audioName.title = name;
    let audioContainer = document.getElementById('audio-input-container');
    if (audioContainer) audioContainer.title = name;
    const url = URL.createObjectURL(file);
    audioObjectUrl = url;

    // Pre-analyze audio for timeline waveform
    analyzeAudioForTimeline(file);

    // Reset auto-gain for new audio source
    autoGainMax = { band: AUTO_GAIN_FLOOR, bass: AUTO_GAIN_FLOOR, mid: AUTO_GAIN_FLOOR, treble: AUTO_GAIN_FLOOR };

    audioElement = new Audio();
    audioElement.src = url;
    audioElement.loop = (loopMode === 'loop');

    // Track when audio ends
    audioElement.addEventListener('ended', () => {
        // Webcam is a live stream — always loop audio back
        if (usingWebcam) {
            audioElement.currentTime = 0;
            audioElement.play().catch(() => {});
            audioPlaying = true;
            return;
        }
        audioPlaying = false;
        if (loopMode === 'once' && videoEl) {
            videoEl.elt.pause();
            videoPlaying = false;
            if (typeof syncPlayIcon === 'function') syncPlayIcon(false);
        }
    });

    // Keep audioPlaying flag in sync with actual element state
    audioElement.addEventListener('pause', () => { audioPlaying = false; });

    audioElement.addEventListener('canplaythrough', () => {
        const connectGraph = () => {
            audioSource = audioContext.createMediaElementSource(audioElement);
            audioAnalyser = audioContext.createAnalyser();
            audioAnalyser.fftSize = 4096;
            audioAnalyser.smoothingTimeConstant = 0;
            audioGainNode = audioContext.createGain();

            audioSource.connect(audioAnalyser);
            audioAnalyser.connect(audioGainNode);
            audioGainNode.connect(audioContext.destination);

            frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
            floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
            prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
            resetBandDetectors();
            audioLoaded = true;
            updateButtonStates();
            if (audioElement.duration && isFinite(audioElement.duration)) {
                audioDuration = audioElement.duration;
            }

            // Only auto-play audio if video is currently playing
            if (videoPlaying) {
                let startTime = getAudioTimeForVideo(seqTime());
                if (startTime >= 0) {
                    audioElement.currentTime = startTime;
                    audioElement.play().then(() => { audioPlaying = true; }).catch(() => { audioPlaying = false; });
                }
            }
        };
        if (audioContext.state === 'suspended') {
            audioContext.resume().then(connectGraph).catch(() => connectGraph());
        } else {
            connectGraph();
        }
    }, { once: true });
}

function getAudioEnergy(ticks = 1) {
    if (!audioAnalyser || !frequencyData) return { band: 0, bass: 0, mid: 0, treble: 0, overall: 0 };
    audioAnalyser.getByteFrequencyData(frequencyData);
    window._audioFFTFrame = typeof frameCount !== 'undefined' ? frameCount : 0; // Mark FFT as fresh this frame

    const binCount = frequencyData.length;
    const sampleRate = audioContext.sampleRate;
    const nyquist = sampleRate / 2;

    // Selected band energy (the one that drives sync)
    let lowBin = Math.floor(freqLow / nyquist * binCount);
    let highBin = Math.floor(freqHigh / nyquist * binCount);
    lowBin = Math.max(0, Math.min(lowBin, binCount - 1));
    highBin = Math.max(lowBin + 1, Math.min(highBin, binCount));

    let bandSum = 0;
    for (let i = lowBin; i < highBin; i++) {
        bandSum += frequencyData[i];
    }
    let band = bandSum / ((highBin - lowBin) * 255);

    // Full-range splits for MIX mode (frequency-based, not linear bin %)
    // bass: 20-250Hz, mid: 250-4000Hz, treble: 4000Hz+
    const bassEnd = Math.floor(250 / nyquist * binCount);
    const midEnd = Math.floor(4000 / nyquist * binCount);
    let bass = 0, mid = 0, treble = 0;
    for (let i = 0; i < binCount; i++) {
        if (i < bassEnd) bass += frequencyData[i];
        else if (i < midEnd) mid += frequencyData[i];
        else treble += frequencyData[i];
    }
    bass /= (bassEnd * 255);
    mid /= ((midEnd - bassEnd) * 255);
    treble /= ((binCount - midEnd) * 255);
    let overall = (bass + mid + treble) / 3;

    // Auto-gain: only apply if enabled
    if (autoGainEnabled) {
        const gainDecay = Math.pow(AUTO_GAIN_DECAY, ticks);
        autoGainMax.band = Math.max(autoGainMax.band * gainDecay, band, AUTO_GAIN_FLOOR);
        autoGainMax.bass = Math.max(autoGainMax.bass * gainDecay, bass, AUTO_GAIN_FLOOR);
        autoGainMax.mid = Math.max(autoGainMax.mid * gainDecay, mid, AUTO_GAIN_FLOOR);
        autoGainMax.treble = Math.max(autoGainMax.treble * gainDecay, treble, AUTO_GAIN_FLOOR);

        band = band / autoGainMax.band;
        bass = bass / autoGainMax.bass;
        mid = mid / autoGainMax.mid;
        treble = treble / autoGainMax.treble;
    }
    overall = (bass + mid + treble) / 3;

    // Apply threshold gate
    let gate = Math.min(audioThreshold / 100, 0.99);
    let gateScale = 1 / (1 - gate);
    band = band > gate ? (band - gate) * gateScale : 0;
    bass = bass > gate ? (bass - gate) * gateScale : 0;
    mid = mid > gate ? (mid - gate) * gateScale : 0;
    treble = treble > gate ? (treble - gate) * gateScale : 0;
    // Average only over bands that passed the gate (avoid underdriving MIX)
    let activeBands = (bass > 0 ? 1 : 0) + (mid > 0 ? 1 : 0) + (treble > 0 ? 1 : 0);
    overall = activeBands > 0 ? (bass + mid + treble) / activeBands : 0;

    return { band, bass, mid, treble, overall };
}

// ── Audio clock math (no p5 or DOM dependencies) ──
function audioTicks(elapsedMs) {
    return Math.min(6, Math.max(0, elapsedMs * .06));
}

function audioApproach(rate, ticks) {
    return 1 - Math.pow(1 - rate, ticks);
}

function estimateTempo(times) {
    const gaps = [];
    for (let k = 1; k < times.length; k++) {
        const dt = times[k] - times[k - 1];
        if (dt > 300 && dt < 2000) gaps.push(dt);
    }
    if (gaps.length < 3) return 0;
    gaps.sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    // A missed kick should not pull every subsequent bar off tempo.
    const close = gaps.filter(gap => Math.abs(gap - median) <= .16 * median);
    if (close.length < 3 || close.length * 2 < gaps.length) return 0;
    return 60000 * close.length / close.reduce((a, b) => a + b, 0);
}
// ── End audio clock math ──

let previousAudioMs = null;
// All live controls follow the same audio sample, even on a slow or repeated draw.
let audioFrameTicks = 0;
function updateSmoothedAudio() {
    audioFrameTicks = 0;
    if (!audioLoaded || !audioContext || (!audioPlaying && !micActive && !(videoAudioActive && videoPlaying))) {
        smoothBass = lerp(smoothBass, 0, 0.05);
        smoothMid = lerp(smoothMid, 0, 0.05);
        smoothTreble = lerp(smoothTreble, 0, 0.05);
        smoothOverall = lerp(smoothOverall, 0, 0.05);
        smoothBand = lerp(smoothBand, 0, 0.05);
        if (previousAudioMs !== null) resetBandDetectors();
        if (ui.audioMeterFill) ui.audioMeterFill.style.width = '0%';
        return;
    }
    const ms = audioContext.currentTime * 1000;
    if (ms === previousAudioMs) return;
    if (previousAudioMs !== null && (ms < previousAudioMs || ms - previousAudioMs > 500)) resetBandDetectors();
    const ticks = previousAudioMs === null ? 1 : audioTicks(ms - previousAudioMs);
    audioFrameTicks = ticks;
    previousAudioMs = ms;
    const raw = getAudioEnergy(ticks);
    const attackRate = audioApproach(.55, ticks);
    const releaseRate = audioApproach(map(releaseSpeed, 0, 100, .03, .5), ticks);
    smoothBass = lerp(smoothBass, raw.bass, raw.bass > smoothBass ? attackRate : releaseRate);
    smoothMid = lerp(smoothMid, raw.mid, raw.mid > smoothMid ? attackRate : releaseRate);
    smoothTreble = lerp(smoothTreble, raw.treble, raw.treble > smoothTreble ? attackRate : releaseRate);
    smoothOverall = lerp(smoothOverall, raw.overall, raw.overall > smoothOverall ? attackRate : releaseRate);
    smoothBand = lerp(smoothBand, raw.band, raw.band > smoothBand ? attackRate : releaseRate);

    // Multi-band beat detection (spectral flux)
    updateMultiBandBeats(ms, ticks);

    // Always update meter
    ui.audioMeterFill.style.width = (smoothOverall * 100) + '%';
    // Update sync bars visualization
    try { if (typeof updateSyncBars === 'function') updateSyncBars(); } catch(e) {}
}

function resetBandDetectors() {
    previousAudioMs = null;
    prevFloatFreqData?.fill(0);
    for (let b in bandDetectors) {
        bandDetectors[b].fluxHistory = [];
        bandDetectors[b].lastBeat = -Infinity;
        bandDetectors[b].intensity = 0;
    }
    beatIntensity = 0;
    bpmBeatTimes = [];
    bpmValue = 0;
}

// ── Sync bars visualization (Phase 8) ──
var _syncBarsEl = null;
var _syncBarsSpans = null;
var _syncBarsFrame = 0;
function updateSyncBars() {
    if (!_syncBarsEl) {
        _syncBarsEl = document.getElementById('sync-bars');
        if (_syncBarsEl) _syncBarsSpans = _syncBarsEl.querySelectorAll('span');
    }
    if (!_syncBarsSpans || _syncBarsSpans.length === 0) return;
    // Throttle to every 3rd frame
    _syncBarsFrame++;
    if (_syncBarsFrame % 3 !== 0) return;

    var isLive = audioLoaded && (audioPlaying || micActive || videoAudioActive) && audioSync;
    if (_syncBarsEl) _syncBarsEl.classList.toggle('is-live', isLive);
    if (!isLive || !frequencyData) return;

    var binCount = frequencyData.length;
    var barsCount = _syncBarsSpans.length;
    var step = Math.max(1, Math.floor(binCount / barsCount));
    for (var i = 0; i < barsCount; i++) {
        var idx = Math.min(i * step, binCount - 1);
        var val = frequencyData[idx] / 255;
        var h = Math.max(8, Math.round(val * 100));
        _syncBarsSpans[i].style.setProperty('--bar-h', h + '%');
    }
}

function getActiveBandDetector() {
    // Map user's selected freq range to the closest band detector
    const midFreq = (freqLow + freqHigh) / 2;
    if (midFreq < 200) return bandDetectors.kick;
    if (midFreq < 6000) return bandDetectors.snare;
    return bandDetectors.hat;
}

function updateMultiBandBeats(now = millis(), ticks = 1) {
    if (!audioAnalyser || !floatFreqData) return;

    audioAnalyser.getFloatFrequencyData(floatFreqData);

    const binCount = floatFreqData.length;
    // Digital silence is -Infinity. Keep it out of the rolling mean and
    // variance so the first note after silence does not poison the detector.
    for (let i = 0; i < binCount; i++) {
        if (!Number.isFinite(floatFreqData[i]) || floatFreqData[i] < -100) floatFreqData[i] = -100;
    }
    const nyquist = audioContext.sampleRate / 2;


    for (let name in bandDetectors) {
        let band = bandDetectors[name];
        let lowBin = Math.floor(band.low / nyquist * binCount);
        let highBin = Math.floor(band.high / nyquist * binCount);
        lowBin = Math.max(0, Math.min(lowBin, binCount - 1));
        highBin = Math.max(lowBin + 1, Math.min(highBin, binCount));
        let bandWidth = highBin - lowBin;

        // Spectral flux (half-wave rectified)
        // For narrow bands (<20 bins, e.g. kick), use sum instead of average
        // to avoid diluting the signal across too few bins
        // HFC weighting for hat band: weight by bin position (higher bins = more weight)
        let flux = 0;
        if (band.hfc) {
            // High Frequency Content: weight each bin by its relative position in band
            for (let i = lowBin; i < highBin; i++) {
                let diff = floatFreqData[i] - prevFloatFreqData[i];
                if (diff > 0) {
                    let weight = (i - lowBin + 1) / bandWidth;
                    flux += diff * weight;
                }
            }
        } else {
            for (let i = lowBin; i < highBin; i++) {
                let diff = floatFreqData[i] - prevFloatFreqData[i];
                if (diff > 0) flux += diff;
            }
        }
        if (bandWidth >= 20) flux /= bandWidth;

        // Keep ~0.72 s of history and warm up for ~0.33 s on the audio
        // clock. Counting 43 and 20 display frames changed both at low fps.
        const history = band.fluxHistory;
        history.push({ ms: now, flux });
        const cutoff = now - FLUX_HISTORY_SIZE * (1000 / 60);
        while (history[0].ms < cutoff) history.shift();
        const decay = band.hfc ? Math.pow(beatDecayValue, 2.17) : beatDecayValue;
        band.intensity *= Math.pow(decay, ticks);
        if (history.length < 6 || now - history[0].ms < 315) continue;
        let sum = 0;
        for (const sample of history) sum += sample.flux;
        const mean = sum / history.length;
        let sqSum = 0;
        for (const sample of history) sqSum += (sample.flux - mean) ** 2;
        const threshold = mean + FLUX_SENSITIVITY * Math.sqrt(sqSum / history.length);
        const gap = window.HODFlashSafe ? HODFlashSafe.beatGap(band.cooldown) : band.cooldown;
        if (flux <= threshold || now - band.lastBeat <= gap) continue;
        band.intensity = 1;
        band.lastBeat = now;
        if (name === 'kick') {
            bpmBeatTimes.push(now);
            if (bpmBeatTimes.length > 20) bpmBeatTimes.shift();
            bpmValue = estimateTempo(bpmBeatTimes);
        }
    }

    // Copy current → previous
    prevFloatFreqData.set(floatFreqData);

    // Backward compat: beatIntensity = max of all band intensities
    beatIntensity = Math.max(
        bandDetectors.kick.intensity,
        bandDetectors.snare.intensity,
        bandDetectors.hat.intensity
    );
}

function applyAudioSync() {
    if (!audioSync) { pulseIntensity *= 0.85; return; }

    // Sync is ON but audio isn't ready/playing — hold at base values
    if (!audioLoaded || (!audioPlaying && !micActive && !videoAudioActive)) {
        if (audioBaseValues[0] !== undefined && paramOwnerPrev[0] < PARAM_SRC_TIMELINE) paramValues[0] = audioBaseValues[0];
        if (audioBaseValues[1] !== undefined && paramOwnerPrev[1] < PARAM_SRC_TIMELINE) paramValues[1] = audioBaseValues[1];
        if (audioBaseValues[5] !== undefined && paramOwnerPrev[5] < PARAM_SRC_TIMELINE) paramValues[5] = audioBaseValues[5];
        if (audioBaseValues[6] !== undefined && paramOwnerPrev[6] < PARAM_SRC_TIMELINE) paramValues[6] = audioBaseValues[6];
        if (++_syncUIFrameCount % 8 === 0) syncUI();
        return;
    }

    // Sensitivity: 0→0, 50→1.5, 100→3.0 — boosted so audio drives fuller range
    const sens = (paramValues[7] / 50) * 1.5;
    const target = audioSyncTarget;
    const kick = bandDetectors.kick.intensity;
    const snare = bandDetectors.snare.intensity;
    const hat = bandDetectors.hat.intensity;
    const activeBand = getActiveBandDetector();

    if (target === 'qty') {
        let val = smoothBand * sens + activeBand.intensity * 1.0 * sens;
        if (paramOwnerPrev[0] < PARAM_SRC_TIMELINE) paramValues[0] = map(constrain(val, 0, 1), 0, 1, syncMinQty, syncMaxQty);
    }

    else if (target === 'size') {
        let val = smoothBand * sens + activeBand.intensity * 1.0 * sens;
        if (paramOwnerPrev[6] < PARAM_SRC_TIMELINE) paramValues[6] = map(constrain(val, 0, 1), 0, 1, syncMinSize, syncMaxSize);
    }

    else if (target === 'color') {
        let val = smoothBand * sens + activeBand.intensity * 0.8 * sens;
        if (paramOwnerPrev[1] < PARAM_SRC_TIMELINE) paramValues[1] = constrain(val * 100, 0, 100);
    }

    else if (target === 'pulse') {
        // Pulse: drive pulseIntensity from active band detector
        let val = smoothBand * 0.3 * sens + activeBand.intensity * 1.0 * sens;
        pulseIntensity = constrain(val, 0, 1);
    }

    else if (target === 'flash') {
        // Flash is handled in draw()
    }

    else if (target === 'rate') {
        let val = smoothBand * sens + activeBand.intensity * 1.0 * sens;
        // Invert: high energy → low rate (fast), low energy → high rate (slow)
        if (paramOwnerPrev[5] < PARAM_SRC_TIMELINE) paramValues[5] = map(constrain(val, 0, 1), 0, 1, syncMaxRate, syncMinRate);
    }

    else if (target === 'all') {
        // MIX: kick → qty, overall → size, mid+snare+hat → color
        let qtyVal = kick * 1.0 * sens + smoothBand * 0.3 * sens;
        if (paramOwnerPrev[0] < PARAM_SRC_TIMELINE) paramValues[0] = map(constrain(qtyVal, 0, 1), 0, 1, syncMinQty, syncMaxQty);

        let sizeVal = smoothOverall * sens + snare * 0.5 * sens;
        if (paramOwnerPrev[6] < PARAM_SRC_TIMELINE) paramValues[6] = map(constrain(sizeVal, 0, 1), 0, 1, syncMinSize, syncMaxSize);

        let colorVal = smoothMid * 0.5 * sens + snare * 0.3 * sens + hat * 0.3 * sens;
        if (paramOwnerPrev[1] < PARAM_SRC_TIMELINE) paramValues[1] = constrain(colorVal * 100, 0, 100);
    }

    // Decay pulse when not in pulse mode
    if (target !== 'pulse') pulseIntensity *= 0.85;

    // BPM Lock: override rate to match detected tempo (works with any target)
    if (bpmLocked && bpmValue > 0) {
        let beatPeriod = 60000 / bpmValue;
        if (paramOwnerPrev[5] < PARAM_SRC_TIMELINE) paramValues[5] = constrain(beatPeriod / 10, syncMinRate, syncMaxRate);
    }

    // Hard cutoff — only zero out if user's floor allows it
    if (syncMinQty === 0 && paramValues[0] < 2 && paramOwnerPrev[0] < PARAM_SRC_TIMELINE) paramValues[0] = 0;

    if (++_syncUIFrameCount % 8 === 0) {
        syncUI();
        let bpmDisplay = document.getElementById('bpm-display');
        if (bpmDisplay) {
            bpmDisplay.textContent = bpmValue > 0 ? Math.round(bpmValue) + ' BPM' : '— BPM';
            bpmDisplay.style.color = bpmLocked && bpmValue > 0 ? '#00B894' : 'var(--text-muted)';
        }
    }
}

// Shared by Hand Sync and Audio Sync. Keep the stored value in effect units,
// converting exactly once at the UI boundary (some controls are in tenths).
function driveFxControl(name, cfg, param, base, updateUI) {
    if (cfg._ctrlFor !== cfg.paramIndex) {
        cfg._ctrl = findParamControl(name, param);
        cfg._ctrlFor = cfg.paramIndex;
    }
    const ctrl = cfg._ctrl;
    if (!ctrl || !Number.isFinite(base)) return;
    const scale = ctrl.scale || 1;
    const hi = ctrl.max / scale, lo = ctrl.min / scale;
    const next = Math.max(lo, Math.min(hi, base + (hi - base) * cfg.smoothedValue));
    param.s(next);
    // The thumb and editable number belong to the performer. Only the
    // illuminated part of the track follows the live sound or gesture.
    if (updateUI && hi > lo) {
        const pct = (next - lo) * 100 / (hi - lo);
        document.getElementById(ctrl.sid)?.style.setProperty('--fx-live', pct.toFixed(1) + '%');
    }
}

function showFxValue(ctrl, value) {
    const n = Math.round(value * (ctrl.scale || 1) / (ctrl.step || 1)) * (ctrl.step || 1);
    document.getElementById(ctrl.sid)?.style.removeProperty('--fx-live');
    for (const id of [ctrl.sid, ctrl.vid]) {
        const el = document.getElementById(id);
        if (el && !(id === ctrl.vid && document.activeElement === el)) el.value = +n.toFixed(5);
    }
}

function releaseFxControl(name, cfg) {
    if (!cfg) return;
    const param = FX_PARAM_MAP[name]?.[cfg.paramIndex];
    if (cfg._baseValue != null && param) {
        param.s(cfg._baseValue);
        const ctrl = findParamControl(name, param);
        if (ctrl) showFxValue(ctrl, cfg._baseValue);
    }
    cfg._baseValue = null;
    cfg.smoothedValue = 0;
}

// ── Per-Effect Audio Sync Engine ──────────────────────────────────────────
let _fxSyncUIFrame = 0;
function applyPerEffectAudioSync() {
    const playing = audioLoaded && (audioPlaying || micActive || (videoAudioActive && videoPlaying));
    let keys = Object.keys(fxAudioSync);
    if (keys.length === 0) return;

    let now = 0;
    if (audioElement && audioElement.readyState > 0) now = audioElement.currentTime;
    else if (typeof videoEl !== 'undefined' && videoEl) now = seqTime();

    let doUI = (++_fxSyncUIFrame % 6 === 0); // throttle UI updates

    for (let i = 0; i < keys.length; i++) {
        let effectName = keys[i];
        let cfg = fxAudioSync[effectName];

        // Get target parameter info
        let paramMap = FX_PARAM_MAP[effectName];
        if (!paramMap || !paramMap[cfg.paramIndex]) continue;
        let p = paramMap[cfg.paramIndex];

        if (!playing || !cfg.enabled || p.modulate === false || !activeEffects.has(effectName)) {
            releaseFxControl(effectName, cfg);
            continue;
        }

        // Phase 3: time-region check
        if (cfg.regions && cfg.regions.length > 0) {
            let inRegion = false;
            for (let r = 0; r < cfg.regions.length; r++) {
                if (now >= cfg.regions[r].startTime && now <= cfg.regions[r].endTime) {
                    inRegion = true; break;
                }
            }
            if (!inRegion) {
                if (cfg.smoothedValue > 0.001) cfg.smoothedValue *= Math.pow(.9, audioFrameTicks);
                else cfg.smoothedValue = 0;
                // Set to baseline when outside region
                if (cfg._baseValue != null) {
                    p.s(cfg._baseValue);
                    if (doUI && cfg._ctrl) document.getElementById(cfg._ctrl.sid)?.style.removeProperty('--fx-live');
                }
                continue;
            }
        }

        // Capture baseline from user's current slider value — audio modulates
        // around what the user actually set, not the factory defaults
        if (cfg._baseValue == null) {
            const hand = fxHandsSync[effectName];
            if (hand?.paramIndex === cfg.paramIndex && hand._baseValue != null) {
                cfg._baseValue = hand._baseValue;
                hand._baseValue = null;
            } else cfg._baseValue = p.g();
        }

        // Get band energy
        let energy = getEnergyForBand(cfg.band);

        // Threshold gating
        let gate = Math.min(cfg.threshold / 100, 0.99);
        if (energy > gate) {
            energy = (energy - gate) / (1 - gate);
        } else {
            energy = 0;
        }

        // Sensitivity scaling
        let sens = (cfg.sensitivity / 50) * 1.5;
        energy = Math.min(energy * sens, 1);

        // Smoothing (attack/release)
        let releaseRate = 0.03 + (cfg.release / 100) * 0.47;
        let rate = energy > cfg.smoothedValue ? 0.55 : releaseRate;
        cfg.smoothedValue += (energy - cfg.smoothedValue) * audioApproach(rate, audioFrameTicks);

        driveFxControl(effectName, cfg, p, cfg._baseValue, doUI);
    }

    // Update energy meters
    if (doUI) {
        for (let i = 0; i < keys.length; i++) {
            let cfg = fxAudioSync[keys[i]];
            let meter = document.getElementById('fx-audio-meter-' + keys[i]);
            if (meter) meter.style.width = (cfg.smoothedValue * 100) + '%';
        }
        // Update sync summary panel meters
        if (typeof updateSyncSummaryMeters === 'function') updateSyncSummaryMeters();
    }
}

function renderMiniSpectrum() {
    let canvas = document.getElementById('mini-spectrum');
    if (!canvas || !audioAnalyser || !frequencyData) return;
    let ctx = canvas.getContext('2d');
    let w = canvas.width;
    let h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Reuse frequencyData already populated by getAudioEnergy() this frame
    // Only fetch fresh if not yet populated this frame
    if (!window._audioFFTFrame || window._audioFFTFrame !== frameCount) {
        audioAnalyser.getByteFrequencyData(frequencyData);
    }
    const binCount = frequencyData.length;
    const sampleRate = audioContext ? audioContext.sampleRate : 44100;
    const nyquist = sampleRate / 2;

    const numBars = 64;
    const minFreq = 20;
    const maxFreq = nyquist;
    const logMin = Math.log10(minFreq);
    const logMax = Math.log10(maxFreq);
    const barW = w / numBars;

    const selLowBin = Math.floor(freqLow / nyquist * binCount);
    const selHighBin = Math.floor(freqHigh / nyquist * binCount);

    for (let i = 0; i < numBars; i++) {
        let freqStart = Math.pow(10, logMin + (logMax - logMin) * (i / numBars));
        let freqEnd = Math.pow(10, logMin + (logMax - logMin) * ((i + 1) / numBars));
        let binStart = Math.floor(freqStart / nyquist * binCount);
        let binEnd = Math.floor(freqEnd / nyquist * binCount);
        binStart = Math.max(0, Math.min(binStart, binCount - 1));
        binEnd = Math.max(binStart + 1, Math.min(binEnd, binCount));

        let sum = 0;
        for (let j = binStart; j < binEnd; j++) sum += frequencyData[j];
        let avg = sum / ((binEnd - binStart) * 255);
        let barH = avg * h;

        let inRange = binStart >= selLowBin && binEnd <= selHighBin;
        if (inRange) {
            ctx.fillStyle = beatIntensity > 0.3 ? '#fff' : '#e5e5e5';
        } else {
            ctx.fillStyle = '#444';
        }
        ctx.fillRect(i * barW, h - barH, barW - 1, barH);
    }
}

function renderDebug() {
    let dp = document.getElementById('debug-panel');
    if (!dp) return;

    let sRate = audioContext ? audioContext.sampleRate : '—';
    let bins = audioAnalyser ? audioAnalyser.frequencyBinCount : '—';
    let nyq = audioContext ? (audioContext.sampleRate / 2) : 0;
    let lowBin = nyq ? Math.floor(freqLow / nyq * bins) : '—';
    let highBin = nyq ? Math.floor(freqHigh / nyq * bins) : '—';

    let rawBand = 0;
    if (audioAnalyser && frequencyData) {
        // Reuse frequencyData already populated this frame
        if (!window._audioFFTFrame || window._audioFFTFrame !== frameCount) {
            audioAnalyser.getByteFrequencyData(frequencyData);
        }
        let lb = Math.max(0, Math.min(parseInt(lowBin), bins - 1));
        let hb = Math.max(lb + 1, Math.min(parseInt(highBin), bins));
        let sum = 0;
        for (let i = lb; i < hb; i++) sum += frequencyData[i];
        rawBand = sum / ((hb - lb) * 255);
    }

    let barW = (val) => `<span class="debug-bar" style="width:${Math.round(val * 200)}px"></span>`;

    dp.innerHTML = `
<span class="label">AUDIO STATE</span>
  loaded: <span class="${audioLoaded ? 'val' : 'off'}">${audioLoaded}</span>  playing: <span class="${audioPlaying ? 'val' : 'off'}">${audioPlaying}</span>  sync: <span class="${audioSync ? 'val' : 'off'}">${audioSync}</span>
<span class="label">AUDIO CONTEXT</span>
  sampleRate: <span class="val">${sRate}</span>  bins: <span class="val">${bins}</span>  state: <span class="val">${audioContext ? audioContext.state : '—'}</span>
<span class="label">FREQ RANGE</span>
  ${freqLow} Hz → ${freqHigh} Hz  (bins ${lowBin}–${highBin})
<span class="label">RAW BAND</span>   ${rawBand.toFixed(3)} ${barW(rawBand)}
<span class="label">SMOOTHED</span>   ${smoothBand.toFixed(3)} ${barW(smoothBand)}
<span class="label">THRESHOLD</span>  ${audioThreshold}/100  gate: ${(audioThreshold/100).toFixed(2)}
<span class="label">GATED BAND</span> ${Math.max(0, rawBand > audioThreshold/100 ? (rawBand - audioThreshold/100)/(1 - audioThreshold/100) : 0).toFixed(3)}
<span class="label">FULL SPLITS</span>
  bass:   ${smoothBass.toFixed(3)} ${barW(smoothBass)}
  mid:    ${smoothMid.toFixed(3)} ${barW(smoothMid)}
  treble: ${smoothTreble.toFixed(3)} ${barW(smoothTreble)}
<span class="label">BEAT</span>        ${beatIntensity.toFixed(3)} ${barW(beatIntensity)}  ${beatIntensity > 0.5 ? '<span class="val">■ HIT</span>' : ''}  decay:${beatDecayValue.toFixed(2)}
<span class="label">BANDS</span>
  kick:  ${bandDetectors.kick.intensity.toFixed(3)} ${barW(bandDetectors.kick.intensity)}  ${bandDetectors.kick.intensity > 0.5 ? '<span class="val">■</span>' : ''}
  snare: ${bandDetectors.snare.intensity.toFixed(3)} ${barW(bandDetectors.snare.intensity)}  ${bandDetectors.snare.intensity > 0.5 ? '<span class="val">■</span>' : ''}
  hat:   ${bandDetectors.hat.intensity.toFixed(3)} ${barW(bandDetectors.hat.intensity)}  ${bandDetectors.hat.intensity > 0.5 ? '<span class="val">■</span>' : ''}
<span class="label">AUTO-GAIN MAX</span>
  band:${autoGainMax.band.toFixed(3)}  bass:${autoGainMax.bass.toFixed(3)}  mid:${autoGainMax.mid.toFixed(3)}  tre:${autoGainMax.treble.toFixed(3)}
<span class="label">BPM</span>        ${bpmValue > 0 ? bpmValue.toFixed(1) : '—'}  locked: <span class="${bpmLocked ? 'val' : 'off'}">${bpmLocked}</span>
<span class="label">SYNC → ${({all:'MIX',qty:'QTY',size:'VAR',color:'HUE',flash:'FLASH',pulse:'PULSE',rate:'RATE'})[audioSyncTarget] || audioSyncTarget.toUpperCase()}</span>
  qty:${paramValues[0].toFixed(1)}  hue:${paramValues[1].toFixed(1)}  var:${paramValues[6].toFixed(1)}  rate:${paramValues[5].toFixed(1)}
  qtyRange:${syncMinQty}-${syncMaxQty}  varRange:${syncMinSize}-${syncMaxSize}  rateRange:${syncMinRate}-${syncMaxRate}
`;
}

// ── AUDIO UI LISTENERS ──────────────────────

function setupAudioUIListeners() {
    ui.audioUpload.addEventListener('change', handleAudioFile, false);

    ui.syncButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            audioSync = (e.target.dataset.value === 'on');
            if (audioSync) {
                audioBaseValues = {
                    0: paramValues[0], 1: paramValues[1],
                    5: paramValues[5], 6: paramValues[6]
                };
            }
            updateButtonStates();
        });
    });

    ui.syncTargetButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            audioSyncTarget = e.target.dataset.value;
            updateButtonStates();
        });
    });

    // Threshold slider
    let threshSlider = document.getElementById('slider-10');
    let threshInput = document.getElementById('val-10');
    threshSlider.addEventListener('input', (e) => {
        audioThreshold = parseInt(e.target.value) || audioThreshold;
        threshInput.value = audioThreshold;
    });
    threshInput.addEventListener('change', (e) => {
        audioThreshold = constrain(parseInt(e.target.value) || 0, 0, 100);
        threshSlider.value = audioThreshold;
        e.target.value = audioThreshold;
        e.target.blur();
    });
    threshInput.addEventListener('keydown', (e) => { e.stopPropagation(); });

    // Release speed slider
    let releaseSlider = document.getElementById('slider-11');
    let releaseInput = document.getElementById('val-11');
    releaseSlider.addEventListener('input', (e) => {
        releaseSpeed = parseInt(e.target.value) || releaseSpeed;
        releaseInput.value = releaseSpeed;
    });
    releaseInput.addEventListener('change', (e) => {
        releaseSpeed = constrain(parseInt(e.target.value) || 0, 0, 100);
        releaseSlider.value = releaseSpeed;
        e.target.value = releaseSpeed;
        e.target.blur();
    });
    releaseInput.addEventListener('keydown', (e) => { e.stopPropagation(); });

    // Auto-gain toggle
    ui.autogainButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            autoGainEnabled = (e.target.dataset.value === 'on');
            if (!autoGainEnabled) {
                autoGainMax = { band: AUTO_GAIN_FLOOR, bass: AUTO_GAIN_FLOOR, mid: AUTO_GAIN_FLOOR, treble: AUTO_GAIN_FLOOR };
            }
            updateButtonStates();
        });
    });

    // Frequency range presets
    const freqPresets = {
        kick:  { low: 40,   high: 200 },
        bass:  { low: 40,   high: 300 },
        vocal: { low: 300,  high: 5000 },
        hats:  { low: 6000, high: 20000 },
        full:  { low: 20,   high: 20000 }
    };
    const presetThresholds = {
        kick: 8, bass: 15, vocal: 25, hats: 15, full: 5
    };

    ui.freqPresetButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            let presetName = e.target.dataset.value;
            let preset = freqPresets[presetName];
            freqLow = preset.low;
            freqHigh = preset.high;
            ui.freqLowSlider.value = freqLow;
            ui.freqLowInput.value = freqLow;
            ui.freqHighSlider.value = freqHigh;
            ui.freqHighInput.value = freqHigh;
            audioThreshold = presetThresholds[presetName];
            threshSlider.value = audioThreshold;
            threshInput.value = audioThreshold;
            autoGainMax = { band: AUTO_GAIN_FLOOR, bass: AUTO_GAIN_FLOOR, mid: AUTO_GAIN_FLOOR, treble: AUTO_GAIN_FLOOR };
            smoothBand = 0;
            resetBandDetectors();
            updateButtonStates();
        });
    });

    // Freq low slider
    ui.freqLowSlider.addEventListener('input', (e) => {
        freqLow = parseInt(e.target.value);
        if (freqLow > freqHigh) { freqHigh = freqLow; ui.freqHighSlider.value = freqHigh; ui.freqHighInput.value = freqHigh; }
        ui.freqLowInput.value = freqLow;
        updateButtonStates();
    });
    ui.freqLowInput.addEventListener('change', (e) => {
        freqLow = constrain(parseInt(e.target.value) || 20, 20, 20000);
        if (freqLow > freqHigh) { freqHigh = freqLow; ui.freqHighSlider.value = freqHigh; ui.freqHighInput.value = freqHigh; }
        ui.freqLowSlider.value = freqLow;
        e.target.value = freqLow;
        e.target.blur();
        updateButtonStates();
    });
    ui.freqLowInput.addEventListener('keydown', (e) => { e.stopPropagation(); });

    // Freq high slider
    ui.freqHighSlider.addEventListener('input', (e) => {
        freqHigh = parseInt(e.target.value);
        if (freqHigh < freqLow) { freqLow = freqHigh; ui.freqLowSlider.value = freqLow; ui.freqLowInput.value = freqLow; }
        ui.freqHighInput.value = freqHigh;
        updateButtonStates();
    });
    ui.freqHighInput.addEventListener('change', (e) => {
        freqHigh = constrain(parseInt(e.target.value) || 20000, 20, 20000);
        if (freqHigh < freqLow) { freqLow = freqHigh; ui.freqLowSlider.value = freqLow; ui.freqLowInput.value = freqLow; }
        ui.freqHighSlider.value = freqHigh;
        e.target.value = freqHigh;
        e.target.blur();
        updateButtonStates();
    });
    ui.freqHighInput.addEventListener('keydown', (e) => { e.stopPropagation(); });

    // Sync range sliders
    let syncMinQtySlider = document.getElementById('sync-min-qty');
    let syncMaxQtySlider = document.getElementById('sync-max-qty');
    let syncMinSizeSlider = document.getElementById('sync-min-size');
    let syncMaxSizeSlider = document.getElementById('sync-max-size');

    function updateSyncReadouts() {
        let qr = document.getElementById('sync-qty-readout');
        let sr = document.getElementById('sync-size-readout');
        let rr = document.getElementById('sync-rate-readout');
        if (qr) qr.textContent = syncMinQty + ' – ' + syncMaxQty;
        if (sr) sr.textContent = syncMinSize + ' – ' + syncMaxSize;
        if (rr) rr.textContent = syncMinRate + ' – ' + syncMaxRate;
    }

    if (syncMinQtySlider) {
        syncMinQtySlider.addEventListener('input', (e) => {
            syncMinQty = parseInt(e.target.value);
            if (syncMinQty > syncMaxQty) { syncMaxQty = syncMinQty; syncMaxQtySlider.value = syncMaxQty; }
            updateSyncReadouts();
        });
    }
    if (syncMaxQtySlider) {
        syncMaxQtySlider.addEventListener('input', (e) => {
            syncMaxQty = parseInt(e.target.value);
            if (syncMaxQty < syncMinQty) { syncMinQty = syncMaxQty; syncMinQtySlider.value = syncMinQty; }
            updateSyncReadouts();
        });
    }
    if (syncMinSizeSlider) {
        syncMinSizeSlider.addEventListener('input', (e) => {
            syncMinSize = parseInt(e.target.value);
            if (syncMinSize > syncMaxSize) { syncMaxSize = syncMinSize; syncMaxSizeSlider.value = syncMaxSize; }
            updateSyncReadouts();
        });
    }
    if (syncMaxSizeSlider) {
        syncMaxSizeSlider.addEventListener('input', (e) => {
            syncMaxSize = parseInt(e.target.value);
            if (syncMaxSize < syncMinSize) { syncMinSize = syncMaxSize; syncMinSizeSlider.value = syncMinSize; }
            updateSyncReadouts();
        });
    }

    // Rate range sliders
    let syncMinRateSlider = document.getElementById('sync-min-rate');
    let syncMaxRateSlider = document.getElementById('sync-max-rate');
    if (syncMinRateSlider) {
        syncMinRateSlider.addEventListener('input', (e) => {
            syncMinRate = parseInt(e.target.value);
            if (syncMinRate > syncMaxRate) { syncMaxRate = syncMinRate; syncMaxRateSlider.value = syncMaxRate; }
            updateSyncReadouts();
        });
    }
    if (syncMaxRateSlider) {
        syncMaxRateSlider.addEventListener('input', (e) => {
            syncMaxRate = parseInt(e.target.value);
            if (syncMaxRate < syncMinRate) { syncMinRate = syncMaxRate; syncMinRateSlider.value = syncMinRate; }
            updateSyncReadouts();
        });
    }

    // BPM Lock toggle
    ui.bpmLockButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            bpmLocked = (e.target.dataset.value === 'on');
            updateButtonStates();
        });
    });

    // Beat decay slider
    let beatDecaySlider = document.getElementById('slider-beat-decay');
    let beatDecayInput = document.getElementById('val-beat-decay');
    if (beatDecaySlider) {
        beatDecaySlider.addEventListener('input', (e) => {
            beatDecayValue = parseInt(e.target.value) / 100;
            if (beatDecayInput) beatDecayInput.value = parseInt(e.target.value);
        });
    }
    if (beatDecayInput) {
        beatDecayInput.addEventListener('change', (e) => {
            let v = constrain(parseInt(e.target.value) || 82, 70, 95);
            beatDecayValue = v / 100;
            if (beatDecaySlider) beatDecaySlider.value = v;
            e.target.value = v;
            e.target.blur();
        });
        beatDecayInput.addEventListener('keydown', (e) => { e.stopPropagation(); });
    }
}

// ═══ MICROPHONE INPUT ═══
let micStream = null;
let micSource = null;
let micSilentOutput = null;
let micActive = false;
let micRequest = null;

function toggleMicrophone() {
    if (micActive || micRequest) {
        stopMicrophone();
    } else {
        startMicrophone();
    }
}

// Reconnect the file-based audio graph saved before switching to mic/video input.
// Used to recover when acquiring the new source fails partway through.
function _restoreSavedFileAudioGraph() {
    if (!window._savedFileAudioSource || !window._savedFileAudioAnalyser) return false;
    audioSource = window._savedFileAudioSource;
    audioAnalyser = window._savedFileAudioAnalyser;
    audioGainNode = window._savedFileAudioGainNode;
    try {
        audioSource.connect(audioAnalyser);
        audioAnalyser.connect(audioGainNode);
        audioGainNode.connect(audioContext.destination);
    } catch(e) {}
    frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
    floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
    prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
    audioLoaded = window._savedFileAudioLoaded;
    return true;
}

// Wait for an actual stream before disconnecting the current song or video.
// A late grant after selecting another source must release its tracks.
async function startMicrophone() {
    cancelOrbitSong();
    if (micActive) return true;
    if (micRequest) return null;
    initAudioContext();
    const request = micRequest = {};
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (micRequest !== request) {
            stream.getTracks().forEach(t => t.stop());
            return null;
        }
        const input = audioContext.createMediaStreamSource(stream);
        if (videoAudioActive) stopVideoAudio();
        // Save file-based audio graph so we can restore on mic stop
        window._savedFileAudioSource = audioSource || null;
        window._savedFileAudioAnalyser = audioAnalyser || null;
        window._savedFileAudioGainNode = audioGainNode || null;
        window._savedFileAudioLoaded = audioLoaded;
        // Disconnect file graph if active
        if (audioSource) { try { audioSource.disconnect(); } catch(e){} }
        if (audioAnalyser) { try { audioAnalyser.disconnect(); } catch(e){} }
        if (audioGainNode) { try { audioGainNode.disconnect(); } catch(e){} }

        micStream = stream;
        micSource = input;
        for (const track of stream.getAudioTracks()) {
            track.addEventListener('ended', () => { if (micStream === stream) stopMicrophone(); }, { once: true });
        }
        audioAnalyser = audioContext.createAnalyser();
        audioAnalyser.fftSize = 4096;
        audioAnalyser.smoothingTimeConstant = 0;
        audioGainNode = audioContext.createGain();
        micSource.connect(audioAnalyser);
        audioAnalyser.connect(audioGainNode);
        // Keep Chrome pulling samples before recording starts. The recorder
        // takes its audio upstream of this permanently silent speaker path.
        micSilentOutput = audioContext.createGain();
        micSilentOutput.gain.value = 0;
        audioGainNode.connect(micSilentOutput);
        micSilentOutput.connect(audioContext.destination);

        frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
        floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        resetBandDetectors();
        audioLoaded = true;
        micActive = true;

        const micBtn = document.getElementById('audio-src-mic');
        if (micBtn) micBtn.classList.add('active');
        ui.audioName.innerText = 'Microphone active';
        const audioContainer = document.getElementById('audio-input-container');
        if (audioContainer) audioContainer.title = 'Live microphone input';
        const meterEl = document.getElementById('audio-meter');
        if (meterEl) meterEl.style.display = '';
        updateButtonStates();
        return true;
    } catch (err) {
        if (micRequest !== request) return null;
        if (stream) stream.getTracks().forEach(t => t.stop());
        if (micStream && stream === micStream) {
            micSilentOutput?.disconnect();
            micSilentOutput = null;
            micStream = micSource = null;
            micActive = false;
            _restoreSavedFileAudioGraph();
        }
        console.warn('Microphone unavailable:', err.name);
        document.getElementById('audio-src-mic')?.classList.remove('active');
        updateButtonStates();
        return false;
    } finally {
        if (micRequest === request) micRequest = null;
    }
}

function stopMicrophone() {
    micRequest = null;
    if (!micActive && !micStream) return;
    if (micStream) {
        micStream.getTracks().forEach(t => t.stop());
        micStream = null;
    }
    micSilentOutput?.disconnect();
    micSilentOutput = null;
    if (micSource) { try { micSource.disconnect(); } catch(e){} micSource = null; }
    if (audioAnalyser) { try { audioAnalyser.disconnect(); } catch(e){} }
    if (audioGainNode) { try { audioGainNode.disconnect(); } catch(e){} }
    micActive = false;

    // Restore file-based audio graph if it existed
    if (window._savedFileAudioSource && window._savedFileAudioAnalyser) {
        audioSource = window._savedFileAudioSource;
        audioAnalyser = window._savedFileAudioAnalyser;
        audioGainNode = window._savedFileAudioGainNode;
        try {
            audioSource.connect(audioAnalyser);
            audioAnalyser.connect(audioGainNode);
            audioGainNode.connect(audioContext.destination);
        } catch(e) {}
        frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
        floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        audioLoaded = window._savedFileAudioLoaded;
    } else {
        audioLoaded = false;
    }

    const micBtn = document.getElementById('audio-src-mic');
    if (micBtn) micBtn.classList.remove('active');
    ui.audioName.innerText = window._audioFileName || 'mp3, wav, ogg';
    const meterEl = document.getElementById('audio-meter');
    if (meterEl) meterEl.style.display = audioLoaded ? '' : 'none';
    updateButtonStates();
}

// ═══ VIDEO AUDIO INPUT ═══
let videoAudioActive = false;
let _videoAudioSource = null; // MediaElementAudioSourceNode — can only be created once per element
// Each clip of a sequence keeps its own source node, since an element can have only one.
const _videoAudioSources = new WeakMap();
function _videoSourceFor(el) {
    let node = _videoAudioSources.get(el);
    if (!node) { node = audioContext.createMediaElementSource(el); _videoAudioSources.set(el, node); }
    return node;
}

// A cut moved playback to another clip: carry the video's sound across.
function moveVideoAudio(fromEl, toEl) {
    if (!videoAudioActive || !audioAnalyser || fromEl === toEl) return;
    try {
        const next = _videoSourceFor(toEl);
        if (_videoAudioSource) { try { _videoAudioSource.disconnect(); } catch (e) {} }
        fromEl.muted = true; fromEl.volume = 0;
        next.connect(audioAnalyser);
        toEl.volume = 1; toEl.muted = false;
        _videoAudioSource = next;
    } catch (e) {
        console.warn('[Audio] Could not move video sound to the next clip:', e);
    }
}

function toggleVideoAudio() {
    if (videoAudioActive) {
        stopVideoAudio();
    } else {
        startVideoAudio();
    }
}

async function startVideoAudio() {
    cancelOrbitSong();
    if (!videoEl || !videoEl.elt) {
        console.warn('[Audio] No video loaded — cannot use video audio');
        return;
    }
    initAudioContext();
    // Must await resume before creating MediaElementSource
    if (audioContext.state === 'suspended') {
        await audioContext.resume();
    }

    // Stop mic if active
    if (micActive || micRequest) stopMicrophone();

    // Save file-based audio graph so we can restore later
    window._savedFileAudioSource = audioSource || null;
    window._savedFileAudioAnalyser = audioAnalyser || null;
    window._savedFileAudioGainNode = audioGainNode || null;
    window._savedFileAudioLoaded = audioLoaded;
    // Disconnect file graph if active
    if (audioSource) { try { audioSource.disconnect(); } catch(e){} }
    if (audioAnalyser) { try { audioAnalyser.disconnect(); } catch(e){} }
    if (audioGainNode) { try { audioGainNode.disconnect(); } catch(e){} }

    // createMediaElementSource can only be called once per element
    if (!_videoAudioSource || _videoAudioSources.get(videoEl.elt) !== _videoAudioSource) {
        try {
            _videoAudioSource = _videoSourceFor(videoEl.elt);
        } catch(e) {
            console.warn('[Audio] Could not create source from video element:', e);
            // We already disconnected the file graph above — restore it before bailing out
            videoAudioActive = false;
            _restoreSavedFileAudioGraph();
            const vidBtn = document.getElementById('audio-src-video');
            if (vidBtn) vidBtn.classList.remove('active');
            updateButtonStates();
            return;
        }
    }

    audioAnalyser = audioContext.createAnalyser();
    audioAnalyser.fftSize = 4096;
    audioAnalyser.smoothingTimeConstant = 0;
    audioGainNode = audioContext.createGain();

    _videoAudioSource.connect(audioAnalyser);
    audioAnalyser.connect(audioGainNode);
    audioGainNode.connect(audioContext.destination);

    // Unmute the video element — audio now routes through WebAudio
    videoEl.volume(1);
    videoEl.elt.muted = false;

    frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
    floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
    prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
    resetBandDetectors();
    autoGainMax = { band: AUTO_GAIN_FLOOR, bass: AUTO_GAIN_FLOOR, mid: AUTO_GAIN_FLOOR, treble: AUTO_GAIN_FLOOR };
    audioLoaded = true;
    videoAudioActive = true;

    const vidBtn = document.getElementById('audio-src-video');
    if (vidBtn) vidBtn.classList.add('active');
    ui.audioName.innerText = 'Video audio';
    const audioContainer = document.getElementById('audio-input-container');
    if (audioContainer) audioContainer.title = 'Using video\'s audio track';
    const meterEl = document.getElementById('audio-meter');
    if (meterEl) meterEl.style.display = '';
    updateButtonStates();
}

function stopVideoAudio() {
    if (_videoAudioSource) {
        try { _videoAudioSource.disconnect(); } catch(e) {}
        // Do NOT null _videoAudioSource — createMediaElementSource can only be called once per element
    }
    if (audioAnalyser) { try { audioAnalyser.disconnect(); } catch(e){} }
    if (audioGainNode) { try { audioGainNode.disconnect(); } catch(e){} }
    videoAudioActive = false;

    // Mute video element again (no longer routing through WebAudio)
    if (videoEl && videoEl.elt) { videoEl.volume(0); videoEl.elt.muted = true; }

    // Restore file-based audio graph if it existed
    if (window._savedFileAudioSource && window._savedFileAudioAnalyser) {
        audioSource = window._savedFileAudioSource;
        audioAnalyser = window._savedFileAudioAnalyser;
        audioGainNode = window._savedFileAudioGainNode;
        try {
            audioSource.connect(audioAnalyser);
            audioAnalyser.connect(audioGainNode);
            audioGainNode.connect(audioContext.destination);
        } catch(e) {}
        frequencyData = new Uint8Array(audioAnalyser.frequencyBinCount);
        floatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        prevFloatFreqData = new Float32Array(audioAnalyser.frequencyBinCount);
        audioLoaded = window._savedFileAudioLoaded;
    } else {
        audioAnalyser = null;
        audioGainNode = null;
        audioLoaded = false;
    }

    const vidBtn = document.getElementById('audio-src-video');
    if (vidBtn) vidBtn.classList.remove('active');
    ui.audioName.innerText = window._audioFileName || 'mp3, wav, ogg';
    const meterEl = document.getElementById('audio-meter');
    if (meterEl) meterEl.style.display = audioLoaded ? '' : 'none';
    updateButtonStates();
}
