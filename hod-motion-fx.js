// Live Mosh simulation, adapted from the tester study of Kevin Raymond's
// datamosh. The analysis sees clean motion, the warp sees ordered colour.
const MOTION_HEADER = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_texCoord;
out vec4 fragColor;
uniform sampler2D u_texture, u_old;
uniform vec2 u_resolution;
uniform float u_opacity;
${VIDEO_RECT_GLSL}
`;

const MOTION_PROGRAMS = {
    // VIDVOX Trail Mask study. Store only the premultiplied cutout.
    _subject: MOTION_HEADER + `
uniform sampler2D u_mask;
uniform float u_dx, u_decay, u_present;
void main() {
    vec2 local=vrToLocal(v_texCoord);
    vec2 prev=v_texCoord-vec2(u_dx,0.);
    vec2 bounded=vrClampInner(prev,u_resolution);
    vec4 trail=texture(u_old,bounded)*u_decay;
    if(abs(bounded.x-prev.x)>.51/u_resolution.x) trail=vec4(0.);
    float a=texture(u_mask,vec2(local.x,1.-local.y)).r*u_present;
    fragColor=vec4(texture(u_texture,v_texCoord).rgb*a,a)+(1.-a)*trail;
}`,
    // The cutout is 128 squares across. Soften and re-tighten its edge once, larger, or it shows as stair steps.
    _matte: MOTION_HEADER + `
void main() {
    float m=0., total=0.;
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++) {
        float w=exp(-.42*float(i*i+j*j));
        m+=w*texture(u_texture,v_texCoord+vec2(i,j)*.0046).r;
        total+=w;
    }
    fragColor=vec4(smoothstep(.26,.74,m/total),0.,0.,1.);
}`,
    _luma: MOTION_HEADER + `
void main() {
    vec3 c = texture(u_texture,vrClampInner(v_texCoord,u_resolution)).rgb;
    fragColor = vec4(dot(c,vec3(.299,.587,.114)),0.,0.,1.);
}`,
    _vectors: MOTION_HEADER + `
float cost(ivec2 p, ivec2 d) {
    ivec2 end = textureSize(u_texture,0)-1;
    float sum = 2.*float(abs(d.x)+abs(d.y));
    for(int j=1;j<12;j+=3) for(int i=1;i<12;i+=3) {
        ivec2 q = min(p+ivec2(i,j),end);
        sum += 255.*abs(texelFetch(u_texture,q,0).r-texelFetch(u_old,clamp(q+d,ivec2(0),end),0).r);
    }
    return sum;
}
void main() {
    ivec2 p=ivec2(gl_FragCoord.xy)*12, motion=ivec2(0);
    float initial=cost(p,motion), best=initial;
    if(initial>75.) {
        for(int pass=0;pass<2;pass++) {
            int r=pass==0?12:1, stride=pass==0?3:1;
            ivec2 center=motion;
            for(int j=-r;j<=r;j+=stride) for(int i=-r;i<=r;i+=stride) {
                ivec2 d=center+ivec2(i,j);
                float score=cost(p,d);
                if(score<best) {best=score; motion=d;}
            }
        }
        if(best>initial*.83 || best>600.) motion=ivec2(0);
    }
    fragColor=vec4((vec2(motion)+128.)/255.,0.,1.);
}`,
    _carry: MOTION_HEADER + `
uniform sampler2D u_vectors;
uniform vec2 u_size;
uniform float u_drag, u_fresh;
void main() {
    ivec2 cell=ivec2(v_texCoord*u_size/12.);
    vec2 d=round(texelFetch(u_vectors,cell,0).rg*255.)-128.;
    vec2 uv=v_texCoord+round(d*(.65+1.05*u_drag))/u_size;
    vec3 prior=texture(u_old,vrClampInner(uv,u_resolution)).rgb;
    fragColor=vec4(mix(prior,texture(u_texture,v_texCoord).rgb,u_fresh),1.);
}`,
    _motionMix: MOTION_HEADER + `
void main() {
    vec4 live=texture(u_texture,v_texCoord);
    vec4 carried=texture(u_old,v_texCoord);
    fragColor=vec4(mix(live.rgb,carried.rgb+live.rgb*(1.-carried.a),u_opacity),1.);
}`
};

class MotionLayer {
    constructor(fx, key) {
        this.fx = fx;
        this.key = key;
        this.targets = [];
        this.amount = 0;
    }

    target(w, h, mono = false) {
        const gl = this.fx.gl;
        const tex = this.fx._createTexture(), fbo = gl.createFramebuffer();
        this.targets.push({tex,fbo});
        if (!tex || !fbo) throw Error('No texture');
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.texStorage2D(gl.TEXTURE_2D,1,mono ? gl.R8 : gl.RGBA8,w,h);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('No framebuffer');
        return {tex,fbo,w,h};
    }

    dispose() {
        const gl = this.fx.gl;
        this.prints?.dispose();
        for (const buffer of [this.depth,this.inks]) if (buffer) gl.deleteRenderbuffer(buffer);
        for (const {tex,fbo} of this.targets) {
            gl.deleteFramebuffer(fbo);
            gl.deleteTexture(tex);
        }
        this.targets.length = 0;
    }

    pass(name, input, dest) {
        this.fx._renderPass(this.fx.programs.get(name),input,dest.fbo,1,dest.w,dest.h);
    }

    analyse() {
        const fx = this.fx, gl = fx.gl;
        if (this.analysisTime === fx.stamp) return;
        if (!this.luma) {
            const scale = 384 / Math.max(fx.width,fx.height);
            const w = Math.max(1,Math.round(fx.width*scale)), h = Math.max(1,Math.round(fx.height*scale));
            this.luma = [this.target(w,h,true),this.target(w,h,true)];
            this.vectors = this.target(Math.ceil(w/12),Math.ceil(h/12));
        }
        const [next,old] = this.luma;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D,fx.sourceTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,p5Canvas);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
        fx._videoRect = fx._computeVideoRect();
        this.pass('_luma',fx.sourceTexture,next);
        if (this.analysisTime != null) {
            fx.setTexture('_vectors','u_old',old.tex);
            this.pass('_vectors',next.tex,this.vectors);
        }
        this.luma.reverse();
        this.analysisTime = fx.stamp;
    }

    advance(value, rate) {
        const dt = this.time == null ? 0 : Math.max(0,this.fx.stamp-this.time);
        const step = Math.min(.1,dt)*rate;
        this.value = this.value == null || this.fx.clock.video?.paused ? value : Math.max(this.value-step,Math.min(this.value+step,value));
        this.time = this.fx.stamp;
        return dt;
    }

    samplePerson() {
        const fx = this.fx, gl = fx.gl;
        if (!this.mask) {
            this.mask = this.target(128,128,true);
            this.bytes = new Uint8Array(128*128);
            this.sample = document.createElement('canvas');
            this.sample.width = this.sample.height = 256;
            HODPersonMask.invalidate();
        }
        if (this.maskTime !== fx.stamp) {
            this.maskTime = fx.stamp;
            const [x,y,w,h] = fx._computeVideoRect();
            this.sample.getContext('2d').drawImage(p5Canvas,x*fx.width,(1-y-h)*fx.height,
                w*fx.width,h*fx.height,0,0,256,256);
            const field = sampleMotionPerson(this.sample);
            const tracking = !!field && HODPersonMask.state().status === 'tracking';
            const run = HODPersonMask.state().lastRun ?? fx.stamp;
            if (tracking && run !== this.inference) {
                this.inference = run;
                this.maskStamp = fx.stamp;
            }
            this.present = this.followPerson(tracking ? field : null);
            if (this.present) {
                gl.bindTexture(gl.TEXTURE_2D,this.mask.tex);
                gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,128,128,gl.RED,gl.UNSIGNED_BYTE,this.bytes);
                this.smooth ||= this.target(384,384,true);
                this.pass('_matte',this.mask.tex,this.smooth);
            }
        }
        const status = HODPersonMask.state().status;
        if (status === 'error') fx.delayWarning = 'Person effects bypassed. Person detection unavailable.';
        if (status === 'loading') fx.delayWarning = 'Waiting for person detection.';
    }

    // Follow ordinary movement at once. When the detector suddenly swaps person and background over
    // half of any ninth of the picture, ease across instead, or the cutout flickers in dim crowds.
    followPerson(field) {
        const {bytes,fx} = this;
        const dt = this.followTime == null ? 0 : Math.min(.1,Math.max(0,fx.stamp-this.followTime));
        this.followTime = fx.stamp;
        const change = new Float32Array(9);
        for (let i=0;i<bytes.length;i++) {
            const x = i%128, y = i>>7;
            change[(y*3>>7)*3+(x*3>>7)] += Math.abs((field ? field[i] : 0)-bytes[i]/255);
        }
        const worst = Math.max(...change)/(bytes.length/9);
        if (!this.seen) this.easing = false;
        else if (worst > .5) this.easing = true;
        else if (worst < .02) this.easing = false;
        const step = this.easing ? Math.max(1,255*dt/.9) : 255;
        let any = false;
        for (let i=0;i<bytes.length;i++) {
            const target = field ? Math.round(field[i]*255) : 0;
            bytes[i] += Math.max(-step,Math.min(step,target-bytes[i]));
            if (bytes[i]) any = true;
        }
        this.seen ||= !!field;
        return any;
    }

    trail(input) {
        const fx = this.fx;
        const dt = this.advance(feedbackDrift,90);
        if (!this.history) this.history = [this.target(fx.width,fx.height),this.target(fx.width,fx.height)];
        if (dt > 0 || !this.painted) {
            const half = this.present ? feedbackHalfLife : Math.min(.25,feedbackHalfLife);
            fx.setUniform('_subject','u_dx',this.value*dt/768);
            fx.setUniform('_subject','u_decay',this.painted ? Math.pow(.5,dt/half) : 0);
            fx.setUniform('_subject','u_present',this.present ? 1 : 0);
            fx.setTexture('_subject','u_mask',this.mask.tex);
            fx.setTexture('_subject','u_old',this.history[0].tex);
            this.pass('_subject',input,this.history[1]);
            this.history.reverse();
            this.painted = true;
        }
        fx.setTexture('_motionMix','u_old',this.history[0].tex);
        return fx.programs.get('_motionMix');
    }

    carry(input) {
        const fx = this.fx;
        const dt = this.advance(datamoshDrag/100,1);
        if (!this.history) {
            this.history = [this.target(fx.width,fx.height),this.target(fx.width,fx.height)];
            this.elapsed = 0;
            this.pass('passthrough',input,this.history[0]);
        } else if (dt > 0) {
            this.elapsed += dt;
            if (this.recovery == null && this.elapsed >= datamoshHold) this.recovery = this.time;
            const t = this.recovery == null ? 0 : Math.min(1,(this.time-this.recovery)/1.15);
            if (t === 1) { this.recovery = null; this.elapsed = 0; }
            fx.setTexture('_carry','u_old',this.history[0].tex);
            fx.setTexture('_carry','u_vectors',this.vectors.tex);
            fx.setUniform('_carry','u_size',[this.luma[0].w,this.luma[0].h]);
            fx.setUniform('_carry','u_drag',this.value);
            fx.setUniform('_carry','u_fresh',t*t*(3-2*t));
            this.pass('_carry',input,this.history[1]);
            this.history.reverse();
        }
        fx.setTexture('_motionMix','u_old',this.history[0].tex);
        return fx.programs.get('_motionMix');
    }
}
/*
MIT License

Copyright (c) 2026 Kevin Raymond

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
/*
MIT License

Copyright (c) 2018

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// Ink Outline. Adjacent Sobel kernels keep fractional weights continuous.
// SobelOperatorShader study, three.js (MIT).
const FRAG_OUTLINE = MOTION_HEADER + `
uniform vec3 u_ink,u_paper;
uniform float u_radius;
float lightAt(vec2 offset) {
    vec2 uv=vrClampInner(v_texCoord+offset,u_resolution);
    return dot(texture(u_texture,uv).rgb,vec3(.299,.587,.114));
}
float edge(float radius) {
    vec2 d=vec2(radius/384.,0.)*max(u_resolution.x,u_resolution.y)/u_resolution;
    vec2 x=d, y=vec2(0.,d.x*u_resolution.x/u_resolution.y);
    float a=lightAt(x+y)-lightAt(-x-y);
    float b=lightAt(x-y)-lightAt(y-x);
    vec2 g=vec2(a+b,a-b)+2.*vec2(lightAt(x)-lightAt(-x),lightAt(y)-lightAt(-y));
    return clamp((length(g)*255.-25.)/190.,0.,1.);
}
void main() {
    float r=floor(u_radius);
    float e=mix(edge(r),edge(r+1.),fract(u_radius));
    vec3 printColour=mix(u_paper,u_ink,e);
    fragColor=vec4(mix(texture(u_texture,v_texCoord).rgb,printColour,u_opacity),1.);
}`;
/*
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
