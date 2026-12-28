// One clock for all passes of a draw. A seek starts a new epoch even when
// the destination has the same timestamp as the previous picture.
class SourceClock {
    reset() {
        if (this.callback != null) this.video.cancelVideoFrameCallback(this.callback);
        this.video = this.callback = this.presented = this.time = null;
    }

    read(video, camera, crop) {
        if (video !== this.video || crop !== this.crop || video.srcObject !== this.stream || video.currentSrc !== this.url) {
            this.reset();
            this.video = video;
            this.crop = crop;
            this.stream = video.srcObject;
            this.url = video.currentSrc;
            if (video.requestVideoFrameCallback) {
                const tick = (now, frame) => {
                    if (this.video !== video) return;
                    this.presented = camera ? now / 1000 : frame.mediaTime;
                    this.callback = video.requestVideoFrameCallback(tick);
                };
                this.callback = video.requestVideoFrameCallback(tick);
            }
        }
        if (video.seeking || video.readyState < 2) return null;
        if (video.paused && this.time != null) return this.time;
        if (this.presented != null) this.time = this.presented;
        else if (this.callback == null || this.time == null) {
            this.time = camera ? performance.now() / 1000 : video.currentTime;
        }
        return this.time;
    }
}

class FrameHistory {
    constructor(gl, width, height) {
        this.gl = gl;
        this.times = [];
        this.table = new Float32Array(64);
        this.layer = -1;
        const scale = Math.min(1, 640 / Math.max(width, height), 360 / Math.min(width, height));
        this.width = Math.max(1, Math.round(width * scale));
        this.height = Math.max(1, Math.round(height * scale));
        this.read = gl.createFramebuffer();
        this.write = gl.createFramebuffer();
        if (!this.read || !this.write) return;
        for (let attempt = 0; attempt < 2; attempt++) {
            const target = gl.TEXTURE_2D_ARRAY;
            this.texture = gl.createTexture();
            if (!this.texture) break;
            gl.bindTexture(target, this.texture);
            gl.texStorage3D(target, 1, gl.RGBA8, this.width, this.height, 32);
            gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.write);
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.texture, 0, 0);
            const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            if (ok) { this.reduced = !!attempt; return; }
            gl.deleteTexture(this.texture);
            this.texture = null;
            this.width = Math.max(1, this.width >> 1);
            this.height = Math.max(1, this.height >> 1);
        }
    }

    due(time) {
        // mediaTime is rounded to microseconds, including at bucket edges.
        const bucket = t => Math.floor(t * 15 + .00001);
        return time < this.times[0] || bucket(time) !== bucket(this.times[0]);
    }

    capture(time, input, width, height) {
        if (time < this.times[0]) this.times.length = 0;
        if (!this.due(time)) return;
        const gl = this.gl;
        this.layer = (this.layer + 1) % 32;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.read);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, input, 0);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.write);
        gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.texture, 0, this.layer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.times.unshift(time);
        if (this.times.length > 32) this.times.pop();
    }

    // An implicit live sample precedes the valid (age, layer) pairs.
    bind(entry, time) {
        const gl = this.gl;
        for (let i = 0; i < this.times.length; i++) {
            this.table[2*i] = time - this.times[i];
            this.table[2*i+1] = (this.layer - i + 32) % 32;
        }
        gl.useProgram(entry.program);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(entry.uniforms.u_frames.location, 2);
        gl.uniform2fv(entry.uniforms['u_ages[0]'].location, this.table);
        gl.uniform1i(entry.uniforms.u_count.location, this.times.length);
    }

    dispose() {
        this.gl.deleteTexture(this.texture || null);
        this.gl.deleteFramebuffer(this.read);
        this.gl.deleteFramebuffer(this.write);
    }
}
if (typeof module !== 'undefined') module.exports = { SourceClock, FrameHistory };
