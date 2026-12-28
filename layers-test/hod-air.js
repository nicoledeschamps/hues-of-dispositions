// Things your hands make in the air: smoke off your fingertips, a moon you hold, lilies on your
// fingers, a harp to pluck and a strip of film between your palms.
// They follow the hands even when Hand Tracking is off, and need no box: see HODAir.makes.
let smokeAmount = 60, smokeRise = 45, smokeSwirl = 45, smokeStay = 35, smokeInk = '#e8edf5';
let moonSize = 55, moonLight = 35, moonTurn = 30, moonGlow = 45, moonInk = '#f3efe4';
let lilySize = 55, lilyOpen = 'hand', lilySway = 40, lilyInk = '#fbf4f1', lilyHeart = '#c9596b', lilyStem = 'on';
let harpStrings = 9, harpWhere = 'stand', harpSound = 60, harpGlow = 50, harpInk = '#ffe9c4';
let filmSize = 55, filmRoll = 40, filmSag = 35, filmTint = 35, filmInk = '#e0a868';

const HODAir = (function () {
    'use strict';
    const makes = new Set(['airsmoke', 'moon', 'lilies', 'harp', 'handfilm']);
    const EASE = 1, LEAVE = 1.5, GONE = 350, AHEAD = .09;      // seconds to fade in, and out; ms a lost hand stays; seconds it may guess ahead
    const PALM = [0, 5, 9, 13, 17];
    let wanted = -Infinity, seen = 0, frame = -1, list = [], still = [];

    const using = () => performance.now() - wanted < 1500;
    const mean = pts => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    // Everything here is measured in picture heights, y up, so a circle is a circle.
    const place = p => { const q = _lmToScreen(p); return { x: (q.x - videoX) / videoH, y: 1 - (q.y - videoY) / videoH }; };

    function take(now) {
        for (const hand of _handResults) {
            if (hand.stale) continue;
            const t = hand.sampleMs, to = hand.landmarks.map(place);
            // A hand that slips out of sight and comes back is the same hand: carry on where it left off.
            const old = list.find(h => h.id === hand.trackId) ||
                list.find(h => now - h.at > 60 && !_handResults.some(o => o.trackId === h.id && !o.stale) && gap(h.to[9], to[9]) < .3);
            if (old) old.id = hand.trackId;
            if (!old) { list = [...list, { id: hand.trackId, to, pts: to, v: to.map(() => ({ x: 0, y: 0 })), t, at: now, alpha: 0 }]; continue; }
            old.at = now;
            if (t === old.t) continue;
            const s = (t - old.t) / 1000, fresh = s > 0 && s < .3;
            Object.assign(old, { t, to, v: to.map((p, i) => fresh ? { x: (old.v[i].x + (p.x - old.to[i].x) / s) / 2, y: (old.v[i].y + (p.y - old.to[i].y) / s) / 2 } : { x: 0, y: 0 }) });
        }
    }

    // Something big and bright shaken back and forth reads as flashing. Going somewhere is free;
    // ground covered twice within a moment makes it heavy, so a moon drifts after the hand and flowers fold up (shy).
    function weigh(trail, palm, now) {
        const next = [...trail.filter(q => now - q.t < 1500), { ...palm, t: now }];
        const path = next.reduce((s, q, i) => i ? s + gap(next[i - 1], q) : 0, 0);
        return { trail: next, heavy: Math.max(0, Math.min(1, (path - gap(next[0], palm) - .6) / .8)) };
    }

    // One look a frame, shared by every effect here. Hands fade in and out; they never pop.
    function hands(dt) {
        const now = performance.now();
        wanted = now;
        window.initHandLandmarkerLazy?.();
        const n = typeof frameCount === 'number' ? frameCount : now;
        if (n === frame) return still;
        frame = n;
        take(now);
        const paused = videoEl?.elt?.paused;
        list = list.map(h => {
            const late = Math.min(AHEAD, Math.max(0, now - h.t) / 1000), up = now - h.at < GONE || paused;
            const pts = h.to.map((p, i) => {
                const speed = Math.hypot(h.v[i].x, h.v[i].y), k = late * Math.min(1, speed / .4);
                const q = { x: p.x + h.v[i].x * k, y: p.y + h.v[i].y * k };
                const a = 1 - Math.exp(-dt / (.025 + .05 * (1 - Math.min(1, gap(h.pts[i], q) / .03))));
                return dt ? { x: h.pts[i].x + (q.x - h.pts[i].x) * a, y: h.pts[i].y + (q.y - h.pts[i].y) * a } : h.pts[i];
            });
            const alpha = paused && up ? 1 : Math.max(0, Math.min(1, h.alpha + (up ? dt / EASE : -dt / LEAVE)));
            const palm = mean(PALM.map(i => pts[i])), size = Math.max(.03, gap(pts[0], pts[9]), gap(pts[5], pts[17]) * 1.3);
            // How far each finger is stretched out, 0 folded to 1 straight.
            const open = [4, 8, 12, 16, 20].map((tip, i) => Math.max(0, Math.min(1, (gap(pts[tip], pts[0]) / size - (i ? 1.05 : .85)) / (i ? .7 : .4))));
            const { trail, heavy } = weigh(h.trail || [], palm, now), k = heavy ? 1 - Math.exp(-dt / (.6 * heavy)) : 1;
            const rest = h.rest ? { x: h.rest.x + (palm.x - h.rest.x) * k, y: h.rest.y + (palm.y - h.rest.y) * k } : palm;
            const shy = (h.shy || 0) + (heavy - (h.shy || 0)) * (1 - Math.exp(-dt / (heavy > (h.shy || 0) ? .15 : .9)));
            return { ...h, was: h.pts, pts, alpha, palm, size, open, trail, rest, shy };
        }).filter(h => h.alpha > 0 || now - h.at < GONE);
        return still = list;
    }
    const soft = v => v * v * (3 - 2 * v);

    return { makes, hands, soft, gap, mean, using, usesHands: using, reset() { list = still = []; } };
})();
window.HODAir = HODAir;

const pour = (layer, name, list, kind, key = layer.key) => {
    const {fx} = layer, entry = fx.programs.get(key), u = entry?.uniforms[name+'[0]'];
    if (!u) return;
    fx.gl.useProgram(entry.program);
    fx.gl['uniform'+kind+'fv'](u.location,new Float32Array(list));
};
const wideOf = fx => fx._videoRect[2]*fx.width/(fx._videoRect[3]*fx.height);
const AIR_HEADER = STUDY_HEADER + `
uniform float u_wide;
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){vec2 i0=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    s+=a*mix(mix(hash(i0),hash(i0+vec2(1,0)),f.x),mix(hash(i0+vec2(0,1)),hash(i0+1.),f.x),f.y);p=p*2.03+7.1;a*=.5;}return s;}
`;

// ── Smoke: a small wind tunnel. Fingertips push the air and feed it smoke ───────────────
const WIND_HEADER = `#version 300 es
precision highp float;
in vec2 v_texCoord;
out vec4 fragColor;
uniform sampler2D u_texture, u_other;
uniform float u_wide, u_dt;
`;
const WIND = {
    _windMove: WIND_HEADER + `
uniform vec4 u_tips[10], u_push[10];
uniform float u_rise, u_swirl;
float spin(vec2 p,vec2 d){return texture(u_texture,p+vec2(d.x,0.)).y-texture(u_texture,p-vec2(d.x,0.)).y
    -texture(u_texture,p+vec2(0.,d.y)).x+texture(u_texture,p-vec2(0.,d.y)).x;}
void main(){
    vec2 p=v_texCoord, wide=vec2(u_wide,1.), d=1./vec2(textureSize(u_texture,0));
    vec2 v=texture(u_texture,p-texture(u_texture,p).xy*u_dt/wide).xy*exp(-.5*u_dt);
    // Small eddies die out on a coarse grid; give them back.
    float w=spin(p,d);
    vec2 g=vec2(abs(spin(p+vec2(d.x,0.),d))-abs(spin(p-vec2(d.x,0.),d)),abs(spin(p+vec2(0.,d.y),d))-abs(spin(p-vec2(0.,d.y),d)));
    g/=length(g)+1e-3;
    v+=vec2(g.y,-g.x)*w*u_swirl*u_dt*4.5;
    v.y+=min(1.,texture(u_other,p).x)*u_rise*u_dt;
    for(int i=0;i<10;i++){
        vec2 a=u_tips[i].xy,b=u_tips[i].zw-a,q=p*wide-a;
        float at=clamp(dot(q,b)/(dot(b,b)+1e-6),0.,1.), r=length(q-b*at);
        v=mix(v,u_push[i].xy,u_push[i].z*exp(-r*r/(u_push[i].w*u_push[i].w*4.))*min(1.,u_dt*14.));
    }
    // The top is open, so smoke leaves the picture instead of piling up under it.
    vec2 edge=smoothstep(vec2(0.),d*3.,p)*vec2(smoothstep(0.,d.x*3.,1.-p.x),1.);
    fragColor=vec4(clamp(v,-3.,3.)*edge.x*edge.y,0.,1.);
}`,
    _windGap: WIND_HEADER + `
void main(){
    vec2 d=1./vec2(textureSize(u_texture,0)), p=v_texCoord;
    float x=texture(u_texture,p+vec2(d.x,0.)).x-texture(u_texture,p-vec2(d.x,0.)).x;
    float y=texture(u_texture,p+vec2(0.,d.y)).y-texture(u_texture,p-vec2(0.,d.y)).y;
    fragColor=vec4(.5*(x+y),0.,0.,1.);
}`,
    _windPress: WIND_HEADER + `
void main(){
    vec2 d=1./vec2(textureSize(u_texture,0)), p=v_texCoord;
    fragColor=vec4((p.y>1.-1.5*d.y?0.:1.)*.25*(texture(u_texture,p+vec2(d.x,0.)).x+texture(u_texture,p-vec2(d.x,0.)).x+
        texture(u_texture,p+vec2(0.,d.y)).x+texture(u_texture,p-vec2(0.,d.y)).x-texture(u_other,p).x),0.,0.,1.);
}`,
    _windFix: WIND_HEADER + `
void main(){
    vec2 d=1./vec2(textureSize(u_texture,0)), p=v_texCoord;
    vec2 g=.5*vec2(texture(u_other,p+vec2(d.x,0.)).x-texture(u_other,p-vec2(d.x,0.)).x,texture(u_other,p+vec2(0.,d.y)).x-texture(u_other,p-vec2(0.,d.y)).x);
    fragColor=vec4(texture(u_texture,p).xy-g,0.,1.);
}`,
    _windSmoke: WIND_HEADER + `
uniform vec4 u_tips[10], u_push[10];
uniform float u_feed, u_keep;
void main(){
    vec2 p=v_texCoord, wide=vec2(u_wide,1.);
    vec2 from=p-texture(u_other,p).xy*u_dt/wide;
    // It spreads a little as it goes, so old smoke is softer than new.
    vec2 g=1.6/vec2(textureSize(u_texture,0));
    float s=texture(u_texture,from).x, round4=.25*(texture(u_texture,from+vec2(g.x,0.)).x+texture(u_texture,from-vec2(g.x,0.)).x+texture(u_texture,from+vec2(0.,g.y)).x+texture(u_texture,from-vec2(0.,g.y)).x);
    s=mix(s,round4,min(.6,u_dt*7.))*u_keep;
    for(int i=0;i<10;i++){
        vec2 a=u_tips[i].xy,b=u_tips[i].zw-a,q=p*wide-a;
        float at=clamp(dot(q,b)/(dot(b,b)+1e-6),0.,1.), r=length(q-b*at)/u_push[i].w;
        s+=u_push[i].z*u_feed*u_dt*exp(-r*r);
    }
    vec2 edge=smoothstep(vec2(0.),vec2(.03),p)*vec2(smoothstep(0.,.03,1.-p.x),1.);
    fragColor=vec4(min(s,3.)*edge.x*edge.y,0.,0.,1.);
}`
};

// A texture that can hold numbers past 0 to 1.
function field(layer, w, h) {
    const {fx} = layer, gl = fx.gl;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw Error('No number textures');
    const tex = fx._createTexture(), fbo = gl.createFramebuffer();
    layer.targets.push({tex,fbo});
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA16F,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('No framebuffer');
    gl.clearBufferfv(gl.COLOR,0,[0,0,0,1]);
    return {tex,fbo,w,h};
}
function ready(fx, programs) {
    for (const [name,code] of Object.entries(programs)) if (!fx.programs.get(name) && !fx.registerEffect(name,VERT_PASSTHROUGH,code)) throw Error('No '+name);
}

function blow(layer, dt) {
    const {fx} = layer, wide = wideOf(fx), across = s => Math.round(s*Math.min(2.4,Math.max(.5,wide)));
    ready(fx,WIND);
    layer.air ||= {v:[field(layer,across(96),96),field(layer,across(96),96)],p:[field(layer,across(96),96),field(layer,across(96),96)],
        gap:field(layer,across(96),96),s:[field(layer,across(360),360),field(layer,across(360),360)]};
    const air = layer.air, tips = new Array(40).fill(0), push = new Array(40).fill(0);
    HODAir.hands(dt).slice(0,2).forEach((h,n) => [4,8,12,16,20].forEach((id,i) => {
        const at = (n*5+i)*4, a = h.pts[id], b = h.was[id], s = Math.max(dt,.008);
        tips.splice(at,4,a.x,a.y,b.x,b.y);
        push.splice(at,4,(a.x-b.x)/s*.55,(a.y-b.y)/s*.55+.1+.35*smokeRise/100,HODAir.soft(h.alpha)*(.35+.65*h.open[i]),h.size*.085);
    }));
    if (dt <= 0) return air;
    const run = (name,from,other,to) => {
        fx.setTexture(name,'u_other',other.tex);
        fx.setUniform(name,'u_wide',wide);
        fx.setUniform(name,'u_dt',dt);
        layer.pass(name,from.tex,to);
    };
    for (const name of ['_windMove','_windSmoke']) { pour(layer,'u_tips',tips,'4',name); pour(layer,'u_push',push,'4',name); }
    fx.setUniform('_windMove','u_rise',.1+.9*smokeRise/100);
    fx.setUniform('_windMove','u_swirl',smokeSwirl/100);
    fx.setUniform('_windSmoke','u_feed',26*layer.value);
    fx.setUniform('_windSmoke','u_keep',Math.exp(-dt/(.35+3*smokeStay/100)));
    run('_windMove',air.v[0],air.s[0],air.v[1]); air.v.reverse();
    run('_windGap',air.v[0],air.v[0],air.gap);
    for (let i=0;i<14;i++) { run('_windPress',air.p[0],air.gap,air.p[1]); air.p.reverse(); }
    run('_windFix',air.v[0],air.p[0],air.v[1]); air.v.reverse();
    run('_windSmoke',air.s[0],air.v[0],air.s[1]); air.s.reverse();
    return air;
}

const smokeStudy = {
    label:'Smoke', band:'bass', category:'overlay', tones:['20, 22, 28','232, 237, 245'],
    hint:'Smoke pours off your fingertips and curls where you push the air. Fold a finger to thin it out. Bass thickens it.',
    params:{smokeAmount:60,smokeRise:45,smokeSwirl:45,smokeStay:35,smokeInk:'#e8edf5'},
    controls:[['Amount',0,100,v=>smokeAmount=v],['Rise',0,100,v=>smokeRise=v],['Curl',0,100,v=>smokeSwirl=v],
        ['Stays',0,100,v=>smokeStay=v],['Smoke colour','#',v=>smokeInk=v]],
    amount:()=>smokeAmount,
    prepare(layer,input,dt) {
        layer.fx.setTexture(layer.key,'u_smoke',blow(layer,dt).s[0].tex);
        glide(layer,'ink',inkOf(smokeInk),dt);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_smoke;
uniform vec3 u_ink;
void main(){
    vec2 p=vrToLocal(v_texCoord), d=vec2(1.)/vec2(textureSize(u_smoke,0));
    float s=texture(u_smoke,p).x, soft1=0., above=0.;
    for(int i=0;i<8;i++){float a=float(i)*.785;soft1+=texture(u_smoke,p+d*4.*vec2(cos(a),sin(a))).x*.125;}
    // How much smoke the light from above has to cross to get here.
    for(int i=1;i<=6;i++)above+=texture(u_smoke,p+d*vec2(-2.2,4.)*float(i)).x*.17;
    float thick=mix(s,soft1,.35), a=1.-exp(-1.5*thick);
    float shade=mix(.42,1.,exp(-.75*above))*(.94+.12*clamp((s-soft1)*3.,-1.,1.));
    vec3 c=live(p);
    c=mix(c,u_ink*shade*(.88+.12*lightness(c)),a*.93);
    finishStudy(c);
}`
};

// ── Moon: held between two palms, or floating over one ──────────────────────────────────
const moonStudy = {
    label:'Moon', band:'bass', category:'overlay', tones:['14, 16, 22','243, 239, 228'],
    hint:'Hold your hands apart and a moon hangs between them. Pull them wider and it grows. One open hand carries a small one. Bass swells it.',
    params:{moonSize:55,moonLight:35,moonTurn:30,moonGlow:45,moonInk:'#f3efe4'},
    controls:[['Size',0,100,v=>moonSize=v],['Phase',-100,100,v=>moonLight=v],['Spin',0,100,v=>moonTurn=v],
        ['Moonlight',0,100,v=>moonGlow=v],['Moon colour','#',v=>moonInk=v]],
    amount:()=>moonSize,
    prepare(layer,input,dt) {
        const hands = HODAir.hands(dt).filter(h => h.alpha > 0), [a,b] = hands, k = .62+.7*layer.value;
        let to = null;
        if (a && b) {
            const far = HODAir.gap(a.rest,b.rest);
            to = [(a.rest.x+b.rest.x)/2,(a.rest.y+b.rest.y)/2,Math.max(.03,Math.min(.27,(far-.35*(a.size+b.size))*.5))*k];
        } else if (a) to = [a.rest.x,a.rest.y+a.size*(1.35+.55*k),a.size*.62*k];
        const there = to && Math.max(...hands.map(h => h.alpha)) > .25 && (!b || Math.min(a.alpha,b.alpha) > 0);
        layer.up = Math.max(0,Math.min(1,(layer.up || 0)+(there ? dt : -dt)/.9));
        // It has weight: it swings after the hands and never jumps.
        if (to) {
            const m = layer.moon ||= {at:to,v:[0,0,0]};
            if (layer.up === 0 || layer.fx.clock.video?.paused) Object.assign(m,{at:to,v:[0,0,0]});
            for (let left=Math.min(dt,.1);left>0;left-=.008) {
                const s = Math.min(.008,left);
                m.v = m.v.map((v,i) => v+((to[i]-m.at[i])*(i<2 ? 170 : 40)-v*(i<2 ? 22 : 13))*s);
                m.at = m.at.map((x,i) => x+m.v[i]*s);
            }
        }
        const {at} = layer.moon || {at:[.5,.5,.1]};
        layer.fx.setUniform(layer.key,'u_moon',[at[0],at[1],Math.max(.01,at[2]),HODAir.soft(layer.up)]);
        layer.fx.setUniform(layer.key,'u_wide',wideOf(layer.fx));
        layer.spin = (layer.spin || 0)+dt*moonTurn*.006;
        layer.fx.setUniform(layer.key,'u_spin',layer.spin);
        glide(layer,'light',moonLight/100,dt,.6);
        glide(layer,'glow',moonGlow/100,dt);
        glide(layer,'ink',inkOf(moonInk),dt);
    },
    frag:AIR_HEADER + `
uniform vec4 u_moon;
uniform float u_spin, u_light, u_glow;
uniform vec3 u_ink;
vec3 hash3(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
// Craters: a dip with a raised rim. Returns the push on the surface and how pale it is.
vec4 craters(vec3 q,float many,float rare){
    q*=many; vec3 cell=floor(q); vec4 sum=vec4(0.);
    for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec3 c=cell+vec3(x,y,z), h=hash3(c);
        if(h.z<rare)continue;
        vec3 to=q-(c+.2+.6*h); float big=.22+.30*h.x*h.x+.12*h.y, d=length(to)/big;
        if(d>1.7)continue;
        float dip=smoothstep(.15,.75,d)*(1.-smoothstep(.80,.98,d)), fall=smoothstep(.92,1.08,d)*(1.-smoothstep(1.05,1.6,d));
        sum.xyz+=normalize(to+1e-4)*(fall*.75-dip);
        sum.w+=(1.-smoothstep(.9,1.65,d))*(h.y-.42)*.35-.10*(1.-smoothstep(.5,.8,d));
    }
    return sum;
}
float cloud3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float s=0.;
    for(int k=0;k<8;k++){vec3 o=vec3(k&1,(k>>1)&1,k>>2),w=mix(1.-f,f,o);s+=hash3(i+o).x*w.x*w.y*w.z;}return s;}
void main(){
    vec2 p=vrToLocal(v_texCoord), q=(p*vec2(u_wide,1.)-u_moon.xy)/u_moon.z;
    vec3 c=live(p);
    float r=length(q), on=u_moon.w, px=1./(u_moon.z*vrRect().w*u_resolution.y);
    float a=u_light*2.2; vec3 sun=normalize(vec3(-sin(a),.22,cos(a)));
    float full=.35+.65*max(0.,cos(a));
    // Moonlight falls on whatever is near it.
    float near=exp(-max(0.,r-1.)*1.5)*u_glow*full*on;
    c+=(c*u_ink*near*.80+u_ink*near*.10)*(1.-.8*lightness(c));
    if(r<1.+2.*px){
        vec3 n=vec3(q,sqrt(max(0.,1.-r*r)));
        float cs=cos(u_spin),sn=sin(u_spin);
        mat3 turn=mat3(cs,0.,-sn,0.,1.,0.,sn,0.,cs);
        vec3 s=turn*n;
        vec4 k=craters(s+3.1,1.9,.62)*.8+craters(s+7.7,4.4,.55)*.7+craters(s+1.3,9.,.45)*.6+craters(s+5.9,19.,.4)*.4;
        float sea=smoothstep(.47,.60,.58*cloud3(s*1.6+4.2)+.28*cloud3(s*3.7+2.)+.14*cloud3(s*9.));
        float grain=.5*cloud3(s*22.)+.5*cloud3(s*47.);
        vec3 bump=normalize(n+transpose(turn)*k.xyz*.17*(1.-.6*sea)+(grain-.5)*.10);
        // Moon dust lights up evenly; only near the edge of night do the craters throw shadows.
        float day=dot(bump,sun), lit=pow(clamp(day*1.15+.03,0.,1.),.62)*mix(.80,1.,n.z);
        float tone=mix(.74,.40,sea)+.55*k.w+.20*(grain-.5)+.10*(cloud3(s*6.)-.5);
        vec3 rock=u_ink*clamp(tone,.15,1.)*(lit*1.32+.03);
        rock+=u_ink*.05*pow(1.-n.z,2.)*max(0.,dot(n,sun)+.3);
        c=mix(c,rock,on*(1.-smoothstep(1.-1.5*px,1.+.5*px,r)));
    }
    finishStudy(c);
}`
};

// ── Lilies: real petals, bent in space, one flower on each finger ───────────────────────
const PETAL_VERTEX = `#version 300 es
precision highp float;
uniform vec4 u_bloom[10], u_lean[10];
uniform float u_wide, u_phase, u_sway;
${VIDEO_RECT_GLSL}
out vec3 v_at;
out vec4 v_petal;
void main(){
    int flower=gl_InstanceID/13, part=gl_InstanceID%13;
    vec4 b=u_bloom[flower], lean=u_lean[flower];
    ivec2 cell=ivec2(gl_VertexID/6%6,gl_VertexID/36), corner=ivec2[6](ivec2(0,0),ivec2(1,0),ivec2(0,1),ivec2(0,1),ivec2(1,0),ivec2(1,1))[gl_VertexID%6];
    vec2 g=vec2(cell+corner)/vec2(6.,14.);
    float s=g.x*2.-1., t=g.y, open=lean.w, kind=part<6?0.:part<12?1.:2.;
    float turn=float(part)*1.0472+float(flower)*2.4, inner=part%2==0?1.:0., len=1.;
    if(kind>.5){turn+=.5236;len=.80+.05*sin(float(part)*7.);}
    if(kind>1.5)len=.98;
    float bend=.10+.05*sin(u_phase*1.1+float(flower)*1.7)*u_sway, r=0., z=0., th=0.;
    // Walk out along the petal, leaning further back as it goes.
    for(int i=0;i<12;i++){
        float k=(float(i)+.5)/12.*t;
        th=kind<.5?mix(.10-.10*k,.30+bend+1.75*k*k*k+.45*k,open)+.05*(1.-inner):kind<1.5?mix(.03,.20+.25*k*k,open):.04;
        r+=sin(th)*t/12.; z+=cos(th)*t/12.;
    }
    r*=len; z*=len;
    if(kind<.5)r+=.035;
    float w=kind<.5?(.05+.25*pow(sin(3.1416*pow(t*.985+.005,.82)),1.15))*mix(.78,1.,inner)*mix(.62,1.,open)*(1.-smoothstep(.93,1.,t)*.9)
        :kind<1.5?.011+.030*smoothstep(.88,.90,t)*(1.-smoothstep(.985,1.,t)):.016+.02*smoothstep(.94,.97,t);
    vec3 Z=normalize(vec3(lean.xy,lean.z)), X=normalize(cross(vec3(0.,1.,.01),Z)), Y=cross(Z,X);
    vec3 e=X*cos(turn)+Y*sin(turn), f=Y*cos(turn)-X*sin(turn), n=-e*cos(th)+Z*sin(th);
    float cup=kind<.5?s*s*w*mix(.75,.38,t)+(1.-abs(s))*-.012+.018*sin(t*17.+s*2.+turn*3.)*abs(s)*t:0.;
    vec3 q=e*r+Z*z+f*s*w+n*cup;
    q*=b.z*step(.001,b.w);
    vec3 at=vec3(b.xy,0.)+q;
    v_at=q/b.z; v_petal=vec4(s,t,kind,b.w);
    gl_Position=vec4(vrToCanvas(vec2(at.x/u_wide,at.y))*2.-1.,-at.z,1.);
}`;
const PETAL_FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_at;
in vec4 v_petal;
uniform vec3 u_ink, u_heart;
out vec4 fragColor;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
    vec3 n=normalize(cross(dFdx(v_at),dFdy(v_at))), sun=normalize(vec3(-.45,.75,.62));
    if(n.z<0.)n=-n;
    float s=v_petal.x,t=v_petal.y, light=.62+.50*max(0.,dot(n,sun))+.12*max(0.,-dot(n,sun));
    vec3 c;
    if(v_petal.z<.5){
        float mid=exp(-s*s*70.), veins=.5+.5*cos(s*26.);
        c=mix(u_ink,u_heart,clamp((1.-smoothstep(.12,.62,t))*.50+mid*(1.-t)*.65,0.,1.));
        c=mix(c,vec3(.72,.80,.42),(1.-smoothstep(.0,.22,t))*.85);
        c*=1.-.06*veins*(1.-abs(s))-.10*mid;
        // Freckles sit on the petal and stay there.
        vec2 g=vec2(s*5.,t*15.), i=floor(g); vec2 o=vec2(hash(i),hash(i+9.))*.5+.25;
        float dot1=(1.-smoothstep(.10,.17,length(fract(g)-o)))*step(.45,hash(i+3.))*smoothstep(.12,.22,t)*(1.-smoothstep(.45,.62,t))*(1.-smoothstep(.55,.8,abs(s)));
        c=mix(c,u_heart*.55,dot1*.75);
        light*=.62+.38*smoothstep(.02,.42,t);
    }else if(v_petal.z<1.5)c=t>.885?vec3(.55,.24,.10):vec3(.80,.86,.60);
    else c=t>.94?vec3(.62,.70,.40):vec3(.76,.84,.58);
    fragColor=vec4(c*light,1.)*v_petal.w;
}`;
const STEM_VERTEX = `#version 300 es
precision highp float;
uniform vec4 u_joints[50];
uniform float u_wide;
${VIDEO_RECT_GLSL}
out vec2 v_stem;
vec2 along(int i,float t){
    int k=min(3,int(t*4.)); float f=t*4.-float(k);
    vec2 a=u_joints[i+max(k-1,0)].xy,b=u_joints[i+k].xy,c=u_joints[i+k+1].xy,d=u_joints[i+min(k+2,4)].xy;
    return .5*(2.*b+(c-a)*f+(2.*a-5.*b+4.*c-d)*f*f+(3.*b-a-3.*c+d)*f*f*f);
}
void main(){
    int i=gl_InstanceID*5; float t=float(gl_VertexID/2)/32., side=float(gl_VertexID%2)*2.-1.;
    vec2 at=along(i,t), way=normalize(along(i,min(1.,t+.01))-along(i,max(0.,t-.01))+1e-5);
    vec4 j=u_joints[i];
    at+=vec2(-way.y,way.x)*side*j.z*(.020+.012*t);
    v_stem=vec2(side,j.w*(1.-smoothstep(.55,1.,t)));
    gl_Position=vec4(vrToCanvas(vec2(at.x/u_wide,at.y))*2.-1.,.9,1.);
}`;
const STEM_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_stem;
out vec4 fragColor;
void main(){float r=1.-v_stem.x*v_stem.x;fragColor=vec4(vec3(.27,.38,.18)*(.40+.75*r)+.05*r,1.)*v_stem.y;}`;

// A see-through drawing board with smooth edges and real depth.
function board(layer) {
    const {fx} = layer, gl = fx.gl, out = layer.target(fx.width,fx.height), fbo = gl.createFramebuffer();
    const many = Math.min(4,gl.getParameter(gl.MAX_SAMPLES)), ink = gl.createRenderbuffer();
    layer.depth = gl.createRenderbuffer();
    layer.targets.push({tex:null,fbo});
    layer.inks = ink;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    for (const [buffer,format,at] of [[ink,gl.RGBA8,gl.COLOR_ATTACHMENT0],[layer.depth,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
        gl.bindRenderbuffer(gl.RENDERBUFFER,buffer);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER,many,format,fx.width,fx.height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,at,gl.RENDERBUFFER,buffer);
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER,null);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('No board');
    return {out,fbo,vao:gl.createVertexArray()};
}

const liliesStudy = {
    label:'Lilies', band:'vocal', category:'overlay', tones:['40, 58, 34','251, 244, 241'],
    hint:'A lily grows on every fingertip. Fold a finger and its flower closes to a bud; stretch it out and it opens. Shake them and they all fold up. Mids make them bigger.',
    params:{lilySize:55,lilyOpen:'hand',lilySway:40,lilyStem:'on',lilyInk:'#fbf4f1',lilyHeart:'#c9596b'},
    controls:[['Size',0,100,v=>lilySize=v],['Open',[['hand','With fingers'],['full','Always'],['bud','Buds']],v=>lilyOpen=v],
        ['Sway',0,100,v=>lilySway=v],['Stems',[['on','On'],['off','Off']],v=>lilyStem=v],
        ['Petal colour','#',v=>lilyInk=v],['Heart colour','#',v=>lilyHeart=v]],
    amount:()=>lilySize,
    prepare(layer,input,dt) {
        const {fx} = layer, gl = fx.gl, hands = HODAir.hands(dt).slice(0,2), wide = wideOf(fx);
        if (!fx.programs.get('_petal') && !(fx.registerEffect('_petal',PETAL_VERTEX,PETAL_FRAGMENT) && fx.registerEffect('_stem',STEM_VERTEX,STEM_FRAGMENT))) throw Error('No petals');
        const b = layer.board ||= board(layer), bloom = new Array(40).fill(0), lean = new Array(40).fill(1), joints = new Array(200).fill(0);
        layer.phase = (layer.phase || 0)+dt;
        layer.swell = layer.swell == null || fx.clock.video?.paused ? layer.value : layer.swell+(layer.value-layer.swell)*(1-Math.exp(-dt/.45));
        layer.opens ||= new Array(10).fill(0);
        layer.stems = Math.max(0,Math.min(1,(layer.stems ?? 1)+(lilyStem === 'on' ? dt : -dt)/.6));
        hands.forEach((h,n) => [4,8,12,16,20].forEach((id,i) => {
            const k = n*5+i, tip = h.pts[id], root = h.pts[id-2], way = {x:tip.x-root.x,y:tip.y-root.y}, l = Math.hypot(way.x,way.y) || 1;
            const goal = lilyOpen === 'full' ? 1 : lilyOpen === 'bud' ? .12 : .06+.94*h.open[i], shy = 1-h.shy;
            layer.opens[k] += (goal*shy-layer.opens[k])*(fx.clock.video?.paused ? 1 : 1-Math.exp(-dt/(goal*shy > layer.opens[k] ? .5 : .3)));
            const alive = h.alpha, sway = Math.sin(layer.phase*.9+k*1.9)*.16*lilySway/100;
            bloom.splice(k*4,4,tip.x,tip.y,h.size*(.36+.44*layer.swell)*(i ? 1 : .9)*(.55+.45*alive)*(.38+.62*shy),alive);
            // They lean out along the finger but always turn their faces to us.
            lean.splice(k*4,4,way.x/l*.62+sway,way.y/l*.62+sway*.4,.80,layer.opens[k]);
            [id,id-1,id-2,id-3,0].forEach((j,m) => joints.splice((k*5+m)*4,4,h.pts[j].x,h.pts[j].y,h.size,alive*HODAir.soft(layer.stems)*Math.min(1,.12+1.3*layer.opens[k]*h.open[i])));
        }));
        for (const name of ['_petal','_stem']) { fx.setUniform(name,'u_wide',wide); fx.setUniform(name,'u_videoRect',fx._videoRect); }
        pour(layer,'u_bloom',bloom,'4','_petal'); pour(layer,'u_lean',lean,'4','_petal'); pour(layer,'u_joints',joints,'4','_stem');
        fx.setUniform('_petal','u_phase',layer.phase);
        fx.setUniform('_petal','u_sway',lilySway/100);
        for (const [name,hex] of [['ink',lilyInk],['heart',lilyHeart]]) fx.setUniform('_petal','u_'+name,glide(layer,name,inkOf(hex),dt));
        gl.bindFramebuffer(gl.FRAMEBUFFER,b.fbo);
        gl.viewport(0,0,fx.width,fx.height);
        gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);
        gl.clearBufferfv(gl.DEPTH,0,[1]);
        gl.bindVertexArray(b.vao);
        gl.enable(gl.DEPTH_TEST);
        try {
            if (hands.length) {
                gl.useProgram(fx.programs.get('_stem').program);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,66,hands.length*5);
                gl.useProgram(fx.programs.get('_petal').program);
                gl.drawArraysInstanced(gl.TRIANGLES,0,6*14*6,hands.length*5*13);
            }
        } finally { gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null); }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,b.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,b.out.fbo);
        gl.blitFramebuffer(0,0,fx.width,fx.height,0,0,fx.width,fx.height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        fx.setTexture(layer.key,'u_flowers',b.out.tex);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_flowers;
void main(){
    vec4 f=texture(u_flowers,v_texCoord);
    // A soft shadow on the hand below.
    float under=0.;
    for(int i=0;i<8;i++){float a=float(i)*.785;under+=texture(u_flowers,v_texCoord+vec2(.004,.012)+.008*vec2(cos(a)*u_resolution.y/u_resolution.x,sin(a))).a;}
    vec3 c=texture(u_texture,v_texCoord).rgb*(1.-.045*under*(1.-f.a));
    finishStudy(c*(1.-f.a)+f.rgb);
}`
};

// ── Harp: strings that bend under a fingertip, let go, and ring ─────────────────────────
const HARP_MOST = 12, HARP_NOTES = [0,2,4,7,9];   // five notes that always sound well together
let harpVoice = null;
function harpRing(i, hard) {
    if (!harpSound || hard <= 0) return;
    try {
        const ctx = (typeof audioContext !== 'undefined' && audioContext) || (harpVoice ||= new AudioContext());
        if (ctx.state === 'suspended') ctx.resume();
        const t = ctx.currentTime, hz = 220*2**((HARP_NOTES[i%5]+12*Math.floor(i/5))/12), out = ctx.createGain(), tone = ctx.createBiquadFilter();
        tone.type = 'lowpass';
        tone.frequency.setValueAtTime(hz*7,t);
        tone.frequency.exponentialRampToValueAtTime(hz*1.6,t+1.1);
        out.gain.setValueAtTime(0,t);
        out.gain.linearRampToValueAtTime(.22*harpSound/100*Math.min(1,hard),t+.006);
        out.gain.exponentialRampToValueAtTime(.0001,t+2.4);
        for (const [kind,times,loud] of [['triangle',1,1],['sine',2.003,.35],['sine',3.01,.14]]) {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = kind; o.frequency.value = hz*times; g.gain.value = loud;
            o.connect(g).connect(tone); o.start(t); o.stop(t+2.5);
        }
        tone.connect(out);
        out.connect(ctx.destination);
        if (typeof recordingAudioDest !== 'undefined' && recordingAudioDest?.context === ctx) out.connect(recordingAudioDest);
    } catch (error) { console.warn('[Harp] No sound:', error.message); }
}

// Where the strings are: standing in the picture like a harp, or stretched from hand to hand.
function harpLines(hands, wide) {
    if (harpWhere === 'hands') {
        const [a,b] = hands;
        return a && b ? [4,8,12,16,20].map(id => ({a:a.pts[id],b:b.pts[id],alpha:Math.min(a.alpha,b.alpha)})) : [];
    }
    const n = harpStrings, span = Math.min(.66*wide,1.25);
    return Array.from({length:n},(_,i) => {
        const u = n > 1 ? i/(n-1) : .5, x = wide/2+(u-.5)*span;
        return {a:{x,y:.10+.05*u},b:{x,y:.93-.10*Math.sin(u*3.1)-.20*u*u},alpha:1};
    });
}

function playHarp(layer, hands, wide, dt) {
    const lines = harpLines(hands,wide), strings = layer.strings ||= Array.from({length:HARP_MOST},() => ({alpha:0,ring:0,pull:0,at:.5,by:null}));
    const tips = hands.filter(h => h.alpha > .3).flatMap(h => [4,8,12,16,20].map((id,i) => ({key:h.id+':'+i,i,h,now:h.pts[id],was:h.was[id]})));
    strings.forEach((s,i) => {
        const line = lines[i];
        s.alpha = Math.max(0,Math.min(1,s.alpha+(line ? dt : -dt)/.6));
        if (line) s.line = line;
        s.ring *= Math.exp(-dt/.55);
        if (!line) { s.by = null; s.pull *= Math.exp(-dt/.05); return; }
        const {a,b} = line, l = Math.hypot(b.x-a.x,b.y-a.y) || 1, d = {x:(b.x-a.x)/l,y:(b.y-a.y)/l};
        const where = p => ({off:(p.x-a.x)*-d.y+(p.y-a.y)*d.x,at:((p.x-a.x)*d.x+(p.y-a.y)*d.y)/l});
        if (harpWhere === 'hands') {
            // Each finger rings its own string when the thumb of that hand touches it.
            const near = i > 0 && hands.some(h => HODAir.gap(h.pts[4],h.pts[4+i*4]) < h.size*.28);
            if (near && !s.near) { s.ring = l*.035; s.at = .5; harpRing(i,.8); }
            s.near = near;
            return;
        }
        const finger = s.by && tips.find(t => t.key === s.by);
        if (finger) {
            const p = where(finger.now);
            // Pulled far enough, or the finger slides off the end, and it goes.
            if (Math.abs(p.off) > .045 || p.at < .02 || p.at > .98) { s.ring = Math.min(.045,Math.abs(s.pull)+.008); harpRing(i,s.ring/.045); s.by = null; }
            else { s.pull = p.off; s.at = p.at; }
        } else {
            s.by = null;
            s.pull *= Math.exp(-dt/.03);
            const hit = tips.find(t => { const p = where(t.now), q = where(t.was); return p.at > .03 && p.at < .97 && p.off*q.off <= 0 && p.off !== q.off; });
            if (hit) {
                const p = where(hit.now);
                s.at = p.at;
                if (Math.abs(p.off) > .045) { s.ring = .045; harpRing(i,1); } else { s.by = hit.key; s.pull = p.off; }
            }
        }
    });
    return strings;
}

const harpStudy = {
    label:'Harp', band:'vocal', category:'overlay', tones:['34, 24, 14','255, 233, 196'],
    hint:'Strings of light stand in front of you. Pull one with a fingertip, let go, and it rings. Or stretch five of them from hand to hand and tap finger to thumb. Mids make them shimmer.',
    params:{harpGlow:50,harpStrings:9,harpWhere:'stand',harpSound:60,harpInk:'#ffe9c4'},
    controls:[['Glow',0,100,v=>harpGlow=v],['Strings',3,12,v=>harpStrings=v],
        ['Where',[['stand','Standing'],['hands','Hand to hand']],v=>harpWhere=v],
        ['Sound',0,100,v=>harpSound=v],['String colour','#',v=>harpInk=v]],
    amount:()=>harpGlow,
    prepare(layer,input,dt) {
        const {fx,key} = layer, wide = wideOf(fx), hands = HODAir.hands(dt), ends = [], moves = [];
        layer.phase = (layer.phase || 0)+dt;
        playHarp(layer,hands,wide,dt).forEach((s,i) => {
            const {a,b} = s.line || {a:{x:0,y:0},b:{x:0,y:1}}, hum = .0022*layer.value*(.5+.5*Math.sin(layer.phase*1.3+i));
            ends.push(a.x,a.y,b.x,b.y);
            moves.push(s.pull,s.at,s.ring+hum,HODAir.soft(s.alpha)*(s.line?.alpha ?? 0));
        });
        pour(layer,'u_ends',ends,'4');
        pour(layer,'u_moves',moves,'4');
        fx.setUniform(key,'u_wide',wide);
        fx.setUniform(key,'u_phase',layer.phase);
        layer.stood = Math.max(0,Math.min(1,(layer.stood ?? 1)+(harpWhere === 'stand' ? dt : -dt)/.6));
        fx.setUniform(key,'u_stood',HODAir.soft(layer.stood));
        glide(layer,'ink',inkOf(harpInk),dt);
    },
    frag:AIR_HEADER + `
uniform vec4 u_ends[12], u_moves[12];
uniform vec3 u_ink;
uniform float u_stood;
float rail(vec2 q,vec2 a,vec2 b){vec2 d=b-a;return length(q-a-d*clamp(dot(q-a,d)/max(dot(d,d),1e-5),0.,1.));}
void main(){
    vec2 p=vrToLocal(v_texCoord), q=p*vec2(u_wide,1.);
    float px=1./(vrRect().w*u_resolution.y), line=0., glow=0., blur=0., shade=0., frame=9.;
    for(int i=0;i<12;i++){
        vec4 e=u_ends[i], m=u_moves[i];
        if(m.w<=0.)continue;
        vec2 d=e.zw-e.xy; float l=max(length(d),1e-3); d/=l;
        float at=dot(q-e.xy,d)/l, x=dot(q-e.xy,vec2(-d.y,d.x));
        float over=max(0.,max(-at,at-1.))*l, t=clamp(at,0.,1.);
        float bend=m.x*(t<m.y?t/max(m.y,.01):(1.-t)/max(1.-m.y,.01));
        float belly=m.z*sin(3.1416*t), wave=belly*sin(u_phase*19.+float(i)*2.1);
        float off=length(vec2(x-bend-wave,over)), thick=(.0011+.0011*float(11-i)/11.);
        line+=m.w*(1.-smoothstep(thick,thick+1.5*px,off));
        glow+=m.w*exp(-off*mix(210.,95.,u_amount))*(.22+.5*u_amount+min(.5,m.z*14.));
        // A ringing string is a soft blur as wide as it swings.
        blur+=m.w*(1.-smoothstep(belly*.1,belly*1.15+2.*px,abs(x-bend)))*step(over,0.)*smoothstep(.0015,.006,belly)*.42;
        shade=max(shade,m.w*exp(-off*42.));
        if(i<11&&u_moves[i+1].w>0.&&m.w>.02)frame=min(frame,min(rail(q,e.xy,u_ends[i+1].xy),rail(q,e.zw,u_ends[i+1].zw)));
        float peg=length(vec2(x,min(abs(at),abs(at-1.))*l));
        line+=m.w*.9*(1.-smoothstep(.0035,.0035+1.5*px,peg));
    }
    vec3 c=live(p);
    frame=u_stood*(1.-smoothstep(.0030,.0030+1.5*px,frame));
    c*=1.-.38*shade;
    c+=u_ink*(min(1.,glow)*.75+min(.6,blur)*.7);
    c=mix(c,u_ink*.82,frame*.9);
    finishStudy(mix(c,mix(u_ink,vec3(1.),.45),min(1.,line)));
}`
};

// ── Hand Film: a strip of the last few seconds, held between your palms ─────────────────
const handfilmStudy = {
    label:'Hand Film', band:'bass', category:'overlay', tones:['22, 14, 8','224, 168, 104'], print:640,
    hint:'Hold your hands apart and a strip of film runs between them, each frame a little further back in time. Bass makes it taller.',
    params:{filmSize:55,filmRoll:40,filmSag:35,filmTint:35,filmInk:'#e0a868'},
    controls:[['Height',0,100,v=>filmSize=v],['Roll',-100,100,v=>filmRoll=v],['Sag',0,100,v=>filmSag=v],
        ['Tint',0,100,v=>filmTint=v],['Tint colour','#',v=>filmInk=v]],
    amount:()=>filmSize, gap:()=>.3,
    prepare(layer,input,dt) {
        const {fx,key} = layer, [a,b] = [...HODAir.hands(dt)].sort((m,n) => m.palm.x-n.palm.x);
        const far = a && b ? b.palm.x-a.palm.x : 0;
        layer.up = Math.max(0,Math.min(1,(layer.up || 0)+(far > .22 && Math.min(a.alpha,b.alpha) > .2 ? dt : -dt)/.7));
        if (a && b && far > .05) {
            // The strip leans only a little, however the hands are held.
            const mid = (a.palm.y+b.palm.y)/2, lean = Math.max(-.11*far,Math.min(.11*far,(b.palm.y-a.palm.y)/2));
            const to = [a.palm.x,mid-lean,b.palm.x,mid+lean,(a.size+b.size)/2];
            const k = layer.ends && layer.up ? 1-Math.exp(-dt/.04) : 1;
            layer.ends = layer.ends && !fx.clock.video?.paused ? layer.ends.map((v,i) => v+(to[i]-v)*k) : to;
        }
        const e = layer.ends || [0,.5,1,.5,.1];
        layer.roll = (layer.roll || 0)+dt*filmRoll*.0028;
        // The strip swings a little when the hands move, then settles.
        const speed = layer.was ? Math.hypot(e[0]-layer.was[0]+e[2]-layer.was[2],e[1]-layer.was[1]+e[3]-layer.was[3]) : 0;
        layer.was = e;
        layer.swing = Math.min(1,(layer.swing || 0)*Math.exp(-dt/.7)+speed*2);
        layer.phase = (layer.phase || 0)+dt;
        fx.setUniform(key,'u_ends',e.slice(0,4));
        fx.setUniform(key,'u_size',e[4]);
        fx.setUniform(key,'u_up',HODAir.soft(layer.up));
        fx.setUniform(key,'u_roll',layer.roll);
        fx.setUniform(key,'u_swing',layer.swing*Math.sin(layer.phase*5.));
        fx.setUniform(key,'u_wide',wideOf(fx));
        glide(layer,'sag',filmSag/100,dt);
        glide(layer,'tint',filmTint/100,dt);
        glide(layer,'ink',inkOf(filmInk),dt);
    },
    frag:AIR_HEADER + `
uniform vec4 u_ends;
uniform float u_size, u_up, u_roll, u_swing, u_sag, u_tint;
uniform vec3 u_ink;
float slab(vec2 p,vec2 b,float r){vec2 d=abs(p)-b+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
void main(){
    vec2 p=vrToLocal(v_texCoord), q=p*vec2(u_wide,1.);
    vec3 c=live(p);
    float px=1.3/(vrRect().w*u_resolution.y), across=max(u_ends.z-u_ends.x,.05), t=(q.x-u_ends.x)/across, half1=u_size*(.42+.75*u_amount);
    float hang=4.*t*(1.-t), mid=mix(u_ends.y,u_ends.w,t)-u_sag*across*.32*hang+.03*u_swing*sin(6.283*t);
    float y=(q.y-mid)/half1, tall=half1;
    // Under the strip, its shadow.
    float under=(1.-smoothstep(.9,1.45,abs(y+.18)))*smoothstep(-.02,.06,t)*(1.-smoothstep(.94,1.02,t));
    c*=1.-.30*under*u_up;
    float d=max(abs(y)-1.,max(-t,t-1.)*across/tall)*tall;
    if(d<px){
        float wide1=tall*2.*.66*1.52, s=(q.x-u_ends.x)/wide1+u_roll, k=floor(s), f=fract(s)-.5;
        // Pictures stay upright; the strip only carries them up and down.
        vec2 at=vec2(f*wide1,y*tall), box=vec2(wide1*.468,tall*.66);
        float pic=1.-smoothstep(-px,px,slab(at,box,tall*.05));
        float hole=s*8., side=abs(abs(y)-.83)*tall;
        float gap1=slab(vec2((fract(hole)-.5)*wide1/8.,side),vec2(wide1*.034,tall*.085),tall*.03);
        int past1=int(mod(k,6.));
        vec2 uv=.5+at/box*.5; float shape1=(box.x/box.y)/u_wide;
        uv=.5+(uv-.5)*(shape1>1.?vec2(1.,1./shape1):vec2(shape1,1.));
        vec4 old=past(past1,uv);
        vec3 shot=mix(live(uv),old.rgb,step(.001,old.a));
        shot=mix(shot,shot*(.45+.9*u_ink)+u_ink*.05,u_tint);
        shot*=1.-.35*dot(at/box,at/box)*.6;
        vec3 strip=mix(vec3(.045,.034,.028),u_ink*.16,.35);
        strip+=u_ink*.05*smoothstep(.5,1.,sin(t*5.+y*.6+u_roll*2.));
        strip=mix(strip,shot,pic);
        strip+=vec3(1.)*.07*smoothstep(.75,1.,sin(t*7.5-1.+y*.35))*(1.-.5*pic);
        // It curls away at both ends.
        float curl=min(t,1.-t)*across/tall;
        strip*=mix(.35,1.,smoothstep(0.,.42,curl)); strip+=u_ink*.10*exp(-pow((curl-.20)*11.,2.));
        float body=(1.-smoothstep(-px,px,d))*smoothstep(-px,px,gap1);
        c=mix(c,strip,body*u_up*(.94+.06*pic));
    }
    finishStudy(c);
}`
};

Object.assign(STUDY_VALUES,{smokeAmount:()=>smokeAmount,smokeRise:()=>smokeRise,smokeSwirl:()=>smokeSwirl,smokeStay:()=>smokeStay,smokeInk:()=>smokeInk,
    moonSize:()=>moonSize,moonLight:()=>moonLight,moonTurn:()=>moonTurn,moonGlow:()=>moonGlow,moonInk:()=>moonInk,
    lilySize:()=>lilySize,lilyOpen:()=>lilyOpen,lilySway:()=>lilySway,lilyStem:()=>lilyStem,lilyInk:()=>lilyInk,lilyHeart:()=>lilyHeart,
    harpGlow:()=>harpGlow,harpStrings:()=>harpStrings,harpWhere:()=>harpWhere,harpSound:()=>harpSound,harpInk:()=>harpInk,
    filmSize:()=>filmSize,filmRoll:()=>filmRoll,filmSag:()=>filmSag,filmTint:()=>filmTint,filmInk:()=>filmInk});
registerStudies({airsmoke:smokeStudy,moon:moonStudy,lilies:liliesStudy,harp:harpStudy,handfilm:handfilmStudy});
