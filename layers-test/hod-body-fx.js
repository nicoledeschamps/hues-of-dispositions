// Studies use the ordered input for colour and a single clean-source matte.
// Alpha in a history layer belongs to that exact picture, even after mask loss.
const BODY_HEADER = MOTION_HEADER + `
precision highp sampler2DArray;
uniform sampler2DArray u_prints;
uniform sampler2D u_mask;
uniform float u_layers[6], u_amount, u_phase, u_present;
float lightness(vec3 c){return dot(c,vec3(.25,.65,.10));}
float person(vec2 p){return texture(u_mask,vec2(p.x,1.-p.y)).r*u_present;}
vec4 past(int i,vec2 p){
    float z=u_layers[i];
    if(z<0. || any(greaterThan(abs(p-.5),vec2(.5))))return vec4(0.);
    return texture(u_prints,vec3(vrToCanvas(p),z));
}
void finishStudy(vec3 c){
    fragColor=vec4(mix(texture(u_texture,v_texCoord).rgb,c,u_opacity),1.);
}
`;

function registerBodyPasses(fx) {
    fx.registerEffect('_columns',BLOCK_VERTEX,`#version 300 es
precision highp float;
in vec3 colour;
out vec4 fragColor;
void main(){ fragColor=vec4(colour,1.); }`);
    fx.registerEffect('_portrait',VERT_PASSTHROUGH,BODY_HEADER + `
void main(){
    fragColor=vec4(texture(u_texture,v_texCoord).rgb,person(vrToLocal(v_texCoord)));
}`);
}

function nearestPrint(ring, time) {
    const times = ring.times;
    if (!times.length || time < times[times.length-1] - .04) return -1;
    let i = 0;
    while (i+1 < times.length && Math.abs(times[i+1]-time) < Math.abs(times[i]-time)) i++;
    return Math.abs(times[i]-time) > .18 ? -1 : (ring.layer-i+32)%32;
}

function bindPrints(layer, input, route, gap, paired) {
    const {fx,key} = layer, gl = fx.gl, entry = fx.programs.get(key);
    if (!layer.prints) {
        const scale = Math.min(1,(BODY_EFFECTS[key].print || 320)/Math.max(fx.width,fx.height));
        layer.prints = new FrameHistory(gl,fx.width*scale,fx.height*scale);
        layer.indices = new Float32Array(6);
    }
    const ring = layer.prints;
    if (!ring.texture) throw Error('No print storage');
    if (ring.reduced) fx.delayWarning = 'Reduced print resolution.';
    if (layer.route !== route || layer.paired !== paired) {
        ring.times.length = 0;
        layer.route = route;
        layer.paired = paired;
    }
    if (ring.due(fx.stamp)) {
        if (!paired) ring.capture(fx.stamp,input,fx.width,fx.height);
        else if (layer.present && layer.maskStamp === fx.stamp) {
            layer.cutout ||= layer.target(ring.width,ring.height);
            fx.setTexture('_portrait','u_mask',layer.mask.tex);
            fx.setUniform('_portrait','u_present',1);
            layer.pass('_portrait',input,layer.cutout);
            ring.capture(fx.stamp,layer.cutout.tex,ring.width,ring.height);
        }
    }
    for (let i=0;i<6;i++) layer.indices[i] = nearestPrint(ring,fx.stamp-(i+1)*gap);
    gl.useProgram(entry.program);
    gl.activeTexture(gl.TEXTURE15);   // the last seat: a study's own pictures fill up from the first
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,ring.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(entry.uniforms.u_prints.location,15);
    gl.uniform1fv(entry.uniforms['u_layers[0]'].location,layer.indices);
}

function renderBodyStudy(layer, input, route) {
    const {fx,key} = layer, study = BODY_EFFECTS[key];
    const dt = Math.min(.1,layer.advance(study.amount()/100,.36));
    fx.setUniform(key,'u_amount',layer.value);
    const paired = !!study.person?.();
    if (paired) {
        fx.setTexture(key,'u_mask',layer.mask.tex);
        fx.setUniform(key,'u_present',layer.present ? 1 : 0);
    }
    if (study.gap) bindPrints(layer,input,route,study.gap(),paired && !study.plain);
    study.prepare(layer,input,dt);
    return fx.programs.get(key);
}

const depthechoStudy = {
    amount:()=>echoDistance, person:()=>true, gap:()=>.24,
    prepare(layer,input,dt) {
        layer.phase = echoDrift === 'swing' ? (layer.phase || 0)+dt*(.22+.009*echoSpeed) : 0;
        layer.fx.setUniform(layer.key,'u_phase',layer.phase);
    },
    frag:BODY_HEADER + `
void main(){
    vec2 p=vrToLocal(v_texCoord);
    float swing=sin(u_phase);
    vec2 centre=vec2(.50+.072*swing,.55+.045*sin(u_phase*.8));
    vec2 d=p-centre;
    vec2 r=d/mix(centre,1.-centre,step(vec2(0.),d));
    float span=max(abs(r.x),abs(r.y));
    vec3 c=mix(vec3(.024,.27,.216),vec3(.004,.035,.055),min(1.,length(d)*1.45));
    vec2 ray=centre+d/max(.01,span);
    float line=abs(fract((abs(r.x)>abs(r.y)?ray.y:ray.x)*3.)-.5)*span;
    c+=vec3(.04,.30,.19)*(1.-smoothstep(.001,.006,line))*smoothstep(.18,.22,span);
    for(int i=0;i<6;i++){
        float q=(float(i)+.46+.36*swing)/6.;
        float edge=abs(span-(.115+1.29*q*q));
        c+=(vec3(.39,.71,.51)*(1.-smoothstep(.001,.006,edge))+vec3(.0,.19,.12)*exp(-edge*56.))*min(1.,q*7.);
    }
    for(int i=2;i>=0;i--){
        float scale=pow(.74,float(i+1))*(.98-.34*u_amount);
        vec2 vanishing=centre-vec2(.21+.14*swing,0.);
        vec4 b=past(i,vanishing+(p-vanishing)/scale);
        vec3 green=mix(vec3(.01,.23,.19),vec3(.64,1.,.76),lightness(b.rgb));
        c+=(1.-c)*green*b.a*(.57-.11*float(i));
    }
    float a=person(p);
    vec3 live=texture(u_texture,v_texCoord).rgb;
    float l=lightness(live);
    vec3 jade=mix(vec3(.01,.10,.09),vec3(.06,.81,.48),smoothstep(.04,.56,l));
    jade=mix(jade,vec3(.82,1.,.79),smoothstep(.56,.95,l));
    finishStudy(mix(c,mix(jade,live,.21),a));
}`
};

const gesturesStudy = {
    amount:()=>gestureSpread, person:()=>gestureKey === 'person', gap:()=>gestureGap/1000,
    prepare({fx,key}) {
        const shadow = gestureKey === 'shadow';
        fx.setUniform(key,'u_shadow',shadow ? 1 : 0);
        if (shadow) fx.setTexture(key,'u_mask',fx.sourceTexture);
    },
    frag:BODY_HEADER + `
uniform float u_shadow;
float keyAt(vec3 b,vec2 p,float matte){
    float shadow=(1.-smoothstep(.24,.36,lightness(b)))*smoothstep(.04,.18,p.x)
        *(1.-smoothstep(.85,.96,p.x))*(1.-smoothstep(.45,.5,abs(p.y-.5)));
    return mix(matte,shadow,u_shadow);
}
void main(){
    vec2 p=vrToLocal(v_texCoord), aspect=vrRect().zw*u_resolution;
    aspect/=aspect.y;
    vec3 live=texture(u_texture,v_texCoord).rgb;
    vec3 c=mix(mix(vec3(.08,.14,.25),vec3(.92,.62,.42),1.-p.y),live*.72,.4);
    for(int i=5;i>=0;i--){
        float f=float(i+1)/6., a=.19*f;
        vec2 q=.5+mat2(cos(a),sin(a),-sin(a),cos(a))*((p-.5)*aspect+vec2((.15+.74*u_amount)*f,.04*f))/aspect;
        vec4 b=past(i,q);
        vec3 tint=mix(vec3(1.,.37,.13),vec3(.09,.84,.96),f);
        float alpha=keyAt(b.rgb,q,b.a)*step(.001,b.a);
        c=mix(c,tint*(.4+1.55*lightness(b.rgb)),alpha*.83);
    }
    finishStudy(mix(c,live,keyAt(live,p,person(p))));
}`
};

const thermalwaveStudy = {
    amount:()=>waveTrace, person:()=>true, gap:()=>.13,
    prepare(layer,input,dt) {
        const {fx,key} = layer;
        layer.phase = (layer.phase || 0)+dt;
        fx.setUniform(key,'u_phase',layer.phase);
        fx.setUniform(key,'u_trail',waveTrail/100);
        const levels = layer.levels ||= new Float32Array(40);
        const audio = typeof fxAudioSync !== 'undefined' && fxAudioSync[key]?.enabled &&
            audioPlaying && frequencyData;
        for (let i=0;i<40;i++) {
            const target = audio ? (audio[i*3] || 0)/255 : 0;
            levels[i] += (target-levels[i])*Math.min(1,dt*3);
        }
        const entry = fx.programs.get(key);
        fx.gl.useProgram(entry.program);
        fx.gl.uniform1fv(entry.uniforms['u_levels[0]'].location,levels);
    },
    frag:BODY_HEADER + `
uniform float u_trail, u_levels[40];
float trace(int i){
    float u=float(i)/88., t=u_phase;
    float env=.16+.84*u_levels[abs(i-44)%40];
    return .53+.054*sin(3.*u+t*.71)+(.058+.44*u_amount)*
        (env*(.68*sin(14.*u+t*1.3)+.30*cos(38.*u+t*.87)+.22*sin(67.*u-1.07*t))+.24*sin(18.*u+t*1.83));
}
vec3 thermal(vec3 b,float rim,float y){
    float q=clamp(.98-.98*lightness(b)+.26*rim+.07*sin(y*10.4),0.,1.)*6.;
    vec3 pal[7]=vec3[7](vec3(26,19,89),vec3(90,39,192),vec3(216,86,217),
        vec3(79,99,251),vec3(38,211,246),vec3(110,244,237),vec3(237,232,247));
    int j=min(5,int(q));
    return mix(pal[j],pal[j+1],q-float(j))/255.;
}
void main(){
    vec2 p=vrToLocal(v_texCoord);
    vec3 c=mix(vec3(.071,.137,.329),vec3(.02,.035,.082),min(1.,length(p-.5)*1.55));
    vec2 grid=abs(fract((p*vec2(768,432)-vec2(12,9))/68.+.5)-.5);
    c+=vec3(.037,.063,.08)*(1.-smoothstep(.002,.015,min(grid.x,grid.y)));
    int i=clamp(int(88.*p.x),0,87);
    float y=mix(trace(i),trace(i+1),fract(88.*p.x));
    float d=abs(1.-p.y-y)/max(.0023,fwidth(y)+.001);
    c+=vec3(.04,.53,.56)*exp(-d*.29)+vec3(.67,.41,.38)*(1.-smoothstep(.25,1.6,d));
    if(u_trail>0.)for(int j=5;j>0;j-=2){
        float f=float(j);
        vec4 b=past(j-1,.5+(p-.5-vec2((.005+.013*u_trail)*f,.002*f))/(1.+.016*f));
        c+=(1.-c)*thermal(b.rgb,0.,p.y)*b.a*.20*u_trail*(1.-f*.115);
    }
    float m=person(p), rim=max(0.,person(p+vec2(.006,.005))-m);
    vec3 live=texture(u_texture,v_texCoord).rgb;
    c+=vec3(.85,.24,.78)*rim;
    finishStudy(mix(c,mix(thermal(live,1.-m,p.y),live,.19),m));
}`
};

const bluecarbonStudy = {
    amount:()=>carbonSpread, gap:()=>.13,
    prepare({fx,key}) { fx.setUniform(key,'u_trail',carbonTrail); },
    frag:BODY_HEADER + `
uniform float u_trail;
void main(){
    vec2 p=vrToLocal(v_texCoord);
    vec2 size=vrRect().zw*u_resolution;
    float aspect=size.x/size.y;
    vec3 live=texture(u_texture,v_texCoord).rgb;
    float l=lightness(live);
    vec2 right=vrClampInner(v_texCoord+vec2(2./u_resolution.x,0.),u_resolution);
    float edge=abs(lightness(texture(u_texture,right).rgb)-l);
    vec3 c=vec3(.824,.795,.702)-.12*(1.-l);
    for(int i=5;i>=0;i--){
        float f=float(i+1)/6.;
        vec2 q=p+vec2((.12+.73*u_amount)/aspect,.09+.24*u_amount)*f;
        vec4 b=past(i,q);
        float key=1.-smoothstep(.105,.34,lightness(b.rgb));
        vec3 ink=mix(vec3(.047,.09,.643),vec3(.047,.82,.83),f);
        c=mix(c,ink,key*.66*b.a*clamp(u_trail-float(i),0.,1.));
    }
    c=mix(c,vec3(.047,.09,.64)+live*.22,.79*(1.-smoothstep(.105,.34,l)));
    finishStudy(mix(c,vec3(.012,.018,.18),smoothstep(.025,.26,edge)));
}`
};

function depthTarget(layer) {
    const {fx} = layer, gl = fx.gl, target = layer.target(fx.width,fx.height);
    layer.depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,layer.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,fx.width,fx.height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,layer.depth);
    gl.bindRenderbuffer(gl.RENDERBUFFER,null);
    if (!layer.depth || gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
        throw Error('No depth buffer');
    return target;
}

// Each instance has a roof and the two walls facing the camera.
const BLOCK_VERTEX = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_angle, u_height;
out vec3 colour;
${VIDEO_RECT_GLSL}
void main(){
    vec2 base=vec2(gl_InstanceID%78-4,gl_InstanceID/78-4)*vec2(11,12);
    vec2 uv=clamp((base+vec2(5,6))/vec2(768,432),0.,1.);
    vec3 rgb=textureLod(u_texture,vrToCanvas(vec2(uv.x,1.-uv.y)),0.).rgb;
    float height=16.+dot(rgb,vec3(.25,.65,.10))*(45.+115.*u_height);
    int face=gl_VertexID/6;
    int corner=int[6](0,1,2,2,1,3)[gl_VertexID%6];
    vec2 st=vec2(corner%2,corner/2);
    vec2 xy=base+vec2(10,11)*(face==0?st:face==1?vec2(st.x,1.):vec2(step(u_angle,0.),st.x));
    float z=face==0?height:st.y*height;
    float cs=cos(u_angle),sn=sin(u_angle);
    vec2 plane=mat2(cs,-sn,sn,cs)*(xy-vec2(384,216));
    vec2 screen=vec2(384.+plane.x+z*sn,262.+.81*(plane.y-z));
    vec2 p=vrToCanvas(vec2(screen.x/768.,1.-screen.y/432.));
    gl_Position=vec4(p*2.-1.,-(plane.y+z)/1024.,1.);
    colour=rgb*(face==0?1.37:face==1?.76:.39);
}`;

const cityblocksStudy = {
    amount:()=>blockHeight,
    prepare(layer,input,dt) {
        const {fx,key} = layer, gl = fx.gl, program = fx.programs.get('_columns');
        if (!program) throw Error('No column shader');
        if (!layer.city) {
            layer.city = depthTarget(layer);
        }
        layer.phase = blockSway === 'on' ? (layer.phase || 0)+dt*.43 : 0;
        const angle = -blockTilt*Math.PI/180+.22*Math.sin(layer.phase);
        const step = dt*Math.PI/30;
        layer.angle = layer.angle == null || fx.clock.video.paused ? angle :
            Math.max(layer.angle-step,Math.min(layer.angle+step,angle));
        gl.bindFramebuffer(gl.FRAMEBUFFER,layer.city.fbo);
        gl.viewport(0,0,fx.width,fx.height);
        gl.enable(gl.DEPTH_TEST);
        try {
            gl.clearBufferfv(gl.COLOR,0,[.016,.012,.034,1]);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            fx.setUniform('_columns','u_angle',layer.angle);
            fx.setUniform('_columns','u_height',layer.value);
            fx.setUniform('_columns','u_videoRect',fx._videoRect);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D,input);
            gl.drawArraysInstanced(gl.TRIANGLES,0,18,78*52);
        } finally { gl.disable(gl.DEPTH_TEST); }
        fx.setTexture(key,'u_old',layer.city.tex);
    },
    frag:BODY_HEADER + `
void main(){
    vec2 d=vec2(.006,.011);
    vec3 c=texture(u_old,v_texCoord).rgb;
    vec3 glow=texture(u_old,v_texCoord+d).rgb+texture(u_old,v_texCoord-d).rgb+
        texture(u_old,v_texCoord+vec2(d.x,-d.y)).rgb+texture(u_old,v_texCoord+vec2(-d.x,d.y)).rgb;
    finishStudy(c*.91+.04*glow);
}`
};

const BODY_EFFECTS = {
    cityblocks: cityblocksStudy,
    bluecarbon: bluecarbonStudy,
    thermalwave: thermalwaveStudy,
    gestures: gesturesStudy,
    depthecho: depthechoStudy,
};
