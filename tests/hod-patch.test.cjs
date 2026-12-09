const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const M = require('../hod-patch-model.js');
const chain = () => M.insert(M.insert(M.empty(),'sepia'),'dither');
test('insert and remove maintain a source-to-output chain without mutating input', () => {
    const initial = M.empty(), graph = chain();
    assert.deepEqual(M.order(graph),['sepia','dither']);
    assert.equal(initial.nodes.length,2);
    assert.deepEqual(M.order(M.remove(graph,'sepia')),['dither']);
});
test('rewiring changes actual compiled order; disconnected effects do not render', () => {
    let graph=chain(); graph={...graph,edges:[]};
    graph=M.connect(graph,'source','dither'); graph=M.connect(graph,'dither','sepia'); graph=M.connect(graph,'sepia','output');
    assert.deepEqual(M.order(graph),['dither','sepia']);
    assert.deepEqual(M.order({...graph,edges:graph.edges.filter(e=>e.to!=='output')}),[]);
});
test('cycles and invalid ports reject transactionally', () => {
    const graph=chain(), before=JSON.stringify(graph);
    assert.throws(()=>M.connect(graph,'dither','sepia'),/loop/);
    assert.throws(()=>M.connect(graph,'output','source'));
    assert.throws(()=>M.connect(graph,'missing','sepia'));
    assert.equal(JSON.stringify(graph),before);
});
test('import rejects malformed graphs, unknown effects, duplicate inputs, and cycles', () => {
    const graph=chain(); assert.deepEqual(M.order(M.validate(graph,['sepia','dither'])),['sepia','dither']);
    assert.throws(()=>M.validate(graph,['sepia']));
    assert.throws(()=>M.validate({...graph,nodes:[...graph.nodes,graph.nodes[0]]},['sepia','dither']));
    assert.throws(()=>M.validate({...graph,edges:[...graph.edges,{from:'source',to:'dither'}]},['sepia','dither']));
    assert.throws(()=>M.validate({...graph,nodes:graph.nodes.map(n=>({...n,x:Infinity}))},['sepia','dither']));
});
function engine() {
    let intensity=30; const calls=[];
    const context={HODPatchModel:M,window:{},activeEffects:new Set(['sepia','dither']),hiddenEffects:new Set(),masterFxEnabled:true,p5Canvas:{},videoW:100,videoX:0,videoY:0,videoH:100,FX_UI_CONFIG:{sepia:{label:'Sepia'},dither:{label:'Dither'}},EFFECT_FN_MAP:{sepia(){},dither(){}},FX_PARAM_MAP:{sepia:[{v:'intensity',g:()=>intensity,s:v=>intensity=v}],dither:[]},fxAudioSync:{},SHADER_CHAIN_ORDER:['sepia'],SHADER_EFFECT_REGISTRY:{sepia:{sync(){}}},shaderFX:{ready:true,enabled:true,effectChain:['sepia'],activeEffects:new Set(),setEffectChain(v){this.effectChain=v},process(){calls.push(...this.effectChain)}},drawingContext:{save(){},restore(){},beginPath(){},rect(){},clip(){}},applySingleEffect:id=>calls.push(id),localStorage:{setItem(){}},updateEffectCardStates(){},updateFxOnButton(){},updateDropdownMarkers(){},updatePostProcessList(){},updateCardHighlights(){},syncFxAudioSyncUI(){},syncFxControlsForEffect(){},_saveFxAudioSync(){},_ensureFxAudioSync(id){return context.fxAudioSync[id] ||= {enabled:false,_baseValue:null,sensitivity:50,threshold:10,release:40}}};
    vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../hod-patch-engine.js'),'utf8'),context);
    return {P:context.window.HODPatch,c:context,calls,value:()=>intensity};
}
test('renderer follows mixed CPU/GPU graph order and restores shader state', () => {
    const {P,c,calls}=engine(); P.activate(); P.setGraph(chain()); P.render();
    assert.deepEqual(calls,['sepia','dither']);
    calls.length=0; const graph=chain();graph.edges=[{from:'source',to:'dither'},{from:'dither',to:'sepia'},{from:'sepia',to:'output'}];P.setGraph(graph);P.render();
    assert.deepEqual(calls,['dither','sepia']);assert.deepEqual(c.shaderFX.effectChain,['sepia']);
    c.masterFxEnabled=false;calls.length=0;P.render();assert.deepEqual(calls,[]);
});
test('audio target changes restore baseline and reject nonnumeric parameters', () => {
    const {P,c,value}=engine();P.activate();P.audio('sepia','bass',0);assert.equal(c.fxAudioSync.sepia.enabled,true);
    c.fxAudioSync.sepia._baseValue=30;c.FX_PARAM_MAP.sepia[0].s(90);P.disconnectAudio('sepia');
    assert.equal(value(),30);assert.equal(c.fxAudioSync.sepia.enabled,false);assert.throws(()=>P.audio('dither','bass',0));
});
test('invalid imported parameter values leave composition unchanged', () => {
    const {P,c}=engine();P.activate();const before=P.snapshot(),invalid=JSON.parse(JSON.stringify(before));invalid.params.sepia=['bad'];
    assert.throws(()=>P.restore(invalid));assert.deepEqual([...c.activeEffects],['sepia','dither']);
    assert.equal(P.snapshot().params.sepia[0],30);
});
test('bypass skips a node while preserving its neighbours and position in the path', () => {
    const graph=chain();graph.nodes.find(n=>n.id==='sepia').bypass=true;
    assert.deepEqual(M.order(graph),['dither']);assert.deepEqual(M.order(graph,true),['sepia','dither']);
});
test('shader errors restore both the drawing context and the original GPU state', () => {
    const {P,c}=engine();let saves=0,restores=0;
    c.drawingContext.save=()=>saves++;c.drawingContext.restore=()=>restores++;
    const previousActive=c.shaderFX.activeEffects,previousChain=c.shaderFX.effectChain;
    c.shaderFX.process=()=>{throw Error('GPU failed')};P.activate();P.setGraph(chain());
    assert.throws(()=>P.render(),/GPU failed/);assert.equal(saves,restores);
    assert.equal(c.shaderFX.activeEffects,previousActive);assert.equal(c.shaderFX.effectChain,previousChain);
});
test('valid patch restores effect parameters, bypass, and audio mappings together', () => {
    const {P,c,value}=engine();P.activate();P.audio('sepia','bass',0);const saved=P.snapshot();saved.params.sepia[0]=45;saved.nodes.find(n=>n.id==='dither').bypass=true;
    P.restore(saved);assert.equal(value(),45);assert.equal(c.fxAudioSync.sepia.band,'bass');assert.equal(c.hiddenEffects.has('dither'),true);
});
test('legacy particle patches upgrade to sphere mode and round-trip new Subject settings',()=>{
    const {P,c}=engine();
    c.upgradeParticleParams=require('../hod-particle-sphere.js').upgradeParticleParams;
    const values=[6500,1.3,18,65,100,12,'white','subject',25,'auto'];
    c.FX_UI_CONFIG.particlesphere={label:'Particle Sphere',controls:[]};c.EFFECT_FN_MAP.particlesphere=()=>{};
    c.FX_PARAM_MAP.particlesphere=values.map((_,i)=>({v:'particle'+i,g:()=>values[i],s:v=>values[i]=v}));
    const graph=M.insert(M.empty(),'particlesphere');graph.params={particlesphere:values.slice(0,7)};
    P.restore(graph);assert.equal(values[7],'sphere');assert.equal(P.snapshot().params.particlesphere.length,10);
    const saved=P.snapshot();saved.params.particlesphere[7]='subject';P.restore(saved);assert.equal(values[7],'subject');
});
test('arrange lays the chain out left to right in render order, loose nodes after, without mutating input', () => {
    let graph = chain();
    graph.nodes.find(n => n.id === 'sepia').x = 900; graph.nodes.find(n => n.id === 'dither').y = 500;
    const before = M.clone(graph), out = M.arrange(graph);
    assert.deepEqual(graph, before);
    const x = id => out.nodes.find(n => n.id === id).x;
    assert.ok(x('source') < x('sepia') && x('sepia') < x('dither') && x('dither') < x('output'));
    assert.ok(out.nodes.every(n => n.y === 40));
    assert.deepEqual(M.order(out), M.order(graph));
    const loose = M.arrange({ ...graph, edges: graph.edges.filter(e => e.to !== 'dither' && e.from !== 'dither').concat([{ from: 'sepia', to: 'output' }]) });
    assert.ok(loose.nodes.find(n => n.id === 'dither').x > loose.nodes.find(n => n.id === 'output').x);
});
test('opening Patch only previews; normal order comes back after deactivate', () => {
    const {P,c,calls}=engine();
    P.preview(); assert.equal(P.isActive(),false); P.render(); assert.deepEqual(calls,[]);   // the normal stack still renders
    assert.deepEqual(M.order(P.graph()).sort(),['dither','sepia']);                          // but Patch can show it
    const graph=chain();graph.edges=[{from:'source',to:'dither'},{from:'dither',to:'sepia'},{from:'sepia',to:'output'}];
    P.setGraph(graph); assert.equal(P.isActive(),true); P.render(); assert.deepEqual(calls,['dither','sepia']);
    calls.length=0; P.deactivate(); assert.equal(P.isActive(),false); P.render(); assert.deepEqual(calls,[]);
    const r=P.revision(); P.deactivate(); assert.equal(P.revision(),r);
});
test('snapshots remember whether Patch order was on, so undo/redo restore the mode', () => {
    const {P}=engine();
    P.preview(); const off=P.snapshot(); assert.equal(off.active,false);
    P.setGraph(chain()); const on=P.snapshot(); assert.equal(on.active,true);
    P.restore(off); assert.equal(P.isActive(),false);
    P.restore(on); assert.equal(P.isActive(),true);
    const legacy=JSON.parse(JSON.stringify(on)); delete legacy.active; P.deactivate(); P.restore(legacy); assert.equal(P.isActive(),true);
});
