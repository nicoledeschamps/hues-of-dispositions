const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSphereGeometry,stepSphereSpring}=require('../hod-particle-sphere.js');
test('particle distribution is deterministic, finite and on the unit sphere with valid sample coordinates',()=>{
    const g=buildSphereGeometry(6500);
    for(let i=0;i<g.count;i++) {
        assert.ok(Math.abs(Math.hypot(...g.positions.slice(i*3,i*3+3))-1)<1e-6);
        assert.ok(g.uv[i*2]<128 && g.uv[i*2+1]<128);
    }
    assert.deepEqual(g.positions,buildSphereGeometry(6500).positions);
});
test('pointer repels nearby particles and spring restores them without permanent drift',()=>{
    const s=new Float32Array(4);
    for(let i=0;i<30;i++) stepSphereSpring(s,0,5,0,100,65,1/60);
    assert.ok(s[0]>5);const disturbed=s[0];
    for(let i=0;i<300;i++) stepSphereSpring(s,0,100000,100000,100,65,1/60);
    assert.ok(Math.abs(s[0])<.01 && Math.abs(s[0])<disturbed);
});
test('zero disturbance is stationary and a centered pointer never produces NaN',()=>{
    const s=new Float32Array(4);stepSphereSpring(s,0,0,0,100,0,.016);assert.deepEqual([...s],[0,0,0,0]);
    stepSphereSpring(s,0,0,0,100,100,.016);assert.ok([...s].every(Number.isFinite));assert.ok(s[0]>0);
});
const {buildSubjectGeometry,buildSubjectField,upgradeParticleParams}=require('../hod-particle-sphere.js');
test('subject points retain image coordinates across portrait and landscape aspect ratios',()=>{
    for(const aspect of [.5,1,2]) {
        const g=buildSubjectGeometry(6500,aspect);
        let minX=1,maxX=-1,minY=1,maxY=-1;
        for(let i=0;i<g.count;i++) {
            const x=g.positions[i*3],y=g.positions[i*3+1];
            assert.ok(Math.abs(x)<=1 && Math.abs(y)<=1);
            assert.ok(g.uv[i*2]<128 && g.uv[i*2+1]<128);
            assert.ok(Math.abs(g.uv[i*2]/128-(x+1)/2)<1/128+.0001);
            minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        }
        assert.ok(maxX-minX>1.9 && maxY-minY>1.9);
    }
});
function subjectFrame(background,foreground){
    const data=new Uint8ClampedArray(128*128*4);
    for(let i=0;i<128*128;i++){const x=i%128,y=Math.floor(i/128),fg=x>40&&x<88&&y>25&&y<112,v=fg?foreground:background;data.set([v,v,v,255],i*4)}
    return data;
}
test('subject separation keeps the subject and suppresses plain dark or light backgrounds',()=>{
    for(const [bg,fg] of [[10,220],[245,35]]) {
        const field=buildSubjectField(subjectFrame(bg,fg),25,'auto');
        assert.equal(field[64*128+64],1);assert.equal(field[5*128+5],0);
    }
});
test('zero separation retains the full image, and updates reuse the provided field buffer',()=>{
    const data=subjectFrame(10,220),field=buildSubjectField(data,0,'dark');
    assert.ok(field.every(v=>v===1));assert.equal(buildSubjectField(data,25,'dark',field),field);
    assert.ok(field.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
});
test('old particle saves retain sphere mode without changing existing parameter indices',()=>{
    const old=[6500,1.3,18,65,100,12,'white'],upgraded=upgradeParticleParams(old);
    assert.deepEqual(upgraded,[...old,'sphere',25,'auto']);assert.equal(old.length,7);
    assert.equal(upgradeParticleParams(upgraded),upgraded);
});
