// Copies, gaps and cuttings of you: Clones, Cloak and Cutouts.
let clonesCount = 3, clonesSpread = 55, clonesWay = 'row', clonesLate = 35, clonesWait = 3;
let cloakAmount = 100, cloakBend = 45, cloakEdge = 35, cloakInk = '#cfe6ff';
let cutoutsEdge = 45, cutoutsLook = 'colour', cutoutsLift = 50, cutoutsPaper = '#f6f1e7';

// ── Clones: a row of you a beat behind, or a copy left standing wherever you go ─────────
const CLONES_LEFT = 4;
function leaveClone(layer, input) {
    const {fx} = layer, box = layer.box;
    layer.left ||= {list:[],next:0,since:0};
    const {left} = layer, stamp = fx.stamp;
    if (left.stamp != null && stamp < left.stamp) left.list = [];
    left.since += Math.max(0,Math.min(.1,stamp-(left.stamp ?? stamp)));
    left.stamp = stamp;
    // Only where you are clear of the last one, so they never pile up.
    const clear = left.list.every(c => c.gone || Math.abs(c.x-box[0]) > Math.max(.08,box[3]*.8));
    if (!layer.present || left.since < clonesWait || !clear || layer.maskStamp !== stamp) return;
    left.since = 0;
    const slot = left.next; left.next = (left.next+1)%CLONES_LEFT;
    const old = left.list[slot], tex = old?.pic || layer.target(fx.width,fx.height);
    fx.setTexture('_portrait','u_mask',layer.mask.tex);
    fx.setUniform('_portrait','u_present',1);
    layer.pass('_portrait',input,tex);
    left.list[slot] = {pic:tex,x:box[0],alpha:0};
}
const clonesStudy = {
    label:'Clones', band:'bass', category:'overlay', tones:['30, 36, 44','214, 224, 232'], print:640,
    hint:'Copies of you stand beside you, each a beat late, so a wave travels down the row. Or leave one behind wherever you stop. Bass spreads them.',
    params:{clonesSpread:55,clonesCount:3,clonesWay:'row',clonesLate:35,clonesWait:3},
    controls:[['Spread',0,100,v=>clonesSpread=v],['Copies',1,6,v=>clonesCount=v],
        ['How',[['row','In a row'],['stay','Left behind']],v=>clonesWay=v],
        ['Late by',0,100,v=>clonesLate=v],['Leave one every (s)',1,8,v=>clonesWait=v]],
    amount:()=>clonesSpread, person:()=>true, gap:()=>.07+.004*clonesLate,
    prepare(layer,input,dt) {
        const {fx,key} = layer;
        fx.setUniform(key,'u_x',personBox(layer,dt)[0]);
        layer.row = Math.max(0,Math.min(1,(layer.row ?? (clonesWay === 'row' ? 1 : 0))+(clonesWay === 'row' ? dt : -dt)/.8));
        fx.setUniform(key,'u_row',layer.row*layer.row*(3-2*layer.row));
        glide(layer,'count',clonesCount,dt,1.6);
        if (clonesWay === 'stay') leaveClone(layer,input);
        const list = layer.left?.list || [], shown = [];
        for (let i=0;i<CLONES_LEFT;i++) {
            const c = list[i];
            // The slot about to be used again fades out first.
            const going = c && (clonesWay !== 'stay' || (list.length === CLONES_LEFT && i === layer.left.next && layer.left.since > clonesWait-1));
            if (c) { c.alpha = Math.max(0,Math.min(1,c.alpha+(going ? -dt : dt)/.8)); c.gone = going; }
            fx.setTexture(key,'u_left'+i,c?.pic.tex || input);
            shown.push(c ? c.alpha*c.alpha*(3-2*c.alpha) : 0);
        }
        fx.setUniform(key,'u_there',shown);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_left0,u_left1,u_left2,u_left3;
uniform float u_x,u_count,u_row;
uniform vec4 u_there;
void main(){
    vec2 p=vrToLocal(v_texCoord);
    vec3 now=texture(u_texture,v_texCoord).rgb, c=now;
    vec4 a=texture(u_left0,v_texCoord),b=texture(u_left1,v_texCoord),d=texture(u_left2,v_texCoord),e=texture(u_left3,v_texCoord);
    c=mix(c,a.rgb,a.a*u_there.x); c=mix(c,b.rgb,b.a*u_there.y); c=mix(c,d.rgb,d.a*u_there.z); c=mix(c,e.rgb,e.a*u_there.w);
    // Furthest first: one to the left, one to the right, and out from there.
    for(int i=5;i>=0;i--){
        float f=float(i), here=clamp(u_count-f,0.,1.)*u_row;
        if(here<=0.)continue;
        float ring=floor(f*.5)+1., side=mod(f,2.)<.5?-1.:1., size=pow(.90,ring);
        vec2 at=vec2(u_x+side*ring*(.10+.26*u_amount),.0);
        vec4 one=past(i,vec2(u_x+(p.x-at.x)/size,p.y/size));
        c*=1.-.10*one.a*here;
        c=mix(c,one.rgb*(1.-.06*ring),one.a*here);
    }
    finishStudy(mix(c,now,person(p)));
}`
};

// ── Cloak: the room behind you, remembered, and bent a little where you stand ───────────
const PLATE_PASS = BODY_HEADER + `
uniform float u_take;
void main(){
    vec2 p=vrToLocal(v_texCoord);
    vec4 old=texture(u_old,v_texCoord);
    float near=person(p);
    for(int i=0;i<12;i++){float a=float(i)*.5236,r=i%2==0?.022:.045;near=max(near,person(p+r*vec2(cos(a)*.6,sin(a))));}
    float room=1.-smoothstep(.02,.2,near);
    vec3 now=texture(u_texture,v_texCoord).rgb;
    // Stored thin where it has not been seen yet, so the gaps fill from their edges.
    float k=old.a<.02?1.:u_take;
    fragColor=mix(old,vec4(now,1.),room*k);
}`;
function cloakPlate(layer) {
    const {fx} = layer, gl = fx.gl, tex = fx._createTexture(), fbo = gl.createFramebuffer(), levels = 1+Math.floor(Math.log2(Math.max(fx.width,fx.height)));
    layer.targets.push({tex,fbo});
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texStorage2D(gl.TEXTURE_2D,levels,gl.RGBA8,fx.width,fx.height);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);
    return {tex,fbo,w:fx.width,h:fx.height};
}
const cloakStudy = {
    label:'Cloak', band:'bass', category:'overlay', tones:['24, 32, 38','207, 230, 255'],
    hint:'You turn to glass and the room shows through. Step aside once so it can learn what is behind you. In a pinched box, only the part inside it disappears. Bass makes you vanish further.',
    params:{cloakAmount:100,cloakBend:45,cloakEdge:35,cloakInk:'#cfe6ff'},
    controls:[['Invisible',0,100,v=>cloakAmount=v],['Bend',0,100,v=>cloakBend=v],['Edge light',0,100,v=>cloakEdge=v],['Edge colour','#',v=>cloakInk=v]],
    amount:()=>cloakAmount, person:()=>true,
    prepare(layer,input,dt) {
        const {fx,key} = layer, gl = fx.gl;
        if (!fx.programs.get('_plate') && !fx.registerEffect('_plate',VERT_PASSTHROUGH,PLATE_PASS)) throw Error('No plate');
        layer.rooms ||= [cloakPlate(layer),cloakPlate(layer)];
        // A cut or a jump in the clip is a new room.
        if (layer.stamp != null && (fx.stamp < layer.stamp || fx.stamp-layer.stamp > 1)) layer.fresh = 1;
        layer.stamp = fx.stamp;
        layer.known ||= 0;
        if (layer.present) {
            layer.known += dt;
            const [from,to] = layer.rooms;
            fx.setTexture('_plate','u_old',from.tex);
            fx.setTexture('_plate','u_mask',layer.mask.tex);
            fx.setUniform('_plate','u_present',1);
            fx.setUniform('_plate','u_take',1-Math.exp(-dt/.35));
            layer.pass('_plate',input,to);
            gl.bindTexture(gl.TEXTURE_2D,to.tex);
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.bindTexture(gl.TEXTURE_2D,null);
            layer.rooms.reverse();
        }
        layer.up = Math.max(0,Math.min(1,(layer.up || 0)+(layer.present ? dt : -dt)/1.2));
        fx.setTexture(key,'u_room',layer.rooms[0].tex);
        fx.setUniform(key,'u_up',layer.up*layer.up*(3-2*layer.up));
        turn(layer,dt);
        glide(layer,'bend',cloakBend/100,dt);
        glide(layer,'edge',cloakEdge/100,dt);
        glide(layer,'ink',inkOf(cloakInk),dt);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_room;
uniform float u_up,u_bend,u_edge;
uniform vec3 u_ink;
// The room as it was seen. Where it never was, the walls on either side fold in, like thick glass.
vec4 seen(vec2 p,float lod){vec4 one=textureLod(u_room,vrClampInner(vrToCanvas(p),u_resolution),lod);return vec4(one.rgb/max(one.a,.02),one.a);}
vec4 fold(vec2 p,vec2 way){
    for(int i=1;i<46;i++){
        float d=float(i)*.021;
        vec2 x=p+way*d;
        if(min(x.x,x.y)<.004||max(x.x,x.y)>.996)break;
        if(seen(x,4.5).a<.82)continue;   // slivers are skipped
        // Close in on the exact edge, or the fold shows as steps.
        float low=d-.021;
        for(int k=0;k<6;k++){float mid=.5*(low+d);if(seen(p+way*mid,4.5).a<.82)low=mid;else d=mid;}
        vec2 to=abs(p+way*(2.*d+.01)); to=1.-abs(1.-to);
        vec4 far=seen(to,1.5), near=seen(p+way*(d+.012),4.);
        return vec4(mix(near.rgb,far.rgb,smoothstep(.5,.95,far.a)),1./(d*d+.002));
    }
    return vec4(0.);
}
vec3 room(vec2 p){
    vec4 one=seen(p,0.); float known=smoothstep(.5,.98,one.a);
    if(known>=1.)return one.rgb;
    vec4 a=fold(p,vec2(-1.,0.)),b=fold(p,vec2(1.,0.)),c=fold(p,vec2(0.,1.))*vec4(1.,1.,1.,.6);
    float all=a.a+b.a+c.a;
    vec3 fill=all>0.?(a.rgb*a.a+b.rgb*b.a+c.rgb*c.a)/all:seen(p,9.).rgb;
    return mix(fill,one.rgb,known);
}
float wide(vec2 p,float r){float s=0.;for(int i=0;i<8;i++){float a=float(i)*.785;s+=person(p+r*vec2(cos(a)*.6,sin(a)));}return s*.125;}
void main(){
    vec2 p=vrToLocal(v_texCoord);
    float m=person(p), e=.014;
    vec3 now=texture(u_texture,v_texCoord).rgb;
    if(m<=0.&&wide(p,.02)<=0.){finishStudy(now);return;}
    vec2 g=vec2(wide(p+vec2(e,0.),.03)-wide(p-vec2(e,0.),.03),wide(p+vec2(0.,e),.03)-wide(p-vec2(0.,e),.03));
    float l=lightness(now), lx=lightness(live(p+vec2(.004,0.)))-l, ly=lightness(live(p+vec2(0.,.004)))-l;
    // Folds in your clothes still catch, like water over glass.
    vec2 fold=vec2(lx,ly)*.20;
    vec2 slow=.004*vec2(sin(p.y*34.+u_phase*1.2),cos(p.x*27.-u_phase));
    vec2 off=(g*.16+fold+slow)*u_bend*1.5;
    vec3 back=room(p+off);
    float rim=smoothstep(.02,.3,length(g))*smoothstep(.02,.35,m)*(1.-smoothstep(.55,.98,m));
    back+=(u_ink*(rim*.75+clamp((lx-ly)*1.2,0.,.16))*u_edge)*(1.-.75*lightness(back));
    finishStudy(mix(now,back,smoothstep(.08,.6,m)*u_amount*u_up));
}`
};

// ── Cutouts: pinch out a box and that piece of the picture stays, to carry about ────────
const CUTS = 6;
const cutoutsStudy = {
    label:'Cutouts', band:'bass', category:'overlay', tones:['58, 48, 40','246, 241, 231'],
    hint:'Pinch and drag a box. When you let go, that piece of the picture is cut out and stays. Pinch inside it to carry it somewhere else. Bass lifts it.',
    params:{cutoutsLift:50,cutoutsEdge:45,cutoutsLook:'colour',cutoutsPaper:'#f6f1e7'},
    controls:[['Lift',0,100,v=>cutoutsLift=v],['Paper edge',0,100,v=>cutoutsEdge=v],
        ['Print',[['colour','Colour'],['mono','Black and white'],['ink','Two inks']],v=>cutoutsLook=v],['Paper colour','#',v=>cutoutsPaper=v]],
    amount:()=>cutoutsLift,
    prepare(layer,input,dt) {
        const {fx,key} = layer, gl = fx.gl, shapes = (window.HODFrame?.shapes() || []).filter(s => s.id);
        window.HODYou.wake();
        layer.cuts ||= [];
        layer.read ||= (() => { const fbo = gl.createFramebuffer(); layer.targets.push({tex:null,fbo}); return fbo; })();
        const local = ({pts}) => { const xs = pts.map(p => (p.x-videoX)/videoW), ys = pts.map(p => 1-(p.y-videoY)/videoH); return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]; };
        const kept = c => shapes.some(s => s.id === c.id);
        layer.spare = [...(layer.spare || []),...layer.cuts.filter(c => !kept(c)).map(c => c.pic)];
        layer.cuts = layer.cuts.filter(kept);
        for (const s of shapes) {
            let cut = layer.cuts.find(c => c.id === s.id);
            if (!cut && !s.held && s.alpha === 1 && layer.cuts.length < CUTS) {
                const pic = layer.spare.pop() || layer.target(fx.width,fx.height);
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER,layer.read);
                gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,input,0);
                gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,pic.fbo);
                gl.blitFramebuffer(0,0,fx.width,fx.height,0,0,fx.width,fx.height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
                gl.bindFramebuffer(gl.FRAMEBUFFER,null);
                cut = {id:s.id,pic,from:local(s),alpha:0};
                layer.cuts = [...layer.cuts,cut];
            }
            // A bright piece shaken over a dark room would flash, so it thins out until it is still.
            if (cut) { const to = 1-.75*s.heavy; cut.at = local(s); cut.alpha += Math.max(-dt/.6,Math.min(dt/.9,to-cut.alpha)); }
        }
        const at = [], from = [], there = [];
        for (let i=0;i<CUTS;i++) {
            const c = layer.cuts[i];
            at.push(...(c?.at || [0,0,0,0])); from.push(...(c?.from || [0,0,1,1])); there.push(c ? c.alpha*c.alpha*(3-2*c.alpha) : 0);
            fx.setTexture(key,'u_cut'+i,c?.pic.tex || input);
        }
        pour(layer,'u_at',at,'4'); pour(layer,'u_from',from,'4'); pour(layer,'u_there',there,'1');
        const looks = layer.looks ||= [0,0];
        fx.setUniform(key,'u_look',layer.looks = looks.map((v,i) => Math.max(0,Math.min(1,v+((['mono','ink'][i] === cutoutsLook) ? dt : -dt)/.7))));
        glide(layer,'paper',inkOf(cutoutsPaper),dt);
        glide(layer,'edge',cutoutsEdge/100,dt);
    },
    frag:STUDY_HEADER + `
uniform sampler2D u_cut0,u_cut1,u_cut2,u_cut3,u_cut4,u_cut5;
uniform vec4 u_at[6],u_from[6];
uniform float u_there[6],u_edge;
uniform vec2 u_look;
uniform vec3 u_paper;
vec3 cut(int i,vec2 p){
    vec2 uv=vrClampInner(vrToCanvas(p),u_resolution);
    return i==0?texture(u_cut0,uv).rgb:i==1?texture(u_cut1,uv).rgb:i==2?texture(u_cut2,uv).rgb:i==3?texture(u_cut3,uv).rgb:i==4?texture(u_cut4,uv).rgb:texture(u_cut5,uv).rgb;
}
void main(){
    vec2 p=vrToLocal(v_texCoord), a=shape();
    vec3 c=texture(u_texture,v_texCoord).rgb;
    float px=1./(vrRect().w*u_resolution.y);
    for(int i=0;i<6;i++){
        vec4 r=u_at[i];
        if(u_there[i]<=0.||p.x<r.x||p.x>r.z||p.y<r.y||p.y>r.w)continue;
        vec2 t=(p-r.xy)/max(r.zw-r.xy,vec2(1e-4));
        vec2 in1=min(p-r.xy,r.zw-p)*a; float d=min(in1.x,in1.y);
        // Scissors wobble a little; the wobble belongs to the piece.
        float wob=.0025*sin(t.x*31.+float(i)*4.)+.002*sin(t.y*43.+float(i)), rim=.002+.022*u_edge+wob*u_edge;
        vec3 one=cut(i,mix(u_from[i].xy,u_from[i].zw,t));
        float l=lightness(one);
        one=mix(one,vec3(smoothstep(.02,.95,l)),u_look.x);
        one=mix(one,mix(vec3(.11,.13,.22),mix(vec3(.88,.35,.29),u_paper,smoothstep(.35,.8,l)),smoothstep(.12,.42,l)),u_look.y);
        one*=1.+.10*u_amount*(t.y-.5);
        one=mix(u_paper*(.93+.07*t.y),one,smoothstep(rim-px,rim+px,d));
        // The lifted edge shades the picture inside it.
        one*=1.-.28*u_amount*smoothstep(rim+.012,rim,d)*step(rim,d);
        c=mix(c,one,u_there[i]);
    }
    finishStudy(c);
}`
};

window.HODYou = (function () {
    'use strict';
    let last = -Infinity;
    // Cutouts are pinched, so starting them starts Hand Tracking. Turning it off again is respected.
    return { wake() {
        const now = performance.now();
        if (now-last > 1500 && !handsEnabled) document.getElementById('hand-toggle')?.click();
        last = now;
    } };
})();

Object.assign(STUDY_VALUES,{clonesSpread:()=>clonesSpread,clonesCount:()=>clonesCount,clonesWay:()=>clonesWay,clonesLate:()=>clonesLate,clonesWait:()=>clonesWait,
    cloakAmount:()=>cloakAmount,cloakBend:()=>cloakBend,cloakEdge:()=>cloakEdge,cloakInk:()=>cloakInk,
    cutoutsLift:()=>cutoutsLift,cutoutsEdge:()=>cutoutsEdge,cutoutsLook:()=>cutoutsLook,cutoutsPaper:()=>cutoutsPaper});
registerStudies({clones:clonesStudy,cloak:cloakStudy,cutouts:cutoutsStudy});
