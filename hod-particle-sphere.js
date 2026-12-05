// Original particle-sphere filter, inspired by the motion in noel's “Don't touch me.”
// Samples the current composition, so upstream Patch nodes remain visible in its colour/detail.
let sphereDensity = 6500;
let spherePointSize = 1.3;
let sphereRotation = 18;
let sphereDisturbance = 65;
let sphereReach = 100;
let sphereRelief = 12;
let sphereColorMode = 'white';
let sphereShape = 'subject';
let sphereSeparation = 25;
let sphereBackground = 'auto';

function buildSphereGeometry(count) {
    const positions = new Float32Array(count * 3);
    const uv = new Uint16Array(count * 2);
    const spring = new Float32Array(count * 4);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
        const jitter = (Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1;
        const y = 1 - 2 * (i + .5) / count, r = Math.sqrt(1 - y * y), a = i * goldenAngle + jitter * .8;
        positions[i * 3] = Math.cos(a) * r;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = Math.sin(a) * r;
        uv[i * 2] = Math.min(127, Math.floor((((a / (Math.PI * 2)) % 1 + 1) % 1) * 128));
        uv[i * 2 + 1] = Math.min(127, Math.floor((1 - y) * 64));
    }
    return { positions, uv, spring, count };
}

// A stratified image plane keeps image features in their original positions.
function buildSubjectGeometry(count, aspect) {
    const positions = new Float32Array(count * 3), uv = new Uint16Array(count * 2);
    const cols = Math.ceil(Math.sqrt(count * aspect)), rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
        const jitter = Math.sin(i * 127.1 + 19.7) * .23;
        const u = (i % cols + .5 + jitter) / cols;
        const v = (Math.floor(i / cols) + .5 + Math.cos(i * 71.7) * .23) / rows;
        positions[i * 3] = (u - .5) * 2;
        positions[i * 3 + 1] = (v - .5) * 2;
        uv[i * 2] = Math.max(0, Math.min(127, Math.floor(u * 128)));
        uv[i * 2 + 1] = Math.max(0, Math.min(127, Math.floor(v * 128)));
    }
    return { positions, uv, spring:new Float32Array(count * 4), count, aspect, shape:'subject' };
}

// Contrast separation is deliberately local and requires no camera frames to leave the browser.
function buildSubjectField(rgba, separation, background, output) {
    const field = output || new Float32Array(128 * 128);
    let br = 0, bg = 0, bb = 0, samples = 0;
    if (background === 'auto') {
        for (let i = 0; i < 128; i += 4) {
            for (const pixel of [i, 127 * 128 + i, i * 128, i * 128 + 127]) {
                br += rgba[pixel * 4]; bg += rgba[pixel * 4 + 1]; bb += rgba[pixel * 4 + 2]; samples++;
            }
        }
        br /= samples; bg /= samples; bb /= samples;
    } else if (background === 'light') { br = bg = bb = 255; }
    const cutoff = Math.max(0, Math.min(100, separation)) / 100 * .7;
    for (let i = 0; i < field.length; i++) {
        const j = i * 4, r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
        if (separation === 0) { field[i] = 1; continue; }
        const distance = Math.hypot(r - br, g - bg, b - bb) / 441.673;
        const t = Math.max(0, Math.min(1, (distance - cutoff) / .12));
        field[i] = t * t * (3 - 2 * t);
    }
    return field;
}

// Older seven-parameter patches must retain their original sphere shape.
function upgradeParticleParams(values) {
    return values.length === 7 ? [...values, 'sphere', 25, 'auto'] : values;
}

function stepSphereSpring(spring, index, dx, dy, reach, strength, dt) {
    const j = index * 4;
    let fx = 0, fy = 0;
    const distance = Math.hypot(dx, dy);
    if (distance < reach && strength > 0) {
        const force = (1 - distance / reach) ** 2 * strength * 55;
        const divisor = Math.max(distance, .5);
        fx = (distance < .5 ? 1 : dx / divisor) * force;
        fy = dy / divisor * force;
    }
    const damping = Math.exp(-8 * dt);
    spring[j + 2] = (spring[j + 2] + (fx - spring[j] * 45) * dt) * damping;
    spring[j + 3] = (spring[j + 3] + (fy - spring[j + 1] * 45) * dt) * damping;
    spring[j] += spring[j + 2] * dt;
    spring[j + 1] += spring[j + 3] * dt;
}

const particleSphereRenderer = (() => {
    let geometry, sample, sampleContext, personSample, personContext, boundCanvas, subjectField, lastTime = 0, angle = 0;
    const pointer = { x: -100000, y: -100000, active: false };
    function bind(canvas) {
        if (boundCanvas === canvas) return;
        boundCanvas = canvas;
        canvas.addEventListener('pointermove', event => {
            const rect = canvas.getBoundingClientRect();
            pointer.x = (event.clientX - rect.left) * width / rect.width;
            pointer.y = (event.clientY - rect.top) * height / rect.height;
            pointer.active = true;
        }, { passive: true });
        for (const type of ['pointerleave', 'pointercancel', 'pointerup']) {
            canvas.addEventListener(type, event => { if (event.pointerType !== 'mouse' || type !== 'pointerup') pointer.active = false; }, { passive: true });
        }
        canvas.addEventListener('pointerdown', event => {
            const rect = canvas.getBoundingClientRect();
            pointer.x = (event.clientX - rect.left) * width / rect.width;
            pointer.y = (event.clientY - rect.top) * height / rect.height;
            pointer.active = true;
        }, { passive: true });
    }
    return function render() {
        if (!p5Canvas || videoW <= 0 || videoH <= 0) return;
        bind(p5Canvas);
        const count = Math.max(1000, Math.min(14000, Math.round(sphereDensity)));
        const subject = sphereShape === 'subject';
        const aspect = videoW / videoH;
        if (!geometry || geometry.count !== count || (geometry.shape === 'subject') !== subject || (subject && Math.abs(geometry.aspect - aspect) > .01)) {
            geometry = subject ? buildSubjectGeometry(count, aspect) : buildSphereGeometry(count);
        }
        if (!sample) { sample = document.createElement('canvas'); sample.width = sample.height = 128; sampleContext = sample.getContext('2d', { willReadFrequently: true }); }
        // Read before painting the black background; use canvas coordinates at its actual pixel density.
        const scaleX = p5Canvas.width / width, scaleY = p5Canvas.height / height;
        sampleContext.drawImage(p5Canvas, videoX * scaleX, videoY * scaleY, videoW * scaleX, videoH * scaleY, 0, 0, 128, 128);
        const rgba = sampleContext.getImageData(0, 0, 128, 128).data;
        if (subject) {
            let personField = null;
            if (sphereBackground === 'auto' && typeof updateParticlePersonMask === 'function') {
                if (!personSample) { personSample = document.createElement('canvas'); personSample.width = personSample.height = 256; personContext = personSample.getContext('2d'); }
                personContext.drawImage(p5Canvas, videoX * scaleX, videoY * scaleY, videoW * scaleX, videoH * scaleY, 0, 0, 256, 256);
                personField = updateParticlePersonMask(personSample, performance.now(), sphereSeparation);
            } else document.querySelectorAll('.particle-person-status').forEach(el => el.remove());
            subjectField = personField || buildSubjectField(rgba, sphereSeparation, sphereBackground === 'contrast' ? 'auto' : sphereBackground, subjectField);
        } else document.querySelectorAll('.particle-person-status').forEach(el => el.remove());
        const now = performance.now(), dt = Math.max(.001, Math.min(.04, (now - (lastTime || now - 16)) / 1000));
        lastTime = now;
        angle += dt * sphereRotation * Math.PI / 180;
        const cs = Math.cos(angle), sn = Math.sin(angle), tiltC = Math.cos(.22), tiltS = Math.sin(.22);
        const radius = Math.min(videoW, videoH) * .42, cx = videoX + videoW / 2, cy = videoY + videoH / 2;
        const reach = sphereReach * Math.min(videoW, videoH) / 600;
        const ctx = drawingContext;
        ctx.save();
        try {
            ctx.beginPath(); ctx.rect(videoX, videoY, videoW, videoH); ctx.clip();
            ctx.fillStyle = '#000'; ctx.fillRect(videoX, videoY, videoW, videoH);
            const { positions, uv, spring } = geometry;
            for (let i = 0; i < count; i++) {
                const j = i * 3, si = (uv[i * 2] + uv[i * 2 + 1] * 128) * 4;
                const r = rgba[si], g = rgba[si + 1], b = rgba[si + 2];
                const luminance = (.2126 * r + .7152 * g + .0722 * b) / 255;
                let px, py, z, perspective, visibility = 1;
                if (subject) {
                    visibility = subjectField[si / 4];
                    // The image supplies the shape; rotation gives it a subtle depth sway.
                    z = (luminance - .5) * sphereRelief / 100;
                    const sway = Math.sin(angle) * .2;
                    perspective = 1 + z * .15;
                    px = cx + positions[j] * videoW * .46 * perspective + z * radius * sway;
                    py = cy + positions[j + 1] * videoH * .46 * perspective;
                } else {
                    const relief = 1 + (luminance - .5) * sphereRelief / 100;
                    const x = positions[j] * cs + positions[j + 2] * sn;
                    const z0 = positions[j + 2] * cs - positions[j] * sn;
                    const y = positions[j + 1] * tiltC - z0 * tiltS;
                    z = positions[j + 1] * tiltS + z0 * tiltC;
                    perspective = 3.4 / (3.4 - z * relief);
                    px = cx + x * radius * relief * perspective;
                    py = cy + y * radius * relief * perspective;
                }
                const offset = i * 4;
                const dx = pointer.active ? px + spring[offset] - pointer.x : 100000;
                const dy = pointer.active ? py + spring[offset + 1] - pointer.y : 100000;
                stepSphereSpring(spring, i, dx, dy, reach, sphereDisturbance, dt);
                const depth = .45 + .55 * (z + 1) * .5;
                if (visibility < .01) continue;
                ctx.globalAlpha = Math.min(1, visibility * (subject ? .8 + .2 * Math.pow(luminance, .65) : depth * (.45 + .55 * Math.pow(luminance, .65))));
                ctx.fillStyle = sphereColorMode === 'video' ? `rgb(${r},${g},${b})` : sphereColorMode === 'mint' ? '#b7f4da' : '#fff';
                const size = Math.max(.45, spherePointSize * (.65 + .5 * perspective));
                ctx.fillRect(px + spring[offset] - size / 2, py + spring[offset + 1] - size / 2, size, size);
            }
        } finally { ctx.restore(); }
    };
})();

function applyParticleSphere() { particleSphereRenderer(); }

if (typeof FX_UI_CONFIG !== 'undefined') {
    FX_CATEGORIES.particlesphere = 'pattern';
    EFFECT_TYPES.draw.push('particlesphere');
    EFFECT_FN_MAP.particlesphere = applyParticleSphere;
    FX_HINTS.particlesphere = 'Choose Subject to form the image from particles, or Sphere to wrap it around an orb. Person detection follows your silhouette; choose Contrast for objects. Adjust separation for the edge; move the pointer or touch to scatter the points.';
    FX_TILE_META.particlesphere = { subtitle: 'Reactive point cloud', tones: ['230, 238, 235', '15, 23, 22'] };
    FX_DEFAULTS.particlesphere = { sphereDensity:6500, spherePointSize:1.3, sphereRotation:18, sphereDisturbance:65, sphereReach:100, sphereRelief:12, sphereColorMode:'white', sphereShape:'subject', sphereSeparation:25, sphereBackground:'auto' };
    FX_PARAM_MAP.particlesphere = [
        {v:'sphereDensity',g:()=>sphereDensity,s:v=>sphereDensity=v},
        {v:'spherePointSize',g:()=>spherePointSize,s:v=>spherePointSize=v},
        {v:'sphereRotation',g:()=>sphereRotation,s:v=>sphereRotation=v},
        {v:'sphereDisturbance',g:()=>sphereDisturbance,s:v=>sphereDisturbance=v},
        {v:'sphereReach',g:()=>sphereReach,s:v=>sphereReach=v},
        {v:'sphereRelief',g:()=>sphereRelief,s:v=>sphereRelief=v},
        {v:'sphereColorMode',g:()=>sphereColorMode,s:v=>sphereColorMode=v},
        {v:'sphereShape',g:()=>sphereShape,s:v=>sphereShape=v},
        {v:'sphereSeparation',g:()=>sphereSeparation,s:v=>sphereSeparation=v},
        {v:'sphereBackground',g:()=>sphereBackground,s:v=>sphereBackground=v}
    ];
    FX_UI_CONFIG.particlesphere = { label:'Particle Sphere', controls:[
        {type:'selector',cid:'sphere-shape-buttons',label:'Shape',setter:v=>sphereShape=v,opts:[{v:'subject',l:'SUBJECT'},{v:'sphere',l:'SPHERE'}]},
        {type:'slider',sid:'slider-sphere-separation',vid:'val-sphere-separation',label:'Background separation',min:0,max:100,step:1,setter:v=>sphereSeparation=v},
        {type:'selector',cid:'sphere-background-buttons',label:'Subject detection',setter:v=>sphereBackground=v,opts:[{v:'auto',l:'PERSON (AI)'},{v:'contrast',l:'CONTRAST'},{v:'dark',l:'DARK BG'},{v:'light',l:'LIGHT BG'}]},
        {type:'slider',sid:'slider-sphere-density',vid:'val-sphere-density',label:'Particles',min:1000,max:14000,step:500,setter:v=>sphereDensity=v},
        {type:'slider',sid:'slider-sphere-point-size',vid:'val-sphere-point-size',label:'Point size',min:.5,max:4,step:.1,setter:v=>spherePointSize=v},
        {type:'slider',sid:'slider-sphere-rotation',vid:'val-sphere-rotation',label:'Rotation',min:-60,max:60,step:1,setter:v=>sphereRotation=v},
        {type:'slider',sid:'slider-sphere-disturbance',vid:'val-sphere-disturbance',label:'Disturbance',min:0,max:100,step:1,setter:v=>sphereDisturbance=v},
        {type:'slider',sid:'slider-sphere-reach',vid:'val-sphere-reach',label:'Pointer reach',min:30,max:220,step:1,setter:v=>sphereReach=v},
        {type:'slider',sid:'slider-sphere-relief',vid:'val-sphere-relief',label:'Video relief',min:0,max:60,step:1,setter:v=>sphereRelief=v},
        {type:'selector',cid:'sphere-color-buttons',label:'Color',setter:v=>sphereColorMode=v,opts:[{v:'white',l:'WHITE'},{v:'video',l:'VIDEO'},{v:'mint',l:'MINT'}]}
    ] };
}
if (typeof module !== 'undefined') module.exports = { buildSphereGeometry, buildSubjectGeometry, buildSubjectField, upgradeParticleParams, stepSphereSpring };

if (typeof window !== 'undefined') window.upgradeParticleParams = upgradeParticleParams;
