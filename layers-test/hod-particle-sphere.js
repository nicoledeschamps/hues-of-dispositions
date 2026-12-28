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
let sphereMorph = 50;
let sphereScatter = 30;
let sphereBreathe = 'on';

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
    const full = values.length === 7 ? [...values, 'sphere', 25, 'auto'] : values;
    return full.length === 10 ? [...full, 50, 30, 'on'] : full;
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
    render.bind = bind;
    render.pointer = pointer;
    return render;
    function render() {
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
    FX_HINTS.particlesphere = 'Choose Subject to form the image from particles, Sphere to wrap it around an orb, or Morph to gather you into a turning globe and back. Person detection follows your silhouette; choose Contrast for objects. Adjust separation for the edge; move the pointer or touch to scatter the points.';
    FX_TILE_META.particlesphere = { subtitle: 'Reactive point cloud', tones: ['230, 238, 235', '15, 23, 22'] };
    FX_DEFAULTS.particlesphere = { sphereDensity:6500, spherePointSize:1.3, sphereRotation:18, sphereDisturbance:65, sphereReach:100, sphereRelief:12, sphereColorMode:'white', sphereShape:'subject', sphereSeparation:25, sphereBackground:'auto', sphereMorph:50, sphereScatter:30, sphereBreathe:'on' };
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
        {v:'sphereBackground',g:()=>sphereBackground,s:v=>sphereBackground=v},
        {v:'sphereMorph',g:()=>sphereMorph,s:v=>sphereMorph=v},
        {v:'sphereScatter',g:()=>sphereScatter,s:v=>sphereScatter=v},
        {v:'sphereBreathe',g:()=>sphereBreathe,s:v=>sphereBreathe=v}
    ];
    FX_UI_CONFIG.particlesphere = { label:'Particle Sphere', controls:[
        {type:'selector',cid:'sphere-shape-buttons',label:'Shape',setter:v=>sphereShape=v,opts:[{v:'subject',l:'SUBJECT'},{v:'sphere',l:'SPHERE'},{v:'morph',l:'MORPH'}]},
        {type:'slider',sid:'slider-sphere-morph',vid:'val-sphere-morph',label:'You to globe',min:0,max:100,step:1,setter:v=>sphereMorph=v},
        {type:'slider',sid:'slider-sphere-scatter',vid:'val-sphere-scatter',label:'Scatter',min:0,max:100,step:1,setter:v=>sphereScatter=v},
        {type:'selector',cid:'sphere-breathe-buttons',label:'Move by itself',setter:v=>sphereBreathe=v,opts:[{v:'on',l:'ON'},{v:'off',l:'OFF'}]},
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
// Morph draws far more particles than the two older shapes, so the graphics chip does it.
const PARTICLE_VERTEX = `#version 300 es
precision highp float;
uniform sampler2D u_texture, u_mask;
uniform vec2 u_size, u_pointer;
uniform float u_count, u_cols, u_rows, u_morph, u_scatter, u_spin, u_point, u_relief, u_push, u_reach, u_cut;
uniform vec3 u_tone;
${typeof VIDEO_RECT_GLSL === 'undefined' ? '' : VIDEO_RECT_GLSL}
out vec3 v_colour;
float hash(float n){return fract(sin(n*127.1+19.7)*43758.5453);}
void main(){
    float id=float(gl_VertexID), a=hash(id), b=hash(id+.37), c=hash(id*1.7+.71);
    vec2 uv=(vec2(mod(id,u_cols),floor(id/u_cols))+vec2(a,b)*.9+.05)/vec2(u_cols,u_rows);
    vec3 rgb=textureLod(u_texture,vrToCanvas(uv),0.).rgb;
    float l=dot(rgb,vec3(.2126,.7152,.0722)), aspect=u_size.x/u_size.y;
    float who=mix(1.,smoothstep(.3,.7,texture(u_mask,vec2(uv.x,1.-uv.y)).r),u_cut);
    // Each grain leaves in its own time, so the body peels into the globe instead of sliding.
    float f=smoothstep(0.,1.,clamp(u_morph*1.7-.7*(.55*(1.-uv.y)+.45*c),0.,1.)), air=4.*f*(1.-f);
    vec3 flat1=vec3((uv-.5)*vec2(aspect,1.),(l-.5)*(.06+.4*u_relief));
    float y=uv.y*2.-1., lon=(uv.x-.5)*6.2831853+u_spin, ring=sqrt(max(0.,1.-y*y));
    vec3 globe=vec3(sin(lon)*ring,y,cos(lon)*ring);
    globe.yz=mat2(.976,-.218,.218,.976)*globe.yz;
    globe*=.36*(1.+(l-.45)*(.10+.5*u_relief));
    vec3 q=mix(flat1,globe,f);
    float curl=6.2831853*a+air*1.4;
    q+=vec3(cos(curl),sin(curl),b-.5)*pow(c,2.4)*(.05*air+u_scatter*(.05+.30*air+.16*f));
    float near=1./(1.-.42*q.z);
    vec2 at=q.xy*near;
    vec2 away=at-u_pointer;
    float dist=length(away), push=max(0.,1.-dist/u_reach);
    at+=away/max(.001,dist)*push*push*u_push*.16;
    gl_Position=vec4(vrToCanvas(.5+at/vec2(aspect,1.))*2.-1.,-q.z*.9,1.);
    float facing=mix(1.,smoothstep(-.34,.30,q.z),f);
    float seen=mix(who,1.,smoothstep(.35,.9,f));
    gl_PointSize=max(1.,u_point*u_size.y/360.*near*(.80+.55*l)*(1.-.30*air));
    if(seen<.08)gl_Position=vec4(2.,2.,2.,1.);
    vec3 tone=u_tone.r<0.?pow(rgb,vec3(.80))*1.15+.05:u_tone*(.20+1.05*l);
    v_colour=tone*(.24+.86*facing)*seen;
}`;
const PARTICLE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_colour;
out vec4 fragColor;
void main(){
    vec2 d=gl_PointCoord-.5;
    if(dot(d,d)>.25)discard;
    fragColor=vec4(v_colour,1.);
}`;
function registerParticlePass(fx) { fx.registerEffect('_grains',PARTICLE_VERTEX,PARTICLE_FRAGMENT); }

const particleMorphStudy = {
    on:()=>sphereShape === 'morph', band:'bass',
    amount:()=>sphereScatter, person:()=>sphereShape === 'morph' && sphereBackground === 'auto',
    prepare(layer,input,dt) {
        const {fx,key} = layer, gl = fx.gl, program = fx.programs.get('_grains');
        if (!program) throw Error('No particle shader');
        particleSphereRenderer.bind(p5Canvas);
        layer.cloud ||= depthTarget(layer);
        const rect = fx._videoRect, size = [rect[2]*fx.width,rect[3]*fx.height], aspect = size[0]/size[1];
        const count = Math.round(Math.max(1000,Math.min(14000,sphereDensity))*6);
        const cols = Math.ceil(Math.sqrt(count*aspect)), rows = Math.ceil(count/cols);
        layer.phase = (layer.phase || 0)+dt;
        // Six degrees a second at most, however far the Rotation slider goes.
        layer.spin = (layer.spin || 0)+dt*Math.max(-6,Math.min(6,sphereRotation/3))*Math.PI/180;
        const sway = .5-.5*Math.cos(layer.phase*Math.PI*2/14);
        const goal = sphereBreathe === 'on' ? sway*Math.min(1,sphereMorph/50) : sphereMorph/100;
        const set = (name,value) => fx.setUniform('_grains',name,value);
        set('u_morph',glide(layer,'gather',goal,dt,.32));
        set('u_scatter',layer.value);
        set('u_spin',layer.spin);
        set('u_size',size);
        set('u_count',count); set('u_cols',cols); set('u_rows',rows);
        set('u_point',spherePointSize);
        set('u_relief',glide(layer,'raise',sphereRelief/100,dt));
        const p = particleSphereRenderer.pointer;
        set('u_push',glide(layer,'push',p.active ? sphereDisturbance/100 : 0,dt,1.5));
        if (p.active) layer.touch = [((p.x-videoX)/videoW-.5)*aspect,.5-(p.y-videoY)/videoH];
        set('u_pointer',layer.touch || [9,9]);
        set('u_reach',sphereReach/600);
        set('u_cut',glide(layer,'cut',layer.present ? 1 : 0,dt,1));
        set('u_tone',sphereColorMode === 'video' ? [-1,0,0] : sphereColorMode === 'mint' ? [.72,.96,.86] : [.96,.97,1]);
        set('u_videoRect',rect);
        gl.bindFramebuffer(gl.FRAMEBUFFER,layer.cloud.fbo);
        gl.viewport(0,0,fx.width,fx.height);
        gl.enable(gl.DEPTH_TEST);
        try {
            gl.clearBufferfv(gl.COLOR,0,[.012,.014,.02,1]);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.useProgram(program.program);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D,layer.mask?.tex || input);
            gl.uniform1i(program.uniforms.u_mask.location,1);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D,input);
            gl.uniform1i(program.uniforms.u_texture.location,0);
            gl.drawArrays(gl.POINTS,0,cols*rows);
        } finally { gl.disable(gl.DEPTH_TEST); }
        fx.setTexture(key,'u_old',layer.cloud.tex);
    },
    frag:typeof BODY_HEADER === 'undefined' ? '' : BODY_HEADER + `
void main(){
    vec3 c=texture(u_old,v_texCoord).rgb, glow=vec3(0.);
    for(int i=0;i<12;i++){
        float f=(float(i)+.5)/12., t=float(i)*2.399963;
        glow+=texture(u_old,v_texCoord+vec2(cos(t),sin(t)*u_resolution.x/u_resolution.y)*.012*sqrt(f)).rgb;
    }
    finishStudy(c+glow/12.*.42);
}`
};
if (typeof BODY_EFFECTS !== 'undefined') {
    BODY_EFFECTS.particlesphere = particleMorphStudy;
    SHADER_CHAIN_ORDER.push('particlesphere');
}
if (typeof module !== 'undefined') module.exports = { buildSphereGeometry, buildSubjectGeometry, buildSubjectField, upgradeParticleParams, stepSphereSpring };

if (typeof window !== 'undefined') window.upgradeParticleParams = upgradeParticleParams;
