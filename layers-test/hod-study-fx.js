// The second set of studies. Each one describes its controls and its picture in one place,
// then registers itself with the lists the panels, presets, Patch and timeline read.
let wireOpen = 40, wireFrame = 'body', wireRoom = 30, wireInk = '#ffb347', wireGlow = '#f13a05';
let ridgeRelief = 45, ridgeWave = 35, ridgeBody = 75, ridgeLow = '#2f86a8', ridgeHigh = '#ffd9a0';
let poolSize = 45, poolSpread = 80, poolBend = 60, poolCount = 4;
let apertureRim = 35, apertureOpen = 60, apertureSoft = 70, apertureFocus = 'person', apertureX = 50, apertureY = 50;
let cutSize = 50, cutCount = 4, cutDelay = 300, cutMove = 'still', cutFront = 'off';
let petalTurn = 40, petalSize = 45, petalTint = 65, petalInk = '#d9654a';
let bloomOffset = 40, bloomWidth = 45, bloomInk = '#f4af41';
let typeSpread = 45, typeSize = 70, typeCopies = 3, typeWord = 'HUES', typeFill = 'picture', typeInk = '#ebd4a3', typeEcho = '#66ccca';
let planeGap = 45, planeHorizon = 50, planeCount = 3, planeSpeed = 40, planeFlow = 'both', planeSky = '#265aa2', planeGlow = '#ffc285';
let plateGap = 40, plateInk = 50, plateAngle = 0, plateWarm = '#e0584a', plateCool = '#3cc0ac';

const STUDY_HEADER = BODY_HEADER + `
vec3 live(vec2 p){return texture(u_texture,vrClampInner(vrToCanvas(p),u_resolution)).rgb;}
vec2 shape(){vec2 a=vrRect().zw*u_resolution;return a/a.y;}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
`;
const SMALL_GLSL = `
uniform sampler2D u_small;
vec3 soft(vec2 p){
    vec2 uv=vrToCanvas(clamp(p,0.,1.)), d=.75/vec2(textureSize(u_small,0));
    return .25*(texture(u_small,uv+d).rgb+texture(u_small,uv-d).rgb+
        texture(u_small,uv+vec2(d.x,-d.y)).rgb+texture(u_small,uv+vec2(-d.x,d.y)).rgb);
}
`;

// Every number and colour walks to its new value, whoever moved it: slider, music or hand.
function glide(layer, name, target, dt, rate = .5) {
    const bag = layer.eased ||= {}, list = Array.isArray(target) ? target : [target];
    const paused = layer.fx.clock.video?.paused;
    const old = bag[name], step = rate*dt;
    const next = list.map((v,i) => !old || paused ? v : old[i]+Math.max(-step,Math.min(step,v-old[i])));
    bag[name] = next;
    layer.fx.setUniform(layer.key,'u_'+name,Array.isArray(target) ? next : next[0]);
    return Array.isArray(target) ? next : next[0];
}
const inkOf = hex => [..._hexToGL(hex)].slice(0,3);

function turn(layer, dt) {
    layer.phase = (layer.phase || 0)+dt;
    layer.fx.setUniform(layer.key,'u_phase',layer.phase);
}

function shrink(layer, input) {
    layer.small ||= layer.target(96,54);
    layer.pass('_small',input,layer.small);
    layer.fx.setTexture(layer.key,'u_small',layer.small.tex);
}

// Where the person stands, 0 to 1 across the video, y counted down. Eased, so a cage or lens glides.
function personBox(layer, dt) {
    const bytes = layer.present && layer.fx.personLayer?.bytes;
    let goal = [.5,.5,.46,.38,.3,.5];   // centre x, y, half height, half width, top, head x
    if (bytes) {
        const rows = new Float32Array(128), cols = new Float32Array(128);
        let sum = 0;
        for (let i=0;i<bytes.length;i++) if (bytes[i] > 127) { rows[i>>7]++; cols[i&127]++; sum++; }
        if (sum > 160) {
            const edge = (list,share) => { let n = 0, i = 0; while (i < 127 && (n += list[i]) < sum*share) i++; return i/127; };
            const top = edge(rows,.01), bottom = edge(rows,.99), left = edge(cols,.02), right = edge(cols,.98);
            let head = 0, n = 0;
            const from = Math.floor(top*127), to = Math.min(127,from+Math.ceil((bottom-top)*127*.45));
            for (let y=from;y<=to;y++) for (let x=0;x<128;x++) if (bytes[y*128+x] > 127) { head += x; n++; }
            goal = [(left+right)/2,(top+bottom)/2,(bottom-top)/2,(right-left)/2,top,n ? head/n/127 : (left+right)/2];
        }
    } else if (layer.box) goal = layer.box;
    const k = layer.fx.clock.video?.paused || !layer.box ? 1 : 1-Math.exp(-dt/.45);
    layer.box = layer.box ? layer.box.map((v,i) => v+(goal[i]-v)*k) : goal;
    return layer.box;
}

// ── Wireframe: a cage of joined rails, half behind the person and half in front ─────────
const WIRE_VERTEX = `#version 300 es
precision highp float;
uniform vec2 u_size;
uniform vec4 u_cage;
uniform float u_phase, u_barrel, u_scale;
${VIDEO_RECT_GLSL}
out float v_side, v_z, v_echo;
vec3 joint(int col,int level,float echo){
    float h=float(level)*.5-1.;
    float a=float(col)*1.0471976+u_phase-.10*echo;
    float r=u_cage.z*(1.-.05*echo)*(1.-u_barrel*h*h);
    vec3 q=vec3(r*cos(a),h*u_cage.w*(1.-.03*echo),r*sin(a));
    q.yz=mat2(.978,.208,-.208,.978)*q.yz;
    return q;
}
void main(){
    int id=gl_InstanceID, echo=id/54, k=id%54;
    ivec4 s;
    if(id>=162){k=id-162;echo=0;s=ivec4(k,1,k+1,3);}
    else if(k<30)s=ivec4(k%6,k/6,k%6+1,k/6);
    else{k-=30;s=ivec4(k%6,k/6,k%6,k/6+1);}
    vec3 a=joint(s.x,s.y,float(echo)), b=joint(s.z,s.w,float(echo));
    vec2 A=a.xy/(1.-.30*a.z), B=b.xy/(1.-.30*b.z);
    vec2 px=vec2(u_size.y), dir=normalize((B-A)*px+1e-5), side=vec2(-dir.y,dir.x);
    float w=15.*u_scale, along=float(gl_VertexID%2), across=float(gl_VertexID/2)*2.-1.;
    vec2 at=mix(A,B,along)*px+side*across*w+dir*(along*2.-1.)*1.2*u_scale;
    vec2 local=vec2(u_cage.x,u_cage.y)+at/u_size;
    gl_Position=vec4(vrToCanvas(local)*2.-1.,0.,1.);
    v_side=across*w/u_scale; v_z=mix(a.z,b.z,along); v_echo=id>=162?.6:float(echo);
}`;
const WIRE_FRAGMENT = `#version 300 es
precision highp float;
in float v_side, v_z, v_echo;
uniform float u_side, u_scale;
uniform vec3 u_ink, u_glow;
out vec4 fragColor;
void main(){
    if(v_z*u_side<0.)discard;
    float d=abs(v_side), aa=.8/u_scale, dim=exp(-1.15*v_echo)*mix(.55,1.,step(0.,v_z));
    float thick=mix(1.7,.6,min(1.,v_echo));
    float core=(1.-smoothstep(thick-aa,thick+aa,d))*dim;
    float hot=(1.-smoothstep(0.,thick,d))*dim;
    float halo=pow(max(0.,1.-d/15.),3.)*.62*dim;
    fragColor=vec4(u_ink*core+vec3(.55)*hot*(1.-v_echo*.5)*u_ink+u_glow*halo*(1.-core),core);
}`;
const wireframeStudy = {
    label:'Wireframe', band:'bass', category:'overlay', tones:['80, 22, 12','255, 179, 71'],
    hint:'A glowing wire cage turns around your whole body, or just your head. Bass opens it.',
    params:{wireOpen:40,wireFrame:'body',wireRoom:30,wireInk:'#ffb347',wireGlow:'#f13a05'},
    controls:[['Opening',0,100,v=>wireOpen=v],
        ['Fit',[['body','Full body'],['head','Portrait']],v=>wireFrame=v],
        ['Room light',0,100,v=>wireRoom=v],
        ['Wire colour','#',v=>wireInk=v],['Glow colour','#',v=>wireGlow=v]],
    amount:()=>wireOpen, person:()=>true,
    prepare(layer,input,dt) {
        const {fx,key} = layer, gl = fx.gl, program = fx.programs.get('_wire');
        if (!program) throw Error('No wire shader');
        layer.back ||= layer.target(fx.width,fx.height);
        layer.front ||= layer.target(fx.width,fx.height);
        glide(layer,'room',wireRoom/100,dt);
        const glow = glide(layer,'glow',inkOf(wireGlow),dt,.9), ink = glide(layer,'ink',inkOf(wireInk),dt,.9);
        const head = glide(layer,'head',wireFrame === 'head' ? 1 : 0,dt,.8);
        const [cx,cy,hh,hw,top,hx] = personBox(layer,dt);
        const rect = fx._videoRect, size = [rect[2]*fx.width,rect[3]*fx.height], aspect = size[0]/size[1];
        const mixed = (a,b) => a+(b-a)*head, open = layer.value;
        // The cage stays inside the picture, even when the person fills it.
        const tall = Math.min(.45,mixed(hh*1.02,Math.max(.15,Math.min(.33,hh*.70)))*(.86+.26*open));
        const wide = Math.min(.47*aspect,mixed(Math.max(hw*aspect*.86,hh*.42),Math.max(.17,Math.min(.40,hh*.84)))*(.78+.62*open));
        const midX = Math.max(wide*.75/aspect,Math.min(1-wide*.75/aspect,mixed(cx,hx)));
        const midY = Math.max(tall*.96,Math.min(1-tall*.96,mixed(cy,top+tall*.92)));
        layer.phase = (layer.phase || 0)+dt*.095;   // 5.4 degrees a second
        fx.setUniform('_wire','u_size',size);
        fx.setUniform('_wire','u_cage',[midX,1-midY,wide,tall]);
        fx.setUniform('_wire','u_phase',layer.phase);
        fx.setUniform('_wire','u_barrel',.42-.36*open);
        fx.setUniform('_wire','u_scale',size[1]/720);
        fx.setUniform('_wire','u_ink',ink);
        fx.setUniform('_wire','u_glow',glow);
        fx.setUniform('_wire','u_videoRect',rect);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        try {
            for (const [target,side] of [[layer.back,-1],[layer.front,1]]) {
                gl.bindFramebuffer(gl.FRAMEBUFFER,target.fbo);
                gl.viewport(0,0,fx.width,fx.height);
                gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);
                fx.setUniform('_wire','u_side',side);
                gl.useProgram(program.program);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,168);
            }
        } finally { gl.disable(gl.BLEND); }
        fx.setUniform(key,'u_centre',[midX,1-midY]);
        fx.setTexture(key,'u_back',layer.back.tex);
        fx.setTexture(key,'u_front',layer.front.tex);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_back, u_front;
uniform float u_room;
uniform vec2 u_centre;
uniform vec3 u_glow;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec3 now=live(p);
    float l=lightness(now), fall=exp(-2.6*length((p-u_centre)*a));
    vec3 c=now*u_room*.75+vec3(.012,.011,.02)+u_glow*.20*fall;
    vec4 b=texture(u_back,v_texCoord), f=texture(u_front,v_texCoord);
    c=c*(1.-b.a)+b.rgb;
    float m=person(p), halo=0.;
    for(int i=0;i<8;i++){float t=float(i)*.785;halo+=person(p+vec2(cos(t),sin(t))*.022/a);}
    c+=u_glow*.42*(1.-m)*smoothstep(0.,1.,halo/8.);
    vec3 warm=now*(.82+.25*(1.-m))+u_glow*.10*(1.-l);
    float rim=m*(1.-smoothstep(.35,1.,halo/8.));
    c=mix(c,warm+u_glow*.55*rim,m);
    finishStudy(c*(1.-f.a)+f.rgb);
}`
};

// ── Weather Lines ───────────────────────────────────────────────────────────────────────
const weatherStudy = {
    label:'Weather Lines', band:'vocal', category:'pattern', tones:['14, 34, 48','255, 217, 160'],
    hint:'Ridges rise with the light in the picture. Body lift raises your outline out of them. Mids move Relief.',
    params:{ridgeRelief:45,ridgeWave:35,ridgeBody:75,ridgeLow:'#2f86a8',ridgeHigh:'#ffd9a0'},
    controls:[['Relief',0,100,v=>ridgeRelief=v],['Wave',0,100,v=>ridgeWave=v],['Body lift',0,100,v=>ridgeBody=v],
        ['Low colour','#',v=>ridgeLow=v],['High colour','#',v=>ridgeHigh=v]],
    amount:()=>ridgeRelief, person:()=>true,
    prepare(layer,input,dt) {
        shrink(layer,input);
        turn(layer,dt);
        glide(layer,'wave',ridgeWave/100,dt);
        glide(layer,'lift',ridgeBody/100,dt);
        glide(layer,'low',inkOf(ridgeLow),dt,.9);
        glide(layer,'high',inkOf(ridgeHigh),dt,.9);
    },
    frag:STUDY_HEADER + SMALL_GLSL + `
uniform float u_wave, u_lift;
uniform vec3 u_low, u_high;
// x: how far down the ridge sits, y: how much of the person is under it, z: its light
vec3 ridge(int j,float x){
    float f=float(j), base=.17+.075*f;
    vec2 at=vec2(x,1.-base);
    float h=lightness(texture(u_small,vrToCanvas(at)).rgb), m=person(at);
    float y=base-h*(.03+.17*u_amount)-m*.085*u_lift
        +(.004+.026*u_wave)*(sin(x*7.+u_phase*.8+f*.35)+.5*sin(x*13.-u_phase*.55+f*.8));
    return vec3(y,m,h);
}
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    float y=1.-p.y, px=1./(vrRect().w*u_resolution.y);
    vec3 now=live(p);
    float l=lightness(now), m=person(p);
    vec3 duo=mix(u_low*.35,u_high,smoothstep(.05,.8,l));
    vec3 c=mix(vec3(.02,.035,.055),u_low*.18,p.y)+u_low*.10*l;
    for(int j=0;j<12;j++){
        vec3 r=ridge(j,p.x);
        float below=y-r.x, slope=dFdx(r.x)/px;
        float cover=smoothstep(-px,px,below);
        vec3 fill=vec3(.018,.03,.046)+mix(u_low,u_high,.25*r.y)*.34*exp(-max(0.,below)*13.)*(.45+.9*r.z);
        c=mix(c,fill,cover*.93);
        float d=abs(below)/sqrt(1.+slope*slope), thick=(1.1+1.1*r.y*u_lift)*.00135;
        float ink=1.-smoothstep(thick,thick+1.6*px,d);
        vec3 tone=mix(u_low,u_high,clamp(r.z*.8+.6*r.y*u_lift,0.,1.))*mix(.62,1.12,r.y);
        c=mix(c,tone,ink)+tone*.16*exp(-d*150.);
    }
    // The body keeps its own light between the lines, so its outline reads at once.
    float inner=min(person(p+vec2(.007,0.)),min(person(p-vec2(.007,0.)),person(p+vec2(0.,.011))));
    c+=duo*m*u_lift*(.18+.62*l)*(1.-c);
    c+=u_high*max(0.,m-inner)*u_lift*.8;
    finishStudy(c);
}`
};

// ── Tide Pools ──────────────────────────────────────────────────────────────────────────
const tidepoolsStudy = {
    label:'Tide Pools', band:'vocal', category:'distortion', tones:['19, 70, 92','190, 228, 244'],
    hint:'Glass pools drift over the picture. Spread moves them apart without changing their size. Mids move Pool size.',
    params:{poolSize:45,poolSpread:80,poolBend:60,poolCount:4},
    controls:[['Pool size',0,100,v=>poolSize=v],['Spread',0,100,v=>poolSpread=v],['Bend',0,100,v=>poolBend=v],['Pools',1,7,v=>poolCount=v]],
    amount:()=>poolSize,
    prepare(layer,input,dt) {
        turn(layer,dt);
        glide(layer,'spread',poolSpread/100,dt,.35);
        glide(layer,'bend',poolBend/100,dt);
        glide(layer,'count',poolCount,dt,1);
    },
    frag:STUDY_HEADER + `
uniform float u_spread, u_bend, u_count;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec3 c=live(p);
    float n=max(1.,u_count);
    for(int k=0;k<7;k++){
        float f=float(k), here=clamp(n-f,0.,1.);
        if(here<=0.)break;
        float angle=.72+f*6.2831853/n+.05*u_phase;
        float wide=min(1.,(n-1.)*.5)*(f>5.5?0.:1.);
        vec2 centre=.5+vec2(cos(angle)*.47,sin(angle)*.40)*u_spread*wide
            +vec2(sin(u_phase*.31+f*2.1),cos(u_phase*.27+f*1.7))*vec2(.022,.03);
        float r=(.09+.19*u_amount)*(.86+.24*hash(vec2(f,3.)))*here;
        vec2 d=(p-centre)*a;
        float q=length(d)/max(.001,r);
        float shade=exp(-max(0.,q-1.)*9.)*step(1.,q);
        c*=1.-.34*shade*here;
        if(q<1.03){
            float dome=sqrt(max(0.,1.-q*q)), pull=u_bend*(.18+.62*dome);
            vec3 glass;
            glass.r=live(centre+(p-centre)*(1.-pull*.97)).r;
            glass.g=live(centre+(p-centre)*(1.-pull)).g;
            glass.b=live(centre+(p-centre)*(1.-pull*1.03)).b;
            float edge=pow(q,9.);
            glass=glass*(1.05-.42*edge)+vec3(.70,.90,.96)*(.36*edge*(.45+.55*dot(normalize(d+1e-4),vec2(-.6,.8))));
            glass+=vec3(.9,.97,1.)*.30*exp(-dot(d/r-vec2(-.40,.46),d/r-vec2(-.40,.46))*26.);
            c=mix(c,glass,(1.-smoothstep(1.-.012/r*.3,1.03,q))*here);
        }
    }
    finishStudy(c);
}`
};

// ── Soft Aperture ───────────────────────────────────────────────────────────────────────
const apertureStudy = {
    label:'Soft Aperture', band:'vocal', category:'distortion', tones:['28, 38, 56','214, 190, 170'],
    hint:'One clear opening, and everything around it melts out of focus. It can follow you or stay where you place it. Mids bend the rim.',
    params:{apertureRim:35,apertureOpen:60,apertureSoft:70,apertureFocus:'person',apertureX:50,apertureY:50},
    controls:[['Rim bend',0,100,v=>apertureRim=v],['Opening',0,100,v=>apertureOpen=v],['Softness',0,100,v=>apertureSoft=v],
        ['Focus',[['person','Follow me'],['place','Stay put']],v=>apertureFocus=v],
        ['Across',0,100,v=>apertureX=v],['Down',0,100,v=>apertureY=v]],
    amount:()=>apertureRim, person:()=>apertureFocus === 'person',
    prepare(layer,input,dt) {
        shrink(layer,input);
        turn(layer,dt);
        glide(layer,'open',apertureOpen/100,dt,.35);
        glide(layer,'soft',apertureSoft/100,dt);
        let at = [apertureX/100,1-apertureY/100];
        if (apertureFocus === 'person') {
            const [,,hh,,top,hx] = personBox(layer,dt);
            at = [hx,1-Math.min(.8,top+Math.min(.42,hh*.75))];
        }
        glide(layer,'centre',at,dt,.3);
    },
    frag:STUDY_HEADER + SMALL_GLSL + `
uniform float u_open, u_soft;
uniform vec2 u_centre;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape(), d=(p-u_centre)*a;
    float ang=atan(d.y,d.x), bend=.02+.20*u_amount;
    float r=(.15+.42*u_open)*(1.+bend*(.55*sin(3.*ang+.55*u_phase)+.32*sin(5.*ang-.42*u_phase)+.22*sin(2.*ang+.3*u_phase)));
    float q=length(d)/r;
    vec3 clear=live(p);
    float out1=smoothstep(.86,1.5,q);
    vec3 blur=clear;
    float radius=(.004+.040*u_soft)*out1;
    if(radius>.0005){
        for(int i=0;i<12;i++){
            float f=(float(i)+.5)/12., t=float(i)*2.399963;
            blur+=live(p+vec2(cos(t),sin(t))*sqrt(f)*radius/a);
        }
        blur/=13.;
    }
    blur=mix(blur,soft(p),.72*u_soft*out1);
    // Near the rim the picture leans outward, like thick glass.
    vec3 rim=live(p-d/a*.16*u_amount*smoothstep(.62,1.,q));
    vec3 inside=mix(clear,rim,smoothstep(.6,.95,q));
    vec3 outside=blur*(1.-.38*u_soft*out1)+vec3(.012,.018,.03)*out1;
    float edge=smoothstep(.94,1.03+.10*u_soft,q);
    vec3 c=mix(inside,outside,edge);
    c+=vec3(.95,.84,.74)*.13*exp(-abs(q-.985)*30.)*(.6+.4*sin(ang+.9));
    finishStudy(c);
}`
};

// ── Deep Cut ────────────────────────────────────────────────────────────────────────────
const deepcutStudy = {
    label:'Deep Cut', band:'bass', category:'overlay', tones:['20, 28, 40','232, 151, 92'],
    hint:'Windows inside windows, each a moment older. Turn on You in front to stand before them. Bass moves Window size.',
    params:{cutSize:50,cutCount:4,cutDelay:300,cutMove:'still',cutFront:'off'},
    controls:[['Window size',0,100,v=>cutSize=v],['Windows',1,6,v=>cutCount=v],['Delay (ms)',80,320,v=>cutDelay=v,20],
        ['Centre',[['still','Still'],['drift','Drift']],v=>cutMove=v],
        ['You in front',[['off','Off'],['on','On']],v=>cutFront=v]],
    amount:()=>cutSize, person:()=>cutFront === 'on', plain:true, gap:()=>cutDelay/1000,
    prepare(layer,input,dt) {
        turn(layer,dt);
        glide(layer,'drift',cutMove === 'drift' ? 1 : 0,dt);
        glide(layer,'count',cutCount,dt,1);
        glide(layer,'before',cutFront === 'on' ? 1 : 0,dt,.9);
    },
    frag:STUDY_HEADER + `
uniform float u_drift, u_count, u_before;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec2 centre=.5+u_drift*vec2(.13*sin(u_phase*.42),.08*cos(u_phase*.35));
    vec3 now=live(p), c=now*.80;
    float shrinkBy=.60+.24*u_amount;
    for(int k=0;k<6;k++){
        float f=float(k), here=clamp(u_count-f,0.,1.);
        if(here<=0.)break;
        float s=pow(shrinkBy,f+1.);
        vec2 q=(p-centre*(1.-s))/s, e=abs(q-.5)*a, half1=.5*a-.05;
        float box=length(max(e-half1,0.))-.05, px=1.5/(vrRect().w*u_resolution.y*s);
        float inside=(1.-smoothstep(-px,px,box))*here;
        c*=1.-.55*exp(-max(0.,box)*s*22.)*(1.-inside)*here;
        vec4 old=past(k,q);
        vec3 tone=mix(vec3(1.,.93,.85),vec3(.72,.86,1.),f/5.);
        c=mix(c,mix(live(clamp(q,0.,1.)),old.rgb,step(.001,old.a))*tone*(1.-.05*f),inside);
        c+=vec3(.95,.66,.44)*.55*inside*exp(-abs(box)*s*260.);
    }
    float m=person(p)*u_before, halo=0.;
    for(int i=0;i<6;i++){float t=float(i)*1.0472;halo+=person(p+vec2(cos(t),sin(t))*.018/a);}
    c*=1.-.45*u_before*(1.-m)*halo/6.;
    finishStudy(mix(c,now,m));
}`
};

// ── Petal Relay ─────────────────────────────────────────────────────────────────────────
const petalStudy = {
    label:'Petal Relay', band:'bass', category:'pattern', tones:['24, 18, 34','217, 101, 74'],
    hint:'Petals of the picture turn over in a wave from the middle out. Bass pushes the wave along.',
    params:{petalTurn:40,petalSize:45,petalTint:65,petalInk:'#d9654a'},
    controls:[['Turn',0,100,v=>petalTurn=v],['Petal size',0,100,v=>petalSize=v],['Colour strength',0,100,v=>petalTint=v],['Petal colour','#',v=>petalInk=v]],
    amount:()=>petalTurn,
    prepare(layer,input,dt) {
        shrink(layer,input);
        // Bass speeds the wave up and never pulls it back, so a petal cannot flap with the beat.
        layer.push = Math.max(0,(layer.push ?? petalTurn/100)+Math.max(-.6*dt,Math.min(.6*dt,petalTurn/100-(layer.push ?? petalTurn/100))));
        layer.travel = (layer.travel || 0)+dt*(.045+.17*layer.push);
        layer.fx.setUniform(layer.key,'u_travel',layer.travel);
        // A new grid only swaps in while the old one has faded into the picture.
        const wanted = Math.round(13-petalSize*.08);
        layer.rows ??= wanted;
        const shown = glide(layer,'shown',wanted === layer.rows ? 1 : 0,dt,1.1);
        if (!shown || layer.fx.clock.video?.paused) layer.rows = wanted;
        layer.fx.setUniform(layer.key,'u_rows',layer.rows);
        glide(layer,'tint',petalTint/100,dt);
        glide(layer,'ink',inkOf(petalInk),dt,.9);
    },
    frag:STUDY_HEADER + SMALL_GLSL + `
uniform float u_rows, u_tint, u_shown, u_travel;
uniform vec3 u_ink;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec2 g=(p-.5)*a*u_rows, cell=floor(g+.5), q=g-cell;
    vec2 mid=.5+cell/(a*u_rows);
    float far=length((mid-.5)*a)/length(.5*a);
    float w=fract(u_travel-.42*far-.05*hash(cell)+.42);
    // Open, turn over, rest on its coloured back, turn again.
    float flip=cos(3.14159265*(smoothstep(.48,.64,w)+smoothstep(.83,.99,w)));
    float wide=max(.07,abs(flip));
    bool tall=mod(cell.x+cell.y,2.)<.5;
    vec2 t=tall?q:q.yx;
    vec2 u=vec2(t.x/wide,t.y);
    float d=pow(pow(abs(u.x),2.6)+pow(abs(u.y),2.6),1./2.6);
    float aa=1.6*u_rows/(vrRect().w*u_resolution.y);
    float petal=1.-smoothstep(.485-aa/wide*.5,.485+aa/wide*.5,d);
    vec3 now=live(p), flat1=soft(mid);
    vec2 squeezed=tall?vec2(u.x,q.y):vec2(q.x,u.x);
    vec3 face=live(mid+squeezed/(a*u_rows));
    vec3 back=mix(flat1,u_ink*(.42+.85*lightness(flat1)),u_tint);
    float side=smoothstep(-.12,.12,flip);
    vec3 c=mix(back,face,side)*(.86+.18*wide-.22*smoothstep(.30,.49,d)+.10*u.x*(1.-wide));
    c=mix(vec3(.035,.03,.055)+flat1*.10,c,petal);
    finishStudy(mix(now,c,smoothstep(0.,1.,u_shown)));
}`
};

// ── Afterbloom ──────────────────────────────────────────────────────────────────────────
const afterbloomStudy = {
    label:'Afterbloom', band:'vocal', category:'overlay', tones:['60, 34, 22','244, 175, 65'],
    hint:'Contour lines of light slip away from the picture and drift through its tones. Mids move Offset.',
    params:{bloomOffset:40,bloomWidth:45,bloomInk:'#f4af41'},
    controls:[['Offset',0,100,v=>bloomOffset=v],['Line width',0,100,v=>bloomWidth=v],['Line colour','#',v=>bloomInk=v]],
    amount:()=>bloomOffset,
    prepare(layer,input,dt) {
        shrink(layer,input);
        turn(layer,dt);
        glide(layer,'wide',bloomWidth/100,dt);
        glide(layer,'ink',inkOf(bloomInk),dt,.9);
    },
    frag:STUDY_HEADER + SMALL_GLSL + `
uniform float u_wide;
uniform vec3 u_ink;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec3 now=live(p), c=now*.84;
    vec2 away=vec2(cos(.16*u_phase),sin(.16*u_phase)*.8)*(.01+.15*u_amount)/a;
    // Lines follow edges and folds. A flat sky or wall stays clear, or it would fill with colour.
    vec2 e=.012/a;
    float fold=length(vec2(sqrt(lightness(soft(p+away+vec2(e.x,0.))))-sqrt(lightness(soft(p+away-vec2(e.x,0.)))),
        sqrt(lightness(soft(p+away+vec2(0.,e.y))))-sqrt(lightness(soft(p+away-vec2(0.,e.y))))));
    for(int i=1;i>=0;i--){
        float f=float(i);
        float l=sqrt(lightness(mix(soft(p+away*(1.+.7*f)),live(p+away*(1.+.7*f)),.10)));
        float x=l*6.-.10*u_phase, slope=max(fwidth(l*6.),.004);
        float d=abs(fract(x)-.5);
        float half1=(.035+.20*u_wide)*(1.-.45*f), aa=min(.2,slope*1.2);
        float lit=smoothstep(.10,.32,l)*smoothstep(.006,.030,fold);
        float line=(1.-smoothstep(half1-aa*.5,half1+aa,d))*lit;
        vec3 tone=mix(u_ink,u_ink.brg,.32*f)*(.72+.42*l);
        c=mix(c,tone,line*(.78-.34*f));
        c+=tone*.10*(1.-smoothstep(half1,half1+.22,d))*lit;
    }
    finishStudy(c);
}`
};

// ── Type Echo ───────────────────────────────────────────────────────────────────────────
const cleanWord = word => String(word ?? '').replace(/\s+/g,' ').slice(0,24);
function drawWord(layer, word) {
    const {fx} = layer, gl = fx.gl, w = 2048, h = 512;
    const c = layer.sheet ||= Object.assign(document.createElement('canvas'),{width:w,height:h});
    const ctx = c.getContext('2d');
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0,0,w,h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const face = px => '900 '+px+'px "Arial Black","Helvetica Neue",Arial,sans-serif';
    ctx.font = face(300);
    const size = Math.min(380,300*1800/Math.max(1,ctx.measureText(word).width));
    ctx.font = face(size);
    layer.inkWidth = Math.max(60,ctx.measureText(word).width);
    layer.inkSize = size;
    // Red holds the letters, green their outline, so one picture draws both.
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#f00';
    ctx.fillText(word,w/2,h/2+size*.04);
    ctx.strokeStyle = '#0f0';
    ctx.lineWidth = Math.max(5,size*.026);
    ctx.strokeText(word,w/2,h/2+size*.04);
    if (!layer.word) {
        layer.word = fx._createTexture();
        layer.targets.push({tex:layer.word,fbo:null});
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,layer.word);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    layer.drawn = word;
}
const typeechoStudy = {
    label:'Type Echo', band:'vocal', category:'overlay', tones:['12, 20, 32','235, 212, 163'],
    hint:'Type your own word and the video plays inside it, with outlines drifting behind. Mids move Echo spread.',
    params:{typeSpread:45,typeSize:70,typeCopies:3,typeWord:'HUES',typeFill:'picture',typeInk:'#ebd4a3',typeEcho:'#66ccca'},
    controls:[['Your word','text',v=>typeWord=v,24],['Echo spread',0,100,v=>typeSpread=v],['Word size',0,100,v=>typeSize=v],['Echoes',0,6,v=>typeCopies=v],
        ['Letters',[['picture','Video'],['solid','Solid']],v=>typeFill=v],
        ['Letter colour','#',v=>typeInk=v],['Echo colour','#',v=>typeEcho=v]],
    amount:()=>typeSpread,
    prepare(layer,input,dt) {
        turn(layer,dt);
        const word = cleanWord(typeWord), paused = layer.fx.clock.video?.paused;
        if (layer.drawn === undefined || paused && layer.drawn !== word) drawWord(layer,word);
        // Wait until typing stops, then fade the old word out before the new one comes in.
        layer.still = word === layer.waiting ? (layer.still || 0)+dt : 0;
        layer.waiting = word;
        const shown = layer.shown = glide(layer,'shown',word === layer.drawn || layer.still < .35 ? 1 : 0,dt,1.4);
        if (!shown && word !== layer.drawn) drawWord(layer,word);
        // Long words fill the width, short ones stop at a comfortable height.
        const rect = layer.fx._videoRect, aspect = rect[2]*layer.fx.width/(rect[3]*layer.fx.height), big = typeSize/100;
        const wide = Math.min(aspect*(.35+.72*big)*2048/layer.inkWidth,(.22+.52*big)*2048/layer.inkSize);
        glide(layer,'wide',wide,dt,layer.shown ? .6 : 99);
        glide(layer,'copies',typeCopies,dt,1.2);
        glide(layer,'solid',typeFill === 'solid' ? 1 : 0,dt,.9);
        glide(layer,'ink',inkOf(typeInk),dt,.9);
        glide(layer,'tail',inkOf(typeEcho),dt,.9);
        layer.fx.setTexture(layer.key,'u_word',layer.word);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_word;
uniform float u_shown, u_wide, u_copies, u_solid;
uniform vec3 u_ink, u_tail;
vec2 word(vec2 p,vec2 a,vec2 move){
    vec2 q=(p-.5)*a-move;
    q.x+=q.y*.05*sin(u_phase*.35);
    vec2 uv=.5+vec2(q.x,q.y*4.)/u_wide;
    if(any(greaterThan(abs(uv-.5),vec2(.5))))return vec2(0.);
    return textureLod(u_word,uv,log2(2048./(u_wide*vrRect().w*u_resolution.y))).rg;
}
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec3 now=live(p), c=now*.24+vec3(.012,.018,.028);
    vec2 path=vec2(sin(u_phase*.42),cos(u_phase*.36)*.62);
    for(int i=6;i>0;i--){
        float f=float(i), here=clamp(u_copies-f+1.,0.,1.);
        vec2 w=word(p,a,path*f*(.008+.052*u_amount));
        vec3 tone=mix(u_ink,u_tail,min(1.,f/3.5));
        c=mix(c,tone,w.y*here*u_shown*(1.-.10*f));
    }
    vec2 w=word(p,a,vec2(0.));
    vec3 fill=mix(min(vec3(1.),now*1.12+.03)*mix(vec3(1.),u_ink,.22),u_ink*(.80+.28*lightness(now)),u_solid);
    c=mix(c,fill,w.x*u_shown);
    c=mix(c,u_ink,w.y*u_shown*.92);
    finishStudy(c);
}`
};

// ── Sky Planes ──────────────────────────────────────────────────────────────────────────
const skyStudy = {
    label:'Sky Planes', band:'bass', category:'overlay', tones:['38, 90, 162','255, 194, 133'],
    hint:'Curved bands of the picture slide past each other over a horizon. Pick the colours, how many, and which way. Bass moves Separation.',
    params:{planeGap:45,planeHorizon:50,planeCount:3,planeSpeed:40,planeFlow:'both',planeSky:'#265aa2',planeGlow:'#ffc285'},
    controls:[['Separation',0,100,v=>planeGap=v],['Horizon',0,100,v=>planeHorizon=v],['Bands',1,6,v=>planeCount=v],['Speed',0,100,v=>planeSpeed=v],
        ['Direction',[['both','Both ways'],['left','Left'],['right','Right']],v=>planeFlow=v],
        ['Sky colour','#',v=>planeSky=v],['Horizon colour','#',v=>planeGlow=v]],
    amount:()=>planeGap, gap:()=>.22,
    prepare(layer,input,dt) {
        turn(layer,dt);
        glide(layer,'horizon',planeHorizon/100,dt,.3);
        glide(layer,'count',planeCount,dt,.8);
        const pace = glide(layer,'pace',planeSpeed/100,dt)*.055;
        const odd = glide(layer,'odd',planeFlow === 'left' ? -1 : 1,dt,.8);
        const even = glide(layer,'even',planeFlow === 'right' ? 1 : -1,dt,.8);
        layer.travel ||= [0,0];
        layer.travel[0] += dt*pace*odd;
        layer.travel[1] += dt*pace*even;
        layer.fx.setUniform(layer.key,'u_travel',layer.travel);
        glide(layer,'sky',inkOf(planeSky),dt,.9);
        glide(layer,'glow',inkOf(planeGlow),dt,.9);
    },
    frag:STUDY_HEADER + `
uniform float u_horizon, u_count;
uniform vec2 u_travel;
uniform vec3 u_sky, u_glow;
vec3 overlay(vec3 b,vec3 t){return mix(2.*b*t,1.-2.*(1.-b)*(1.-t),step(.5,b));}
void main(){
    vec2 p=vrToLocal(v_texCoord);
    float y=1.-p.y, line=.24+.52*u_horizon, px=1./(vrRect().w*u_resolution.y);
    vec3 now=live(p);
    vec3 grade=y<line?mix(u_sky,u_glow,smoothstep(0.,1.,y/line)):mix(u_glow,u_sky*.35,smoothstep(0.,1.,(y-line)/(1.-line)));
    vec3 c=mix(now,overlay(now,grade),.82);
    c+=u_glow*.16*exp(-abs(y-line)*16.);
    float n=max(1.,u_count);
    for(int k=0;k<6;k++){
        float f=float(k), here=clamp(n-f,0.,1.);
        if(here<=0.)break;
        float bend=.055*sin(p.x*4.2+f*1.35+.16*u_phase)+.022*sin(p.x*8.-f*.7);
        float mid=line+(f-(n-1.)*.5)*(.075+.135*u_amount)+bend;
        float thick=.036+.030*sin(p.x*3.1416+f*.6)*.5+.018;
        float d=abs(y-mid)-thick*here;
        float inside=1.-smoothstep(-px,px,d);
        c*=1.-.42*exp(-max(0.,d+(mid-y)*.25)*34.)*(1.-inside)*here;
        float x=p.x*.86+.07+(k%2==0?u_travel.x:u_travel.y);
        x=.01+.98*(1.-abs(1.-mod(x,2.)));
        vec2 q=vec2(x,clamp(p.y+bend,.01,.99));
        vec4 old=past(k,q);
        vec3 pic=mix(live(q),old.rgb,step(.001,old.a));
        vec3 tint=mix(u_glow,u_sky,n>1.?f/(n-1.):0.);
        vec3 band=mix(pic*(.55+.55*tint),overlay(pic,tint),.55)+tint*.10;
        band*=.90+.18*clamp((mid-y)/thick,-1.,1.);
        c=mix(c,band,inside);
        c+=u_glow*.42*exp(-abs(d)*300.)*here*step(y,mid);
    }
    finishStudy(c);
}`
};

// ── Double Print ────────────────────────────────────────────────────────────────────────
const doubleprintStudy = {
    label:'Double Print', band:'vocal', category:'pattern', tones:['224, 88, 74','60, 192, 172'],
    hint:'Two inks print the same picture a little apart. Mids pull the plates further from each other.',
    params:{plateGap:40,plateInk:50,plateAngle:0,plateWarm:'#e0584a',plateCool:'#3cc0ac'},
    controls:[['Plate gap',0,100,v=>plateGap=v],['Ink amount',0,100,v=>plateInk=v],['Gap angle',-90,90,v=>plateAngle=v],
        ['First ink','#',v=>plateWarm=v],['Second ink','#',v=>plateCool=v]],
    amount:()=>plateGap,
    prepare(layer,input,dt) {
        glide(layer,'load',plateInk/100,dt);
        glide(layer,'angle',plateAngle*Math.PI/180,dt,.4);
        glide(layer,'warm',inkOf(plateWarm),dt,.9);
        glide(layer,'cool',inkOf(plateCool),dt,.9);
    },
    frag:STUDY_HEADER + `
uniform float u_load, u_angle;
uniform vec3 u_warm, u_cool;
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec2 d=vec2(cos(u_angle),sin(u_angle))*(.001+.055*u_amount)/a;
    float one=dot(live(p+d),vec3(.30,.53,.17)), two=dot(live(p-d),vec3(.25,.49,.26));
    float w=smoothstep(0.,1.,clamp(one*1.32-.26+u_load*.34,0.,1.));
    float u=smoothstep(0.,1.,clamp(two*1.40-.24+u_load*.30,0.,1.));
    // The paper grain is fixed to the page and never reseeds.
    float grain=hash(floor(v_texCoord*u_resolution*720./u_resolution.y))-.5;
    vec3 c=vec3(.075,.085,.145)+u_warm*w*.80+u_cool*u*.72;
    c=mix(c,vec3(.965,.925,.85),smoothstep(.55,1.05,w*u)*.62);
    finishStudy(c+grain*.045*(.35+w));
}`
};

const STUDY_EFFECTS = {
    wireframe: wireframeStudy, weather: weatherStudy, tidepools: tidepoolsStudy, aperture: apertureStudy,
    deepcut: deepcutStudy, petals: petalStudy, afterbloom: afterbloomStudy, typeecho: typeechoStudy,
    skyplanes: skyStudy, doubleprint: doubleprintStudy
};

// One description fills every list an effect card needs.
function registerStudies(studies) {
    for (const [id,study] of Object.entries(studies)) {
        const names = Object.keys(study.params);
        const controls = study.controls.map(([label,kind,...rest]) => {
            const setter = rest.find(v => typeof v === 'function');
            const name = String(setter).match(/=>\s*([\w$]+)\s*=/)[1], key = id+'-'+name.toLowerCase();
            if (Array.isArray(kind)) return {type:'selector',cid:key+'-buttons',label,setter,opts:kind.map(([v,l]) => ({v,l}))};
            if (kind === '#') return {type:'color',cid:key,hid:key+'-hex',label,setter};
            if (kind === 'text') return {type:'text',cid:key,label,setter,maxLength:rest[1]};
            return {type:'slider',sid:'slider-'+key,vid:'val-'+key,label,min:kind,max:rest[0],step:rest[2] || 1,setter};
        });
        const at = Object.fromEntries(names.map(v => [v,STUDY_VALUES[v]]));
        FX_CATEGORIES[id] = study.category;
        EFFECT_FN_MAP[id] = () => {};
        FX_DEFAULTS[id] = {...study.params};
        FX_PARAM_MAP[id] = names.map(v => ({v,g:at[v],s:controls.find(c => String(c.setter).includes('=>'+v+'=')).setter}));
        FX_UI_CONFIG[id] = {label:study.label,hasRandomize:true,controls};
        FX_TILE_META[id] = {subtitle:study.label,tones:study.tones};
        if (typeof FX_HINTS !== 'undefined') FX_HINTS[id] = study.hint;
        if (typeof SHADER_CHAIN_ORDER !== 'undefined' && !SHADER_CHAIN_ORDER.includes(id)) SHADER_CHAIN_ORDER.push(id);
        BODY_EFFECTS[id] = study;
    }
}
const STUDY_VALUES = {
    wireOpen:()=>wireOpen, wireFrame:()=>wireFrame, wireRoom:()=>wireRoom, wireInk:()=>wireInk, wireGlow:()=>wireGlow,
    ridgeRelief:()=>ridgeRelief, ridgeWave:()=>ridgeWave, ridgeBody:()=>ridgeBody, ridgeLow:()=>ridgeLow, ridgeHigh:()=>ridgeHigh,
    poolSize:()=>poolSize, poolSpread:()=>poolSpread, poolBend:()=>poolBend, poolCount:()=>poolCount,
    apertureRim:()=>apertureRim, apertureOpen:()=>apertureOpen, apertureSoft:()=>apertureSoft,
    apertureFocus:()=>apertureFocus, apertureX:()=>apertureX, apertureY:()=>apertureY,
    cutSize:()=>cutSize, cutCount:()=>cutCount, cutDelay:()=>cutDelay, cutMove:()=>cutMove, cutFront:()=>cutFront,
    petalTurn:()=>petalTurn, petalSize:()=>petalSize, petalTint:()=>petalTint, petalInk:()=>petalInk,
    bloomOffset:()=>bloomOffset, bloomWidth:()=>bloomWidth, bloomInk:()=>bloomInk,
    typeSpread:()=>typeSpread, typeSize:()=>typeSize, typeCopies:()=>typeCopies, typeWord:()=>typeWord,
    typeFill:()=>typeFill, typeInk:()=>typeInk, typeEcho:()=>typeEcho,
    planeGap:()=>planeGap, planeHorizon:()=>planeHorizon, planeCount:()=>planeCount, planeSpeed:()=>planeSpeed,
    planeFlow:()=>planeFlow, planeSky:()=>planeSky, planeGlow:()=>planeGlow,
    plateGap:()=>plateGap, plateInk:()=>plateInk, plateAngle:()=>plateAngle, plateWarm:()=>plateWarm, plateCool:()=>plateCool
};
registerStudies(STUDY_EFFECTS);

function registerStudyPasses(fx) {
    fx.registerEffect('_wire',WIRE_VERTEX,WIRE_FRAGMENT);
    fx.registerEffect('_small',VERT_PASSTHROUGH,MOTION_HEADER + `
void main(){
    vec3 c=vec3(0.);
    for(int j=0;j<4;j++)for(int i=0;i<4;i++)
        c+=texture(u_texture,vrClampInner(v_texCoord+(vec2(i,j)-1.5)*.25/vec2(96,54),u_resolution)).rgb;
    fragColor=vec4(c/16.,1.);
}`);
}
