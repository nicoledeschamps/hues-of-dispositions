// ============================================================================
// blob-fx.js — Visual Effects Module for BlobFX
// ============================================================================
// Contains all 30 visual effect functions, the batched pixel pipeline
// (applyActiveEffects), the EFFECT_TYPES classification, and FX-related
// UI listener wiring (setupFxUIListeners).
//
// Loaded as a plain <script> after blob-core.js. All p5.js globals (pixels,
// loadPixels, updatePixels, width, height, pixelDensity, etc.) and app globals
// (activeEffects, videoX/Y/W/H, ui, FX_CAT_COLORS, FX_CATEGORIES, etc.) are
// available in the shared window scope.
// ============================================================================

// ---------------------------------------------------------------------------
// Shared scratch buffers — reused across all pixel effects to avoid per-frame allocation
// ---------------------------------------------------------------------------
let _scratchUint8 = null;
let _scratchUint8_2 = null; // second buffer for effects that need two copies

function getScratchBuffer(len) {
    if (!_scratchUint8 || _scratchUint8.length < len) {
        _scratchUint8 = new Uint8Array(len);
    }
    return _scratchUint8;
}

function getScratchBuffer2(len) {
    if (!_scratchUint8_2 || _scratchUint8_2.length < len) {
        _scratchUint8_2 = new Uint8Array(len);
    }
    return _scratchUint8_2;
}

// Float32 scratch buffers for bloom/emboss (avoids per-frame allocation)
let _scratchFloat32 = null;
let _scratchFloat32_2 = null;
function getScratchFloat(len) {
    if (!_scratchFloat32 || _scratchFloat32.length < len) {
        _scratchFloat32 = new Float32Array(len);
    } else {
        _scratchFloat32.fill(0);
    }
    return _scratchFloat32;
}
function getScratchFloat2(len) {
    if (!_scratchFloat32_2 || _scratchFloat32_2.length < len) {
        _scratchFloat32_2 = new Float32Array(len);
    } else {
        _scratchFloat32_2.fill(0);
    }
    return _scratchFloat32_2;
}
let _scratchFloat32_3 = null;
function getScratchFloat3(len) {
    if (!_scratchFloat32_3 || _scratchFloat32_3.length < len) {
        _scratchFloat32_3 = new Float32Array(len);
    } else {
        _scratchFloat32_3.fill(0);
    }
    return _scratchFloat32_3;
}

// ---------------------------------------------------------------------------
// EFFECT_TYPES — unified classification of all 23 effects by render method
// ---------------------------------------------------------------------------
const EFFECT_TYPES = {
    pixel: ['sepia','tint','palette','gradmap','duotone','bricon',
        'threshold','exposure','colortemp','rgbgain','levels','colorbal','colmatrix',
        'emboss','chroma','rgbshift','curve','wave','jitter','mblur',
        'blursharp','modulate','ripple','swirl','reedglass','polar2rect','rect2polar','radblur','zoomblur','circblur','elgrid',
        'bloom','dither','atkinson','pxsort','pixel','smartpixel',
        'y2kblue',
        'glitch','noise','grain','crt',
        'ntsc','paperscan','xerox','grunge','datamosh','pxsortgpu',
        'automata','pixelflow'],
    hybrid: ['halftone','dots','led','printstamp'],
    draw: ['grid','scanlines','vignette','stripe','sift','slidestretch','cornerpin','thermal','ascii']
};

// ---------------------------------------------------------------------------
// applyActiveEffects() — batched pixel pipeline using EFFECT_TYPES
// ---------------------------------------------------------------------------
let _cpuOnlyEffects = null; // Set during applyActiveEffects() to skip GPU-handled effects
function _fxActive(name) {
    if (_cpuOnlyEffects && !_cpuOnlyEffects.has(name)) return false;
    return activeEffects.has(name) && !hiddenEffects.has(name);
}

function applyActiveEffects() {
    if (globalThis.HODLooks?.active) { HODLooks.draw(); return; }
    if (typeof HODPatch !== 'undefined' && HODPatch.isActive()) { HODPatch.render(); return; }
    if (!masterFxEnabled || activeEffects.size === 0) return;
    // Adaptive quality: skip all CPU effects on mobile when performance is low
    if (typeof _adaptiveQuality !== 'undefined' && _adaptiveQuality >= 1 && typeof _isMobileDevice !== 'undefined' && _isMobileDevice) {
        // Only run GPU shader effects, skip CPU pixel pipeline entirely
        return;
    }

    // Build CPU-only set — never mutate shared activeEffects during processing
    if (typeof shaderFX !== 'undefined' && shaderFX.ready && shaderFX.enabled &&
        typeof SHADER_EFFECT_REGISTRY !== 'undefined') {
        _cpuOnlyEffects = new Set();
        for (const name of activeEffects) {
            if (!SHADER_EFFECT_REGISTRY[name] || (typeof gpuSkips === 'function' && gpuSkips(name))) _cpuOnlyEffects.add(name);
        }
        if (_cpuOnlyEffects.size === 0) { _cpuOnlyEffects = null; return; }
    }

    try {
        withVisibleFxBounds(drawCpuLayer);
    } finally {
        _cpuOnlyEffects = null;
    }
}

// A zoomed video extends past the frame. CPU filters use these bounds as
// typed-array indexes, so give them only the part backed by real pixels.
// Restore the original projection for shaders, tracking and recording.
function withVisibleFxBounds(drawLayer) {
    if (videoX >= 0 && videoY >= 0 && videoX + videoW <= width && videoY + videoH <= height) {
        drawLayer();
        return;
    }
    const x = videoX, y = videoY, w = videoW, h = videoH;
    try {
        videoX = Math.max(0, x);
        videoY = Math.max(0, y);
        videoW = Math.min(width, x + w) - videoX;
        videoH = Math.min(height, y + h) - videoY;
        if (videoW >= 1 && videoH >= 1) drawLayer();
    } finally {
        videoX = x; videoY = y; videoW = w; videoH = h;
    }
}

function drawCpuLayer() {
    let hasPixel = EFFECT_TYPES.pixel.some(e => _fxActive(e));
    let hasHybrid = EFFECT_TYPES.hybrid.some(e => _fxActive(e));

    // Single loadPixels() for all pixel-manipulating effects
    if (hasPixel || hasHybrid) loadPixels();

    // Color tier
    if (_fxActive('sepia')) applySepia();
    if (_fxActive('tint')) applyTint();
    if (_fxActive('palette')) applyPalette();
    if (_fxActive('gradmap')) applyGradientMap();
    if (_fxActive('duotone')) applyDuotone();
    if (_fxActive('thermal')) applyThermal();
    if (_fxActive('bricon')) applyBriCon();
    if (_fxActive('threshold')) applyThreshold();
    if (_fxActive('exposure')) applyExposure();
    if (_fxActive('colortemp')) applyColorTemp();
    if (_fxActive('rgbgain')) applyRGBGain();
    if (_fxActive('levels')) applyLevels();
    if (_fxActive('colorbal')) applyColorBalance();
    if (_fxActive('colmatrix')) applyColorMatrix();
    // Distortion tier
    if (_fxActive('emboss')) applyEmboss();
    if (_fxActive('chroma')) applyChromatic();
    if (_fxActive('rgbshift')) applyRGBShift();
    if (_fxActive('curve')) applyCurve();
    if (_fxActive('wave')) applyWave();
    if (_fxActive('jitter')) applyJitter();
    if (_fxActive('mblur')) applyMblur();
    if (_fxActive('blursharp')) applyBlurSharp();
    if (_fxActive('modulate')) applyModulate();
    if (_fxActive('ripple')) applyRipple();
    if (_fxActive('swirl')) applySwirl();
    if (_fxActive('reedglass')) applyReedGlass();
    if (_fxActive('polar2rect')) applyPolar2Rect();
    if (_fxActive('rect2polar')) applyRect2Polar();
    if (_fxActive('radblur')) applyRadialBlur();
    if (_fxActive('zoomblur')) applyZoomBlur();
    if (_fxActive('circblur')) applyCircBlur();
    if (_fxActive('elgrid')) applyElasticGrid();
    // Pattern tier
    if (_fxActive('bloom')) applyBloom();
    if (_fxActive('dither')) applyDithering();
    if (_fxActive('atkinson')) applyAtkinson();
    if (_fxActive('pxsort')) applyPixelSort();
    if (_fxActive('pixel')) applyPixelate();
    if (_fxActive('smartpixel')) applySmartPixel();
    if (_fxActive('y2kblue')) applyY2KBlue();
    // Overlay tier (pixel)
    if (_fxActive('glitch')) applyGlitch();
    if (_fxActive('noise')) applyNoise();
    if (_fxActive('grain')) applyGrain();
    if (_fxActive('crt')) applyCRT();
    if (_fxActive('ntsc')) applyNTSC();
    if (_fxActive('paperscan')) applyPaperScan();
    if (_fxActive('xerox')) applyXerox();
    if (_fxActive('grunge')) applyGrunge();
    if (_fxActive('automata')) applyCellularAutomata();
    if (_fxActive('pixelflow')) applyPixelFlow();

    // Commit pixel changes before hybrid/draw effects
    if (hasPixel || hasHybrid) updatePixels();

    // Hybrid effects (read pixels then draw shapes)
    if (_fxActive('halftone')) applyHalftone();
    if (_fxActive('ascii')) applyASCII();
    if (_fxActive('dots')) applyDots();
    if (_fxActive('led')) applyLED();
    if (_fxActive('printstamp')) applyPrintStamp();

    // Draw-only effects (no pixel access needed)
    if (_fxActive('grid')) applyGrid();
    if (_fxActive('scanlines')) applyScanlines();
    if (_fxActive('vignette')) applyVignette();
    if (_fxActive('stripe')) applyStripe();
    if (_fxActive('sift')) applySift();
    if (_fxActive('slidestretch')) applySlideStretch();
    if (_fxActive('cornerpin')) applyCornerPin();
    if (_fxActive('particlesphere')) applyParticleSphere();
}

// Timeline and Patch can interleave CPU and shader effects. Hybrid effects
// read pixels then draw on the canvas. A later updatePixels would erase them.
function applySingleEffect(name) {
    const fn = EFFECT_FN_MAP[name];
    if (typeof fn !== 'function') return;
    const pixel = EFFECT_TYPES.pixel.includes(name);
    if (pixel || EFFECT_TYPES.hybrid.includes(name)) loadPixels();
    withVisibleFxBounds(fn);
    if (pixel) updatePixels();
}

// ---------------------------------------------------------------------------
// Effect functions (30 total)
// ---------------------------------------------------------------------------

// The palette Dither uses: the chosen one, evenly thinned to the Colors setting (a palette never gains colours).
function ditherPaletteColors() {
    const pal = PALETTES[ditherPalette] || PALETTES.bw;
    const count = Math.max(2, Math.min(pal.length, Math.round(ditherColorCount)));
    if (count >= pal.length) return pal;
    const out = [];
    for (let i = 0; i < count; i++) out.push(pal[Math.floor(i * pal.length / count)]);
    return out;
}

// Redmean perceptual colour distance (much better than raw Euclidean): index of the nearest palette colour.
function ditherNearest(pal, r, g, b) {
    let minD = Infinity, best = 0;
    for (let i = 0; i < pal.length; i++) {
        const c = pal[i], dr = r - c[0], dg = g - c[1], db = b - c[2], rMean = (r + c[0]) / 2;
        const dist = (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
        if (dist < minD) { minD = dist; best = i; }
    }
    return best;
}

// Nearest palette colour for every colour, worked out once per palette (64 steps a channel), so FLOYD
// looks a colour up instead of measuring it against the palette for every pixel.
let _ditherLut = { key: '', lut: null };
function ditherLut(pal) {
    const key = JSON.stringify(pal);
    if (_ditherLut.key === key) return _ditherLut.lut;
    const lut = new Uint8Array(64 * 64 * 64);
    for (let r = 0; r < 64; r++) for (let g = 0; g < 64; g++) for (let b = 0; b < 64; b++)
        lut[(r << 12) | (g << 6) | b] = ditherNearest(pal, r * 4 + 2, g * 4 + 2, b * 4 + 2);
    _ditherLut = { key, lut };
    return lut;
}

const DITHER_BAYER = {
    2: [0,2,3,1],
    4: [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5],
    8: [0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,
        3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21],
};

// Dither. The ordered styles normally run on the GPU (hod-shader-fx.js FRAG_DITHER); this is their stand-in
// without WebGL 2, and FLOYD's only version. Both work block by block: Pixelation makes real blocks.
function applyDithering() {
    const d = pixelDensity(), totalW = width * d;
    const sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    const sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    const regionW = ex - sx, regionH = ey - sy;
    if (regionW <= 0 || regionH <= 0) return;
    const strength = ditherStrength / 100, keep = 1 - strength;
    const px = Math.max(1, Math.round(ditherPixelation));   // canvas pixels, as it always was: 1 = every pixel on any screen
    const gw = Math.ceil(regionW / px), gh = Math.ceil(regionH / px), half = Math.floor(px / 2);
    const pal = ditherPaletteColors();
    const pix = pixels;   // p5's global pixels is slow to reach: read it once
    const pr = new Uint8Array(pal.length), pg = new Uint8Array(pal.length), pb = new Uint8Array(pal.length);
    pal.forEach((c, k) => { pr[k] = c[0]; pg[k] = c[1]; pb[k] = c[2]; });
    const pick = new Uint8Array(gw * gh);   // palette colour chosen for each block

    if (ditherAlgorithm === 'floyd') {
        // Floyd-Steinberg: right 7/16, below-left 3/16, below 5/16, below-right 1/16. Two rows of error.
        const lut = ditherLut(pal);
        const col = new Int32Array(gw);   // where each block's colour is read, worked out once per frame
        for (let gx = 0; gx < gw; gx++) col[gx] = (sx + Math.min(gx * px + half, regionW - 1)) * 4;
        let cur = new Float32Array((gw + 2) * 3), next = new Float32Array((gw + 2) * 3);
        const q = (v) => (v <= 0 ? 0 : v >= 255 ? 63 : (v >> 2));   // a channel as one of 64 steps
        for (let gy = 0; gy < gh; gy++) {
            const rowAt = (sy + Math.min(gy * px + half, regionH - 1)) * totalW * 4, out = gy * gw;
            let carryR = 0, carryG = 0, carryB = 0;            // the 7/16 going right, kept in hand
            next[0] = next[1] = next[2] = next[3] = next[4] = next[5] = 0;   // the rest of the row is set before it is added to
            for (let gx = 0, e = 3; gx < gw; gx++, e += 3) {
                const i = rowAt + col[gx];
                const r = pix[i] + cur[e] + carryR, g = pix[i + 1] + cur[e + 1] + carryG, b = pix[i + 2] + cur[e + 2] + carryB;
                const k = lut[(q(r) << 12) | (q(g) << 6) | q(b)];
                pick[out + gx] = k;
                const er = r - pr[k], eg = g - pg[k], eb = b - pb[k];
                carryR = er * 0.4375; carryG = eg * 0.4375; carryB = eb * 0.4375;
                next[e - 3] += er * 0.1875; next[e - 2] += eg * 0.1875; next[e - 1] += eb * 0.1875;
                next[e] += er * 0.3125; next[e + 1] += eg * 0.3125; next[e + 2] += eb * 0.3125;
                next[e + 3] = er * 0.0625; next[e + 4] = eg * 0.0625; next[e + 5] = eb * 0.0625;
            }
            const t = cur; cur = next; next = t;
        }
    } else {
        const n = ditherAlgorithm === 'bayer2' ? 2 : ditherAlgorithm === 'bayer8' ? 8 : 4; // 'ordered' = 4x4
        const m = DITHER_BAYER[n], mMax = n * n;
        for (let gy = 0; gy < gh; gy++) {
            const y = sy + Math.min(gy * px + half, regionH - 1);
            for (let gx = 0; gx < gw; gx++) {
                const i = (sx + Math.min(gx * px + half, regionW - 1) + y * totalW) * 4;
                const off = (m[(gy % n) * n + (gx % n)] / mMax * 255 - 128) * 0.5;
                pick[gx + gy * gw] = ditherNearest(pal, pix[i] + off, pix[i + 1] + off, pix[i + 2] + off);
            }
        }
    }

    for (let ry = 0; ry < regionH; ry++) {
        const row = Math.floor(ry / px) * gw;
        let i = (sx + (sy + ry) * totalW) * 4;
        for (let rx = 0; rx < regionW; rx++, i += 4) {
            const k = pick[row + ((rx / px) | 0)];
            if (strength >= 1) { pix[i] = pr[k]; pix[i + 1] = pg[k]; pix[i + 2] = pb[k]; }
            else {
                pix[i] = pix[i] * keep + pr[k] * strength;   // Uint8ClampedArray rounds to nearest and clamps
                pix[i + 1] = pix[i + 1] * keep + pg[k] * strength;
                pix[i + 2] = pix[i + 2] * keep + pb[k] * strength;
            }
        }
    }
}

function applyHalftone() {
    let dotSpacing = halfSpacing;
    let isColor = (halfColorMode === 'color');
    let d = pixelDensity();
    let inv = halfInverted;
    let contrast = halfContrast / 50; // 0-2 range
    let spread = halfSpread;
    let angleRad = halfAngle * Math.PI / 180;

    // Parse ink/paper colors
    function hexToRGB(hex) {
        let r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
        return [r,g,b];
    }
    let inkRGB = hexToRGB(inv ? halfPaperColor : halfInkColor);
    let paperRGB = hexToRGB(inv ? halfInkColor : halfPaperColor);

    let dots = [];
    // Sample with optional rotation
    let cx = videoX + videoW/2, cy = videoY + videoH/2;
    let cosA = Math.cos(angleRad), sinA = Math.sin(angleRad);
    let extW = Math.max(videoW, videoH) * 1.5;
    for (let gy = -extW/2; gy < extW/2; gy += dotSpacing) {
        for (let gx = -extW/2; gx < extW/2; gx += dotSpacing) {
            let rx = gx * cosA - gy * sinA + cx + (spread > 0 ? (Math.random()-0.5)*spread : 0);
            let ry = gx * sinA + gy * cosA + cy + (spread > 0 ? (Math.random()-0.5)*spread : 0);
            if (rx < videoX || rx >= videoX+videoW || ry < videoY || ry >= videoY+videoH) continue;
            let px = Math.floor(rx * d), py = Math.floor(ry * d);
            let idx = (px + py * width * d) * 4;
            if (idx < 0 || idx >= pixels.length - 3) continue;
            let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
            let bri = 0.299*r + 0.587*g + 0.114*b;
            dots.push({ x:rx, y:ry, r, g, b, bri });
        }
    }
    push();
    noStroke();
    // Fill paper color
    fill(paperRGB[0], paperRGB[1], paperRGB[2]);
    rectMode(CORNER);
    rect(videoX, videoY, videoW, videoH);
    let maxR = dotSpacing * 0.48;
    for (let dot of dots) {
        // Apply contrast to brightness mapping
        let bri01 = dot.bri / 255;
        bri01 = 0.5 + (bri01 - 0.5) * contrast;
        bri01 = Math.max(0, Math.min(1, bri01));
        let sz = (1 - bri01) * maxR;
        if (sz < 0.3) continue;
        if (isColor) {
            fill(dot.r, dot.g, dot.b);
        } else {
            fill(inkRGB[0], inkRGB[1], inkRGB[2]);
        }
        // Draw shape
        switch (halfShape) {
            case 'square':
                rectMode(CENTER);
                rect(dot.x, dot.y, sz*2, sz*2);
                break;
            case 'diamond':
                push(); translate(dot.x, dot.y); rotate(Math.PI/4);
                rectMode(CENTER); rect(0, 0, sz*1.6, sz*1.6);
                pop(); break;
            case 'triangle':
                triangle(dot.x, dot.y-sz, dot.x-sz*0.87, dot.y+sz*0.5, dot.x+sz*0.87, dot.y+sz*0.5);
                break;
            case 'line':
                stroke(isColor ? color(dot.r,dot.g,dot.b) : color(inkRGB[0],inkRGB[1],inkRGB[2]));
                strokeWeight(sz * 0.6);
                line(dot.x - sz, dot.y, dot.x + sz, dot.y);
                noStroke();
                break;
            default: // circle
                ellipse(dot.x, dot.y, sz*2, sz*2);
        }
    }
    pop();
}

// Pixel sort: runs of pixels whose brightness is between Low and High (more than 3 long) are sorted dark to light,
// along every other row (or column). Each pixel is one number: brightness * 2^21 + its place in the run, so a plain
// numeric sort gives exactly the old order (ties keep their order) without making an object per pixel.
const PXSORT_PLACE = 2097152;   // 2^21, more than any run
let _pxsortBuf = { keys: new Float64Array(0), cols: new Uint32Array(0) };
function applyPixelSort() {
    const pix = pixels, d = pixelDensity(), totalW = width * d;
    const sX = Math.floor(videoX * d), eX = Math.floor((videoX + videoW) * d);
    const sY = Math.floor(videoY * d), eY = Math.floor((videoY + videoH) * d);
    let lo = pxsortLo, hi = pxsortHi;
    if (lo >= hi) { const t = lo; lo = hi; hi = t; }
    const vertical = pxsortDir === 'vertical';
    const lines = vertical ? eX - sX : eY - sY, len = vertical ? eY - sY : eX - sX;
    if (lines <= 0 || len <= 0) return;
    const stride = vertical ? totalW * 4 : 4;
    if (_pxsortBuf.keys.length < len) _pxsortBuf = { keys: new Float64Array(len), cols: new Uint32Array(len) };
    const keys = _pxsortBuf.keys, cols = _pxsortBuf.cols;

    const sortRun = (base, start, n) => {
        for (let j = 0, i = base + start * stride; j < n; j++, i += stride) {
            const r = pix[i], g = pix[i + 1], b = pix[i + 2];
            keys[j] = (299 * r + 587 * g + 114 * b) * PXSORT_PLACE + j;
            cols[j] = r | (g << 8) | (b << 16);
        }
        const sorted = keys.subarray(0, n).sort();
        for (let j = 0, i = base + start * stride; j < n; j++, i += stride) {
            const c = cols[sorted[j] % PXSORT_PLACE];
            pix[i] = c & 255; pix[i + 1] = (c >> 8) & 255; pix[i + 2] = (c >> 16) & 255;
        }
    };

    for (let l = 0; l < lines; l += 2) {
        const base = vertical ? (sX + l + sY * totalW) * 4 : (sX + (sY + l) * totalW) * 4;
        let start = -1;
        for (let k = 0, i = base; k <= len; k++, i += stride) {
            let inside = false;
            if (k < len) { const bri = 0.299 * pix[i] + 0.587 * pix[i + 1] + 0.114 * pix[i + 2]; inside = bri > lo && bri < hi; }
            if (inside) { if (start < 0) start = k; }
            else if (start >= 0) { if (k - start > 3) sortRun(base, start, k - start); start = -1; }
        }
    }
}

// ASCII. The graphics-card version (hod-shader-fx.js) is the one normally used; this one runs when the
// card can't. Both share asciiRamp(): each character set sorted from least to most ink, measured by drawing
// the characters, so dark areas always get sparse characters and bright areas dense ones whatever the set.
const ASCII_FONT = '"Commit Mono", "SF Mono", Menlo, Consolas, monospace';
const ASCII_EDGE_CHARS = '-/|\\'; // outline characters by edge direction: flat, rising, upright, falling
const ASCII_GLYPH_PX = 46; // characters are measured and drawn at the same size, so the sort order matches what is shown
const _asciiRampCache = new Map();
function asciiRamp(charset) {
    const key = charset + '|' + (document.fonts && document.fonts.check('16px "Commit Mono"') ? 'cm' : 'fb');
    if (_asciiRampCache.has(key)) return _asciiRampCache.get(key);
    const chars = [...new Set(Array.from(charset))];
    const c = document.createElement('canvas'); c.width = 32; c.height = 48;
    const g = c.getContext('2d', { willReadFrequently: true });
    const inkOf = (ch) => {
        g.clearRect(0, 0, 32, 48); g.fillStyle = '#fff'; g.font = 'bold ' + ASCII_GLYPH_PX + 'px ' + ASCII_FONT;
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 16, 26);
        const d = g.getImageData(0, 0, 32, 48).data; let sum = 0;
        for (let i = 3; i < d.length; i += 4) sum += d[i];
        return sum;
    };
    const ramp = chars.map(ch => ({ ch, ink: ch.trim() === '' || ch === '⠀' ? 0 : inkOf(ch) }))
        .sort((a, b) => a.ink - b.ink).map(x => x.ch);
    if (ramp[0] !== ' ' && ramp[0] !== '⠀') ramp.unshift(' '); // darkest areas stay empty
    const result = ramp.join('');
    _asciiRampCache.set(key, result);
    return result;
}
// Edges setting (1..100) -> how strong a Sobel edge between cells must be to become an outline character.
// A clean black/white edge measures 4; at the default 40 the limit is about 1 (a clear edge of ~25%).
function asciiEdgeLimit(edges) { return 0.15 + (1 - edges / 100) * 1.5; }
// Gradient direction (degrees 0..180, y pointing down) -> outline character slot in ASCII_EDGE_CHARS.
// The outline runs across the gradient: a left-right change is an upright edge '|', an up-down change
// a flat edge '-', a change towards bottom-right (45) a rising edge '/', towards bottom-left (135) '\'.
function asciiEdgeSlot(a) { return a < 22.5 || a >= 157.5 ? 2 : a < 67.5 ? 1 : a < 112.5 ? 0 : 3; }
// Tone of one cell after the Contrast setting, 0..1.
function asciiTone(bri255) {
    const t = ((bri255 / 255) - 0.5) * (asciiContrast / 100) + 0.5;
    return Math.max(0, Math.min(1, asciiInvert ? 1 - t : t));
}

let _asciiCache = null;

function applyASCII() {
    const chars = asciiRamp(ASCII_CHARSETS[asciiCharSet] || ASCII_CHARSETS.classic);

    // Read the current composition, including upstream effects in Patch,
    // the camera mirror and crop. An unchanged raw clip can have a new look.
    let cellW = asciiCellSize, cellH = Math.round(asciiCellSize * 1.5);
    let cols = Math.min(Math.floor(videoW / cellW), 240);
    let rows = Math.min(Math.floor(videoH / cellH), 160);
    if (cols < 2 || rows < 2) return;

    if (!_asciiCache) _asciiCache = document.createElement('canvas');
    if (!_asciiCache._grid) _asciiCache._grid = document.createElement('canvas');
    let grid = _asciiCache._grid;
    if (grid.width !== cols || grid.height !== rows) { grid.width = cols; grid.height = rows; }
    let gctx = grid.getContext('2d', { willReadFrequently: true });
    const density = pixelDensity();
    gctx.clearRect(0, 0, cols, rows);
    gctx.drawImage(p5Canvas, videoX * density, videoY * density, videoW * density, videoH * density, 0, 0, cols, rows);
    let sData = gctx.getImageData(0, 0, cols, rows).data;

    const stepX = videoW / cols, stepY = videoH / rows;
    if (_asciiCache.width !== Math.round(videoW)) _asciiCache.width = Math.round(videoW);
    if (_asciiCache.height !== Math.round(videoH)) _asciiCache.height = Math.round(videoH);
    let actx = _asciiCache.getContext('2d');
    actx.fillStyle = '#000';
    actx.fillRect(0, 0, _asciiCache.width, _asciiCache.height);
    actx.font = 'bold ' + Math.min(stepX / 0.6, stepY) + 'px ' + ASCII_FONT;
    actx.textAlign = 'center';
    actx.textBaseline = 'middle';

    const lum = new Float32Array(cols * rows);
    for (let i = 0; i < cols * rows; i++) lum[i] = 0.299 * sData[i * 4] + 0.587 * sData[i * 4 + 1] + 0.114 * sData[i * 4 + 2];
    const edgeLimit = asciiEdges > 0 ? asciiEdgeLimit(asciiEdges) : Infinity;
    const L = (c, r) => lum[Math.max(0, Math.min(rows - 1, r)) * cols + Math.max(0, Math.min(cols - 1, c))] / 255;

    let lastFill = '';
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            let si = (r * cols + c) * 4;
            let pr = sData[si], pg = sData[si + 1], pb = sData[si + 2];
            let tone = asciiTone(asciiColorMode === 'color' ? Math.max(pr, pg, pb) : lum[r * cols + c]);
            let ch = chars[Math.min(chars.length - 1, Math.floor(tone * chars.length))];
            if (edgeLimit !== Infinity) {
                const gx = (L(c+1,r-1) + 2*L(c+1,r) + L(c+1,r+1)) - (L(c-1,r-1) + 2*L(c-1,r) + L(c-1,r+1));
                const gy = (L(c-1,r+1) + 2*L(c,r+1) + L(c+1,r+1)) - (L(c-1,r-1) + 2*L(c,r-1) + L(c+1,r-1));
                if (Math.hypot(gx, gy) > edgeLimit) {
                    const a = (Math.atan2(gy, gx) * 180 / Math.PI + 180) % 180; // gradient direction
                    ch = ASCII_EDGE_CHARS[asciiEdgeSlot(a)];
                    tone = Math.max(tone, 0.75);
                }
            }
            if (ch === ' ' || ch === '⠀') continue;
            let v = Math.round(tone * 255), fill;
            if (asciiColorMode === 'color') fill = 'rgb(' + pr + ',' + pg + ',' + pb + ')';
            else if (asciiColorMode === 'green') fill = 'rgb(0,' + v + ',0)';
            else if (asciiColorMode === 'amber') fill = 'rgb(' + v + ',' + Math.round(v * 0.75) + ',0)';
            else if (asciiColorMode === 'cyan') fill = 'rgb(0,' + v + ',' + v + ')';
            else fill = 'rgb(' + v + ',' + v + ',' + v + ')';
            if (fill !== lastFill) { actx.fillStyle = fill; lastFill = fill; }
            actx.fillText(ch, (c + 0.5) * stepX, (r + 0.5) * stepY);
        }
    }

    let ctx = drawingContext;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(videoX, videoY, videoW, videoH);
    ctx.drawImage(_asciiCache, videoX, videoY, videoW, videoH);
    ctx.restore();
}

function applyChromatic() {
    let d = pixelDensity();
    let totalW = width * d;
    let totalH = height * d;
    let offset = chromaOffset * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let original = getScratchBuffer(pixels.length);
    // Copy only the video region rows for performance
    for (let y = sy; y < ey; y++) {
        let rowStart = (sx + y * totalW) * 4;
        let rowEnd = (ex + y * totalW) * 4;
        original.set(pixels.subarray(rowStart, rowEnd), rowStart);
    }
    if (chromaMode === 'radial') {
        // Radial aberration: offset channels radially from center
        let cx = (sx + ex) / 2, cy = (sy + ey) / 2;
        let maxDist = Math.sqrt((ex-sx)*(ex-sx) + (ey-sy)*(ey-sy)) / 2;
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                let dx = x - cx, dy = y - cy;
                let dist = Math.sqrt(dx*dx + dy*dy);
                let angle = Math.atan2(dy, dx);
                let radOff = (dist / maxDist) * offset;
                // Red: sample outward
                let rrx = Math.max(sx, Math.min(ex-1, Math.round(x + Math.cos(angle) * radOff)));
                let rry = Math.max(sy, Math.min(ey-1, Math.round(y + Math.sin(angle) * radOff)));
                pixels[idx] = original[(rrx + rry * totalW) * 4];
                // Green: keep
                pixels[idx + 1] = original[idx + 1];
                // Blue: sample inward
                let brx = Math.max(sx, Math.min(ex-1, Math.round(x - Math.cos(angle) * radOff)));
                let bry = Math.max(sy, Math.min(ey-1, Math.round(y - Math.sin(angle) * radOff)));
                pixels[idx + 2] = original[(brx + bry * totalW) * 4 + 2];
            }
        }
    } else {
        // Linear aberration (default)
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                // Red: sample from right
                let rx = Math.min(x + offset, ex - 1);
                let rIdx = (rx + y * totalW) * 4;
                pixels[idx] = original[rIdx];
                // Green: keep
                pixels[idx + 1] = original[idx + 1];
                // Blue: sample from left
                let bx = Math.max(x - offset, sx);
                let bIdx = (bx + y * totalW) * 4;
                pixels[idx + 2] = original[bIdx + 2];
            }
        }
    }
}

// Atkinson with Pixel size above 1: the same diffusion on a grid of blocks (each read at its middle), then every
// block filled with its colour. 4x fewer steps at size 2, 9x at 3: chunky like an early Mac screen, and quick.
function atkinsonBlocks(pix, totalW, sx, sy, W, H, px, T, div, strength, color) {
    const gw = Math.ceil(W / px), gh = Math.ceil(H / px), ch = color ? 3 : 1, half = Math.floor(px / 2);
    const out = new Uint8Array(gw * gh * ch);
    let r0 = new Float64Array((gw + 4) * ch), r1 = new Float64Array((gw + 4) * ch), r2 = new Float64Array((gw + 4) * ch);
    for (let gy = 0; gy < gh; gy++) {
        const row = (sy + Math.min(gy * px + half, H - 1)) * totalW;
        for (let gx = 0; gx < gw; gx++) {
            const i = (sx + Math.min(gx * px + half, W - 1) + row) * 4;
            for (let c = 0; c < ch; c++) {
                const k = (gx + 1) * ch + c;
                const src = color ? pix[i + c] : 0.299 * pix[i] + 0.587 * pix[i + 1] + 0.114 * pix[i + 2];
                const v = src + r0[k], nv = v > T ? 255 : 0, err = (v - nv) / div;
                r0[k + ch] += err; r0[k + 2 * ch] += err; r1[k - ch] += err; r1[k] += err; r1[k + ch] += err; r2[k] += err;
                out[(gy * gw + gx) * ch + c] = nv;
            }
        }
        const t = r0; r0 = r1; r1 = r2; r2 = t; r2.fill(0);
    }
    const keep = 1 - strength, full = strength >= 1;
    for (let y = 0; y < H; y++) {
        const by = (y / px) | 0, orow = by * gw, start = (sx + (sy + y) * totalW) * 4;
        // at full strength every row of a block row is the same: write the first, copy it down
        if (full && y % px !== 0) { const from = (sx + (sy + y - 1) * totalW) * 4; pix.copyWithin(start, from, from + W * 4); continue; }
        let i = start;
        for (let x = 0; x < W; x++, i += 4) {
            const o = (orow + ((x / px) | 0)) * ch;
            const r = out[o], g = color ? out[o + 1] : r, b = color ? out[o + 2] : r;
            if (full) { pix[i] = r; pix[i + 1] = g; pix[i + 2] = b; }
            else { pix[i] = pix[i] * keep + r * strength; pix[i + 1] = pix[i + 1] * keep + g * strength; pix[i + 2] = pix[i + 2] * keep + b * strength; }
        }
    }
}

// Atkinson: each pixel becomes black or white (per channel in COLOR), and 1/divisor of its error goes to six
// neighbours: two to the right, three below, one two rows down (Spread sets the divisor, 12 to 6). Three rolling
// rows of error instead of a copy of the picture, and each pixel is written as soon as it is decided.
let _atkRows = null;
function applyAtkinson() {
    const pix = pixels, d = pixelDensity(), totalW = width * d;
    const sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    const sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    const W = ex - sx, H = ey - sy;
    if (W <= 0 || H <= 0) return;
    const thresh = atkinsonThreshold, div = Math.round(map(atkinsonSpread, 0, 100, 12, 6));
    const strength = atkinsonStrength / 100, keep = 1 - strength, full = strength >= 1;
    const color = atkinsonColorMode !== 'bw', ch = color ? 3 : 1;
    const size = (W + 4) * ch;   // one spare cell on the left, three on the right
    if (!_atkRows || _atkRows[0].length < size) _atkRows = [0, 1, 2].map(() => new Float64Array(size));
    let [r0, r1, r2] = _atkRows;
    r0.fill(0, 0, size); r1.fill(0, 0, size); r2.fill(0, 0, size);
    const T = thresh;
    const px = Math.max(1, Math.round(atkinsonPixel));   // in canvas pixels, like Dither's Pixelation: 1 = every pixel on any screen
    if (px > 1) { atkinsonBlocks(pix, totalW, sx, sy, W, H, px, T, div, strength, color); return; }
    for (let y = 0; y < H; y++) {
        let i = (sx + (sy + y) * totalW) * 4;
        if (!color) {
            for (let e = 1; e <= W; e++, i += 4) {
                const v = 0.299 * pix[i] + 0.587 * pix[i + 1] + 0.114 * pix[i + 2] + r0[e];
                const nv = v > T ? 255 : 0, err = (v - nv) / div;
                r0[e + 1] += err; r0[e + 2] += err; r1[e - 1] += err; r1[e] += err; r1[e + 1] += err; r2[e] += err;
                if (full) { pix[i] = nv; pix[i + 1] = nv; pix[i + 2] = nv; }
                else { const m = nv * strength; pix[i] = pix[i] * keep + m; pix[i + 1] = pix[i + 1] * keep + m; pix[i + 2] = pix[i + 2] * keep + m; }
            }
        } else {
            for (let e = 3; e <= W * 3; e += 3, i += 4) {
                for (let c = 0; c < 3; c++) {
                    const k = e + c, v = pix[i + c] + r0[k];
                    const nv = v > T ? 255 : 0, err = (v - nv) / div;
                    r0[k + 3] += err; r0[k + 6] += err; r1[k - 3] += err; r1[k] += err; r1[k + 3] += err; r2[k] += err;
                    pix[i + c] = full ? nv : pix[i + c] * keep + nv * strength;
                }
            }
        }
        const t = r0; r0 = r1; r1 = r2; r2 = t; r2.fill(0, 0, size);
    }
    _atkRows = [r0, r1, r2];
}

function applyScanlines() {
    let intensity = scanIntensity / 100;
    push();
    stroke(0, intensity * 255);
    strokeWeight(1);
    if (scanVertical) {
        let lineSpacing = Math.max(1, Math.round(videoW / scanCount));
        for (let x = Math.floor(videoX); x < videoX + videoW; x += lineSpacing) {
            line(x, videoY, x, videoY + videoH);
        }
    } else {
        let lineSpacing = Math.max(1, Math.round(videoH / scanCount));
        for (let y = Math.floor(videoY); y < videoY + videoH; y += lineSpacing) {
            line(videoX, y, videoX + videoW, y);
        }
    }
    pop();
}

function applyVignette() {
    let intensity = vigIntensity / 100;
    let radius = vigRadius / 100;
    let cx = videoX + videoW / 2;
    let cy = videoY + videoH / 2;
    let maxDim = Math.max(videoW, videoH);
    // Parse vignette color
    let vc = hexToRGBArray(vigColor || '#000000');
    push();
    noStroke();
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.rect(videoX, videoY, videoW, videoH);
    drawingContext.clip();
    let outerR = maxDim * map(vigRadius, 20, 100, 0.45, 0.85);
    let grad = drawingContext.createRadialGradient(cx, cy, maxDim * radius * 0.4, cx, cy, outerR);
    grad.addColorStop(0, `rgba(${vc[0]},${vc[1]},${vc[2]},0)`);
    grad.addColorStop(1, `rgba(${vc[0]},${vc[1]},${vc[2]},${intensity})`);
    drawingContext.fillStyle = grad;
    drawingContext.fillRect(videoX, videoY, videoW, videoH);
    drawingContext.restore();
    pop();
}

// Deterministic hash for static grain (position-based, no per-frame change)
function _grainHash(x, y, seed) {
    let h = (x * 12.9898 + y * 78.233 + seed) * 43758.5453;
    return (h - Math.floor(h)) - 0.5;
}

function applyGrain() {
    let intensity = grainIntensity / 100;
    let sz = Math.max(1, Math.round(map(grainSize, 5, 40, 1, 8)));
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let amp = intensity * 80;
    // Animate grain only when audio sync is active (fxAudioSync is a plain object map, not a Map)
    const hasAudio = typeof fxAudioSync !== 'undefined' && fxAudioSync && fxAudioSync['grain'] && fxAudioSync['grain'].enabled;
    const seed = hasAudio ? Math.floor(millis() * 0.024) : 0;
    for (let y = sy; y < ey; y += sz) {
        for (let x = sx; x < ex; x += sz) {
            // Luminance-dependent grain: strongest in midtones
            let idx0 = (x + y * totalW) * 4;
            let lum = (0.2126 * pixels[idx0] + 0.7152 * pixels[idx0+1] + 0.0722 * pixels[idx0+2]) / 255;
            let grainMask = 1.0 - Math.abs(lum - 0.5) * 2.0;
            grainMask = 0.3 + grainMask * 0.7; // never fully zero
            let localAmp = amp * grainMask;
            let noise = _grainHash(x, y, seed) * localAmp;
            let nr = 0, ng = 0, nb = 0;
            if (grainColorMode === 'color') {
                nr = _grainHash(x, y, seed + 1) * localAmp;
                ng = _grainHash(x, y, seed + 2) * localAmp;
                nb = _grainHash(x, y, seed + 3) * localAmp;
            } else {
                nr = ng = nb = noise;
            }
            for (let dy = 0; dy < sz && (y + dy) < ey; dy++) {
                for (let dx = 0; dx < sz && (x + dx) < ex; dx++) {
                    let idx = ((x + dx) + (y + dy) * totalW) * 4;
                    pixels[idx] = Math.max(0, Math.min(255, pixels[idx] + nr));
                    pixels[idx + 1] = Math.max(0, Math.min(255, pixels[idx + 1] + ng));
                    pixels[idx + 2] = Math.max(0, Math.min(255, pixels[idx + 2] + nb));
                }
            }
        }
    }
}

function applyBloom() {
    let intensity = bloomIntensity / 100;
    let rad = Math.max(1, Math.round(map(bloomRadius, 10, 100, 1, 15)));
    let thresh = bloomThreshold / 100 * 255;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    // Extract bright pixels into a separate buffer
    let regionW = ex - sx;
    let regionH = ey - sy;
    let bright = getScratchFloat(regionW * regionH * 3);
    for (let y = 0; y < regionH; y++) {
        for (let x = 0; x < regionW; x++) {
            let idx = ((sx + x) + (sy + y) * totalW) * 4;
            let r = pixels[idx], g = pixels[idx + 1], b = pixels[idx + 2];
            let lum = 0.299 * r + 0.587 * g + 0.114 * b;
            let bi = (x + y * regionW) * 3;
            if (lum > thresh) {
                bright[bi] = r; bright[bi + 1] = g; bright[bi + 2] = b;
            }
        }
    }
    // Simple box blur on bright pixels (horizontal + vertical)
    let tmp = getScratchFloat2(bright.length);
    let isAnamorphic = bloomAnamorphic;
    // Horizontal pass
    for (let y = 0; y < regionH; y++) {
        for (let x = 0; x < regionW; x++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            let hRad = isAnamorphic ? rad * 3 : rad; // Wider horizontal blur for anamorphic
            for (let k = -hRad; k <= hRad; k++) {
                let nx = x + k;
                if (nx >= 0 && nx < regionW) {
                    let bi = (nx + y * regionW) * 3;
                    sr += bright[bi]; sg += bright[bi + 1]; sb += bright[bi + 2]; cnt++;
                }
            }
            let bi = (x + y * regionW) * 3;
            tmp[bi] = sr / cnt; tmp[bi + 1] = sg / cnt; tmp[bi + 2] = sb / cnt;
        }
    }
    // Vertical pass (skip if anamorphic — horizontal-only light streaks)
    if (!isAnamorphic) {
        for (let y = 0; y < regionH; y++) {
            for (let x = 0; x < regionW; x++) {
                let sr = 0, sg = 0, sb = 0, cnt = 0;
                for (let k = -rad; k <= rad; k++) {
                    let ny = y + k;
                    if (ny >= 0 && ny < regionH) {
                        let bi = (x + ny * regionW) * 3;
                        sr += tmp[bi]; sg += tmp[bi + 1]; sb += tmp[bi + 2]; cnt++;
                    }
                }
                let bi = (x + y * regionW) * 3;
                bright[bi] = sr / cnt; bright[bi + 1] = sg / cnt; bright[bi + 2] = sb / cnt;
            }
        }
    } else {
        // For anamorphic, copy horizontal result back to bright
        bright.set(tmp);
    }
    // Multi-pass blur based on bloomSpread
    let passes = Math.min(2, Math.max(1, Math.round(bloomSpread / 30))); // Cap at 2 passes for perf
    for (let p = 1; p < passes; p++) {
        tmp.fill(0, 0, bright.length); // Reuse tmp buffer for extra passes
        let hRad2 = isAnamorphic ? rad * 3 : rad;
        for (let y = 0; y < regionH; y++) {
            for (let x = 0; x < regionW; x++) {
                let sr = 0, sg = 0, sb = 0, cnt = 0;
                for (let k = -hRad2; k <= hRad2; k++) {
                    let nx = x + k;
                    if (nx >= 0 && nx < regionW) { let bi = (nx + y * regionW) * 3; sr += bright[bi]; sg += bright[bi+1]; sb += bright[bi+2]; cnt++; }
                }
                let bi = (x + y * regionW) * 3;
                tmp[bi] = sr/cnt; tmp[bi+1] = sg/cnt; tmp[bi+2] = sb/cnt;
            }
        }
        if (!isAnamorphic) {
            for (let y = 0; y < regionH; y++) {
                for (let x = 0; x < regionW; x++) {
                    let sr = 0, sg = 0, sb = 0, cnt = 0;
                    for (let k = -rad; k <= rad; k++) {
                        let ny = y + k;
                        if (ny >= 0 && ny < regionH) { let bi = (x + ny * regionW) * 3; sr += tmp[bi]; sg += tmp[bi+1]; sb += tmp[bi+2]; cnt++; }
                    }
                    let bi = (x + y * regionW) * 3;
                    bright[bi] = sr/cnt; bright[bi+1] = sg/cnt; bright[bi+2] = sb/cnt;
                }
            }
        } else {
            bright.set(tmp.subarray(0, bright.length));
        }
    }
    // Exposure scaling
    let exposure = bloomExposure / 100;
    // Blend back with selected mode
    for (let y = 0; y < regionH; y++) {
        for (let x = 0; x < regionW; x++) {
            let idx = ((sx + x) + (sy + y) * totalW) * 4;
            let bi = (x + y * regionW) * 3;
            let br = bright[bi] * intensity * exposure;
            let bg = bright[bi+1] * intensity * exposure;
            let bb = bright[bi+2] * intensity * exposure;
            let pr = pixels[idx], pg = pixels[idx+1], pb = pixels[idx+2];
            if (bloomBlendMode === 'screen') {
                pixels[idx]   = Math.min(255, Math.round(255 - (255-pr)*(255-br)/255));
                pixels[idx+1] = Math.min(255, Math.round(255 - (255-pg)*(255-bg)/255));
                pixels[idx+2] = Math.min(255, Math.round(255 - (255-pb)*(255-bb)/255));
            } else if (bloomBlendMode === 'softlight') {
                let f = (c, b) => b < 128 ? c - (255 - 2*b) * c * (255 - c) / (255*255) : c + (2*b - 255) * (Math.sqrt(c/255)*255 - c) / 255;
                pixels[idx]   = Math.min(255, Math.max(0, Math.round(f(pr, br))));
                pixels[idx+1] = Math.min(255, Math.max(0, Math.round(f(pg, bg))));
                pixels[idx+2] = Math.min(255, Math.max(0, Math.round(f(pb, bb))));
            } else {
                // Additive (default)
                pixels[idx]   = Math.min(255, pr + br);
                pixels[idx+1] = Math.min(255, pg + bg);
                pixels[idx+2] = Math.min(255, pb + bb);
            }
        }
    }
}

function applyTint() {
    let intensity = tintIntensity / 100;
    let tints = {
        green: [0, 255, 0], amber: [255, 191, 0],
        cyan: [0, 255, 255], blue: [0, 100, 255]
    };
    let tc;
    if (tintPreset === 'custom') {
        let hex = tintCustomColor || '#00ff00';
        tc = [parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16)];
    } else {
        tc = tints[tintPreset] || tints.green;
    }
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
            let lumN = lum / 255;
            pixels[idx] = Math.round(pixels[idx] * (1 - intensity) + tc[0] * lumN * intensity);
            pixels[idx + 1] = Math.round(pixels[idx + 1] * (1 - intensity) + tc[1] * lumN * intensity);
            pixels[idx + 2] = Math.round(pixels[idx + 2] * (1 - intensity) + tc[2] * lumN * intensity);
        }
    }
}

function applySepia() {
    let intensity = sepiaIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let r = pixels[idx], g = pixels[idx + 1], b = pixels[idx + 2];
            let sr = Math.min(255, r * 0.393 + g * 0.769 + b * 0.189);
            let sg = Math.min(255, r * 0.349 + g * 0.686 + b * 0.168);
            let sb = Math.min(255, r * 0.272 + g * 0.534 + b * 0.131);
            // Warmth adjustment
            let w = sepiaWarmth;
            if (w !== 0) { sr = Math.min(255, sr + w * 0.5); sg = Math.min(255, sg + w * 0.2); sb = Math.max(0, sb - w * 0.3); }
            pixels[idx] = Math.round(r * (1 - intensity) + sr * intensity);
            pixels[idx + 1] = Math.round(g * (1 - intensity) + sg * intensity);
            pixels[idx + 2] = Math.round(b * (1 - intensity) + sb * intensity);
        }
    }
}

function applyPixelate() {
    let sz = Math.max(2, pixelSize);
    let d = pixelDensity();
    let totalW = width * d;
    let szD = sz * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    if (pixelMode === 'hex') {
        // Hexagonal grid pixelation
        let hexW = szD * 1.5;
        let hexH = szD * Math.sqrt(3);
        let halfH = hexH / 2;
        for (let row = 0; row * halfH + sy < ey; row++) {
            let yOff = row * halfH + sy;
            let xShift = (row % 2) * (hexW / 2);
            for (let col = 0; col * hexW + sx + xShift < ex; col++) {
                let xOff = col * hexW + sx + xShift;
                let cxH = Math.round(xOff + hexW/2);
                let cyH = Math.round(yOff + halfH/2);
                // Sample center pixel
                cxH = Math.max(sx, Math.min(ex-1, cxH));
                cyH = Math.max(sy, Math.min(ey-1, cyH));
                let sIdx = (cxH + cyH * totalW) * 4;
                let sr = pixels[sIdx], sg = pixels[sIdx+1], sb = pixels[sIdx+2];
                // Fill hex region (approximate with rect for speed)
                let x0 = Math.max(sx, Math.round(xOff));
                let y0 = Math.max(sy, Math.round(yOff));
                let x1 = Math.min(ex, Math.round(xOff + hexW));
                let y1 = Math.min(ey, Math.round(yOff + halfH));
                for (let py = y0; py < y1; py++) {
                    for (let px = x0; px < x1; px++) {
                        let idx = (px + py * totalW) * 4;
                        pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                    }
                }
            }
        }
    } else {
        // Square grid (default)
        for (let y = sy; y < ey; y += szD) {
            for (let x = sx; x < ex; x += szD) {
                let sr = 0, sg = 0, sb = 0, cnt = 0;
                for (let dy = 0; dy < szD && (y + dy) < ey; dy++) {
                    for (let dx = 0; dx < szD && (x + dx) < ex; dx++) {
                        let idx = ((x + dx) + (y + dy) * totalW) * 4;
                        sr += pixels[idx]; sg += pixels[idx+1]; sb += pixels[idx+2]; cnt++;
                    }
                }
                sr = Math.round(sr/cnt); sg = Math.round(sg/cnt); sb = Math.round(sb/cnt);
                for (let dy = 0; dy < szD && (y + dy) < ey; dy++) {
                    for (let dx = 0; dx < szD && (x + dx) < ex; dx++) {
                        let idx = ((x + dx) + (y + dy) * totalW) * 4;
                        pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                    }
                }
            }
        }
    }
}

function applyWave() {
    let amp = waveAmp * 0.5;
    let freq = waveFreq;
    let spd = waveSpeed;
    let mode = waveMode;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let t = frameCount * spd * 0.05;
    if (mode === 'circular') {
        let cx = (sx + ex) / 2, cy = (sy + ey) / 2;
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let dx = x - cx, dy = y - cy;
                let dist = Math.sqrt(dx*dx + dy*dy);
                let wave = Math.sin(dist * freq * 0.05 + t) * amp * d;
                let angle = Math.atan2(dy, dx);
                let srcX = Math.max(sx, Math.min(ex - 1, Math.round(x + Math.cos(angle) * wave)));
                let srcY = Math.max(sy, Math.min(ey - 1, Math.round(y + Math.sin(angle) * wave)));
                let dstIdx = (x + y * totalW) * 4;
                let srcIdx = (srcX + srcY * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            }
        }
    } else if (mode === 'vertical') {
        for (let x = sx; x < ex; x++) {
            let offset = Math.round(Math.sin((x / d) * freq * 0.05 + t) * amp * d);
            for (let y = sy; y < ey; y++) {
                let srcY = Math.max(sy, Math.min(ey - 1, y + offset));
                let dstIdx = (x + y * totalW) * 4;
                let srcIdx = (x + srcY * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            }
        }
    } else {
        // Horizontal (default)
        for (let y = sy; y < ey; y++) {
            let offset = Math.round(Math.sin((y / d) * freq * 0.05 + t) * amp * d);
            for (let x = sx; x < ex; x++) {
                let srcX = x + offset;
                srcX = Math.max(sx, Math.min(ex - 1, srcX));
                let dstIdx = (x + y * totalW) * 4;
                let srcIdx = (srcX + y * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            }
        }
    }
}

function applyGlitch() {
    let intensity = glitchIntensity / 100;
    let freq = glitchFreq / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    // Speed throttle: only regenerate every N frames
    let spd = Math.max(1, Math.round((100 - glitchSpeed) / 10));
    if (typeof applyGlitch._frame === 'undefined') applyGlitch._frame = 0;
    applyGlitch._frame++;
    // Invalidate cache if video region changed
    if (applyGlitch._lastSx !== sx || applyGlitch._lastSy !== sy ||
        applyGlitch._lastEx !== ex || applyGlitch._lastEy !== ey) {
        applyGlitch._lastPixels = null;
    }
    if (applyGlitch._frame % spd !== 0 && applyGlitch._lastPixels) {
        // Reuse last glitch frame
        for (let y = sy; y < ey; y++) {
            let start = (sx + y * totalW) * 4;
            let end = (ex + y * totalW) * 4;
            pixels.set(applyGlitch._lastPixels.subarray(start, end), start);
        }
        return;
    }
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    // Use seed for deterministic randomness if set
    let rng = glitchSeed > 0 ?
        (() => { let s = glitchSeed + applyGlitch._frame; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; })() :
        Math.random;
    let chShift = glitchChannelShift / 50; // multiplier
    let blkSz = glitchBlockSize / 50; // multiplier
    let maxShift = Math.round(intensity * 30 * d * chShift);

    if (glitchMode === 'tear') {
        let numTears = Math.floor(freq * 20) + 1;
        for (let t = 0; t < numTears; t++) {
            let tearY = sy + Math.floor(rng() * (ey - sy));
            let tearH = Math.floor(rng() * 12 * d * blkSz) + 2;
            let shift = Math.round((rng() - 0.5) * maxShift * 3);
            for (let dy = 0; dy < tearH && (tearY + dy) < ey; dy++) {
                let row = tearY + dy;
                for (let x = sx; x < ex; x++) {
                    let srcX = Math.max(sx, Math.min(ex - 1, x + shift));
                    let dstIdx = (x + row * totalW) * 4;
                    let srcIdx = (srcX + row * totalW) * 4;
                    pixels[dstIdx] = original[srcIdx];
                    pixels[dstIdx+1] = original[srcIdx+1];
                    pixels[dstIdx+2] = original[srcIdx+2];
                }
            }
        }
    } else if (glitchMode === 'corrupt') {
        let numBlocks = Math.floor(freq * 15) + 1;
        for (let b = 0; b < numBlocks; b++) {
            let bx = sx + Math.floor(rng() * (ex - sx));
            let by = sy + Math.floor(rng() * (ey - sy));
            let bw = Math.floor(rng() * maxShift * 2 * blkSz) + 4;
            let bh = Math.floor(rng() * 10 * d * blkSz) + 2;
            let srcOx = Math.round((rng() - 0.5) * maxShift * 4);
            let srcOy = Math.round((rng() - 0.5) * maxShift * 2);
            let swap = Math.floor(rng() * 3);
            for (let dy = 0; dy < bh && (by + dy) < ey; dy++) {
                for (let dx = 0; dx < bw && (bx + dx) < ex; dx++) {
                    let dstIdx = ((bx + dx) + (by + dy) * totalW) * 4;
                    let sX = Math.max(sx, Math.min(ex - 1, bx + dx + srcOx));
                    let sY = Math.max(sy, Math.min(ey - 1, by + dy + srcOy));
                    let srcIdx = (sX + sY * totalW) * 4;
                    if (swap === 1) {
                        pixels[dstIdx] = original[srcIdx+2]; pixels[dstIdx+1] = original[srcIdx+1]; pixels[dstIdx+2] = original[srcIdx];
                    } else if (swap === 2) {
                        pixels[dstIdx] = original[srcIdx+1]; pixels[dstIdx+1] = original[srcIdx]; pixels[dstIdx+2] = original[srcIdx+2];
                    } else {
                        pixels[dstIdx] = original[srcIdx]; pixels[dstIdx+1] = original[srcIdx+1]; pixels[dstIdx+2] = original[srcIdx+2];
                    }
                }
            }
        }
    } else if (glitchMode === 'vhs') {
        // VHS mode: horizontal tracking lines + slight shift + color bleed
        let trackLines = Math.floor(freq * 12) + 2;
        let bleedOff = Math.round(maxShift * 0.3);
        for (let t = 0; t < trackLines; t++) {
            let lineY = sy + Math.floor(rng() * (ey - sy));
            let lineH = Math.floor(rng() * 6 * d * blkSz) + 1;
            let hShift = Math.round((rng() - 0.5) * maxShift * 1.2);
            for (let dy = 0; dy < lineH && (lineY + dy) < ey; dy++) {
                let row = lineY + dy;
                for (let x = sx; x < ex; x++) {
                    let dstIdx = (x + row * totalW) * 4;
                    let srcX = Math.max(sx, Math.min(ex - 1, x + hShift));
                    let srcIdx = (srcX + row * totalW) * 4;
                    // Horizontal shift with color bleed
                    let rSrc = Math.max(sx, Math.min(ex - 1, srcX + bleedOff));
                    let bSrc = Math.max(sx, Math.min(ex - 1, srcX - bleedOff));
                    pixels[dstIdx]   = original[(rSrc + row * totalW) * 4];
                    pixels[dstIdx+1] = original[srcIdx + 1];
                    pixels[dstIdx+2] = original[(bSrc + row * totalW) * 4 + 2];
                }
            }
        }
        // VHS noise band (thin bright horizontal band)
        let bandY = sy + Math.floor(rng() * (ey - sy));
        let bandH = Math.floor(3 * d);
        for (let dy = 0; dy < bandH && (bandY + dy) < ey; dy++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + (bandY + dy) * totalW) * 4;
                pixels[idx]   = Math.min(255, pixels[idx] + 50);
                pixels[idx+1] = Math.min(255, pixels[idx+1] + 50);
                pixels[idx+2] = Math.min(255, pixels[idx+2] + 50);
            }
        }
    } else if (glitchMode === 'slice') {
        // SLICE: image cut into horizontal slices that shift independently
        let numSlices = Math.floor(freq * 25) + 3;
        let sliceH = Math.max(2, Math.floor((ey - sy) / numSlices));
        for (let s = 0; s < numSlices; s++) {
            let slY = sy + s * sliceH;
            if (slY >= ey) break;
            let shift = Math.round((rng() - 0.5) * maxShift * 3 * (rng() > 0.5 ? 1 : 0.3));
            let endY = Math.min(ey, slY + sliceH);
            // Occasional gap (skip rendering = black line)
            if (rng() > 0.92 && intensity > 0.3) {
                for (let y = slY; y < endY; y++) {
                    for (let x = sx; x < ex; x++) {
                        let idx = (x + y * totalW) * 4;
                        pixels[idx] = 0; pixels[idx+1] = 0; pixels[idx+2] = 0;
                    }
                }
                continue;
            }
            for (let y = slY; y < endY; y++) {
                for (let x = sx; x < ex; x++) {
                    let srcX = Math.max(sx, Math.min(ex - 1, x + shift));
                    let dstIdx = (x + y * totalW) * 4;
                    let srcIdx = (srcX + y * totalW) * 4;
                    pixels[dstIdx] = original[srcIdx];
                    pixels[dstIdx+1] = original[srcIdx+1];
                    pixels[dstIdx+2] = original[srcIdx+2];
                }
            }
        }
        // RGB split on random slices
        if (chShift > 0.2) {
            let splitSlices = Math.floor(rng() * numSlices * 0.4) + 1;
            for (let s = 0; s < splitSlices; s++) {
                let slY = sy + Math.floor(rng() * (ey - sy));
                let slH = Math.min(ey, slY + Math.floor(rng() * sliceH * 0.5) + 2);
                let rgbOff = Math.round((rng() - 0.5) * maxShift);
                for (let y = slY; y < slH; y++) {
                    for (let x = sx; x < ex; x++) {
                        let idx = (x + y * totalW) * 4;
                        let rSrc = Math.max(sx, Math.min(ex - 1, x + rgbOff));
                        pixels[idx] = pixels[(rSrc + y * totalW) * 4];
                    }
                }
            }
        }
    } else if (glitchMode === 'drift') {
        // DRIFT: pixels melt/slide downward with varying speeds
        let driftMap = new Float32Array(ex - sx);
        for (let x = 0; x < ex - sx; x++) {
            // Column-based drift amount using noise-like pattern
            let col = x + sx;
            let h = rng();
            driftMap[x] = h < freq ? (rng() * intensity * 60 * d) : 0;
        }
        // Smooth drift map for organic look
        for (let pass = 0; pass < 2; pass++) {
            let prev = driftMap[0];
            for (let x = 1; x < driftMap.length - 1; x++) {
                let next = driftMap[x + 1];
                let cur = driftMap[x];
                driftMap[x] = prev * 0.25 + cur * 0.5 + next * 0.25;
                prev = cur;
            }
        }
        for (let x = sx; x < ex; x++) {
            let drift = Math.round(driftMap[x - sx]);
            if (drift === 0) continue;
            for (let y = ey - 1; y >= sy; y--) {
                let srcY = y - drift;
                let dstIdx = (x + y * totalW) * 4;
                if (srcY >= sy && srcY < ey) {
                    let srcIdx = (x + srcY * totalW) * 4;
                    pixels[dstIdx] = original[srcIdx];
                    pixels[dstIdx+1] = original[srcIdx+1];
                    pixels[dstIdx+2] = original[srcIdx+2];
                } else {
                    // Smear top pixel
                    let clampY = Math.max(sy, Math.min(ey - 1, srcY));
                    let clampIdx = (x + clampY * totalW) * 4;
                    pixels[dstIdx] = original[clampIdx];
                    pixels[dstIdx+1] = original[clampIdx+1];
                    pixels[dstIdx+2] = original[clampIdx+2];
                }
            }
        }
        // Channel split on drifted areas
        if (chShift > 0.2) {
            let splitOff = Math.round(maxShift * 0.5);
            for (let y = sy; y < ey; y++) {
                for (let x = sx; x < ex; x++) {
                    if (driftMap[x - sx] > 2) {
                        let idx = (x + y * totalW) * 4;
                        let rX = Math.max(sx, Math.min(ex - 1, x + splitOff));
                        pixels[idx] = pixels[(rX + y * totalW) * 4];
                    }
                }
            }
        }
    } else if (glitchMode === 'static') {
        // STATIC: TV static noise with scanline interference
        let staticAmount = intensity * 0.8;
        let bandH = Math.floor(rng() * 40 * d * blkSz) + 10;
        let bandY = sy + Math.floor(rng() * Math.max(1, ey - sy - bandH));
        for (let y = sy; y < ey; y++) {
            let inBand = (y >= bandY && y < bandY + bandH);
            let rowNoise = inBand ? staticAmount : staticAmount * 0.15;
            if (rng() > freq && !inBand) continue;
            // Scanline displacement
            let scanShift = inBand ? Math.round((rng() - 0.5) * maxShift * 1.5) : 0;
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                let srcX = Math.max(sx, Math.min(ex - 1, x + scanShift));
                let srcIdx = (srcX + y * totalW) * 4;
                if (rng() < rowNoise) {
                    // Snow pixel
                    let v = Math.floor(rng() * 256);
                    pixels[idx] = v; pixels[idx+1] = v; pixels[idx+2] = v;
                } else {
                    pixels[idx] = original[srcIdx];
                    pixels[idx+1] = original[srcIdx+1];
                    pixels[idx+2] = original[srcIdx+2];
                }
            }
        }
        // Rolling bar artifact
        if (intensity > 0.3) {
            let barY = sy + Math.floor((applyGlitch._frame * 3 * d) % (ey - sy));
            let barH = Math.floor(6 * d);
            for (let dy = 0; dy < barH && (barY + dy) < ey; dy++) {
                for (let x = sx; x < ex; x++) {
                    let idx = (x + (barY + dy) * totalW) * 4;
                    pixels[idx]   = Math.min(255, pixels[idx] + 40);
                    pixels[idx+1] = Math.min(255, pixels[idx+1] + 40);
                    pixels[idx+2] = Math.min(255, pixels[idx+2] + 40);
                }
            }
        }
    } else {
        // SHIFT (original)
        for (let y = sy; y < ey; y++) {
            if (rng() > freq) continue;
            let blockH = Math.floor(rng() * 8 * d * blkSz) + 1;
            let rShift = Math.round((rng() - 0.5) * maxShift * 2);
            let bShift = Math.round((rng() - 0.5) * maxShift * 2);
            for (let dy = 0; dy < blockH && (y + dy) < ey; dy++) {
                let row = y + dy;
                for (let x = sx; x < ex; x++) {
                    let idx = (x + row * totalW) * 4;
                    let rSrc = Math.max(sx, Math.min(ex - 1, x + rShift));
                    let bSrc = Math.max(sx, Math.min(ex - 1, x + bShift));
                    pixels[idx] = original[(rSrc + row * totalW) * 4];
                    pixels[idx + 2] = original[(bSrc + row * totalW) * 4 + 2];
                }
            }
            y += blockH - 1;
        }
    }
    // Cache for speed throttle (also store region bounds for invalidation)
    if (!applyGlitch._lastPixels || applyGlitch._lastPixels.length !== pixels.length) {
        applyGlitch._lastPixels = new Uint8Array(pixels.length);
    }
    applyGlitch._lastSx = sx; applyGlitch._lastSy = sy;
    applyGlitch._lastEx = ex; applyGlitch._lastEy = ey;
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        applyGlitch._lastPixels.set(pixels.subarray(start, end), start);
    }
}

function applyJitter() {
    let intensity = jitterIntensity / 100;
    let maxOff = Math.round(intensity * 15);
    let bs = Math.max(1, jitterBlockSize);
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let offD = maxOff * d;
    let bsD = bs * d;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let t = millis() * 0.003;
    for (let y = sy; y < ey; y += bsD) {
        for (let x = sx; x < ex; x += bsD) {
            let ox, oy;
            if (jitterMode === 'perlin') {
                ox = Math.round((noise(x * 0.02, y * 0.02, t) - 0.5) * offD * 4);
                oy = Math.round((noise(x * 0.02 + 100, y * 0.02 + 100, t) - 0.5) * offD * 4);
            } else if (jitterMode === 'shake') {
                let shakeX = Math.sin(t * 7 + y * 0.01) * offD;
                let shakeY = Math.cos(t * 5 + x * 0.01) * offD * 0.3;
                ox = Math.round(shakeX);
                oy = Math.round(shakeY);
            } else {
                ox = Math.round((Math.random() - 0.5) * offD * 2);
                oy = Math.round((Math.random() - 0.5) * offD * 2);
            }
            let srcX = Math.max(sx, Math.min(ex - 1, x + ox));
            let srcY = Math.max(sy, Math.min(ey - 1, y + oy));
            let srcIdx = (srcX + srcY * totalW) * 4;
            for (let dy = 0; dy < bsD && (y + dy) < ey; dy++) {
                for (let dx = 0; dx < bsD && (x + dx) < ex; dx++) {
                    let dstIdx = ((x + dx) + (y + dy) * totalW) * 4;
                    pixels[dstIdx] = original[srcIdx];
                    pixels[dstIdx+1] = original[srcIdx+1];
                    pixels[dstIdx+2] = original[srcIdx+2];
                }
            }
        }
    }
}

function applyNoise() {
    let intensity = noiseIntensity / 100;
    let sz = Math.max(1, noiseScale);
    let d = pixelDensity();
    let totalW = width * d;
    let szD = sz * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let density = intensity * 0.3;
    if (noiseAlgo === 'simplex') {
        // Use p5.js noise() for smoother, more organic noise
        let t = frameCount * 0.02;
        let noiseScale = 0.02 / sz;
        for (let y = sy; y < ey; y += szD) {
            for (let x = sx; x < ex; x += szD) {
                let nv = noise(x * noiseScale, y * noiseScale, t);
                if (nv < (1 - density * 3)) continue;
                let nr, ng, nb;
                if (noiseColorMode === 'color') {
                    nr = noise(x * noiseScale + 100, y * noiseScale, t) * 255;
                    ng = noise(x * noiseScale, y * noiseScale + 100, t) * 255;
                    nb = noise(x * noiseScale + 200, y * noiseScale + 200, t) * 255;
                } else {
                    nr = ng = nb = nv * 255;
                }
                for (let dy = 0; dy < szD && (y+dy) < ey; dy++) {
                    for (let dx = 0; dx < szD && (x+dx) < ex; dx++) {
                        let idx = ((x+dx) + (y+dy) * totalW) * 4;
                        pixels[idx] = nr; pixels[idx+1] = ng; pixels[idx+2] = nb;
                    }
                }
            }
        }
    } else {
        // Random noise (default)
        for (let y = sy; y < ey; y += szD) {
            for (let x = sx; x < ex; x += szD) {
                if (Math.random() > density) continue;
                let nr, ng, nb;
                if (noiseColorMode === 'color') {
                    nr = Math.random() * 255; ng = Math.random() * 255; nb = Math.random() * 255;
                } else {
                    nr = ng = nb = Math.random() * 255;
                }
                for (let dy = 0; dy < szD && (y+dy) < ey; dy++) {
                    for (let dx = 0; dx < szD && (x+dx) < ex; dx++) {
                        let idx = ((x+dx) + (y+dy) * totalW) * 4;
                        pixels[idx] = nr; pixels[idx+1] = ng; pixels[idx+2] = nb;
                    }
                }
            }
        }
    }
}

function applyCurve() {
    let k = curveIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    // Exact video rect in device pixels (it can start part-way into a pixel), like the GPU's u_videoRect
    let cx = (videoX + videoW / 2) * d;
    let cy = (videoY + videoH / 2) * d;
    let hw = videoW * d / 2;
    let hh = videoH * d / 2;
    // Sample limits: the first and last pixels the video fully covers. A pixel the video's edge only partly
    // covers is drawn black, and clamping to it smeared dark streaks past the edge. Same limits as the GPU
    // (vrClampInner in hod-shader-fx.js).
    let minX = Math.max(sx, Math.ceil(videoX * d - 0.001));
    let maxX = Math.max(minX, Math.min(ex - 1, Math.floor((videoX + videoW) * d + 0.001) - 1));
    let minY = Math.max(sy, Math.ceil(videoY * d - 0.001));
    let maxY = Math.max(minY, Math.min(ey - 1, Math.floor((videoY + videoH) * d + 0.001) - 1));
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let mode = curveDirection;
    let fringe = curveFringe / 100;

    // Distort function: returns [srcNx, srcNy] from normalized coords (-1..1 across the video).
    // Same maths as the GPU version (hod-shader-fx.js FRAG_CURVE), which works on -0.5..0.5 with twice the
    // strength: halve the coords, bend, double back. This used to run at twice the GPU's strength, so pinch
    // and mustache folded past the centre and showed a mirrored ghost in the corners.
    function distortPt(nx, ny, kMul) {
        let km = k * 2 * kMul;
        let hx = nx * 0.5, hy = ny * 0.5;
        let r2 = hx * hx + hy * hy;
        if (mode === 'barrel') {
            let f = 1 + km * r2;
            return [nx * f, ny * f];
        } else if (mode === 'pinch') {
            let f = 1 - km * r2;
            return [nx * f, ny * f];
        } else if (mode === 'fisheye') {
            let f = 1 + km * r2 + km * 0.5 * r2 * r2;
            return [nx * f, ny * f];
        } else if (mode === 'squeeze') {
            let fx = 1 + km * hx * hx;
            let fy = 1 - km * 0.5 * hy * hy;
            return [nx * fx, ny * fy];
        } else { // mustache
            let f = 1 + km * (r2 - 2.5 * r2 * r2);
            return [nx * f, ny * f];
        }
    }

    // Bilinear sample from original buffer. Points past the video's edge take the edge colour (the GPU
    // version clamps the same way), so nothing outside the video is ever read.
    function bilinear(orig, srcX, srcY) {
        srcX = Math.max(minX, Math.min(maxX, srcX));
        srcY = Math.max(minY, Math.min(maxY, srcY));
        let x0 = Math.floor(srcX), y0 = Math.floor(srcY);
        let fx = srcX - x0, fy = srcY - y0;
        let x1 = Math.min(ex - 1, x0 + 1);
        let y1 = Math.min(ey - 1, y0 + 1);
        let i00 = (x0 + y0 * totalW) * 4;
        let i10 = (x1 + y0 * totalW) * 4;
        let i01 = (x0 + y1 * totalW) * 4;
        let i11 = (x1 + y1 * totalW) * 4;
        let w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
        let w01 = (1 - fx) * fy, w11 = fx * fy;
        return [
            orig[i00] * w00 + orig[i10] * w10 + orig[i01] * w01 + orig[i11] * w11,
            orig[i00+1] * w00 + orig[i10+1] * w10 + orig[i01+1] * w01 + orig[i11+1] * w11,
            orig[i00+2] * w00 + orig[i10+2] * w10 + orig[i01+2] * w01 + orig[i11+2] * w11
        ];
    }

    let hasFringe = fringe > 0.01;
    let fk = fringe * 0.15;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            // Pixel centres, like the GPU's texture coords
            let nx = (x + 0.5 - cx) / hw;
            let ny = (y + 0.5 - cy) / hh;
            let dstIdx = (x + y * totalW) * 4;

            if (hasFringe) {
                // Chromatic fringe: separate R/G/B distortion
                let [rnx, rny] = distortPt(nx, ny, 1 + fk);
                let [gnx, gny] = distortPt(nx, ny, 1);
                let [bnx, bny] = distortPt(nx, ny, 1 - fk);
                let rSamp = bilinear(original, rnx * hw + cx - 0.5, rny * hh + cy - 0.5);
                let gSamp = bilinear(original, gnx * hw + cx - 0.5, gny * hh + cy - 0.5);
                let bSamp = bilinear(original, bnx * hw + cx - 0.5, bny * hh + cy - 0.5);
                pixels[dstIdx]   = Math.round(rSamp[0]);
                pixels[dstIdx+1] = Math.round(gSamp[1]);
                pixels[dstIdx+2] = Math.round(bSamp[2]);
            } else {
                let [snx, sny] = distortPt(nx, ny, 1);
                let samp = bilinear(original, snx * hw + cx - 0.5, sny * hh + cy - 0.5);
                pixels[dstIdx]   = Math.round(samp[0]);
                pixels[dstIdx+1] = Math.round(samp[1]);
                pixels[dstIdx+2] = Math.round(samp[2]);
            }
        }
    }
}

function applyBriCon() {
    let bri = briValue * 2.55;
    let con = conValue / 100;
    let sat = satValue / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
            r += bri; g += bri; b += bri;
            r = (r - 128) * con + 128;
            g = (g - 128) * con + 128;
            b = (b - 128) * con + 128;
            if (sat !== 1) {
                let gray = 0.299 * r + 0.587 * g + 0.114 * b;
                r = gray + (r - gray) * sat;
                g = gray + (g - gray) * sat;
                b = gray + (b - gray) * sat;
            }
            pixels[idx] = Math.max(0, Math.min(255, Math.round(r)));
            pixels[idx+1] = Math.max(0, Math.min(255, Math.round(g)));
            pixels[idx+2] = Math.max(0, Math.min(255, Math.round(b)));
        }
    }
}

function applyGrid() {
    let scale = gridScale;
    let lw = gridWidth;
    let opacity = gridOpacity / 100 * 255;
    push();
    stroke(255, opacity);
    strokeWeight(lw);
    noFill();
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.rect(videoX, videoY, videoW, videoH);
    drawingContext.clip();
    for (let x = videoX; x <= videoX + videoW; x += scale) {
        line(x, videoY, x, videoY + videoH);
    }
    for (let y = videoY; y <= videoY + videoH; y += scale) {
        line(videoX, y, videoX + videoW, y);
    }
    drawingContext.restore();
    pop();
}

function applyDots() {
    let angle = dotsAngle * Math.PI / 180;
    let sc = Math.max(2, dotsScale);
    push();
    noStroke();
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.rect(videoX, videoY, videoW, videoH);
    drawingContext.clip();
    let cxV = videoX + videoW / 2;
    let cyV = videoY + videoH / 2;
    let maxDim = Math.max(videoW, videoH) * 1.5;
    let cosA = Math.cos(angle), sinA = Math.sin(angle);
    // BUG FIX: removed redundant loadPixels() — batch pipeline handles it
    let d = pixelDensity();
    let totalW = width * d;
    fill(255, dotsOpacity / 100 * 255);
    rectMode(CORNER);
    rect(videoX, videoY, videoW, videoH);
    for (let gy = -maxDim / 2; gy < maxDim / 2; gy += sc) {
        for (let gx = -maxDim / 2; gx < maxDim / 2; gx += sc) {
            let rx = gx * cosA - gy * sinA + cxV;
            let ry = gx * sinA + gy * cosA + cyV;
            if (rx < videoX - sc || rx > videoX + videoW + sc) continue;
            if (ry < videoY - sc || ry > videoY + videoH + sc) continue;
            let px = Math.floor(rx * d);
            let py = Math.floor(ry * d);
            px = Math.max(0, Math.min(totalW - 1, px));
            py = Math.max(0, Math.min(height * d - 1, py));
            let idx = (px + py * totalW) * 4;
            let bri = 0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2];
            let dotR = map(bri, 0, 255, sc * 0.45, 0);
            if (dotR > 0.3) {
                fill(0);
                ellipse(rx, ry, dotR * 2, dotR * 2);
            }
        }
    }
    drawingContext.restore();
    pop();
}

function applyMblur() {
    let intensity = mblurIntensity / 100;
    let angle = mblurAngle * Math.PI / 180;
    let samples = 8;
    let maxOff = intensity * 15;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4;
        let end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y += 2) {
        for (let x = sx; x < ex; x += 2) {
            let sr = 0, sg = 0, sb = 0;
            for (let s = 0; s < samples; s++) {
                let t = (s / (samples - 1) - 0.5) * maxOff * d;
                let sampleX = Math.round(x + dx * t);
                let sampleY = Math.round(y + dy * t);
                sampleX = Math.max(sx, Math.min(ex - 1, sampleX));
                sampleY = Math.max(sy, Math.min(ey - 1, sampleY));
                let idx = (sampleX + sampleY * totalW) * 4;
                sr += original[idx]; sg += original[idx+1]; sb += original[idx+2];
            }
            sr = Math.round(sr / samples);
            sg = Math.round(sg / samples);
            sb = Math.round(sb / samples);
            for (let oy = 0; oy < 2 && (y+oy) < ey; oy++) {
                for (let ox = 0; ox < 2 && (x+ox) < ex; ox++) {
                    let idx = ((x+ox) + (y+oy) * totalW) * 4;
                    pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                }
            }
        }
    }
}

function applyPalette() {
    let pal = PALETTES[palettePreset] || PALETTES.noir;
    let intensity = paletteIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d);
    let ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d);
    let ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
            let minDist = Infinity, nearest = pal[0];
            for (let c of pal) {
                let dr = r - c[0], dg = g - c[1], db = b - c[2];
                let dist = dr*dr + dg*dg + db*db;
                if (dist < minDist) { minDist = dist; nearest = c; }
            }
            pixels[idx] = Math.round(r * (1-intensity) + nearest[0] * intensity);
            pixels[idx+1] = Math.round(g * (1-intensity) + nearest[1] * intensity);
            pixels[idx+2] = Math.round(b * (1-intensity) + nearest[2] * intensity);
        }
    }
}

// ---------------------------------------------------------------------------
// NEW EFFECTS (7) — Thermal, Gradient Map, Duotone, Emboss, RGB Shift, LED, CRT
// ---------------------------------------------------------------------------

function hexToRGBArray(hex) {
    return [parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16)];
}

// Thermal: cached offscreen render — re-renders every 2 frames, uses downsampled canvas
let _thermalCache = null;
let _thermalCacheFrame = -1;

function applyThermal() {
    const thermalPalettes = {
        default: [[0,0,32],[0,0,80],[16,0,128],[48,0,160],[80,0,180],[128,0,160],[160,0,100],[192,32,0],[220,80,0],[240,140,0],[255,200,0],[255,240,60],[255,255,160],[255,255,255]],
        iron: [[0,0,0],[10,0,30],[40,0,80],[80,0,120],[120,0,140],[160,20,80],[200,60,20],[230,120,0],[250,180,20],[255,230,80],[255,255,180],[255,255,255]],
        rainbow: [[0,0,128],[0,0,200],[0,80,255],[0,180,220],[0,220,120],[80,255,0],[200,255,0],[255,180,0],[255,80,0],[255,0,128]],
        arctic: [[0,20,60],[0,40,100],[0,80,150],[30,120,180],[80,170,210],[130,200,230],[180,220,240],[220,240,255],[255,255,255]],
        night: [[0,0,0],[0,10,0],[0,30,6],[0,60,15],[0,100,25],[6,140,35],[15,180,60],[40,220,100],[80,255,130],[180,255,180]]
    };
    let heatmap = thermalPalettes[thermalPalette] || thermalPalettes.default;
    let intensity = thermalIntensity / 100;

    // Reuse cache for 2 frames
    if (_thermalCache && frameCount - _thermalCacheFrame < 2) {
        drawingContext.drawImage(_thermalCache, videoX, videoY, videoW, videoH);
        return;
    }

    // Downsample: work at 1/2 or 1/3 resolution instead of full pixel grid
    let scale = 0.5;
    let tw = Math.round(videoW * scale);
    let th = Math.round(videoH * scale);
    if (tw < 10 || th < 10) return;

    if (!_thermalCache) _thermalCache = document.createElement('canvas');
    if (_thermalCache.width !== tw || _thermalCache.height !== th) {
        _thermalCache.width = tw; _thermalCache.height = th;
    }
    let tctx = _thermalCache.getContext('2d', { willReadFrequently: true });

    // Sample video at reduced resolution
    tctx.drawImage(videoEl.elt || videoEl, 0, 0, videoEl.width || videoW, videoEl.height || videoH, 0, 0, tw, th);
    let imgData = tctx.getImageData(0, 0, tw, th);
    let px = imgData.data;

    // Apply thermal palette at reduced resolution
    for (let i = 0; i < px.length; i += 4) {
        let lum = (0.299 * px[i] + 0.587 * px[i+1] + 0.114 * px[i+2]) / 255;
        let pos = lum * (heatmap.length - 1);
        let lo = Math.floor(pos), hi = Math.min(heatmap.length - 1, lo + 1);
        let t = pos - lo;
        let hr = heatmap[lo][0] * (1-t) + heatmap[hi][0] * t;
        let hg = heatmap[lo][1] * (1-t) + heatmap[hi][1] * t;
        let hb = heatmap[lo][2] * (1-t) + heatmap[hi][2] * t;
        px[i]   = Math.round(px[i] * (1-intensity) + hr * intensity);
        px[i+1] = Math.round(px[i+1] * (1-intensity) + hg * intensity);
        px[i+2] = Math.round(px[i+2] * (1-intensity) + hb * intensity);
    }
    tctx.putImageData(imgData, 0, 0);

    _thermalCacheFrame = frameCount;

    // Draw upscaled result (browser smooths it)
    drawingContext.drawImage(_thermalCache, videoX, videoY, videoW, videoH);
}

function applyGradientMap() {
    let c1 = hexToRGBArray(gradColor1);
    let c2 = hexToRGBArray(gradColor2);
    let c3 = hexToRGBArray(gradColor3);
    let mid = gradMidpoint / 100;
    let intensity = gradIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = (0.299*pixels[idx] + 0.587*pixels[idx+1] + 0.114*pixels[idx+2]) / 255;
            let t;
            let mr, mg, mb;
            if (lum <= mid) {
                t = mid > 0 ? lum / mid : 0;
                mr = c1[0]*(1-t) + c3[0]*t;
                mg = c1[1]*(1-t) + c3[1]*t;
                mb = c1[2]*(1-t) + c3[2]*t;
            } else {
                t = mid < 1 ? (lum - mid) / (1 - mid) : 1;
                mr = c3[0]*(1-t) + c2[0]*t;
                mg = c3[1]*(1-t) + c2[1]*t;
                mb = c3[2]*(1-t) + c2[2]*t;
            }
            pixels[idx]   = Math.round(pixels[idx]*(1-intensity) + mr*intensity);
            pixels[idx+1] = Math.round(pixels[idx+1]*(1-intensity) + mg*intensity);
            pixels[idx+2] = Math.round(pixels[idx+2]*(1-intensity) + mb*intensity);
        }
    }
}

function applyDuotone() {
    let s = hexToRGBArray(duoShadow);
    let h = hexToRGBArray(duoHighlight);
    let intensity = duoIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = (0.2126*pixels[idx] + 0.7152*pixels[idx+1] + 0.0722*pixels[idx+2]) / 255;
            // Smoothstep for smoother shadow/highlight transitions
            let t = lum * lum * (3 - 2 * lum);
            let mr = s[0]*(1-t) + h[0]*t;
            let mg = s[1]*(1-t) + h[1]*t;
            let mb = s[2]*(1-t) + h[2]*t;
            pixels[idx]   = Math.round(pixels[idx]*(1-intensity) + mr*intensity);
            pixels[idx+1] = Math.round(pixels[idx+1]*(1-intensity) + mg*intensity);
            pixels[idx+2] = Math.round(pixels[idx+2]*(1-intensity) + mb*intensity);
        }
    }
}

function applyEmboss() {
    let angleRad = embossAngle * Math.PI / 180;
    let strength = embossStrength / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let dx = Math.round(Math.cos(angleRad));
    let dy = Math.round(Math.sin(angleRad));
    // Work on a copy (reuse scratch buffer)
    let regionW = ex - sx, regionH = ey - sy;
    let buf = getScratchBuffer(regionW * regionH * 3);
    for (let ry = 0; ry < regionH; ry++) {
        for (let rx = 0; rx < regionW; rx++) {
            let idx = ((sx+rx) + (sy+ry) * totalW) * 4;
            let bi = (rx + ry * regionW) * 3;
            buf[bi] = pixels[idx]; buf[bi+1] = pixels[idx+1]; buf[bi+2] = pixels[idx+2];
        }
    }
    for (let ry = 1; ry < regionH-1; ry++) {
        for (let rx = 1; rx < regionW-1; rx++) {
            let idx = ((sx+rx) + (sy+ry) * totalW) * 4;
            let bi1 = ((rx+dx) + (ry+dy) * regionW) * 3;
            let bi2 = ((rx-dx) + (ry-dy) * regionW) * 3;
            if (embossColor) {
                // Color preserve: compute emboss as grayscale, blend with original colors
                let eGray = ((buf[bi1] - buf[bi2]) + (buf[bi1+1] - buf[bi2+1]) + (buf[bi1+2] - buf[bi2+2])) / 3;
                let factor = (eGray + 128) / 128; // 0..2 range: <1 darkens, >1 lightens
                pixels[idx]   = Math.round(pixels[idx]*(1-strength) + Math.max(0,Math.min(255,pixels[idx]*factor))*strength);
                pixels[idx+1] = Math.round(pixels[idx+1]*(1-strength) + Math.max(0,Math.min(255,pixels[idx+1]*factor))*strength);
                pixels[idx+2] = Math.round(pixels[idx+2]*(1-strength) + Math.max(0,Math.min(255,pixels[idx+2]*factor))*strength);
            } else {
                let er = buf[bi1] - buf[bi2] + 128;
                let eg = buf[bi1+1] - buf[bi2+1] + 128;
                let eb = buf[bi1+2] - buf[bi2+2] + 128;
                pixels[idx]   = Math.round(pixels[idx]*(1-strength) + Math.max(0,Math.min(255,er))*strength);
                pixels[idx+1] = Math.round(pixels[idx+1]*(1-strength) + Math.max(0,Math.min(255,eg))*strength);
                pixels[idx+2] = Math.round(pixels[idx+2]*(1-strength) + Math.max(0,Math.min(255,eb))*strength);
            }
        }
    }
}

function applyRGBShift() {
    let intensity = rgbShiftIntensity / 100;
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let rxOff = Math.round(rgbShiftRX * d * intensity);
    let ryOff = Math.round(rgbShiftRY * d * intensity);
    let bxOff = Math.round(rgbShiftBX * d * intensity);
    let byOff = Math.round(rgbShiftBY * d * intensity);
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            // Red channel offset
            let rsx = Math.max(sx, Math.min(ex-1, x + rxOff));
            let rsy = Math.max(sy, Math.min(ey-1, y + ryOff));
            pixels[idx] = original[(rsx + rsy * totalW) * 4];
            // Green stays
            // Blue channel offset
            let bsx = Math.max(sx, Math.min(ex-1, x + bxOff));
            let bsy = Math.max(sy, Math.min(ey-1, y + byOff));
            pixels[idx+2] = original[(bsx + bsy * totalW) * 4 + 2];
        }
    }
}

function applyLED() {
    let cellSz = Math.max(3, ledCellSize);
    let gap = Math.max(1, ledGap);
    let glowR = ledGlow / 100;
    let brightness = ledBrightness / 100;
    let d = pixelDensity();

    push();
    drawingContext.save();
    rectMode(CORNER);
    drawingContext.beginPath();
    drawingContext.rect(videoX, videoY, videoW, videoH);
    drawingContext.clip();

    // Black background
    fill(0);
    noStroke();
    rect(videoX, videoY, videoW, videoH);

    if (glowR > 0) {
        drawingContext.shadowBlur = cellSz * glowR * 0.5;
    }

    for (let y = Math.floor(videoY); y < videoY + videoH; y += cellSz + gap) {
        for (let x = Math.floor(videoX); x < videoX + videoW; x += cellSz + gap) {
            let px = Math.floor((x + cellSz/2) * d);
            let py = Math.floor((y + cellSz/2) * d);
            let idx = (px + py * width * d) * 4;
            if (idx < 0 || idx >= pixels.length - 3) continue;
            let r = Math.min(255, pixels[idx] * brightness);
            let g = Math.min(255, pixels[idx+1] * brightness);
            let b = Math.min(255, pixels[idx+2] * brightness);
            let c = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
            drawingContext.fillStyle = c;
            if (glowR > 0) drawingContext.shadowColor = c;
            drawingContext.beginPath();
            if (ledShape === 'circle') {
                drawingContext.arc(x + cellSz/2, y + cellSz/2, cellSz/2, 0, Math.PI * 2);
            } else {
                drawingContext.roundRect(x, y, cellSz, cellSz, cellSz * 0.15);
            }
            drawingContext.fill();
        }
    }
    drawingContext.shadowBlur = 0;
    drawingContext.restore();
    pop();
}

function applyCRT() {
    let d = pixelDensity();
    let totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);

    // Chromatic aberration on pixels
    if (crtChroma > 0) {
        let chrOff = Math.round(crtChroma * d);
        let original = getScratchBuffer(pixels.length);
        for (let y = sy; y < ey; y++) {
            let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
            original.set(pixels.subarray(start, end), start);
        }
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                let rSrc = Math.max(sx, Math.min(ex-1, x + chrOff));
                let bSrc = Math.max(sx, Math.min(ex-1, x - chrOff));
                pixels[idx] = original[(rSrc + y * totalW) * 4];
                pixels[idx+2] = original[(bSrc + y * totalW) * 4 + 2];
            }
        }
    }

    // Static noise overlay
    if (crtStatic > 0) {
        let noiseAmt = crtStatic / 100;
        for (let y = sy; y < ey; y += 2) {
            for (let x = sx; x < ex; x += 2) {
                if (Math.random() > noiseAmt * 0.3) continue;
                let idx = (x + y * totalW) * 4;
                let n = Math.round(Math.random() * 60 * noiseAmt);
                pixels[idx] = Math.min(255, pixels[idx] + n);
                pixels[idx+1] = Math.min(255, pixels[idx+1] + n);
                pixels[idx+2] = Math.min(255, pixels[idx+2] + n);
            }
        }
    }

    // Phosphor patterns — applied directly to pixel buffer for performance
    if (crtPhosphor !== 'none') {
        let phStr = crtGlow / 100;
        let cellW = 3;
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                let localX = (x - sx) % cellW;
                let pR = 1.0, pG = 1.0, pB = 1.0;
                if (crtPhosphor === 'shadow') {
                    // Shadow mask: RGB dots with slight bleed
                    if (localX === 0)      { pR = 1.0; pG = 0.15; pB = 0.15; }
                    else if (localX === 1)  { pR = 0.15; pG = 1.0; pB = 0.15; }
                    else                    { pR = 0.15; pG = 0.15; pB = 1.0; }
                } else if (crtPhosphor === 'aperture' || crtPhosphor === 'grille') {
                    // Aperture grille: vertical stripes
                    if (localX === 0)      { pR = 1.0; pG = 0.1; pB = 0.1; }
                    else if (localX === 1)  { pR = 0.1; pG = 1.0; pB = 0.1; }
                    else                    { pR = 0.1; pG = 0.1; pB = 1.0; }
                } else if (crtPhosphor === 'slot') {
                    // Slot mask with row offset
                    let rowOff = (Math.floor((y - sy) / 4) % 2);
                    let lx = ((x - sx) + rowOff) % cellW;
                    if (lx === 0)      { pR = 1.0; pG = 0.12; pB = 0.12; }
                    else if (lx === 1)  { pR = 0.12; pG = 1.0; pB = 0.12; }
                    else                { pR = 0.12; pG = 0.12; pB = 1.0; }
                }
                pixels[idx]   = Math.round(pixels[idx]   * (1 - phStr + phStr * pR));
                pixels[idx+1] = Math.round(pixels[idx+1] * (1 - phStr + phStr * pG));
                pixels[idx+2] = Math.round(pixels[idx+2] * (1 - phStr + phStr * pB));
            }
        }
    }

    // Scanlines + curvature corner darkening. These used to be drawn on the canvas, but this runs between
    // loadPixels() and updatePixels(), so updatePixels() wiped them and they never showed. Written into the
    // pixel buffer instead, same sizes and strengths as the old drawing (and as the GPU version's corners).
    let scanWeight = crtScanWeight;
    let lineH = Math.max(2, scanWeight + 1), lineOn = Math.max(1, scanWeight * 0.5);
    let scanMul = 1 - Math.min(1, 0.15 * scanWeight);
    let curv = crtCurvature > 5 ? crtCurvature / 100 : 0;
    if (scanWeight > 0 || curv > 0) {
        let cx = (sx + ex) / 2, cy = (sy + ey) / 2;
        let inner = Math.min(ex - sx, ey - sy) * 0.3;
        let outer = Math.max(ex - sx, ey - sy) * (0.55 + curv * 0.2);
        let span = Math.max(1, outer - inner);
        for (let y = sy; y < ey; y++) {
            let rowMul = (scanWeight > 0 && ((y - sy) / d) % lineH < lineOn) ? scanMul : 1;
            let dy = y - cy;
            for (let x = sx; x < ex; x++) {
                let m = rowMul;
                if (curv > 0) {
                    let dx = x - cx;
                    let t = (Math.sqrt(dx * dx + dy * dy) - inner) / span;
                    if (t > 0) {
                        t = Math.min(1, t);
                        m *= 1 - (t < 0.7 ? (t / 0.7) * curv * 0.3 : curv * 0.3 + (t - 0.7) / 0.3 * curv * 0.5);
                    }
                }
                if (m === 1) continue;
                let idx = (x + y * totalW) * 4;
                pixels[idx] = pixels[idx] * m; pixels[idx+1] = pixels[idx+1] * m; pixels[idx+2] = pixels[idx+2] * m;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Randomize / Reset helpers
// ---------------------------------------------------------------------------
function randomizeEffect(effectName) {
    let params = FX_PARAM_MAP[effectName];
    let defaults = FX_DEFAULTS[effectName];
    if (!params || !defaults) return;
    params.forEach(p => {
        let def = defaults[p.v];
        if (def === undefined) return;
        let val;
        if (typeof def === 'boolean') {
            val = Math.random() > 0.5;
        } else if (typeof def === 'string') {
            if (def.startsWith('#')) {
                // Random color
                val = '#' + Math.floor(Math.random()*16777215).toString(16).padStart(6,'0');
            } else {
                // Enum — pick from known options based on DOM buttons
                let btns = ['timewarp','datamosh','feedback','particlesphere'].includes(effectName) || (typeof BODY_EFFECTS !== 'undefined' && BODY_EFFECTS[effectName]) ? document.querySelectorAll('#' +
                    FX_UI_CONFIG[effectName].controls.find(c => String(c.setter).includes('=>'+p.v+'=')).cid + ' .selector-btn') :
                    document.querySelectorAll(`[data-effect="${effectName}"] .selector-btn, #fx-params-${effectName} .selector-btn, #fx-params-${effectName} .fx-shape-btn`);
                if (btns.length > 0) {
                    let options = Array.from(btns).map(b => b.dataset.value).filter(Boolean);
                    val = options[Math.floor(Math.random() * options.length)] || def;
                } else val = def;
            }
        } else {
            // Number — find slider to get min/max
            let sl = document.querySelector(`#fx-params-${effectName} input[type="range"]`);
            // Find the specific slider for this param
            let allSliders = document.querySelectorAll(`#fx-params-${effectName} input[type="range"]`);
            let matched = null;
            allSliders.forEach(s => {
                if (s.id && s.id.includes(p.v.replace(/([A-Z])/g, '-$1').toLowerCase())) matched = s;
            });
            if (!matched && typeof findParamControl === 'function') {
                let ctrl = findParamControl(effectName, p);
                if (ctrl) matched = document.getElementById(ctrl.sid) || { min: ctrl.min, max: ctrl.max, step: ctrl.step };
            }
            if (matched) {
                let min = parseFloat(matched.min), max = parseFloat(matched.max);
                val = min + Math.random() * (max - min);
                val = parseFloat(matched.step) < 1 ? Math.round(val * 10) / 10 : Math.round(val);
                let c = typeof findParamControl === 'function' ? findParamControl(effectName, p) : null;
                if (c && c.scale && c.scale !== 1) val = val / c.scale;   // slider shows 10x: write the real value
            } else {
                return;   // no slider to read a range from: leave this one as it is rather than guess
            }
        }
        p.s(val);
    });
    syncFxControlsForEffect(effectName);
}

function resetEffect(effectName) {
    let params = FX_PARAM_MAP[effectName];
    let defaults = FX_DEFAULTS[effectName];
    if (!params || !defaults) return;
    params.forEach(p => {
        if (defaults[p.v] !== undefined) p.s(defaults[p.v]);
    });
    syncFxControlsForEffect(effectName);
}

// Only a direct edit, reset, or preset should replace a sync baseline.
// Read back the setter's result so sliders in tenths keep their real units.
function rememberFxEdit(effectName, sliderId) {
    for (const cfg of [fxAudioSync[effectName], fxHandsSync[effectName]]) {
        if (cfg?._baseValue == null) continue;
        const param = FX_PARAM_MAP[effectName]?.[cfg.paramIndex];
        if (!param || (sliderId && findParamControl(effectName, param)?.sid !== sliderId)) continue;
        cfg._baseValue = param.g();
    }
}

function showMotionControls(id) {
    const index = id === 'datamosh' && datamoshStyle === 'live' ? 5 :
        id === 'feedback' && feedbackStyle === 'subject' ? 6 : 0;
    for (const c of FX_UI_CONFIG[id].controls) {
        if (!c.when) continue;
        const node = document.getElementById(c.sid || c.cid);
        const row = c.sid ? node.parentElement : node;
        row.style.display = c.when() ? '' : 'none';
        if (c.cid) row.previousElementSibling.style.display = c.when() ? 'block' : 'none';
    }
    for (const kind of ['async','hsync']) {
        const target = document.getElementById('fx-'+kind+'-param-'+id);
        if (!target) continue;
        for (const opt of target.options) opt.disabled = index ? +opt.value !== index : +opt.value >= 4;
        const cfg = kind === 'async' ? _ensureFxAudioSync(id) : _ensureFxHandsSync(id);
        if (index ? cfg.paramIndex !== index : cfg.paramIndex >= 4) {
            releaseFxControl(id,cfg);
            cfg.paramIndex = index;
            if (kind === 'async' && !cfg.enabled) cfg.band = index ? 'bass' : 'kick';
        }
        target.value = cfg.paramIndex;
        if (kind === 'async') syncFxAudioSyncUI(id);
    }
}

function showTimewarpControls() {
    for (const c of FX_UI_CONFIG.timewarp.controls) {
        if (!c.when) continue;
        const node = document.getElementById(c.sid || c.cid);
        if (!node) continue;
        const row = c.sid ? node.parentElement : node;
        row.style.display = c.when() ? '' : 'none';
        if (c.cid) row.previousElementSibling.style.display = c.when() ? 'block' : 'none';
    }
    const target = document.getElementById('fx-async-param-timewarp');
    if (!target) return;
    const delay = timewarpMode === 'delay';
    for (const opt of target.options) opt.disabled = (opt.value === '0') === delay;
    const cfg = _ensureFxAudioSync('timewarp');
    const index = delay ? 5 : 0;
    if (index !== cfg.paramIndex) {
        releaseFxControl('timewarp',cfg);
        cfg.paramIndex = index;
        if (!cfg.enabled) cfg.band = delay ? 'vocal' : 'kick';
        syncFxAudioSyncUI('timewarp');
    }
}

function syncFxControlsForEffect(effectName) {
    rememberFxEdit(effectName);
    let group = document.getElementById('fx-params-' + effectName);
    if (!group) return;
    // Address each declared control directly. A generic checkbox search also
    // changed the audio and gesture switches when an effect was reset.
    if (['datamosh','feedback'].includes(effectName)) showMotionControls(effectName);
    if (effectName === 'timewarp') showTimewarpControls();
    for (const control of FX_UI_CONFIG[effectName]?.controls || []) {
        const value = globalThis.HODPatch?.controlValue(effectName, control);
        if (value === undefined) continue;
        const node = document.getElementById(control.sid || control.cid || control.tid);
        if (!node) continue;
        if (control.type === 'toggle') node.checked = !!value;
        else if (control.type === 'selector' || control.type === 'shape') {
            for (const button of node.querySelectorAll('[data-value]')) {
                button.classList.toggle('active', button.dataset.value === String(value));
            }
        } else if (control.type === 'text') node.value = value;
        else if (control.type === 'slider' || control.type === 'color') {
            const raw = control.scale ? value * control.scale : value;
            node.style.removeProperty('--fx-live');
            node.value = raw;
            const paired = document.getElementById(control.vid || control.hid);
            if (paired) paired.value = raw;
        }
    }
}

// ---------------------------------------------------------------------------
// FX_HINTS — inline helper text for each effect (shown in FX card grid)
// ---------------------------------------------------------------------------
const FX_HINTS = {
    outline:'Print the edges in ink. Mids move Weight.',
    depthecho:'You stay sharp while older copies of you step back down a hall. Bass moves Distance.',
    gestures:'Your last few moves hang behind you as tinted cutouts. Bass moves Spread.',
    thermalwave:'Heat colours on you, a sound wave behind you. Mids raise the wave.',
    bluecarbon:'Your picture as a carbon copy, with blue shadows trailing off the page. Mids move Spread.',
    cityblocks:'The picture stands up as blocks, taller where it is brighter. Bass raises them.',
    feedback:'Masked Feedback leaves a Subject trail over the live room. Bass moves Drift.',
    datamosh:'Live Mosh carries old colour with movement. Bass moves Drag.',
    timewarp:'Choose Delay for Time Displacement. Try Wave or Time Delta. Audio Sync can bend the wave with the mids.',
    // Color
    sepia:'Warm brown vintage photo tone',
    tint:'Applies a single-color wash over the image',
    palette:'Remaps colors to a limited color palette',
    bricon:'Adjusts brightness and contrast',
    thermal:'Infrared heat-camera look',
    gradmap:'Maps brightness values to a color gradient',
    duotone:'Two-color tone mapping (shadows + highlights)',
    threshold:'Crushes image to pure black and white',
    exposure:'Simulates camera exposure compensation',
    colortemp:'Shifts white balance warmer or cooler',
    rgbgain:'Per-channel red, green, blue level adjustment',
    levels:'Input/output level curves like Photoshop Levels',
    colorbal:'Shifts color balance in shadows, midtones, highlights',
    colmatrix:'Cross-channel color mixing matrix',
    // Distortion
    chroma:'Splits RGB channels with offset — lens chromatic aberration',
    rgbshift:'Offsets red, green, blue channels independently',
    curve:'Barrel/pincushion lens distortion',
    wave:'Animated sine-wave warping',
    jitter:'Random per-frame position noise',
    mblur:'Directional blur simulating camera movement',
    emboss:'Raised relief texture effect',
    blursharp:'Gaussian blur or unsharp mask',
    modulate:'Oscillating parameter modulation',
    ripple:'Concentric circular wave distortion',
    swirl:'Spiral twist distortion from center',
    reedglass:'Vertical ribbed glass refraction',
    polar2rect:'Converts polar to rectangular coordinates',
    rect2polar:'Converts rectangular to polar coordinates',
    radblur:'Blur radiating from center',
    zoomblur:'Blur simulating a fast zoom',
    circblur:'Circular/rotational motion blur',
    elgrid:'Deformable mesh distortion',
    // Pattern
    bloom:'Soft glow around bright areas — cinematic highlight bleed',
    dither:'Adds noise pattern to reduce color banding',
    atkinson:'Classic Macintosh-style dithering algorithm',
    halftone:'Newspaper dot-screen printing effect',
    pxsort:'Glitch art — sorts pixel rows/columns by brightness',
    pixel:'Reduces resolution to chunky blocks',
    led:'Simulates an LED display panel',
    printstamp:'Letterpress/rubber stamp texture effect',
    y2kblue:'Early 2000s blue-tinted digital aesthetic',
    // Overlay
    ascii:'Full-frame ASCII character art conversion',
    glitch:'Random digital corruption artifacts',
    noise:'Film grain / static noise overlay',
    grain:'Organic photographic film grain texture',
    dots:'Dot pattern overlay',
    grid:'Grid line overlay',
    scanlines:'Horizontal CRT TV scanlines',
    vignette:'Darkened edges — vintage camera look',
    crt:'Full CRT television simulation',
    ntsc:'Analog NTSC video signal artifacts',
    stripe:'Repeating stripe pattern overlay',
    paperscan:'Photocopier / scanner texture',
    xerox:'High-contrast photocopy effect',
    grunge:'Dirty, worn texture overlay'
};

// ---------------------------------------------------------------------------
// buildFxPanel() — JS-generate the Effecto-style FX panel
// ---------------------------------------------------------------------------
function buildFxPanel() {
    const cats = ['color','distortion','pattern','overlay'];
    const catLabels = {color:'Color',distortion:'Distort',pattern:'Pattern',overlay:'Overlay'};

    // ── TAB BAR ──
    let tabBar = document.getElementById('fx-cat-tabs');
    tabBar.className = 'fx-tab-bar';
    cats.forEach(cat => {
        let btn = document.createElement('button');
        btn.className = 'fx-tab' + (cat === currentFxCat ? ' active' : '');
        btn.dataset.cat = cat;
        btn.style.setProperty('--tab-color', FX_CAT_COLORS[cat]);
        btn.innerHTML = `<span class="tab-dot"></span>${catLabels[cat]}<span class="tab-count"></span>`;
        btn.addEventListener('click', () => switchFxCategory(cat));
        tabBar.appendChild(btn);
    });

    // ── TAB SCROLL FADE ──
    const tabWrap = document.getElementById('fx-tab-bar-wrap');
    if (tabWrap) {
        const updateFades = () => {
            const sl = tabBar.scrollLeft;
            const maxScroll = tabBar.scrollWidth - tabBar.clientWidth;
            tabWrap.classList.toggle('fade-left', sl > 4);
            tabWrap.classList.toggle('fade-right', sl < maxScroll - 4);
        };
        tabBar.addEventListener('scroll', updateFades, { passive: true });
        requestAnimationFrame(updateFades);
    }

    // ── EFFECT CARD GRID ──
    let cardGrid = document.getElementById('fx-card-grid');
    // Build cards for ALL effects (shown/hidden per category)
    let fxFavorites; try { fxFavorites = JSON.parse(localStorage.getItem('blobfx-favorites') || '[]'); } catch(e) { fxFavorites = []; }
    for (let [effectName, cfg] of Object.entries(FX_UI_CONFIG)) {
        if (fxFolded(effectName)) continue;   // a type on another card (hod-families.js)
        let card = document.createElement('div');
        card.className = 'fx-card';
        card.dataset.effect = effectName;
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', cfg.label);
        card.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            card.click();
        });
        card.dataset.cat = FX_CATEGORIES[effectName];
        var catColor = FX_CAT_COLORS[FX_CATEGORIES[effectName]];
        card.style.setProperty('--cat-color', catColor);
        // Swatch preview strip (from FX_TILE_META lookup)
        var tileMeta = (typeof FX_TILE_META !== 'undefined') ? FX_TILE_META[effectName] : null;
        if (tileMeta && tileMeta.tones) {
            var preview = document.createElement('div');
            preview.className = 'fx-card-preview';
            preview.style.setProperty('--tone-a', tileMeta.tones[0]);
            preview.style.setProperty('--tone-b', tileMeta.tones[1]);
            card.appendChild(preview);
        }
        // Label
        var labelSpan = document.createElement('strong');
        labelSpan.textContent = cfg.label;
        card.appendChild(labelSpan);
        // Subtitle
        if (tileMeta && tileMeta.subtitle) {
            var sub = document.createElement('span');
            sub.className = 'fx-card-subtitle';
            sub.textContent = tileMeta.subtitle;
            card.appendChild(sub);
        }
        if (FX_HINTS[effectName]) card.title = FX_HINTS[effectName];
        // Audio sync badge
        let audioBadge = document.createElement('span');
        audioBadge.className = 'fx-audio-badge';
        audioBadge.textContent = '\u266B'; // ♫
        card.appendChild(audioBadge);
        // Favorite star
        let star = document.createElement('span');
        star.className = 'fx-fav' + (fxFavorites.includes(effectName) ? ' starred' : '');
        star.textContent = '\u2605';
        star.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleFxFavorite(effectName);
        });
        card.appendChild(star);
        card.addEventListener('mousedown', e => {
            if (e.button !== 0 || e.target.closest('.fx-fav') || card.hasAttribute('aria-disabled') ||
                ui.tlContainer.classList.contains('hidden')) return;
            fxDragState = { effect: effectName, cat: FX_CATEGORIES[effectName],
                startX: e.clientX, startY: e.clientY, dragging: false, origin: card };
        });
        card.addEventListener('click', () => selectFxEffect(fxCardTarget(effectName), { edit: true }));
        cardGrid.appendChild(card);
    }
    buildFxFavoritesRow();

    // ── FX SEARCH ──
    const searchInput = document.getElementById('fx-search');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            const q = searchInput.value.trim().toLowerCase();
            const cards = document.querySelectorAll('#fx-card-grid .fx-card');
            if (!q) {
                // Restore normal category view
                cards.forEach(card => {
                    card.style.display = card.dataset.cat === currentFxCat ? '' : 'none';
                });
                return;
            }
            // Show matches across ALL categories
            cards.forEach(card => {
                const match = fxMembers(card.dataset.effect).some(id => [FX_HINTS[id], FX_SEARCH_NAMES[id], (FX_UI_CONFIG[id] || {}).label, id]
                        .some(text => (text || '').toLowerCase().includes(q))) ||
                    (card.dataset.effect === 'timewarp' && 'time displacement delay time delta'.includes(q));
                card.style.display = match ? '' : 'none';
            });
        });
        // Clear search on Escape
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                searchInput.value = '';
                searchInput.dispatchEvent(new Event('input'));
                searchInput.blur();
            }
        });
    }

    // ── DROPDOWN ROW (compact toggle/drag controls) ──
    let selRow = document.getElementById('fx-selector-row');
    selRow.className = 'fx-dropdown-row';
    let sel = document.createElement('select');
    sel.id = 'fx-effect-select';
    sel.className = 'fx-dropdown-select';
    sel.style.display = 'none'; // Hidden — cards replace it
    sel.addEventListener('change', () => selectFxEffect(sel.value));
    let onBtn = document.createElement('button');
    onBtn.className = 'fx-on-btn';
    onBtn.id = 'fx-on-btn';
    onBtn.innerHTML = '<svg class="eye-open" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>' +
        '<svg class="eye-closed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    onBtn.title = 'Toggle effect on/off';
    onBtn.addEventListener('click', () => toggleCurrentFxEffect());
    let dragH = document.createElement('div');
    dragH.className = 'fx-drag-handle';
    dragH.title = 'Drag to timeline';
    dragH.innerHTML = '&#x2630;';
    dragH.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !currentViewedEffect) return;
        fxDragState = {
            effect: currentViewedEffect,
            cat: FX_CATEGORIES[currentViewedEffect],
            startX: e.clientX,
            startY: e.clientY,
            dragging: false
        };
    });
    // Effect name label (replaces dropdown visually)
    let nameLabel = document.createElement('span');
    nameLabel.id = 'fx-effect-name-label';
    nameLabel.style.cssText = 'flex:1;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--color-text)';
    let removeBtn = document.createElement('button');
    removeBtn.className = 'fx-on-btn fx-remove-btn';
    removeBtn.id = 'fx-remove-btn';
    removeBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
    removeBtn.title = 'Remove effect';
    removeBtn.addEventListener('click', () => removeCurrentFxEffect());
    selRow.append(nameLabel, onBtn, removeBtn, dragH);

    // ── Split side toggle (visible only when split view is on) ──
    let splitSideRow = document.createElement('div');
    splitSideRow.id = 'fx-split-side-row';
    splitSideRow.style.cssText = 'display:none;margin:4px 0 2px;';
    let splitSideLabel = document.createElement('span');
    splitSideLabel.style.cssText = 'font-size:9px;font-weight:600;color:var(--text-muted,#A899C2);margin-right:6px;';
    splitSideLabel.textContent = 'Apply to';
    splitSideRow.appendChild(splitSideLabel);
    let splitSideBtns = document.createElement('div');
    splitSideBtns.className = 'selector-row';
    splitSideBtns.id = 'fx-split-side-buttons';
    ['left','right','both'].forEach(val => {
        let btn = document.createElement('button');
        btn.className = 'selector-btn' + (val === 'both' ? ' active' : '');
        btn.dataset.value = val;
        btn.textContent = val.toUpperCase();
        btn.addEventListener('click', () => {
            splitFxSide = val;
            splitSideBtns.querySelectorAll('.selector-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        });
        splitSideBtns.appendChild(btn);
    });
    splitSideRow.appendChild(splitSideBtns);
    selRow.after(splitSideRow);

    // ── PARAM GROUPS (generate all, show one at a time) ──
    let container = document.getElementById('fx-params-container');
    for (let [effectName, cfg] of Object.entries(FX_UI_CONFIG)) {
        let group = document.createElement('div');
        group.className = 'fx-param-group';
        group.id = 'fx-params-' + effectName;

        // Inline hint text
        if (FX_HINTS[effectName]) {
            let hint = document.createElement('span');
            hint.className = 'hint-text';
            hint.textContent = FX_HINTS[effectName];
            hint.style.marginBottom = '4px';
            group.appendChild(hint);
        }

        // Header with randomize/reset
        if (cfg.hasRandomize) {
            let hdr = document.createElement('div');
            hdr.className = 'fx-param-header';
            let titleSpan = document.createElement('span');
            titleSpan.className = 'fx-param-title';
            titleSpan.textContent = cfg.label;
            hdr.appendChild(titleSpan);
            let randBtn = document.createElement('button');
            randBtn.className = 'fx-action-btn';
            randBtn.dataset.action = 'randomize';
            randBtn.dataset.effect = effectName;
            randBtn.title = 'Randomize';
            randBtn.innerHTML = '&#x1F3B2;';
            hdr.appendChild(randBtn);
            let resetBtn = document.createElement('button');
            resetBtn.className = 'fx-action-btn';
            resetBtn.dataset.action = 'reset';
            resetBtn.dataset.effect = effectName;
            resetBtn.title = 'Reset';
            resetBtn.innerHTML = '&#x21BB;';
            hdr.appendChild(resetBtn);
            group.appendChild(hdr);
        }

        if (fxFamily(effectName)) group.appendChild(fxTypeRow(effectName));

        // Controls
        cfg.controls.forEach(ctrl => {
            if (ctrl.type === 'slider') {
                let row = document.createElement('div');
                row.className = 'fx-inline-slider';
                let sliderLabel = document.createElement('span');
                sliderLabel.className = 'fx-slider-label';
                sliderLabel.textContent = ctrl.label;
                row.appendChild(sliderLabel);
                let rangeInput = document.createElement('input');
                rangeInput.type = 'range';
                rangeInput.id = ctrl.sid;
                rangeInput.min = ctrl.min;
                rangeInput.max = ctrl.max;
                rangeInput.step = ctrl.step;
                // Init to current value from FX_DEFAULTS if available, else ctrl.min
                let initVal = ctrl.min;
                if (typeof FX_DEFAULTS !== 'undefined' && FX_DEFAULTS[effectName]) {
                    let setStr = ctrl.setter.toString();
                    let m = setStr.match(/=>(\w+)=/);
                    if (m && FX_DEFAULTS[effectName][m[1]] !== undefined) {
                        initVal = FX_DEFAULTS[effectName][m[1]] * (ctrl.scale || 1);
                    }
                }
                rangeInput.value = initVal;
                row.appendChild(rangeInput);
                let numInput = document.createElement('input');
                numInput.type = 'number';
                numInput.className = 'value-input';
                numInput.id = ctrl.vid;
                numInput.value = initVal;
                row.appendChild(numInput);
                group.appendChild(row);
            } else if (ctrl.type === 'selector') {
                let lbl = document.createElement('label');
                lbl.textContent = ctrl.label;
                lbl.style.fontSize = '9px';
                lbl.style.fontWeight = '600';
                lbl.style.color = 'var(--text-muted)';
                lbl.style.marginTop = '4px';
                lbl.style.display = 'block';
                group.appendChild(lbl);
                let row = document.createElement('div');
                row.className = 'selector-row';
                row.id = ctrl.cid;
                if (ctrl.cid === 'timewarp-map-buttons') row.style.flexWrap = 'wrap';
                ctrl.opts.forEach((opt, i) => {
                    let btn = document.createElement('button');
                    btn.className = 'selector-btn' + (i === 0 ? ' active' : '');
                    btn.dataset.value = opt.v;
                    btn.textContent = opt.l;
                    row.appendChild(btn);
                });
                group.appendChild(row);
            } else if (ctrl.type === 'text') {
                let lbl = document.createElement('label');
                lbl.textContent = ctrl.label;
                lbl.htmlFor = ctrl.cid;
                lbl.style.cssText = 'font-size:9px;font-weight:600;color:var(--text-muted);margin-top:4px;display:block';
                let field = document.createElement('input');
                field.type = 'text';
                field.id = ctrl.cid;
                field.className = 'fx-hex-input';
                field.style.cssText = 'width:100%;box-sizing:border-box;text-transform:none';
                field.maxLength = ctrl.maxLength || 24;
                field.autocomplete = 'off';
                field.value = Object.values(FX_DEFAULTS[effectName] || {}).find(v => typeof v === 'string' && !v.startsWith('#')) || '';
                group.append(lbl, field);
            } else if (ctrl.type === 'color') {
                let lbl = document.createElement('label');
                lbl.textContent = ctrl.label;
                lbl.style.fontSize = '9px';
                lbl.style.fontWeight = '600';
                lbl.style.color = 'var(--text-muted)';
                lbl.style.marginTop = '4px';
                lbl.style.display = 'block';
                group.appendChild(lbl);
                let picker = document.createElement('div');
                picker.className = 'fx-color-picker';
                let defColor = '#000000';
                // Find default from FX_DEFAULTS
                let defs = FX_DEFAULTS[effectName];
                if (defs) {
                    for (let k of Object.keys(defs)) {
                        if (typeof defs[k] === 'string' && defs[k].startsWith('#') &&
                            k.toLowerCase().includes(ctrl.cid.split('-').pop().replace('color',''))) {
                            defColor = defs[k]; break;
                        }
                    }
                    // Fallback: match by order
                    if (defColor === '#000000') {
                        let colorKeys = Object.keys(defs).filter(k => typeof defs[k] === 'string' && defs[k].startsWith('#'));
                        let colorIdx = cfg.controls.filter(c => c.type === 'color').indexOf(ctrl);
                        if (colorKeys[colorIdx]) defColor = defs[colorKeys[colorIdx]];
                    }
                }
                picker.innerHTML = `<input type="color" class="fx-color-input" id="${ctrl.cid}" value="${defColor}">` +
                    `<input type="text" class="fx-hex-input" id="${ctrl.hid}" value="${defColor}" maxlength="7">`;
                group.appendChild(picker);
            } else if (ctrl.type === 'shape') {
                let lbl = document.createElement('label');
                lbl.textContent = ctrl.label;
                lbl.style.cssText = 'font-size:9px;font-weight:600;color:var(--text-muted);margin-top:4px;display:block';
                group.appendChild(lbl);
                let row = document.createElement('div');
                row.className = 'fx-shape-selector';
                row.id = ctrl.cid;
                ctrl.opts.forEach((opt, i) => {
                    let btn = document.createElement('button');
                    btn.className = 'fx-shape-btn' + (i === 0 ? ' active' : '');
                    btn.dataset.value = opt.v;
                    btn.title = opt.t;
                    btn.textContent = opt.icon;
                    row.appendChild(btn);
                });
                group.appendChild(row);
            } else if (ctrl.type === 'swatch') {
                let lbl = document.createElement('label');
                lbl.textContent = ctrl.label;
                lbl.style.cssText = 'font-size:9px;font-weight:600;color:var(--text-muted);margin-top:4px;display:block';
                group.appendChild(lbl);
                let grid = document.createElement('div');
                grid.className = 'fx-swatch-grid';
                grid.id = ctrl.cid;
                ctrl.swatches.forEach((sw, i) => {
                    let div = document.createElement('div');
                    div.className = 'fx-swatch' + (i === 0 ? ' active' : '');
                    div.dataset.ink = sw.ink;
                    div.dataset.paper = sw.paper;
                    div.title = sw.t;
                    div.style.background = `linear-gradient(135deg,${sw.ink} 50%,${sw.paper} 50%)`;
                    grid.appendChild(div);
                });
                group.appendChild(grid);
            } else if (ctrl.type === 'toggle') {
                let row = document.createElement('div');
                row.className = 'fx-toggle-row';
                let toggleLabel = document.createElement('label');
                toggleLabel.style.cssText = 'font-size:9px;font-weight:600;color:var(--text-muted)';
                toggleLabel.textContent = ctrl.label;
                row.appendChild(toggleLabel);
                let switchLabel = document.createElement('label');
                switchLabel.className = 'fx-toggle-switch';
                switchLabel.innerHTML = `<input type="checkbox" id="${ctrl.tid}"><span class="toggle-slider"></span>`;
                row.appendChild(switchLabel);
                group.appendChild(row);
            }
        });
        // ── AUDIO SYNC SECTION ──
        buildFxAudioSyncSection(effectName, group);
        // ── HAND SYNC SECTION ──
        if (typeof buildFxHandsSyncSection === 'function') buildFxHandsSyncSection(effectName, group);
        container.appendChild(group);
    }

    // Sync all controls with current global values
    for (let name of Object.keys(FX_UI_CONFIG)) {
        syncFxControlsForEffect(name);
    }

    // Set initial state
    switchFxCategory('color');

    // Post Process add button
    let ppAddBtn = document.getElementById('fx-pp-add');
    if (ppAddBtn) {
        ppAddBtn.addEventListener('click', () => {
            if (currentViewedEffect && !activeEffects.has(currentViewedEffect)) {
                activeEffects.add(currentViewedEffect);
                updateEffectCardStates();
                updateFxOnButton();
                updateDropdownMarkers();
                updatePostProcessList();
            }
        });
    }
}

const FX_TAB_DESCS = {
    color: 'Color grading and tonal adjustments',
    distortion: 'Geometric warping and displacement effects',
    pattern: 'Stylized rendering and pixel manipulation',
    overlay: 'Texture layers and screen effects stacked on top'
};

function switchFxCategory(cat) {
    currentFxCat = cat;
    // Clear search when switching categories
    const searchInput = document.getElementById('fx-search');
    if (searchInput && searchInput.value) { searchInput.value = ''; }
    // Update tab active state
    document.querySelectorAll('.fx-tab').forEach(t => t.classList.toggle('active', t.dataset.cat === cat));

    // Update FX tab description
    let descEl = document.getElementById('fx-tab-desc');
    if (!descEl) {
        descEl = document.createElement('span');
        descEl.id = 'fx-tab-desc';
        descEl.className = 'tab-desc';
        const tabBar = document.getElementById('fx-cat-tabs');
        if (tabBar) tabBar.after(descEl);
    }
    descEl.textContent = FX_TAB_DESCS[cat] || '';

    // Show/hide FX content views
    const fxEffectsView = document.getElementById('fx-effects-view');
    const fxPresetsView = document.getElementById('fx-presets-view');
    const fxViewSwitcher = document.getElementById('fx-view-switcher');
    if (fxViewSwitcher) fxViewSwitcher.style.display = '';
    const activeView = document.querySelector('.fx-view-btn.active');
    const viewMode = activeView ? activeView.dataset.view : 'effects';
    if (fxEffectsView) fxEffectsView.style.display = viewMode === 'effects' ? '' : 'none';
    if (fxPresetsView) fxPresetsView.style.display = viewMode === 'presets' ? '' : 'none';
    if (typeof updatePostProcessList === 'function') updatePostProcessList();

    // Show/hide cards per category
    document.querySelectorAll('#fx-card-grid .fx-card').forEach(card => {
        card.style.display = card.dataset.cat === cat ? '' : 'none';
    });
    // Populate hidden dropdown (for internal state tracking)
    let sel = document.getElementById('fx-effect-select');
    let effects = getEffectsForCategory(cat);
    if (sel) {
        sel.innerHTML = '';
        effects.forEach(name => {
            let opt = document.createElement('option');
            opt.value = name;
            let cfg = FX_UI_CONFIG[name];
            opt.textContent = cfg ? cfg.label : name.toUpperCase();
            sel.appendChild(opt);
        });
    }
    // Select first effect or keep current if it's in this category
    if (effects.includes(currentViewedEffect)) {
        if (sel) sel.value = currentViewedEffect;
    } else {
        currentViewedEffect = effects[0];
        if (sel) sel.value = effects[0];
    }
    showFxParams(currentViewedEffect);
    updateFxOnButton();
    updateCardHighlights();
}

function selectFxEffect(name, options = {}) {
    // Click again on active+viewed effect → deselect (toggle off)
    if (!options.edit && name === currentViewedEffect && activeEffects.has(name)) {
        activeEffects.delete(name);
        hiddenEffects.delete(name);
        currentViewedEffect = null;
        window.HODWorkspace?.browse();
        hideFxParams();
        updateFxOnButton();
        updateCardHighlights();
        updateEffectCardStates();
        updateDropdownMarkers();
        updatePostProcessList();
        let lbl = document.getElementById('fx-effect-name-label');
        if (lbl) lbl.textContent = '';
        if (typeof renderGuide === 'function') renderGuide();
        if (typeof renderCanvasOverlay === 'function') renderCanvasOverlay();
        if (typeof updatePanelBadges === 'function') updatePanelBadges();
        return;
    }
    currentViewedEffect = name;
    // Switch to the correct category if needed
    let cat = FX_CATEGORIES[name];
    if (cat && cat !== currentFxCat) switchFxCategory(cat);
    globalThis.HODLooks?.prepare(name);
    window.HODWorkspace?.tune(name);
    // Auto-activate on select (click-to-apply)
    if (!activeEffects.has(name)) activeEffects.add(name);
    showFxParams(name);
    updateFxOnButton();
    updateCardHighlights();
    updateEffectCardStates();
    updateDropdownMarkers();
    updatePostProcessList();
    // Update name label
    let lbl = document.getElementById('fx-effect-name-label');
    let cfg = FX_UI_CONFIG[name];
    if (lbl && cfg) lbl.textContent = cfg.label;
    if (typeof renderGuide === 'function') renderGuide();
    if (typeof renderCanvasOverlay === 'function') renderCanvasOverlay();
    if (typeof updatePanelBadges === 'function') updatePanelBadges();
}

function cycleFxEffect(dir) {
    let effects = getEffectsForCategory(currentFxCat);
    let idx = effects.indexOf(currentViewedEffect);
    idx = (idx + dir + effects.length) % effects.length;
    currentViewedEffect = effects[idx];
    // Cycling does NOT auto-enable — user must explicitly toggle via eye button
    let sel = document.getElementById('fx-effect-select');
    if (sel) sel.value = currentViewedEffect;
    showFxParams(currentViewedEffect);
    updateFxOnButton();
    updateCardHighlights();
    updateEffectCardStates();
    updateDropdownMarkers();
    updatePostProcessList();
    let lbl = document.getElementById('fx-effect-name-label');
    let cfg = FX_UI_CONFIG[currentViewedEffect];
    if (lbl && cfg) lbl.textContent = cfg.label;
}

function toggleCurrentFxEffect() {
    if (!currentViewedEffect) return;
    if (activeEffects.has(currentViewedEffect)) {
        activeEffects.delete(currentViewedEffect);
    } else {
        activeEffects.add(currentViewedEffect);
    }
    updateEffectCardStates();
    updateFxOnButton();
    updateDropdownMarkers();
    updatePostProcessList();
    updateCardHighlights();
}

function showFxParams(effectName) {
    // Hide all param groups, show the selected one
    document.querySelectorAll('#fx-params-container .fx-param-group').forEach(g => {
        g.classList.toggle('visible', g.id === 'fx-params-' + effectName);
    });
}

function hideFxParams() {
    // Hide all param groups
    document.querySelectorAll('#fx-params-container .fx-param-group').forEach(g => {
        g.classList.remove('visible');
    });
}

function removeCurrentFxEffect() {
    if (!currentViewedEffect) return;
    activeEffects.delete(currentViewedEffect);
    hiddenEffects.delete(currentViewedEffect);
    updateEffectCardStates();
    updateFxOnButton();
    updateDropdownMarkers();
    updatePostProcessList();
    updateCardHighlights();
}

function updateFxOnButton() {
    let btn = document.getElementById('fx-on-btn');
    if (!btn) return;
    // No effect viewed (deselected) — clear the active state instead of leaving it stuck on
    if (!currentViewedEffect) { btn.classList.remove('active'); return; }
    let isActive = activeEffects.has(currentViewedEffect);
    btn.classList.toggle('active', isActive);
    let catColor = FX_CAT_COLORS[FX_CATEGORIES[currentViewedEffect]] || '#6C5CE7';
    btn.style.setProperty('--cat-color', catColor);
}

function updateCardHighlights() {
    let audioActive = audioLoaded && (audioPlaying || micActive || videoAudioActive);
    document.querySelectorAll('#fx-card-grid .fx-card, #fx-favorites-row .fx-card').forEach(card => {
        let name = card.dataset.effect;
        // A card in the grid stands for its whole family; a favourite stands for itself.
        let ids = card.closest('#fx-card-grid') ? fxMembers(name) : [name];
        card.classList.toggle('viewing', ids.includes(currentViewedEffect));
        card.classList.toggle('active-effect', ids.some(id => activeEffects.has(id)));
        // Audio sync badge
        let synced = ids.some(id => fxAudioSync[id] && fxAudioSync[id].enabled);
        card.classList.toggle('has-audio-sync', !!synced);
        let badge = card.querySelector('.fx-audio-badge');
        if (badge) badge.classList.toggle('pulsing', !!synced && audioActive);
    });
}

function toggleFxFavorite(effectName) {
    let favs; try { favs = JSON.parse(localStorage.getItem('blobfx-favorites') || '[]'); } catch(e) { favs = []; }
    let idx = favs.indexOf(effectName);
    if (idx >= 0) favs.splice(idx, 1);
    else favs.push(effectName);
    localStorage.setItem('blobfx-favorites', JSON.stringify(favs));
    // Update star icons in card grid
    document.querySelectorAll('#fx-card-grid .fx-card').forEach(card => {
        if (card.dataset.effect === effectName) {
            let star = card.querySelector('.fx-fav');
            if (star) star.classList.toggle('starred', favs.includes(effectName));
        }
    });
    buildFxFavoritesRow();
}

function buildFxFavoritesRow() {
    let row = document.getElementById('fx-favorites-row');
    if (!row) return;
    row.innerHTML = '';
    let favs; try { favs = JSON.parse(localStorage.getItem('blobfx-favorites') || '[]'); } catch(e) { favs = []; }
    favs.forEach(name => {
        let cfg = FX_UI_CONFIG[name];
        if (!cfg) return;
        let card = document.createElement('div');
        card.className = 'fx-card';
        card.dataset.effect = name;
        card.style.setProperty('--cat-color', FX_CAT_COLORS[FX_CATEGORIES[name]]);
        card.textContent = cfg.label;
        card.classList.toggle('viewing', name === currentViewedEffect);
        card.classList.toggle('active-effect', activeEffects.has(name));
        let synced = fxAudioSync[name] && fxAudioSync[name].enabled;
        card.classList.toggle('has-audio-sync', !!synced);
        let audioBadge = document.createElement('span');
        audioBadge.className = 'fx-audio-badge' + (synced ? ' pulsing' : '');
        audioBadge.textContent = '\u266B';
        card.appendChild(audioBadge);
        card.addEventListener('click', () => selectFxEffect(name, { edit: true }));
        row.appendChild(card);
    });
}

// ---------------------------------------------------------------------------
// PRESETS — apply, save, delete, UI
// ---------------------------------------------------------------------------
function applyPreset(presetKey, isCustom) {
    let preset = isCustom ? getCustomPresets()[presetKey] : FX_PRESETS[presetKey];
    if (!preset) return;

    // 1. Clear all active effects and reset them
    [...activeEffects].forEach(name => resetEffect(name));
    activeEffects.clear();
    // Also clear hidden-effect state so a preset can't re-add an effect that stays invisible
    if (typeof hiddenEffects !== 'undefined' && hiddenEffects) hiddenEffects.clear();

    // 2. Apply each effect in the preset
    for (let [effectName, params] of Object.entries(preset.effects)) {
        // Set parameters via FX_PARAM_MAP
        let paramMap = FX_PARAM_MAP[effectName];
        if (paramMap) {
            paramMap.forEach(p => {
                if (params[p.v] !== undefined) p.s(params[p.v]);
                else if (['timewarp','datamosh','feedback','particlesphere'].includes(effectName) ||
                    (typeof BODY_EFFECTS !== 'undefined' && BODY_EFFECTS[effectName])) p.s(FX_DEFAULTS[effectName][p.v]);
            });
        }
        // Activate the effect
        activeEffects.add(effectName);
        // Sync UI controls
        syncFxControlsForEffect(effectName);
    }

    // 3. Update state
    currentPreset = presetKey;

    // Sync viewed effect to first effect in preset so panel shows relevant controls
    let presetEffects = Object.keys(preset.effects);
    if (presetEffects.length > 0) {
        currentViewedEffect = presetEffects[0];
        showFxParams(currentViewedEffect);
    }

    // 4. Update all UI
    updateEffectCardStates();
    updateFxOnButton();
    updateDropdownMarkers();
    updatePostProcessList();
    updateCardHighlights();
    updatePresetActiveIndicator();
    updatePresetCardHighlights();
}

function clearPreset() {
    // Reset all active effects to defaults, then deactivate
    [...activeEffects].forEach(name => resetEffect(name));
    activeEffects.clear();
    currentPreset = null;
    updateEffectCardStates();
    updateFxOnButton();
    updateDropdownMarkers();
    updatePostProcessList();
    updateCardHighlights();
    updatePresetActiveIndicator();
    updatePresetCardHighlights();
}

function captureCurrentState() {
    // Snapshot all active effects + their current parameter values
    let snapshot = {};
    activeEffects.forEach(name => {
        let paramMap = FX_PARAM_MAP[name];
        if (!paramMap) return;
        snapshot[name] = {};
        paramMap.forEach((p, i) => { snapshot[name][p.v] = HODPatch.baseValue(name, i); });
    });
    return snapshot;
}

function saveCustomPreset(name) {
    if (!name || activeEffects.size === 0) return;
    let presets = getCustomPresets();
    let key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (presets[key] && !confirm(`Preset "${presets[key].name}" already exists. Overwrite?`)) return;
    presets[key] = {
        name: name,
        category: 'custom',
        desc: 'Custom preset',
        effects: captureCurrentState()
    };
    localStorage.setItem('blobfx-presets', JSON.stringify(presets));
    currentPreset = key;
    buildPresetCustomGrid();
    updatePresetActiveIndicator();
    updatePresetCardHighlights();
}

function deleteCustomPreset(key) {
    let presets = getCustomPresets();
    delete presets[key];
    localStorage.setItem('blobfx-presets', JSON.stringify(presets));
    if (currentPreset === key) currentPreset = null;
    buildPresetCustomGrid();
    updatePresetActiveIndicator();
    updatePresetCardHighlights();
}

function getCustomPresets() {
    try {
        let raw = localStorage.getItem('blobfx-presets');
        if (!raw) return {};
        let parsed = JSON.parse(raw);
        // Guard against non-object values that could crash preset UI
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed;
    } catch (e) {
        console.warn('[presets] Failed to parse custom presets from localStorage, resetting:', e);
        return {};
    }
}

// ── Preset UI builders ──
let currentPresetCat = 'all';

function buildPresetPanel() {
    // Category pills
    let catTabs = document.getElementById('fx-preset-cat-tabs');
    if (!catTabs) return;
    catTabs.innerHTML = '';
    FX_PRESET_CATEGORIES.forEach(cat => {
        let btn = document.createElement('button');
        btn.className = 'fx-preset-cat-btn' + (cat === currentPresetCat ? ' active' : '');
        btn.dataset.cat = cat;
        if (FX_PRESET_CAT_COLORS[cat]) btn.style.setProperty('--preset-cat-color', FX_PRESET_CAT_COLORS[cat]);
        btn.textContent = FX_PRESET_CAT_LABELS[cat];
        btn.addEventListener('click', () => {
            currentPresetCat = cat;
            catTabs.querySelectorAll('.fx-preset-cat-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
            buildPresetGrid();
        });
        catTabs.appendChild(btn);
    });

    buildPresetGrid();
    buildPresetCustomGrid();
    updatePresetActiveIndicator();

    // Save button (use onclick to prevent duplicate listeners)
    let saveBtn = document.getElementById('fx-preset-save-btn');
    if (saveBtn) {
        saveBtn.onclick = () => {
            if (activeEffects.size === 0) { alert('No active effects to save as preset.'); return; }
            let name = prompt('Preset name:');
            if (name && name.trim()) saveCustomPreset(name.trim());
        };
    }
}

function buildPresetGrid() {
    let grid = document.getElementById('fx-preset-grid');
    if (!grid) return;
    grid.innerHTML = '';

    for (let [key, preset] of Object.entries(FX_PRESETS)) {
        if (currentPresetCat !== 'all' && preset.category !== currentPresetCat) continue;
        let card = createPresetCard(key, preset, false);
        if (card) grid.appendChild(card);
    }
    updatePresetCardHighlights();
}

function buildPresetCustomGrid() {
    let grid = document.getElementById('fx-preset-custom-grid');
    if (!grid) return;
    grid.innerHTML = '';

    let customs = getCustomPresets();
    for (let [key, preset] of Object.entries(customs)) {
        if (!_isValidPreset(preset)) {
            console.warn('[presets] Skipping malformed custom preset:', key);
            continue;
        }
        let card = createPresetCard(key, preset, true);
        if (card) grid.appendChild(card);
    }
    updatePresetCardHighlights();
}

// Shape validator for preset entries — guards against localStorage poisoning
function _isValidPreset(p) {
    return p && typeof p === 'object' && !Array.isArray(p) &&
        typeof p.name === 'string' &&
        p.effects && typeof p.effects === 'object' && !Array.isArray(p.effects);
}

function createPresetCard(key, preset, isCustom) {
    // Defensive guard — also called with trusted FX_PRESETS but bails safely on bad data
    if (!preset || typeof preset !== 'object' || !preset.effects || typeof preset.effects !== 'object') {
        return null;
    }

    let card = document.createElement('div');
    card.className = 'fx-preset-card' + (isCustom ? ' custom-preset' : '');
    card.dataset.preset = key;
    card.dataset.custom = isCustom ? '1' : '0';
    let catColor = FX_PRESET_CAT_COLORS[preset.category] || '#6C5CE7';
    card.style.setProperty('--preset-cat-color', catColor);

    let effectNames = Object.keys(preset.effects).map(e => {
        let cfg = FX_UI_CONFIG[e];
        return cfg ? cfg.label : e;
    });

    // Build card content safely — use textContent for user-supplied strings to prevent XSS
    let nameDiv = document.createElement('div');
    nameDiv.className = 'fx-preset-card-name';
    nameDiv.textContent = preset.name;
    let descDiv = document.createElement('div');
    descDiv.className = 'fx-preset-card-desc';
    descDiv.textContent = preset.desc || '';
    let effectsDiv = document.createElement('div');
    effectsDiv.className = 'fx-preset-card-effects';
    effectNames.forEach(n => { let s = document.createElement('span'); s.textContent = n; effectsDiv.appendChild(s); });
    card.appendChild(nameDiv);
    card.appendChild(descDiv);
    card.appendChild(effectsDiv);
    if (isCustom) {
        let delSpan = document.createElement('span');
        delSpan.className = 'fx-preset-delete';
        delSpan.title = 'Delete preset';
        delSpan.innerHTML = '&times;';
        card.appendChild(delSpan);
    }

    card.addEventListener('click', (e) => {
        if (e.target.classList.contains('fx-preset-delete')) return;
        applyPreset(key, isCustom);
    });

    if (isCustom) {
        let del = card.querySelector('.fx-preset-delete');
        if (del) del.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteCustomPreset(key);
        });
    }

    return card;
}

function updatePresetActiveIndicator() {
    let indicator = document.getElementById('fx-preset-active');
    if (!indicator) return;
    if (!currentPreset) {
        indicator.style.display = 'none';
        return;
    }
    let preset = FX_PRESETS[currentPreset] || (getCustomPresets()[currentPreset]);
    if (!preset) { indicator.style.display = 'none'; return; }
    indicator.style.display = 'flex';
    let nameSpan = document.createElement('span');
    nameSpan.textContent = '\u2605 ' + preset.name;
    let clearBtn = document.createElement('button');
    clearBtn.className = 'fx-preset-active-clear';
    clearBtn.title = 'Clear preset';
    clearBtn.textContent = 'Clear';
    indicator.innerHTML = '';
    indicator.appendChild(nameSpan);
    indicator.appendChild(clearBtn);
    clearBtn.addEventListener('click', clearPreset);
}

function updatePresetCardHighlights() {
    document.querySelectorAll('.fx-preset-card').forEach(card => {
        card.classList.toggle('active-preset', card.dataset.preset === currentPreset);
    });
}

function switchFxView(view) {
    let effectsView = document.getElementById('fx-effects-view');
    let presetsView = document.getElementById('fx-presets-view');
    if (!effectsView || !presetsView) return;
    effectsView.style.display = view === 'effects' ? '' : 'none';
    presetsView.style.display = view === 'presets' ? '' : 'none';
    document.getElementById('fx-frame-view').style.display = view === 'frame' ? '' : 'none';
    document.querySelectorAll('.fx-view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === view);
        btn.setAttribute('aria-selected', String(btn.dataset.view === view));
    });
    if (view === 'presets' && !document.getElementById('fx-preset-grid').children.length) {
        buildPresetPanel();
    }
}

// ---------------------------------------------------------------------------
// Post Process list — Effecto-style active effects list with eye toggles
// ---------------------------------------------------------------------------
function updatePostProcessList() {
    // The Layers tab lists the effects that are on.
    let wrapper = document.getElementById('fx-postprocess');
    if (wrapper) wrapper.style.display = 'none';
}

function updateDropdownMarkers() {
    let sel = document.getElementById('fx-effect-select');
    if (!sel) return;
    let effects = getEffectsForCategory(currentFxCat);
    effects.forEach(name => {
        let opt = sel.querySelector(`option[value="${name}"]`);
        if (opt) {
            let cfg = FX_UI_CONFIG[name];
            let prefix = activeEffects.has(name) ? '\u2022 ' : '  ';
            opt.textContent = prefix + (cfg ? cfg.label : name.toUpperCase());
        }
    });
}

// ---------------------------------------------------------------------------
// buildFxAudioSyncSection() — collapsible per-effect audio sync controls
// ---------------------------------------------------------------------------
function buildFxAudioSyncSection(effectName, group) {
    let paramMap = FX_PARAM_MAP[effectName];
    if (!paramMap || paramMap.length === 0) return;

    // A numeric selector (e.g. slide direction) isn't a continuous slider.
    let numericParams = paramMap.filter(p => p.modulate !== false && typeof p.g() === 'number' && findParamControl(effectName, p));
    if (numericParams.length === 0) return;

    let section = document.createElement('div');
    section.className = 'fx-audio-sync collapsed';
    section.id = 'fx-audio-sync-' + effectName;

    // Header row
    let header = document.createElement('div');
    header.className = 'fx-audio-sync-header';
    header.innerHTML =
        `<span class="sync-label">AUDIO SYNC</span>` +
        `<label class="fx-toggle-switch" style="margin-left:auto" onclick="event.stopPropagation()">` +
            `<input type="checkbox" id="fx-async-toggle-${effectName}">` +
            `<span class="toggle-slider"></span>` +
        `</label>` +
        `<span class="sync-chevron" style="font-size:10px;color:var(--text-muted);transition:transform 0.2s">›</span>`;
    section.appendChild(header);

    // Body
    let body = document.createElement('div');
    body.className = 'fx-audio-sync-body';

    // Parameter selector
    let paramRow = document.createElement('div');
    paramRow.style.cssText = 'margin:6px 0 4px;';
    let paramLabel = document.createElement('label');
    paramLabel.style.cssText = 'font-size:8px;font-weight:700;letter-spacing:0.5px;color:var(--text-muted);text-transform:uppercase;display:block;margin-bottom:2px';
    paramLabel.textContent = 'Target Parameter';
    let paramSelect = document.createElement('select');
    paramSelect.id = 'fx-async-param-' + effectName;
    paramSelect.style.cssText = 'width:100%;background:var(--btn-bg);color:var(--color-text);border:1px solid var(--btn-border);border-radius:4px;padding:3px 6px;font-size:9px;outline:none';
    numericParams.forEach((p) => {
        // Store the real index in the full paramMap, not the filtered index
        let realIndex = paramMap.indexOf(p);
        let opt = document.createElement('option');
        opt.value = realIndex;
        // Convert camelCase to readable label
        let label = p.v.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase());
        opt.textContent = p.v === 'timewarpDepth' ? 'Wave depth' : label;
        paramSelect.appendChild(opt);
    });
    paramRow.appendChild(paramLabel);
    paramRow.appendChild(paramSelect);
    body.appendChild(paramRow);

    // Band selector
    let bandLabel = document.createElement('label');
    bandLabel.style.cssText = 'font-size:8px;font-weight:700;letter-spacing:0.5px;color:var(--text-muted);text-transform:uppercase;display:block;margin:6px 0 2px';
    bandLabel.textContent = 'Frequency Band';
    body.appendChild(bandLabel);
    let bandRow = document.createElement('div');
    bandRow.className = 'selector-row';
    bandRow.id = 'fx-async-band-' + effectName;
    ['kick','bass','vocal','hats','full'].forEach((b, i) => {
        let btn = document.createElement('button');
        btn.className = 'selector-btn' + (i === 0 ? ' active' : '');
        btn.dataset.value = b;
        btn.textContent = b.toUpperCase();
        bandRow.appendChild(btn);
    });
    body.appendChild(bandRow);

    // Sliders: Sensitivity, Threshold, Release
    let sliders = [
        {id: 'sensitivity', label: 'Sensitivity', min: 0, max: 100, val: 50},
        {id: 'threshold', label: 'Threshold', min: 0, max: 100, val: 10},
        {id: 'release', label: 'Release', min: 0, max: 100, val: 40}
    ];
    sliders.forEach(s => {
        let row = document.createElement('div');
        row.className = 'fx-inline-slider';
        row.innerHTML =
            `<label class="fx-slider-label">${s.label}</label>` +
            `<input type="range" id="fx-async-${s.id}-${effectName}" min="${s.min}" max="${s.max}" step="1" value="${s.val}">` +
            `<input type="number" id="fx-async-${s.id}-val-${effectName}" min="${s.min}" max="${s.max}" step="1" value="${s.val}" style="width:36px">`;
        body.appendChild(row);
    });

    // Energy meter
    let meterWrap = document.createElement('div');
    meterWrap.className = 'fx-audio-sync-meter';
    meterWrap.innerHTML = `<div class="fx-audio-sync-meter-fill" id="fx-audio-meter-${effectName}" style="width:0%"></div>`;
    body.appendChild(meterWrap);

    section.appendChild(body);
    group.appendChild(section);
}

// ---------------------------------------------------------------------------
// wireFxAudioSync() — wire per-effect audio sync controls + persistence
// ---------------------------------------------------------------------------
let _fxAudioSyncSaveTimer = null;
function _saveFxAudioSync() {
    clearTimeout(_fxAudioSyncSaveTimer);
    _fxAudioSyncSaveTimer = setTimeout(() => {
        let data = {};
        for (let [k, v] of Object.entries(fxAudioSync)) {
            data[k] = { enabled: v.enabled, band: v.band, paramIndex: v.paramIndex,
                         sensitivity: v.sensitivity, threshold: v.threshold, release: v.release,
                         regions: v.regions || [] };
        }
        try { localStorage.setItem('blobfx-audio-sync', JSON.stringify(data)); } catch(e) {}
    }, 500);
}

function _loadFxAudioSync() {
    try {
        let raw = localStorage.getItem('blobfx-audio-sync');
        if (!raw) return;
        let data = JSON.parse(raw);
        for (let [k, v] of Object.entries(data)) {
            fxAudioSync[k] = Object.assign({}, FX_AUDIO_SYNC_DEFAULTS, v, { smoothedValue: 0 });
        }
    } catch(e) {}
}

function _ensureFxAudioSync(effectName) {
    if (!fxAudioSync[effectName]) {
        fxAudioSync[effectName] = Object.assign({}, FX_AUDIO_SYNC_DEFAULTS);
        if (effectName === 'depthecho') fxAudioSync[effectName].band = 'bass';
        if (effectName === 'gestures') fxAudioSync[effectName].band = 'bass';
        if (effectName === 'thermalwave') fxAudioSync[effectName].band = 'vocal';
        if (effectName === 'bluecarbon') fxAudioSync[effectName].band = 'vocal';
        if (effectName === 'cityblocks') fxAudioSync[effectName].band = 'bass';
        const studied = typeof BODY_EFFECTS !== 'undefined' && BODY_EFFECTS[effectName]?.band;
        if (studied) fxAudioSync[effectName].band = studied;
        if (effectName === 'outline') fxAudioSync[effectName].band = 'vocal';
    }
    return fxAudioSync[effectName];
}

function syncFxAudioSyncUI(effectName) {
    let cfg = fxAudioSync[effectName];
    if (!cfg) return;
    let section = document.getElementById('fx-audio-sync-' + effectName);
    if (!section) return;

    let toggle = document.getElementById('fx-async-toggle-' + effectName);
    if (toggle) toggle.checked = cfg.enabled;

    section.classList.toggle('collapsed', !cfg.enabled);
    let label = section.querySelector('.sync-label');
    if (label) label.classList.toggle('active', cfg.enabled);
    let chevron = section.querySelector('.sync-chevron');
    if (chevron) chevron.style.transform = cfg.enabled ? 'rotate(90deg)' : '';

    let paramSel = document.getElementById('fx-async-param-' + effectName);
    if (paramSel) paramSel.value = cfg.paramIndex;

    // Band buttons
    let bandBtns = document.querySelectorAll('#fx-async-band-' + effectName + ' .selector-btn');
    bandBtns.forEach(b => b.classList.toggle('active', b.dataset.value === cfg.band));

    // Sliders
    ['sensitivity','threshold','release'].forEach(key => {
        let sl = document.getElementById('fx-async-' + key + '-' + effectName);
        let inp = document.getElementById('fx-async-' + key + '-val-' + effectName);
        if (sl) sl.value = cfg[key];
        if (inp) inp.value = cfg[key];
    });
}

// ---------------------------------------------------------------------------
// buildAudioSyncSummaryPanel() — overview of all active audio-synced effects
// Shown in the Audio section right panel (#audio-sync-summary container)
// ---------------------------------------------------------------------------
function buildAudioSyncSummaryPanel() {
    let container = document.getElementById('audio-sync-summary');
    if (!container) return;
    container.innerHTML = '';

    let entries = [];
    for (let [name, cfg] of Object.entries(fxAudioSync)) {
        if (cfg && cfg.enabled) entries.push({ name, cfg });
    }

    if (entries.length === 0) {
        container.innerHTML = '<span class="hint-text" style="display:block;padding:4px 0">No effects synced to audio yet. Enable Audio Sync on any effect to see it here.</span>';
        return;
    }

    let list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin-top:4px';

    entries.forEach(({ name, cfg }) => {
        let uiCfg = FX_UI_CONFIG[name];
        if (!uiCfg) return;

        let paramMap = FX_PARAM_MAP[name];
        let paramLabel = '—';
        if (paramMap && paramMap[cfg.paramIndex]) {
            paramLabel = paramMap[cfg.paramIndex].v.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase());
        }

        let row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 6px;background:var(--color-surface);border-radius:4px;border-left:2px solid var(--color-teal)';

        // Effect name + param (use textContent — never innerHTML with any cfg/label data)
        let info = document.createElement('div');
        info.style.cssText = 'flex:1;min-width:0';
        let labelDiv = document.createElement('div');
        labelDiv.style.cssText = 'font-size:9px;font-weight:700;color:var(--color-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
        labelDiv.textContent = uiCfg.label;
        let paramDiv = document.createElement('div');
        paramDiv.style.cssText = 'font-size:8px;color:var(--text-muted)';
        paramDiv.textContent = paramLabel + ' · ' + String(cfg.band || '').toUpperCase();
        info.appendChild(labelDiv);
        info.appendChild(paramDiv);

        // Live energy meter
        let meter = document.createElement('div');
        meter.style.cssText = 'width:40px;height:8px;background:var(--color-elevated);border-radius:2px;overflow:hidden;flex-shrink:0';
        let fill = document.createElement('div');
        fill.id = 'sync-summary-meter-' + name;
        fill.style.cssText = 'height:100%;width:0%;background:var(--color-teal);border-radius:2px;transition:width 0.1s';
        meter.appendChild(fill);

        // Quick disable toggle
        let disableBtn = document.createElement('button');
        disableBtn.style.cssText = 'background:none;border:1px solid var(--color-border);border-radius:3px;color:var(--text-muted);font-size:8px;padding:1px 4px;cursor:pointer;flex-shrink:0';
        disableBtn.textContent = '\u2715'; // ✕
        disableBtn.title = 'Disable audio sync for ' + uiCfg.label;
        disableBtn.addEventListener('click', () => {
            releaseFxControl(name, cfg);
            cfg.enabled = false;
            _saveFxAudioSync();
            syncFxAudioSyncUI(name);
            updateCardHighlights();
            buildAudioSyncSummaryPanel();
            if (typeof renderAudioSyncSublanes === 'function') renderAudioSyncSublanes();
        });

        row.appendChild(info);
        row.appendChild(meter);
        row.appendChild(disableBtn);
        list.appendChild(row);
    });

    container.appendChild(list);
}

// Update sync summary meters from the audio engine (called from applyPerEffectAudioSync)
function updateSyncSummaryMeters() {
    for (let [name, cfg] of Object.entries(fxAudioSync)) {
        if (!cfg || !cfg.enabled) continue;
        let fill = document.getElementById('sync-summary-meter-' + name);
        if (fill) fill.style.width = Math.round((cfg.smoothedValue || 0) * 100) + '%';
    }
}

function wireFxAudioSyncListeners() {
    for (let effectName of Object.keys(FX_UI_CONFIG)) {
        let section = document.getElementById('fx-audio-sync-' + effectName);
        if (!section) continue;

        // Toggle
        let toggle = document.getElementById('fx-async-toggle-' + effectName);
        if (toggle) {
            toggle.addEventListener('change', () => {
                let cfg = _ensureFxAudioSync(effectName);
                releaseFxControl(effectName, cfg);
                cfg.enabled = toggle.checked;
                const target = document.getElementById('fx-async-param-' + effectName);
                if (target?.selectedIndex >= 0) cfg.paramIndex = Number(target.value);
                section.classList.toggle('collapsed', !cfg.enabled);
                let label = section.querySelector('.sync-label');
                if (label) label.classList.toggle('active', cfg.enabled);
                let chevron = section.querySelector('.sync-chevron');
                if (chevron) chevron.style.transform = cfg.enabled ? 'rotate(90deg)' : '';
                _saveFxAudioSync();
                updateCardHighlights();
                if (typeof renderAudioSyncSublanes === 'function') renderAudioSyncSublanes();
            });
        }

        // Header click expands/collapses (but not toggle click)
        let header = section.querySelector('.fx-audio-sync-header');
        if (header) {
            header.addEventListener('click', (e) => {
                if (e.target.closest('.fx-toggle-switch')) return;
                let cfg = fxAudioSync[effectName];
                if (!cfg || !cfg.enabled) return; // can only collapse/expand when enabled
                section.classList.toggle('collapsed');
                let chevron = section.querySelector('.sync-chevron');
                if (chevron) chevron.style.transform = section.classList.contains('collapsed') ? '' : 'rotate(90deg)';
            });
        }

        // Parameter selector
        let paramSel = document.getElementById('fx-async-param-' + effectName);
        if (paramSel) {
            paramSel.addEventListener('change', () => {
                let cfg = _ensureFxAudioSync(effectName);
                releaseFxControl(effectName, cfg);
                cfg.paramIndex = parseInt(paramSel.value) || 0;
                _saveFxAudioSync();
            });
        }

        // Band selector
        document.querySelectorAll('#fx-async-band-' + effectName + ' .selector-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                let cfg = _ensureFxAudioSync(effectName);
                cfg.band = btn.dataset.value;
                document.querySelectorAll('#fx-async-band-' + effectName + ' .selector-btn')
                    .forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                _saveFxAudioSync();
            });
        });

        // Sliders
        ['sensitivity','threshold','release'].forEach(key => {
            let sl = document.getElementById('fx-async-' + key + '-' + effectName);
            let inp = document.getElementById('fx-async-' + key + '-val-' + effectName);
            if (sl && inp) {
                sl.addEventListener('input', () => {
                    let v = parseFloat(sl.value);
                    inp.value = v;
                    let cfg = _ensureFxAudioSync(effectName);
                    cfg[key] = v;
                    _saveFxAudioSync();
                });
                inp.addEventListener('change', () => {
                    let v = Math.max(parseFloat(sl.min), Math.min(parseFloat(sl.max), parseFloat(inp.value) || 0));
                    sl.value = v; inp.value = v;
                    let cfg = _ensureFxAudioSync(effectName);
                    cfg[key] = v;
                    _saveFxAudioSync();
                });
                inp.addEventListener('keydown', e => e.stopPropagation());
            }
        });

        // Sync UI if config was loaded from localStorage
        if (fxAudioSync[effectName]) {
            syncFxAudioSyncUI(effectName);
        }
    }
}

// ---------------------------------------------------------------------------
// setupFxUIListeners() — Effecto-style panel build + event wiring
// ---------------------------------------------------------------------------
function setupFxUIListeners() {

    function wireSlider(effectName, sliderId, inputId, setter) {
        let sl = document.getElementById(sliderId);
        let inp = document.getElementById(inputId);
        if (!sl || !inp) return;
        const commit = () => {
            setter(sl.valueAsNumber);
            inp.value = sl.value;
            rememberFxEdit(effectName, sliderId);
        };
        sl.addEventListener('input', commit);
        inp.addEventListener('change', () => {
            if (Number.isFinite(inp.valueAsNumber)) sl.value = inp.value;
            commit();
            inp.blur();
        });
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); });
    }

    function wireColorPicker(colorId, hexId, setter) {
        let cp = document.getElementById(colorId);
        let hi = document.getElementById(hexId);
        if (!cp || !hi) return;
        cp.addEventListener('input', (e) => { setter(e.target.value); hi.value = e.target.value; });
        hi.addEventListener('change', (e) => {
            let v = e.target.value;
            if (/^#[0-9a-fA-F]{6}$/.test(v)) { setter(v); cp.value = v; }
            else { e.target.value = cp.value; }
        });
        hi.addEventListener('keydown', e => e.stopPropagation());
    }

    function wireSelector(containerId, setter) {
        document.querySelectorAll('#' + containerId + ' .selector-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                setter(e.target.dataset.value);
                if (['datamosh-style-buttons','feedback-style-buttons'].includes(containerId)) {
                    showMotionControls(containerId.split('-')[0]);
                    _saveFxAudioSync();
                }
                if (containerId === 'timewarp-map-buttons' || containerId === 'timewarp-mode-buttons') {
                    if (timewarpMap === 'delta' && e.target.dataset.value === 'delta') {
                        timewarpHistory = 2;
                        timewarpSplit = 50;
                        for (const id of ['slider-timewarp-history','slider-timewarp-split']) {
                            const input = document.getElementById(id);
                            input.value = id.endsWith('history') ? timewarpHistory : timewarpSplit;
                            input.dispatchEvent(new Event('input'));
                        }
                        showTimewarpControls();
                    } else showTimewarpControls();
                    _saveFxAudioSync();
                }
                document.querySelectorAll('#' + containerId + ' .selector-btn').forEach(b => b.classList.remove('active'));
                e.target.classList.add('active');
            });
        });
    }

    function wireShapeSelector(containerId, setter) {
        document.querySelectorAll('#' + containerId + ' .fx-shape-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                setter(e.currentTarget.dataset.value);
                document.querySelectorAll('#' + containerId + ' .fx-shape-btn').forEach(b => b.classList.remove('active'));
                e.currentTarget.classList.add('active');
            });
        });
    }

    // ── LOAD PERSISTED AUDIO SYNC ──
    _loadFxAudioSync();

    // ── BUILD THE PANEL ──
    buildFxPanel();
    buildPresetPanel();
    // Build overlay + layers panels (moved to left panel Create section)
    if (typeof buildOverlayPanel === 'function') buildOverlayPanel();
    buildLayersPanel();

    // ── VIEW SWITCHER (Effects | Presets) ──
    document.querySelectorAll('.fx-view-btn').forEach(btn => {
        btn.addEventListener('click', () => switchFxView(btn.dataset.view));
    });

    // ── WIRE ALL CONTROLS FROM FX_UI_CONFIG ──
    for (let [effectName, cfg] of Object.entries(FX_UI_CONFIG)) {
        cfg.controls.forEach(ctrl => {
            if (ctrl.type === 'slider') {
                wireSlider(effectName, ctrl.sid, ctrl.vid, ctrl.setter);
            } else if (ctrl.type === 'text') {
                const field = document.getElementById(ctrl.cid);
                field?.addEventListener('input', () => ctrl.setter(field.value.slice(0, ctrl.maxLength || 24)));
                // Letters typed here must not press the app's shortcuts.
                field?.addEventListener('keydown', e => e.stopPropagation());
            } else if (ctrl.type === 'color') {
                wireColorPicker(ctrl.cid, ctrl.hid, ctrl.setter);
            } else if (ctrl.type === 'selector') {
                wireSelector(ctrl.cid, ctrl.setter);
            } else if (ctrl.type === 'shape') {
                wireShapeSelector(ctrl.cid, ctrl.setter);
            } else if (ctrl.type === 'toggle') {
                let cb = document.getElementById(ctrl.tid);
                if (cb) cb.addEventListener('change', e => ctrl.setter(e.target.checked));
            }
        });
    }

    // ── PER-EFFECT AUDIO SYNC ──
    wireFxAudioSyncListeners();

    // ── SWATCH GRIDS ──
    // Halftone presets (special: sets ink + paper colors)
    document.querySelectorAll('#half-presets .fx-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
            halfInkColor = sw.dataset.ink || '#000000';
            halfPaperColor = sw.dataset.paper || '#ffffff';
            let ci = document.getElementById('half-ink-color');
            let ch = document.getElementById('half-ink-hex');
            let pi = document.getElementById('half-paper-color');
            let ph = document.getElementById('half-paper-hex');
            if (ci) ci.value = halfInkColor;
            if (ch) ch.value = halfInkColor;
            if (pi) pi.value = halfPaperColor;
            if (ph) ph.value = halfPaperColor;
            document.querySelectorAll('#half-presets .fx-swatch').forEach(s => s.classList.remove('active'));
            sw.classList.add('active');
        });
    });

    // ── DRAG TO TIMELINE (mousemove/mouseup — same as before) ──
    document.addEventListener('mousemove', (e) => {
        if (!fxDragState) return;
        let dx = e.clientX - fxDragState.startX;
        let dy = e.clientY - fxDragState.startY;
        if (!fxDragState.dragging && (dx*dx + dy*dy) > 36) {
            fxDragState.dragging = true;
            ui.dragGhost.textContent = fxDragState.effect.toUpperCase();
            ui.dragGhost.style.display = 'block';
            ui.dragGhost.style.background = FX_CAT_COLORS[FX_CATEGORIES[fxDragState.effect]] || '#A899C2';
        }
        if (fxDragState.dragging) {
            ui.dragGhost.style.left = (e.clientX + 12) + 'px';
            ui.dragGhost.style.top = (e.clientY + 12) + 'px';
            let tlInner = ui.tlTrackInner || ui.tlTrack;
            let tlRect = tlInner.getBoundingClientRect();
            let overTl = e.clientX >= tlRect.left && e.clientX <= tlRect.right &&
                         e.clientY >= tlRect.top - 20 && e.clientY <= tlRect.bottom + 20;
            tlInner.classList.toggle('drag-over', overTl);
            ui.tlDragHint.classList.toggle('drop-active', overTl);
            let tlDurG = getTimelineDuration();
            if (overTl && tlDurG > 0) {
                let ratio = Math.max(0, Math.min(1, (e.clientX - tlRect.left) / tlRect.width));
                let vr = getVisibleTimeRange();
                let segW = Math.min(5, vr.duration) / vr.duration * 100;
                ui.tlGhost.style.left = (ratio * 100) + '%';
                ui.tlGhost.style.width = segW + '%';
                ui.tlGhost.style.background = FX_CAT_COLORS[FX_CATEGORIES[fxDragState.effect]] || '#A899C2';
                ui.tlGhost.style.opacity = '0.35';
                ui.tlGhost.classList.add('visible');
            } else {
                ui.tlGhost.classList.remove('visible');
            }
        }
    });
    document.addEventListener('mouseup', (e) => {
        if (!fxDragState) return;
        if (fxDragState.dragging) {
            ui.dragGhost.style.display = 'none';
            let tlInner2 = ui.tlTrackInner || ui.tlTrack;
            tlInner2.classList.remove('drag-over');
            ui.tlDragHint.classList.remove('drop-active');
            ui.tlGhost.classList.remove('visible');
            let tlRect = tlInner2.getBoundingClientRect();
            let overTl = e.clientX >= tlRect.left && e.clientX <= tlRect.right &&
                         e.clientY >= tlRect.top - 20 && e.clientY <= tlRect.bottom + 20;
            let tlDur = getTimelineDuration();
            if (fxDragState.origin) {
                // A drop over the card itself also sends a click. Ignore that
                // click so a cancelled drag cannot add a full-length effect.
                const origin = fxDragState.origin;
                const suppress = event => { event.preventDefault(); event.stopImmediatePropagation(); };
                origin.addEventListener('click', suppress, true);
                setTimeout(() => origin.removeEventListener('click', suppress, true), 0);
            }
            if (overTl && tlDur > 0) {
                let ratio = Math.max(0, Math.min(1, (e.clientX - tlRect.left) / tlRect.width));
                let dropTime = Math.max(0, Math.min(tlDur - .1, snapToBeat(percentToTime(ratio * 100), e.altKey)));
                addTimelineSegmentAt(fxDragState.effect, dropTime);
            }
        } else {
            // Click on drag handle without dragging — no-op (toggle is via ON/OFF btn)
        }
        fxDragState = null;
    });

    window.addEventListener('blur', () => {
        if (!fxDragState) return;
        fxDragState = null;
        ui.dragGhost.style.display = 'none';
        (ui.tlTrackInner || ui.tlTrack).classList.remove('drag-over');
        ui.tlDragHint.classList.remove('drop-active');
        ui.tlGhost.classList.remove('visible');
    });

    // ── RANDOMIZE / RESET BUTTONS ──
    document.querySelectorAll('.fx-action-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            let effect = btn.dataset.effect;
            if (btn.dataset.action === 'randomize') randomizeEffect(effect);
            else if (btn.dataset.action === 'reset') resetEffect(effect);
        });
    });

    // ── MASTER FX TOGGLE ──
    let masterToggle = document.getElementById('master-fx-toggle');
    if (masterToggle) masterToggle.addEventListener('change', e => masterFxEnabled = e.target.checked);
}

// ============================================================================
// NEW EFFECTS v2 (25 effects)
// ============================================================================

// --- COLOR: Threshold ---
function applyThreshold() {
    let level = thresholdLevel;
    let inv = thresholdInvert;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = 0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2];
            let val = lum > level ? 255 : 0;
            if (inv) val = 255 - val;
            pixels[idx] = pixels[idx+1] = pixels[idx+2] = val;
        }
    }
}

// --- COLOR: Exposure ---
function applyExposure() {
    let ev = exposureEV / 10; // -3 to +3
    let mult = Math.pow(2, ev);
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            pixels[idx]   = Math.min(255, Math.max(0, Math.round(pixels[idx] * mult)));
            pixels[idx+1] = Math.min(255, Math.max(0, Math.round(pixels[idx+1] * mult)));
            pixels[idx+2] = Math.min(255, Math.max(0, Math.round(pixels[idx+2] * mult)));
        }
    }
}

// --- COLOR: Color Temperature ---
function applyColorTemp() {
    let t = colortempValue / 100; // -1 to 1
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let rShift = t > 0 ? t * 40 : 0;
    let bShift = t < 0 ? -t * 40 : 0;
    let gShift = -Math.abs(t) * 10;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            pixels[idx]   = Math.min(255, Math.max(0, pixels[idx] + rShift));
            pixels[idx+1] = Math.min(255, Math.max(0, pixels[idx+1] + gShift));
            pixels[idx+2] = Math.min(255, Math.max(0, pixels[idx+2] + bShift));
        }
    }
}

// --- COLOR: RGB Gain ---
function applyRGBGain() {
    let rG = rgbGainR / 100, gG = rgbGainG / 100, bG = rgbGainB / 100;
    let gamma = rgbGainGamma;
    let invGamma = gamma > 0 ? 1 / gamma : 1;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            pixels[idx]   = Math.min(255, Math.round(Math.pow(pixels[idx] / 255 * rG, invGamma) * 255));
            pixels[idx+1] = Math.min(255, Math.round(Math.pow(pixels[idx+1] / 255 * gG, invGamma) * 255));
            pixels[idx+2] = Math.min(255, Math.round(Math.pow(pixels[idx+2] / 255 * bG, invGamma) * 255));
        }
    }
}

// --- COLOR: Levels ---
function applyLevels() {
    let iB = levelsInBlack, iW = levelsInWhite, g = levelsGamma;
    let oB = levelsOutBlack, oW = levelsOutWhite;
    let iRange = Math.max(1, iW - iB);
    let oRange = oW - oB;
    let invG = g > 0 ? 1 / g : 1;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    // Build LUT for speed
    let lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
        let v = (i - iB) / iRange;
        v = Math.max(0, Math.min(1, v));
        v = Math.pow(v, invG);
        lut[i] = Math.round(oB + v * oRange);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            pixels[idx] = lut[pixels[idx]];
            pixels[idx+1] = lut[pixels[idx+1]];
            pixels[idx+2] = lut[pixels[idx+2]];
        }
    }
}

// --- COLOR: Color Balance ---
function applyColorBalance() {
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let sr = colorbalShadowR * 0.5, sg = colorbalShadowG * 0.5, sb = colorbalShadowB * 0.5;
    let mr = colorbalMidR * 0.5, mg = colorbalMidG * 0.5, mb = colorbalMidB * 0.5;
    let hr = colorbalHiR * 0.5, hg = colorbalHiG * 0.5, hb = colorbalHiB * 0.5;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = (0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2]) / 255;
            // Shadow weight peaks at lum=0, mid at lum=0.5, hi at lum=1
            let sw = Math.max(0, 1 - lum * 3);
            let mw = 1 - Math.abs(lum - 0.5) * 4; mw = Math.max(0, mw);
            let hw = Math.max(0, lum * 3 - 2);
            pixels[idx]   = Math.min(255, Math.max(0, Math.round(pixels[idx] + sr*sw + mr*mw + hr*hw)));
            pixels[idx+1] = Math.min(255, Math.max(0, Math.round(pixels[idx+1] + sg*sw + mg*mw + hg*hw)));
            pixels[idx+2] = Math.min(255, Math.max(0, Math.round(pixels[idx+2] + sb*sw + mb*mw + hb*hw)));
        }
    }
}

// --- COLOR: Color Matrix ---
function applyColorMatrix() {
    if (colmatrixPreset === 'none') return;
    let matrices = {
        'sepia-warm': [0.45,0.75,0.2, 0.35,0.70,0.17, 0.27,0.53,0.13],
        'cross': [1.2,-0.1,0.1, -0.1,1.0,0.2, -0.1,0.3,1.1],
        'infrared': [0.0,1.2,0.0, 0.0,0.0,0.8, 1.0,0.0,0.0],
        'nightvision': [0.2,0.7,0.1, 0.3,1.0,0.3, 0.0,0.3,0.1]
    };
    let m = matrices[colmatrixPreset];
    if (!m) return;
    let intensity = colmatrixIntensity / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
            let nr = m[0]*r + m[1]*g + m[2]*b;
            let ng = m[3]*r + m[4]*g + m[5]*b;
            let nb = m[6]*r + m[7]*g + m[8]*b;
            pixels[idx]   = Math.min(255, Math.max(0, Math.round(r*(1-intensity) + nr*intensity)));
            pixels[idx+1] = Math.min(255, Math.max(0, Math.round(g*(1-intensity) + ng*intensity)));
            pixels[idx+2] = Math.min(255, Math.max(0, Math.round(b*(1-intensity) + nb*intensity)));
        }
    }
}

// --- DISTORTION: Blur/Sharp ---
function applyBlurSharp() {
    let amount = blursharpAmount;
    if (amount === 0) return;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let rad = Math.max(1, Math.round(Math.abs(amount) / 20));
    // Box blur
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (let ky = -rad; ky <= rad; ky++) {
                let ny = y + ky;
                if (ny < sy || ny >= ey) continue;
                for (let kx = -rad; kx <= rad; kx++) {
                    let nx = x + kx;
                    if (nx < sx || nx >= ex) continue;
                    let i = (nx + ny * totalW) * 4;
                    sr += original[i]; sg += original[i+1]; sb += original[i+2]; cnt++;
                }
            }
            let idx = (x + y * totalW) * 4;
            if (amount < 0) {
                // Blur (negative, same as the GPU version and the Dreamy / Ink Wash presets): replace with average
                let t = -amount / 100;
                pixels[idx]   = Math.round(original[idx]*(1-t) + (sr/cnt)*t);
                pixels[idx+1] = Math.round(original[idx+1]*(1-t) + (sg/cnt)*t);
                pixels[idx+2] = Math.round(original[idx+2]*(1-t) + (sb/cnt)*t);
            } else {
                // Sharpen (positive): unsharp mask
                let t = amount / 100;
                pixels[idx]   = Math.min(255, Math.max(0, Math.round(original[idx] + (original[idx] - sr/cnt) * t * 3)));
                pixels[idx+1] = Math.min(255, Math.max(0, Math.round(original[idx+1] + (original[idx+1] - sg/cnt) * t * 3)));
                pixels[idx+2] = Math.min(255, Math.max(0, Math.round(original[idx+2] + (original[idx+2] - sb/cnt) * t * 3)));
            }
        }
    }
}

// --- DISTORTION: Modulate ---
function applyModulate() {
    let freq = modulateFreq * 0.01;
    let amp = modulateAmp * 0.5;
    let spd = modulateSpeed;
    let dir = modulateDir;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let t = frameCount * spd * 0.05;
    let ampD = amp * d;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let ox = 0, oy = 0;
            if (dir === 'horizontal' || dir === 'both') {
                ox = Math.round(Math.sin(y * freq + t) * ampD);
            }
            if (dir === 'vertical' || dir === 'both') {
                oy = Math.round(Math.sin(x * freq + t * 1.3) * ampD);
            }
            let srcX = Math.max(sx, Math.min(ex-1, x + ox));
            let srcY = Math.max(sy, Math.min(ey-1, y + oy));
            let dstIdx = (x + y * totalW) * 4;
            let srcIdx = (srcX + srcY * totalW) * 4;
            pixels[dstIdx] = original[srcIdx];
            pixels[dstIdx+1] = original[srcIdx+1];
            pixels[dstIdx+2] = original[srcIdx+2];
        }
    }
}

// --- DISTORTION: Ripple ---
function applyRipple() {
    let freq = rippleFreq;
    let amp = rippleAmp;
    let spd = rippleSpeed;
    let damp = rippleDamping / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let cx = (sx + ex) / 2, cy = (sy + ey) / 2;
    let maxR = Math.sqrt((ex-sx)*(ex-sx) + (ey-sy)*(ey-sy)) / 2;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let t = frameCount * spd * 0.1;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let dx = x - cx, dy = y - cy;
            let dist = Math.sqrt(dx*dx + dy*dy);
            let dampFactor = damp > 0 ? Math.exp(-dist / maxR * damp * 3) : 1;
            let wave = Math.sin(dist * freq * 0.05 - t) * amp * d * 0.3 * dampFactor;
            let angle = Math.atan2(dy, dx);
            let srcX = Math.max(sx, Math.min(ex-1, Math.round(x + Math.cos(angle) * wave)));
            let srcY = Math.max(sy, Math.min(ey-1, Math.round(y + Math.sin(angle) * wave)));
            let dstIdx = (x + y * totalW) * 4;
            let srcIdx = (srcX + srcY * totalW) * 4;
            pixels[dstIdx] = original[srcIdx];
            pixels[dstIdx+1] = original[srcIdx+1];
            pixels[dstIdx+2] = original[srcIdx+2];
        }
    }
}

// --- DISTORTION: Swirl ---
function applySwirl() {
    let angle = swirlAngle * Math.PI / 180;
    let radius = swirlRadius / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let cx = (sx + ex) / 2, cy = (sy + ey) / 2;
    let maxR = Math.min(ex-sx, ey-sy) / 2 * radius;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let dx = x - cx, dy = y - cy;
            let dist = Math.sqrt(dx*dx + dy*dy);
            if (dist < maxR) {
                let pct = (maxR - dist) / maxR;
                let theta = pct * pct * angle;
                let cosT = Math.cos(theta), sinT = Math.sin(theta);
                let srcX = Math.round(cosT * dx - sinT * dy + cx);
                let srcY = Math.round(sinT * dx + cosT * dy + cy);
                srcX = Math.max(sx, Math.min(ex-1, srcX));
                srcY = Math.max(sy, Math.min(ey-1, srcY));
                let dstIdx = (x + y * totalW) * 4;
                let srcIdx = (srcX + srcY * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            }
        }
    }
}

// --- DISTORTION: Reed Glass ---
function applyReedGlass() {
    let ribW = Math.max(2, reedWidth);
    let dist = reedDistortion;
    let chromatic = reedChromatic;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let ribWD = ribW * d;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let ribPos = ((x - sx) % ribWD) / ribWD; // 0-1 within rib
            let offset = Math.round(Math.sin(ribPos * Math.PI) * dist * d * 0.3);
            let dstIdx = (x + y * totalW) * 4;
            if (chromatic) {
                // Per-channel offset for chromatic dispersion
                let rX = Math.max(sx, Math.min(ex-1, x + offset));
                let gX = Math.max(sx, Math.min(ex-1, x + Math.round(offset * 0.7)));
                let bX = Math.max(sx, Math.min(ex-1, x + Math.round(offset * 0.4)));
                pixels[dstIdx]   = original[(rX + y * totalW) * 4];
                pixels[dstIdx+1] = original[(gX + y * totalW) * 4 + 1];
                pixels[dstIdx+2] = original[(bX + y * totalW) * 4 + 2];
            } else {
                let srcX = Math.max(sx, Math.min(ex-1, x + offset));
                let srcIdx = (srcX + y * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            }
        }
    }
}

// --- DISTORTION: Polar to Rectangular ---
function applyPolar2Rect() {
    let rot = polar2rectRotation * Math.PI / 180;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let rw = ex - sx, rh = ey - sy;
    let cx = sx + rw/2, cy = sy + rh/2;
    let maxR = Math.min(rw, rh) / 2;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let nx = (x - sx) / rw; // 0-1
            let ny = (y - sy) / rh; // 0-1
            let angle = nx * Math.PI * 2 + rot;
            let radius = ny * maxR;
            let srcX = Math.round(cx + radius * Math.cos(angle));
            let srcY = Math.round(cy + radius * Math.sin(angle));
            let dstIdx = (x + y * totalW) * 4;
            if (srcX >= sx && srcX < ex && srcY >= sy && srcY < ey) {
                let srcIdx = (srcX + srcY * totalW) * 4;
                pixels[dstIdx] = original[srcIdx];
                pixels[dstIdx+1] = original[srcIdx+1];
                pixels[dstIdx+2] = original[srcIdx+2];
            } else {
                pixels[dstIdx] = pixels[dstIdx+1] = pixels[dstIdx+2] = 0;
            }
        }
    }
}

// --- DISTORTION: Rectangular to Polar ---
function applyRect2Polar() {
    let rot = rect2polarRotation * Math.PI / 180;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let rw = ex - sx, rh = ey - sy;
    let cx = sx + rw/2, cy = sy + rh/2;
    let maxR = Math.min(rw, rh) / 2;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let dx = x - cx, dy = y - cy;
            let dist = Math.sqrt(dx*dx + dy*dy);
            let angle = Math.atan2(dy, dx) - rot;
            if (angle < 0) angle += Math.PI * 2;
            let srcX = Math.round(sx + (angle / (Math.PI * 2)) * rw);
            let srcY = Math.round(sy + (dist / maxR) * rh);
            srcX = Math.max(sx, Math.min(ex-1, srcX));
            srcY = Math.max(sy, Math.min(ey-1, srcY));
            let dstIdx = (x + y * totalW) * 4;
            let srcIdx = (srcX + srcY * totalW) * 4;
            pixels[dstIdx] = original[srcIdx];
            pixels[dstIdx+1] = original[srcIdx+1];
            pixels[dstIdx+2] = original[srcIdx+2];
        }
    }
}

// --- DISTORTION: Radial Blur ---
function applyRadialBlur() {
    let intensity = radblurIntensity / 100;
    let samples = 8;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let cx = (sx+ex)/2, cy = (sy+ey)/2;
    let maxOff = intensity * 20;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y += 2) {
        for (let x = sx; x < ex; x += 2) {
            let dx = x - cx, dy = y - cy;
            let dist = Math.sqrt(dx*dx + dy*dy);
            let angle = Math.atan2(dy, dx);
            let sr = 0, sg = 0, sb = 0;
            for (let s = 0; s < samples; s++) {
                let t = (s / (samples-1) - 0.5) * maxOff * d;
                let a2 = angle + t * 0.01;
                let sX = Math.max(sx, Math.min(ex-1, Math.round(cx + dist * Math.cos(a2))));
                let sY = Math.max(sy, Math.min(ey-1, Math.round(cy + dist * Math.sin(a2))));
                let i = (sX + sY * totalW) * 4;
                sr += original[i]; sg += original[i+1]; sb += original[i+2];
            }
            sr = Math.round(sr/samples); sg = Math.round(sg/samples); sb = Math.round(sb/samples);
            for (let oy = 0; oy < 2 && (y+oy) < ey; oy++) {
                for (let ox = 0; ox < 2 && (x+ox) < ex; ox++) {
                    let idx = ((x+ox) + (y+oy) * totalW) * 4;
                    pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                }
            }
        }
    }
}

// --- DISTORTION: Zoom Blur ---
function applyZoomBlur() {
    let intensity = zoomblurIntensity / 100;
    let samples = 8;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let cx = (sx+ex)/2, cy = (sy+ey)/2;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y += 2) {
        for (let x = sx; x < ex; x += 2) {
            let dx = x - cx, dy = y - cy;
            let sr = 0, sg = 0, sb = 0;
            for (let s = 0; s < samples; s++) {
                let scale = 1 + (s / (samples-1) - 0.5) * intensity * 0.15;
                let sX = Math.max(sx, Math.min(ex-1, Math.round(cx + dx * scale)));
                let sY = Math.max(sy, Math.min(ey-1, Math.round(cy + dy * scale)));
                let i = (sX + sY * totalW) * 4;
                sr += original[i]; sg += original[i+1]; sb += original[i+2];
            }
            sr = Math.round(sr/samples); sg = Math.round(sg/samples); sb = Math.round(sb/samples);
            for (let oy = 0; oy < 2 && (y+oy) < ey; oy++) {
                for (let ox = 0; ox < 2 && (x+ox) < ex; ox++) {
                    let idx = ((x+ox) + (y+oy) * totalW) * 4;
                    pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                }
            }
        }
    }
}

// --- DISTORTION: Circular Blur ---
function applyCircBlur() {
    let intensity = circblurIntensity / 100;
    let samples = 8;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let cx = (sx+ex)/2, cy = (sy+ey)/2;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    for (let y = sy; y < ey; y += 2) {
        for (let x = sx; x < ex; x += 2) {
            let dx = x - cx, dy = y - cy;
            let dist = Math.sqrt(dx*dx + dy*dy);
            let baseAngle = Math.atan2(dy, dx);
            let sr = 0, sg = 0, sb = 0;
            let spread = intensity * 0.08;
            for (let s = 0; s < samples; s++) {
                let a = baseAngle + (s / (samples-1) - 0.5) * spread;
                let sX = Math.max(sx, Math.min(ex-1, Math.round(cx + dist * Math.cos(a))));
                let sY = Math.max(sy, Math.min(ey-1, Math.round(cy + dist * Math.sin(a))));
                let i = (sX + sY * totalW) * 4;
                sr += original[i]; sg += original[i+1]; sb += original[i+2];
            }
            sr = Math.round(sr/samples); sg = Math.round(sg/samples); sb = Math.round(sb/samples);
            for (let oy = 0; oy < 2 && (y+oy) < ey; oy++) {
                for (let ox = 0; ox < 2 && (x+ox) < ex; ox++) {
                    let idx = ((x+ox) + (y+oy) * totalW) * 4;
                    pixels[idx] = sr; pixels[idx+1] = sg; pixels[idx+2] = sb;
                }
            }
        }
    }
}

// --- DISTORTION: Elastic Grid ---
function applyElasticGrid() {
    let gridSz = Math.max(4, elgridSize);
    let warpAmt = elgridWarp * 0.3;
    let spd = elgridSpeed;
    let animated = elgridAnimated;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let rw = ex - sx, rh = ey - sy;
    let cellW = rw / gridSz, cellH = rh / gridSz;
    let original = getScratchBuffer(pixels.length);
    for (let y = sy; y < ey; y++) {
        let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
        original.set(pixels.subarray(start, end), start);
    }
    let t = animated ? frameCount * spd * 0.02 : 0;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let nx = (x - sx) / rw, ny = (y - sy) / rh;
            let ox = Math.sin(ny * gridSz * 0.7 + t) * Math.cos(nx * gridSz * 0.5 + t * 0.7) * warpAmt * d;
            let oy = Math.cos(nx * gridSz * 0.6 + t * 1.1) * Math.sin(ny * gridSz * 0.8 + t * 0.5) * warpAmt * d;
            let srcX = Math.max(sx, Math.min(ex-1, Math.round(x + ox)));
            let srcY = Math.max(sy, Math.min(ey-1, Math.round(y + oy)));
            let dstIdx = (x + y * totalW) * 4;
            let srcIdx = (srcX + srcY * totalW) * 4;
            pixels[dstIdx] = original[srcIdx];
            pixels[dstIdx+1] = original[srcIdx+1];
            pixels[dstIdx+2] = original[srcIdx+2];
        }
    }
}

// --- PATTERN: Y2K Blue ---
function applyY2KBlue() {
    let blueShift = y2kBlueShift / 100;
    let glowAmt = y2kGlow / 100;
    let grainAmt = y2kGrain / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
            let lum = 0.299 * r + 0.587 * g + 0.114 * b;
            // Electric blue tint
            let tr = lum * (1 - blueShift * 0.7);
            let tg = lum * (1 - blueShift * 0.3);
            let tb = Math.min(255, lum + blueShift * 80);
            // Glow (lighten highlights)
            if (glowAmt > 0 && lum > 150) {
                let gf = (lum - 150) / 105 * glowAmt;
                tr = tr + (255 - tr) * gf * 0.3;
                tg = tg + (255 - tg) * gf * 0.5;
                tb = tb + (255 - tb) * gf * 0.7;
            }
            // Grain
            if (grainAmt > 0) {
                let n = (Math.random() - 0.5) * grainAmt * 40;
                tr += n; tg += n; tb += n;
            }
            pixels[idx]   = Math.max(0, Math.min(255, Math.round(tr)));
            pixels[idx+1] = Math.max(0, Math.min(255, Math.round(tg)));
            pixels[idx+2] = Math.max(0, Math.min(255, Math.round(tb)));
        }
    }
}

// --- PATTERN: Print Stamp (hybrid) ---
function applyPrintStamp() {
    let dotSz = printstampDotSize;
    let contrast = printstampContrast / 50; // 0-2
    let grainAmt = printstampGrain / 100;
    let d = pixelDensity();
    let totalW = width * d;
    // Sample pixel data
    let dots = [];
    for (let gy = videoY; gy < videoY + videoH; gy += dotSz) {
        for (let gx = videoX; gx < videoX + videoW; gx += dotSz) {
            let px = Math.floor((gx + dotSz/2) * d);
            let py = Math.floor((gy + dotSz/2) * d);
            let idx = (px + py * totalW) * 4;
            if (idx < 0 || idx >= pixels.length - 3) continue;
            let lum = 0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2];
            dots.push({ x: gx + dotSz/2, y: gy + dotSz/2, lum });
        }
    }
    push();
    noStroke();
    // Paper background with optional grain
    let paperR = 245, paperG = 240, paperB = 230;
    fill(paperR, paperG, paperB);
    rectMode(CORNER);
    rect(videoX, videoY, videoW, videoH);
    // Draw dots
    fill(20, 15, 10);
    let maxR = dotSz * 0.48;
    for (let dot of dots) {
        let bri = dot.lum / 255;
        bri = 0.5 + (bri - 0.5) * contrast;
        bri = Math.max(0, Math.min(1, bri));
        let sz = (1 - bri) * maxR;
        if (sz < 0.3) continue;
        // Add grain jitter
        let jx = grainAmt > 0 ? (Math.random()-0.5) * grainAmt * 2 : 0;
        let jy = grainAmt > 0 ? (Math.random()-0.5) * grainAmt * 2 : 0;
        ellipse(dot.x + jx, dot.y + jy, sz*2, sz*2);
    }
    // Paper grain overlay
    if (grainAmt > 0) {
        for (let i = 0, n = Math.min(200, Math.round(grainAmt * 500)); i < n; i++) {
            let gx = videoX + Math.random() * videoW;
            let gy = videoY + Math.random() * videoH;
            fill(0, Math.random() * 30 * grainAmt);
            ellipse(gx, gy, 1, 1);
        }
    }
    pop();
}

// --- OVERLAY: NTSC ---
function applyNTSC() {
    let chromaBleed = ntscChromaBleed / 100;
    let instability = ntscInstability / 100;
    let noiseAmt = ntscNoise / 100;
    let rolling = ntscRolling;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    // Chroma bleeding: horizontal smear of color channels
    if (chromaBleed > 0) {
        let bleedPx = Math.round(chromaBleed * 8 * d);
        let original = getScratchBuffer(pixels.length);
        for (let y = sy; y < ey; y++) {
            let start = (sx + y * totalW) * 4, end = (ex + y * totalW) * 4;
            original.set(pixels.subarray(start, end), start);
        }
        for (let y = sy; y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                // Smear red right, blue left
                let rSrc = Math.min(ex-1, x + bleedPx);
                let bSrc = Math.max(sx, x - bleedPx);
                pixels[idx] = Math.round(original[idx] * 0.5 + original[(rSrc + y * totalW) * 4] * 0.5);
                pixels[idx+2] = Math.round(original[idx+2] * 0.5 + original[(bSrc + y * totalW) * 4 + 2] * 0.5);
            }
        }
    }
    // Color instability: per-frame hue/sat jitter
    if (instability > 0) {
        let hueShift = (Math.random() - 0.5) * instability * 30;
        for (let y = sy; y < ey; y += 2) {
            for (let x = sx; x < ex; x += 2) {
                let idx = (x + y * totalW) * 4;
                pixels[idx]   = Math.min(255, Math.max(0, pixels[idx] + hueShift));
                pixels[idx+1] = Math.min(255, Math.max(0, pixels[idx+1] - hueShift * 0.5));
            }
        }
    }
    // Static noise
    if (noiseAmt > 0) {
        for (let y = sy; y < ey; y += 2) {
            for (let x = sx; x < ex; x += 2) {
                if (Math.random() > noiseAmt * 0.4) continue;
                let idx = (x + y * totalW) * 4;
                let n = (Math.random() - 0.5) * noiseAmt * 80;
                pixels[idx] = Math.min(255, Math.max(0, pixels[idx] + n));
                pixels[idx+1] = Math.min(255, Math.max(0, pixels[idx+1] + n));
                pixels[idx+2] = Math.min(255, Math.max(0, pixels[idx+2] + n));
            }
        }
    }
    // Rolling bar
    if (rolling) {
        let barY = (frameCount * 3) % (ey - sy) + sy;
        let barH = Math.round((ey-sy) * 0.08);
        for (let y = barY; y < barY + barH && y < ey; y++) {
            for (let x = sx; x < ex; x++) {
                let idx = (x + y * totalW) * 4;
                pixels[idx] = Math.min(255, pixels[idx] + 30);
                pixels[idx+1] = Math.min(255, pixels[idx+1] + 30);
                pixels[idx+2] = Math.min(255, pixels[idx+2] + 30);
            }
        }
    }
}

// --- OVERLAY: Stripe ---
function applyStripe() {
    let density = stripeDensity;
    let angle = stripeAngle * Math.PI / 180;
    let thick = stripeThickness;
    let opacity = stripeOpacity / 100;
    let mode = stripeMode;
    push();
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.rect(videoX, videoY, videoW, videoH);
    drawingContext.clip();
    stroke(0, opacity * 255);
    strokeWeight(thick);
    noFill();
    if (mode === 'circular') {
        let cx = videoX + videoW/2, cy = videoY + videoH/2;
        let maxR = Math.max(videoW, videoH);
        for (let r = density; r < maxR; r += density) {
            noFill();
            ellipse(cx, cy, r*2, r*2);
        }
    } else {
        let cosA = Math.cos(angle), sinA = Math.sin(angle);
        let cx = videoX + videoW/2, cy = videoY + videoH/2;
        let maxDim = Math.max(videoW, videoH) * 1.5;
        for (let i = -maxDim; i < maxDim; i += density) {
            let x1 = cx + i * cosA - maxDim * sinA;
            let y1 = cy + i * sinA + maxDim * cosA;
            let x2 = cx + i * cosA + maxDim * sinA;
            let y2 = cy + i * sinA - maxDim * cosA;
            line(x1, y1, x2, y2);
        }
    }
    drawingContext.restore();
    pop();
}

// --- OVERLAY: Paper Scan ---
function applyPaperScan() {
    let intensity = paperscanIntensity / 100;
    let fiberSc = paperscanFiber;
    let warmth = paperscanWarmth / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let amp = intensity * 40;
    for (let y = sy; y < ey; y += fiberSc) {
        for (let x = sx; x < ex; x += fiberSc) {
            // Fiber noise: directional (mostly horizontal)
            let hNoise = (Math.random() - 0.5) * amp;
            let vNoise = (Math.random() - 0.5) * amp * 0.3;
            let n = hNoise + vNoise;
            // Warmth tint
            let wr = warmth * 8, wg = warmth * 4, wb = -warmth * 4;
            for (let dy = 0; dy < fiberSc && (y+dy) < ey; dy++) {
                for (let dx = 0; dx < fiberSc && (x+dx) < ex; dx++) {
                    let idx = ((x+dx) + (y+dy) * totalW) * 4;
                    pixels[idx]   = Math.min(255, Math.max(0, pixels[idx] + n + wr));
                    pixels[idx+1] = Math.min(255, Math.max(0, pixels[idx+1] + n + wg));
                    pixels[idx+2] = Math.min(255, Math.max(0, pixels[idx+2] + n + wb));
                }
            }
        }
    }
}

// --- OVERLAY: Xerox ---
function applyXerox() {
    let contrast = xeroxContrast / 100;
    let noiseAmt = xeroxNoise / 100;
    let darkness = xeroxDarkness / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let thresh = 128 - (contrast - 0.5) * 80 + darkness * 40;
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = 0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2];
            // Add toner noise
            if (noiseAmt > 0) {
                lum += (Math.random() - 0.5) * noiseAmt * 60;
            }
            let val = lum > thresh ? 255 : 0;
            // Second noise layer for paper texture
            if (noiseAmt > 0 && val === 255) {
                val -= Math.random() * noiseAmt * 20;
            }
            pixels[idx] = pixels[idx+1] = pixels[idx+2] = Math.max(0, Math.min(255, Math.round(val)));
        }
    }
}

// --- OVERLAY: Grunge ---
function applyGrunge() {
    let tint = typeof hexToRGBArray === 'function' ? hexToRGBArray(grungeTint) : [204,102,119];
    let posterLevels = Math.max(2, grungePosterize);
    let grainAmt = grungeGrain / 100;
    let d = pixelDensity(), totalW = width * d;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);
    let step = 255 / (posterLevels - 1);
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let idx = (x + y * totalW) * 4;
            let lum = 0.299 * pixels[idx] + 0.587 * pixels[idx+1] + 0.114 * pixels[idx+2];
            // Posterize
            lum = Math.round(lum / step) * step;
            // Grain
            if (grainAmt > 0) {
                lum += (Math.random() - 0.5) * grainAmt * 80;
            }
            lum = Math.max(0, Math.min(255, lum));
            let lumN = lum / 255;
            // Tint
            pixels[idx]   = Math.round(tint[0] * lumN);
            pixels[idx+1] = Math.round(tint[1] * lumN);
            pixels[idx+2] = Math.round(tint[2] * lumN);
        }
    }
}

// ══════════════════════════════════════════
// CONSTRAINT SYSTEMS-INSPIRED EFFECTS
// ══════════════════════════════════════════

// Scratch canvas for draw-based effects (sift, slidestretch, cornerpin)
let _fxDrawBuf = null;
function _getFxDrawBuf(w, h) {
    if (!_fxDrawBuf || _fxDrawBuf.width !== w || _fxDrawBuf.height !== h) {
        _fxDrawBuf = document.createElement('canvas');
        _fxDrawBuf.width = w; _fxDrawBuf.height = h;
    }
    return _fxDrawBuf;
}

// ── Sift (Light Prism) ─────────────────────────
// Additive-blend offset copies for optical interference
function applySift() {
    let ctx = drawingContext;
    let cw = ctx.canvas.width, ch = ctx.canvas.height;
    let buf = _getFxDrawBuf(cw, ch);
    buf.getContext('2d').drawImage(ctx.canvas, 0, 0);

    ctx.save();
    // Clip to video region
    ctx.beginPath(); ctx.rect(videoX, videoY, videoW, videoH); ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    let alpha = (siftIntensity / 100) / siftLayers;
    ctx.globalAlpha = Math.min(alpha, 0.5);
    for (let i = 1; i <= siftLayers; i++) {
        ctx.drawImage(buf, i * siftOffsetX, i * siftOffsetY);
    }
    ctx.restore();
}

// ── Smart Pixel (content-aware pixelation) ──────
// Only pixelates low-detail cells; preserves edges/faces
function applySmartPixel() {
    let d = pixelDensity();
    let totalW = width * d;
    let sz = Math.max(4, smartpxSize) * d;
    let thresh = smartpxThreshold;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);

    for (let by = sy; by < ey; by += sz) {
        for (let bx = sx; bx < ex; bx += sz) {
            let maxY = Math.min(by + sz, ey);
            let maxX = Math.min(bx + sz, ex);
            let sumR = 0, sumG = 0, sumB = 0, count = 0;
            let minL = 255, maxL = 0;
            for (let y = by; y < maxY; y++) {
                for (let x = bx; x < maxX; x++) {
                    let idx = (x + y * totalW) * 4;
                    let r = pixels[idx], g = pixels[idx+1], b = pixels[idx+2];
                    sumR += r; sumG += g; sumB += b;
                    let l = (r + g + b) / 3;
                    if (l < minL) minL = l;
                    if (l > maxL) maxL = l;
                    count++;
                }
            }
            if (count === 0) continue;
            // Variance proxy: range of luminance in cell
            let range = maxL - minL;
            if (range < thresh) {
                // Low detail — replace with average
                let aR = sumR / count, aG = sumG / count, aB = sumB / count;
                for (let y = by; y < maxY; y++) {
                    for (let x = bx; x < maxX; x++) {
                        let idx = (x + y * totalW) * 4;
                        pixels[idx] = aR; pixels[idx+1] = aG; pixels[idx+2] = aB;
                    }
                }
            }
        }
    }
}

// ── Slide Stretch ───────────────────────────────
// Edge-pixel-repeat stretching at virtual divider positions
function applySlideStretch() {
    let ctx = drawingContext;
    let cw = ctx.canvas.width, ch = ctx.canvas.height;
    let buf = _getFxDrawBuf(cw, ch);
    buf.getContext('2d').drawImage(ctx.canvas, 0, 0);

    ctx.save();
    ctx.beginPath(); ctx.rect(videoX, videoY, videoW, videoH); ctx.clip();

    let isVert = slideAngle === 0; // vertical dividers = horizontal stretch
    let totalLen = isVert ? videoW : videoH;
    let numSegs = slideDividers + 1;
    let segLen = totalLen / numSegs;
    let stretchPx = slideStretch;

    // Clear video region
    ctx.clearRect(videoX, videoY, videoW, videoH);

    let outPos = isVert ? videoX : videoY;
    for (let i = 0; i < numSegs; i++) {
        let srcPos = (isVert ? videoX : videoY) + i * segLen;
        // Alternate segments get stretched/compressed
        let destLen = segLen + ((i % 2 === 0) ? stretchPx : -stretchPx * 0.5);
        destLen = Math.max(destLen, 2);
        if (isVert) {
            ctx.drawImage(buf, srcPos, videoY, segLen, videoH, outPos, videoY, destLen, videoH);
        } else {
            ctx.drawImage(buf, videoX, srcPos, videoW, segLen, videoX, outPos, videoW, destLen);
        }
        outPos += destLen;
    }
    ctx.restore();
}

// ── Corner Pin ──────────────────────────────────
// Perspective distortion via strip-based drawImage
function applyCornerPin() {
    let ctx = drawingContext;
    let cw = ctx.canvas.width, ch = ctx.canvas.height;
    let buf = _getFxDrawBuf(cw, ch);
    buf.getContext('2d').drawImage(ctx.canvas, 0, 0);

    ctx.save();
    ctx.beginPath(); ctx.rect(videoX, videoY, videoW, videoH); ctx.clip();
    ctx.clearRect(videoX, videoY, videoW, videoH);

    let strips = 50;
    let intensity = cornerpinIntensity / 100;
    for (let i = 0; i < strips; i++) {
        let t = i / strips;
        let srcY = videoY + t * videoH;
        let srcH = videoH / strips + 1;
        let offset = 0;

        if (cornerpinPreset === 'perspective') {
            offset = (1 - t) * videoW * 0.15 * intensity;
        } else if (cornerpinPreset === 'squeeze') {
            offset = Math.sin(t * Math.PI) * videoW * 0.25 * intensity;
        } else if (cornerpinPreset === 'twist') {
            offset = Math.sin(t * Math.PI * 2) * videoW * 0.15 * intensity;
        } else if (cornerpinPreset === 'trapezoid') {
            offset = t * videoW * 0.25 * intensity;
        }

        // The same amount comes off both sides, so the picture stays upright.
        offset = Math.abs(offset);
        let destX = videoX + offset;
        let destW = videoW - 2 * offset;
        if (destW < 2) destW = 2;
        ctx.drawImage(buf, videoX, srcY, videoW, srcH, destX, srcY, destW, srcH);
    }
    ctx.restore();
}

// ── Cellular Automata ───────────────────────────
// Pixels evolve based on neighbor rules (decay, crystal, conway, growth)
let _caBuffer = null;

function applyCellularAutomata() {
    let d = pixelDensity();
    let totalW = width * d;
    let len = pixels.length;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);

    if (!_caBuffer || _caBuffer.length !== len) {
        _caBuffer = new Uint8Array(len);
        _caBuffer.set(pixels);
    }

    let evolve = (frameCount % Math.max(1, 11 - automataSpeed)) === 0;
    let thresh = automataThreshold;

    if (evolve) {
        let buf = getScratchBuffer(len);
        buf.set(_caBuffer);

        // Step every 2px for performance
        for (let y = sy + 1; y < ey - 1; y += 2) {
            for (let x = sx + 1; x < ex - 1; x += 2) {
                let idx = (x + y * totalW) * 4;
                let lum = (buf[idx] + buf[idx+1] + buf[idx+2]) / 3;

                if (automataRule === 'decay') {
                    let diff = Math.abs(pixels[idx] - buf[idx]) + Math.abs(pixels[idx+1] - buf[idx+1]) + Math.abs(pixels[idx+2] - buf[idx+2]);
                    if (diff > 30) {
                        _caBuffer[idx] = pixels[idx]; _caBuffer[idx+1] = pixels[idx+1]; _caBuffer[idx+2] = pixels[idx+2];
                    } else {
                        _caBuffer[idx] = Math.max(0, buf[idx] - 3);
                        _caBuffer[idx+1] = Math.max(0, buf[idx+1] - 3);
                        _caBuffer[idx+2] = Math.max(0, buf[idx+2] - 3);
                    }
                } else if (automataRule === 'crystal') {
                    let avgR = 0, avgG = 0, avgB = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            let ni = ((x+dx) + (y+dy) * totalW) * 4;
                            avgR += buf[ni]; avgG += buf[ni+1]; avgB += buf[ni+2];
                        }
                    }
                    _caBuffer[idx] = Math.round(avgR / 9 / 32) * 32;
                    _caBuffer[idx+1] = Math.round(avgG / 9 / 32) * 32;
                    _caBuffer[idx+2] = Math.round(avgB / 9 / 32) * 32;
                } else if (automataRule === 'conway') {
                    let alive = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            let ni = ((x+dx) + (y+dy) * totalW) * 4;
                            if ((buf[ni] + buf[ni+1] + buf[ni+2]) / 3 > thresh) alive++;
                        }
                    }
                    let isAlive = lum > thresh;
                    if (isAlive && (alive < 2 || alive > 3)) {
                        _caBuffer[idx] = Math.round(buf[idx] * 0.85 + pixels[idx] * 0.15);
                        _caBuffer[idx+1] = Math.round(buf[idx+1] * 0.85 + pixels[idx+1] * 0.15);
                        _caBuffer[idx+2] = Math.round(buf[idx+2] * 0.85 + pixels[idx+2] * 0.15);
                    } else if (!isAlive && alive === 3) {
                        _caBuffer[idx] = pixels[idx]; _caBuffer[idx+1] = pixels[idx+1]; _caBuffer[idx+2] = pixels[idx+2];
                    }
                } else if (automataRule === 'growth') {
                    let alive = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            let ni = ((x+dx) + (y+dy) * totalW) * 4;
                            if ((buf[ni] + buf[ni+1] + buf[ni+2]) / 3 > thresh) alive++;
                        }
                    }
                    if (alive >= 4 && lum < thresh) {
                        _caBuffer[idx] = Math.min(255, buf[idx] + 12);
                        _caBuffer[idx+1] = Math.min(255, buf[idx+1] + 12);
                        _caBuffer[idx+2] = Math.min(255, buf[idx+2] + 12);
                    } else if (alive < 2) {
                        _caBuffer[idx] = Math.round(buf[idx] * 0.95 + pixels[idx] * 0.05);
                        _caBuffer[idx+1] = Math.round(buf[idx+1] * 0.95 + pixels[idx+1] * 0.05);
                        _caBuffer[idx+2] = Math.round(buf[idx+2] * 0.95 + pixels[idx+2] * 0.05);
                    }
                }
                // Copy to 2x2 block for stride-2 fill
                _caBuffer[idx+4] = _caBuffer[idx]; _caBuffer[idx+5] = _caBuffer[idx+1]; _caBuffer[idx+6] = _caBuffer[idx+2];
                let idx2 = (x + (y+1) * totalW) * 4;
                _caBuffer[idx2] = _caBuffer[idx]; _caBuffer[idx2+1] = _caBuffer[idx+1]; _caBuffer[idx2+2] = _caBuffer[idx+2];
                _caBuffer[idx2+4] = _caBuffer[idx]; _caBuffer[idx2+5] = _caBuffer[idx+1]; _caBuffer[idx2+6] = _caBuffer[idx+2];
            }
        }
    }

    // Write CA buffer to pixels
    for (let y = sy; y < ey; y++) {
        let rowStart = (sx + y * totalW) * 4;
        let rowLen = (ex - sx) * 4;
        pixels.set(_caBuffer.subarray(rowStart, rowStart + rowLen), rowStart);
    }
}

// ── Pixel Flow ──────────────────────────────────
// Pixels stream in a direction with persistent trails
let _flowBuffer = null;

function applyPixelFlow() {
    let d = pixelDensity();
    let totalW = width * d;
    let len = pixels.length;
    let sx = Math.floor(videoX * d), ex = Math.floor((videoX + videoW) * d);
    let sy = Math.floor(videoY * d), ey = Math.floor((videoY + videoH) * d);

    if (!_flowBuffer || _flowBuffer.length !== len) {
        _flowBuffer = new Uint8Array(len);
        _flowBuffer.set(pixels);
    }

    let angle = flowAngle * Math.PI / 180;
    let spd = Math.max(1, flowSpeed);
    let dx = Math.round(Math.cos(angle) * spd);
    let dy = Math.round(Math.sin(angle) * spd);
    let decay = flowDecay / 100;
    let fresh = 1 - decay;

    let buf = getScratchBuffer(len);

    // Shift flow buffer by direction
    for (let y = sy; y < ey; y++) {
        for (let x = sx; x < ex; x++) {
            let srcX = x - dx, srcY = y - dy;
            let di = (x + y * totalW) * 4;
            if (srcX >= sx && srcX < ex && srcY >= sy && srcY < ey) {
                let si = (srcX + srcY * totalW) * 4;
                buf[di]   = Math.round(_flowBuffer[si] * decay + pixels[di] * fresh);
                buf[di+1] = Math.round(_flowBuffer[si+1] * decay + pixels[di+1] * fresh);
                buf[di+2] = Math.round(_flowBuffer[si+2] * decay + pixels[di+2] * fresh);
                buf[di+3] = pixels[di+3]; // preserve alpha
            } else {
                buf[di] = pixels[di]; buf[di+1] = pixels[di+1]; buf[di+2] = pixels[di+2];
                buf[di+3] = pixels[di+3]; // preserve alpha
            }
        }
    }

    // Update persistent buffer and write to pixels
    for (let y = sy; y < ey; y++) {
        let rowStart = (sx + y * totalW) * 4;
        let rowLen = (ex - sx) * 4;
        _flowBuffer.set(buf.subarray(rowStart, rowStart + rowLen), rowStart);
        pixels.set(buf.subarray(rowStart, rowStart + rowLen), rowStart);
    }
}

// ══════════════════════════════════════════
// LAYERS PANEL
// ══════════════════════════════════════════

const SCENE_LAYERS = [
    { id:'blobs',   name:'Blobs',   hint:'Tracking rectangles and visualizations (ZOOM, THERMO, ASCII)', hasOpacity:true,  hasBlend:false },
    { id:'overlay', name:'Overlay', hint:'Uploaded video or image composited over the scene',            hasOpacity:true,  hasBlend:true  },
    { id:'mask',    name:'Mask AI', hint:'AI segmentation mask highlight (active in MASK mode)',         hasOpacity:false, hasBlend:false },
    { id:'bgdim',   name:'Bg Dim',  hint:'Darkens the background behind tracked blobs',                  hasOpacity:true,  hasBlend:false },
    { id:'video',   name:'Video',   hint:'Base video or webcam feed (always visible)',                   hasOpacity:false, hasBlend:false },
];

const LAYER_BLEND_MODES = [
    { name:'Normal',      value:'source-over' },
    { name:'Multiply',    value:'multiply' },
    { name:'Screen',      value:'screen' },
    { name:'Overlay',     value:'overlay' },
    { name:'Soft Light',  value:'soft-light' },
    { name:'Hard Light',  value:'hard-light' },
    { name:'Difference',  value:'difference' },
    { name:'Exclusion',   value:'exclusion' },
    { name:'Darken',      value:'darken' },
    { name:'Lighten',     value:'lighten' },
    { name:'Color Dodge', value:'color-dodge' },
    { name:'Color Burn',  value:'color-burn' },
];

const _eyeSvgOn = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const _eyeSvgOff = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function buildLayersPanel() {
    const container = document.getElementById('fx-layers-panel');
    if (!container) return;

    let html = '';
    // -- FX Master Opacity --
    html += '<div class="layer-card" data-layer="effects">';
    html += '<div class="layer-row"><span class="layer-name">Effects Master</span>';
    html += '<button class="layer-eye-btn" data-layer="effects" title="Toggle all effects"></button></div>';
    html += '<span class="hint-text layer-hint">Master opacity for all effects combined</span>';
    html += '<div class="layer-controls"><input type="range" class="layer-opacity-slider" data-layer="effects" min="0" max="100" step="1" value="100" title="Master FX Opacity"><span class="layer-opacity-val" data-layer="effects">100</span></div>';
    html += '</div>';

    // -- Scene Layers section --
    html += '<div class="layers-section">';
    html += '<div class="layers-header">Scene Layers</div>';
    html += '<span class="hint-text">Toggle visibility and opacity of each rendering layer.</span>';
    for (const L of SCENE_LAYERS) {
        let controlsHtml = '';
        if (L.hasOpacity || L.hasBlend) {
            let opHtml = L.hasOpacity
                ? `<input type="range" class="layer-opacity-slider" data-layer="${L.id}" min="0" max="100" step="1" value="100" title="Opacity"><span class="layer-opacity-val" data-layer="${L.id}">100</span>`
                : '';
            let blendHtml = '';
            if (L.hasBlend) {
                blendHtml = `<select class="layer-blend-select" data-layer="${L.id}">`;
                for (const b of LAYER_BLEND_MODES) blendHtml += `<option value="${b.value}">${b.name}</option>`;
                blendHtml += '</select>';
            }
            controlsHtml = `<div class="layer-controls">${opHtml}${blendHtml}</div>`;
        }
        html += `<div class="layer-card" data-layer="${L.id}">
            <div class="layer-row">
                <span class="layer-name">${L.name}</span>
                <button class="layer-eye-btn" data-layer="${L.id}" title="Toggle visibility"></button>
            </div>
            <span class="hint-text layer-hint">${L.hint}</span>
            ${controlsHtml}
        </div>`;
    }
    html += '</div>';

    container.innerHTML = html;
    container._built = true;
    _wireLayersPanelEvents(container);
    updateLayerStates();

    // Hide old post-process section
    let oldPP = document.getElementById('fx-postprocess');
    if (oldPP) oldPP.style.display = 'none';
}

function _wireLayersPanelEvents(container) {
    // Wire scene layer eye toggles
    container.querySelectorAll('.layer-eye-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.layer;
            if (id === 'blobs') blobsVisible = !blobsVisible;
            else if (id === 'overlay') { if (typeof overlayEnabled !== 'undefined') overlayEnabled = !overlayEnabled; }
            else if (id === 'mask') maskOverlayVisible = !maskOverlayVisible;
            else if (id === 'effects') masterFxEnabled = !masterFxEnabled;
            else if (id === 'bgdim') bgDim = bgDim > 0 ? 0 : 50;
            else if (id === 'video') { /* always visible */ }
            saveLayerState();
            updateLayerStates();
            if (typeof updateButtonStates === 'function') updateButtonStates();
        });
    });

    // Wire opacity sliders
    container.querySelectorAll('.layer-opacity-slider').forEach(sl => {
        sl.addEventListener('input', () => {
            const id = sl.dataset.layer;
            const v = parseInt(sl.value) / 100;
            if (id === 'blobs') blobsOpacity = v;
            else if (id === 'overlay') { if (typeof overlayOpacity !== 'undefined') overlayOpacity = v; }
            else if (id === 'effects') fxMasterOpacity = v;
            else if (id === 'bgdim') bgDim = parseInt(sl.value);
            const valEl = container.querySelector('.layer-opacity-val[data-layer="' + id + '"]');
            if (valEl) valEl.textContent = sl.value;
            saveLayerState();
        });
    });

    // Wire blend mode selects
    container.querySelectorAll('.layer-blend-select').forEach(sel => {
        sel.addEventListener('change', () => {
            if (sel.dataset.layer === 'overlay' && typeof overlayBlendMode !== 'undefined') {
                overlayBlendMode = sel.value;
            }
        });
    });
}

function updateLayerStates() {
    const container = document.getElementById('fx-layers-panel');
    if (!container || !container._built) return;

    // Sync scene layer eye buttons
    const eyeMap = {
        'blobs': blobsVisible,
        'overlay': typeof overlayEnabled !== 'undefined' ? overlayEnabled : true,
        'mask': maskOverlayVisible,
        'effects': masterFxEnabled,
        'bgdim': typeof bgDim !== 'undefined' ? bgDim > 0 : false,
        'video': true
    };
    container.querySelectorAll('.layer-eye-btn').forEach(btn => {
        const id = btn.dataset.layer;
        const vis = eyeMap[id];
        if (vis === undefined) return;
        btn.classList.toggle('off', !vis);
        btn.innerHTML = vis ? _eyeSvgOn : _eyeSvgOff;
        if (id === 'video') { btn.style.opacity = '0.3'; btn.style.cursor = 'default'; }
        const card = btn.closest('.layer-card');
        if (card) card.classList.toggle('layer-disabled', !vis && id !== 'video');
    });

    // Sync opacity sliders + value labels
    const opMap = {
        'blobs': Math.round(blobsOpacity * 100),
        'overlay': typeof overlayOpacity !== 'undefined' ? Math.round(overlayOpacity * 100) : 100,
        'effects': Math.round(fxMasterOpacity * 100),
        'bgdim': typeof bgDim !== 'undefined' ? Math.round(bgDim) : 0
    };
    container.querySelectorAll('.layer-opacity-slider').forEach(sl => {
        const v = opMap[sl.dataset.layer];
        if (v !== undefined && parseInt(sl.value) !== v) sl.value = v;
    });
    container.querySelectorAll('.layer-opacity-val').forEach(el => {
        const v = opMap[el.dataset.layer];
        if (v !== undefined) el.textContent = v;
    });

    // Sync blend selects
    container.querySelectorAll('.layer-blend-select').forEach(sel => {
        if (sel.dataset.layer === 'overlay' && typeof overlayBlendMode !== 'undefined') {
            if (sel.value !== overlayBlendMode) sel.value = overlayBlendMode;
        }
    });

    // Keep old post-process hidden
    let oldPP = document.getElementById('fx-postprocess');
    if (oldPP) oldPP.style.display = 'none';
}
