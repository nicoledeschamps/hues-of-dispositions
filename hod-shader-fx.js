// ═══════════════════════════════════════════════════════════════
// blob-shader-fx.js — WebGL2 GPU Shader Effects Pipeline
// Phase 3: 36 effects, per-effect opacity, blend modes
// ═══════════════════════════════════════════════════════════════

'use strict';

// ── Fullscreen quad vertex shader (shared by all effects) ──
const VERT_PASSTHROUGH = `#version 300 es
precision highp float;
in vec2 a_position;
in vec2 a_texCoord;
out vec2 v_texCoord;
void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_texCoord = a_texCoord;
}`;

const FRAG_PASSTHROUGH = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
out vec4 fragColor;
void main() {
    fragColor = texture(u_texture, v_texCoord);
}`;

// Where the video sits inside the canvas, in texture coords (x, y from the bottom, w, h). The canvas is
// bigger than the video (portrait clips are pillarboxed, short clips sit at the top), so lens-style
// effects use this to centre on the video and to keep their samples inside it. Set by _renderPass.
const VIDEO_RECT_GLSL = `
uniform vec4 u_videoRect;
vec4 vrRect() { return (u_videoRect.z > 0.0 && u_videoRect.w > 0.0) ? u_videoRect : vec4(0.0, 0.0, 1.0, 1.0); }
vec2 vrToLocal(vec2 uv) { vec4 r = vrRect(); return (uv - r.xy) / r.zw; }
vec2 vrToCanvas(vec2 l) { vec4 r = vrRect(); return r.xy + l * r.zw; }
vec2 vrClamp(vec2 uv, vec2 res) {
    vec4 r = vrRect(); vec2 h = 0.5 / res;
    return clamp(uv, max(r.xy, vec2(0.0)) + h, min(r.xy + r.zw, vec2(1.0)) - h);
}
// Like vrClamp, but stops at the last texel the video fully covers. When the video's edge falls part-way into
// a pixel, that pixel is drawn black, and vrClamp's bilinear sample blends it in (dark streaks wherever a lens
// effect samples past the edge). Same limits as the CPU curve (applyCurve in hod-fx.js).
vec2 vrClampInner(vec2 uv, vec2 res) {
    vec4 r = vrRect();
    vec2 lo = (ceil(r.xy * res - 0.001) + 0.5) / res;
    vec2 hi = (floor((r.xy + r.zw) * res + 0.001) - 0.5) / res;
    vec2 h = 0.5 / res;
    return clamp(uv, max(lo, h), max(min(hi, 1.0 - h), max(lo, h)));
}
`;


// ═══════════════════════════════════════════════════════════════
// GLSL Fragment Shaders — 20 GPU Effects
// All support u_opacity (0–1) for per-effect opacity blending.
// ═══════════════════════════════════════════════════════════════

// ── 1. Bloom (Cross-pattern Gaussian + Reinhard tone mapping) ─
const FRAG_BLOOM = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_threshold;
uniform float u_radius;
uniform float u_spread;     // 0..1 (0.5 = starting value): how far the glow reaches
uniform float u_exposure;   // 1.0 = starting value
uniform float u_blend;      // 0 add, 1 screen, 2 soft light
uniform float u_anamorphic; // 1 = wide horizontal streaks only
uniform float u_opacity;
out vec4 fragColor;
float gaussian(float x, float sigma) {
    return exp(-(x * x) / (2.0 * sigma * sigma));
}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 texel = 1.0 / u_resolution;
    float sigma = u_radius * 8.0 * (0.5 + u_spread);
    float hWide = u_anamorphic > 0.5 ? 3.0 : 1.0;
    const int samples = 16;
    vec3 bloom = vec3(0.0);
    float totalW = 0.0;
    // Horizontal pass samples
    for (int i = -samples; i <= samples; i++) {
        float offset = float(i) * sigma / float(samples);
        vec2 uv = v_texCoord + vec2(offset * hWide * texel.x, 0.0);
        vec3 s = texture(u_texture, uv).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        if (lum > u_threshold) {
            float w = gaussian(float(i), float(samples) * 0.4);
            bloom += s * w; totalW += w;
        }
    }
    // Vertical pass samples (none for anamorphic: horizontal light streaks)
    for (int i = -samples; i <= samples; i++) {
        if (u_anamorphic > 0.5) break;
        float offset = float(i) * sigma / float(samples);
        vec2 uv = v_texCoord + vec2(0.0, offset * texel.y);
        vec3 s = texture(u_texture, uv).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        if (lum > u_threshold) {
            float w = gaussian(float(i), float(samples) * 0.4);
            bloom += s * w; totalW += w;
        }
    }
    if (totalW > 0.0) bloom /= totalW;
    vec3 glow = clamp(bloom * u_intensity * u_exposure, 0.0, 1.0);
    vec3 result;
    if (u_blend > 1.5) {
        // soft light
        vec3 lo = orig.rgb - (1.0 - 2.0 * glow) * orig.rgb * (1.0 - orig.rgb);
        vec3 hi = orig.rgb + (2.0 * glow - 1.0) * (sqrt(orig.rgb) - orig.rgb);
        result = mix(lo, hi, step(0.5, glow));
    } else if (u_blend > 0.5) {
        result = 1.0 - (1.0 - orig.rgb) * (1.0 - glow);   // screen
    } else {
        result = orig.rgb + bloom * u_intensity * u_exposure * 1.5;
        // Reinhard tone mapping to prevent harsh clipping
        result = result / (result + vec3(1.0));
        result *= 1.8;
    }
    fragColor = vec4(mix(orig.rgb, clamp(result, 0.0, 1.0), u_opacity), 1.0);
}`;

// ── 2. Blur / Sharpen ────────────────────────────────────────
const FRAG_BLUR_SHARP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_amount;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec3 orig = texture(u_texture, v_texCoord).rgb;
    float radius = abs(u_amount) / 100.0 * 12.0;
    vec2 texel = 1.0 / u_resolution;
    // 13-tap separable Gaussian approximation (H+V in single pass)
    float weights[7];
    float sigma = max(radius, 0.5);
    float total = 0.0;
    for (int i = 0; i < 7; i++) {
        float x = float(i);
        weights[i] = exp(-0.5 * x * x / (sigma * sigma));
        total += (i == 0) ? weights[i] : weights[i] * 2.0;
    }
    for (int i = 0; i < 7; i++) weights[i] /= total;
    vec3 blur = orig * weights[0];
    for (int i = 1; i < 7; i++) {
        float off = float(i) * max(1.0, radius / 6.0);
        vec2 dH = vec2(texel.x * off, 0.0);
        vec2 dV = vec2(0.0, texel.y * off);
        blur += (texture(u_texture, v_texCoord + dH).rgb +
                 texture(u_texture, v_texCoord - dH).rgb +
                 texture(u_texture, v_texCoord + dV).rgb +
                 texture(u_texture, v_texCoord - dV).rgb) * weights[i] * 0.5;
    }
    float t = abs(u_amount) / 100.0;
    vec3 result;
    if (u_amount < 0.0) {
        result = mix(orig, blur, t);
    } else {
        vec3 sharp = orig + (orig - blur) * t * 4.0;
        result = sharp;
    }
    fragColor = vec4(mix(orig, clamp(result, 0.0, 1.0), u_opacity), 1.0);
}`;

// ── 3. CRT (chroma split, static, scanlines, corner darkening) ───────
// Matches the CPU version (applyCRT in hod-fx.js) at the same settings: scanlines are one dark row in every
// scanWeight+1 CSS pixels, static is sparse specks on every other pixel, and nothing happens outside the
// video. Phosphor masks (and the glow that goes with them) only exist on the CPU, so a phosphor setting
// sends CRT there (GPU_MISSING below); with phosphor 'none' the CPU ignores glow, and so does this.
const FRAG_CRT = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_chroma;     // CSS pixels
uniform float u_static;
uniform float u_scanWeight;
uniform float u_curvature;
uniform float u_density;    // device pixels per CSS pixel
uniform float u_opacity;
out vec4 fragColor;
${VIDEO_RECT_GLSL}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 lv = vrToLocal(v_texCoord); // position inside the video, 0..1
    if (lv.x < 0.0 || lv.x > 1.0 || lv.y < 0.0 || lv.y > 1.0) { fragColor = vec4(orig.rgb, 1.0); return; }
    vec2 uv = v_texCoord;
    vec2 texel = 1.0 / u_resolution;
    float dens = max(u_density, 0.5);
    // Device pixel inside the video, counted from its top-left corner like the CPU loop
    vec4 vr = vrRect();
    vec2 pix = floor(vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y));
    vec2 vStart = floor(vec2(vr.x, 1.0 - vr.y - vr.w) * u_resolution);
    vec2 dp = pix - vStart;
    float chrOff = floor(u_chroma * dens + 0.5) * texel.x;
    vec3 col = vec3(
        texture(u_texture, vrClamp(vec2(uv.x+chrOff, uv.y), u_resolution)).r,
        texture(u_texture, uv).g,
        texture(u_texture, vrClamp(vec2(uv.x-chrOff, uv.y), u_resolution)).b);
    if (u_static > 0.0 && mod(dp.x, 2.0) < 0.5 && mod(dp.y, 2.0) < 0.5) {
        float t = floor(u_time * 30.0);
        vec2 sp = dp * 0.5 + vec2(t * 7.13, t * 3.71);
        if (hash(sp) < u_static * 0.3)
            col += vec3(floor(hash(sp + 19.19) * 60.0 * u_static + 0.5) / 255.0);
    }
    float m = 1.0;
    if (u_scanWeight > 0.0) {
        float lineH = max(2.0, u_scanWeight + 1.0), lineOn = max(1.0, u_scanWeight * 0.5);
        if (mod(dp.y / dens, lineH) < lineOn) m = 1.0 - min(1.0, 0.15 * u_scanWeight);
    }
    // Curvature darkens the corners (same ring as the CPU version) instead of cutting them to black
    if (u_curvature > 0.05) {
        vec2 vpx = vr.zw * u_resolution;
        float dist = length((lv - 0.5) * vpx);
        float inner = min(vpx.x, vpx.y) * 0.3;
        float outer = max(vpx.x, vpx.y) * (0.55 + u_curvature * 0.2);
        float t = clamp((dist - inner) / max(outer - inner, 1.0), 0.0, 1.0);
        float dark = t < 0.7 ? (t / 0.7) * u_curvature * 0.3
                             : mix(u_curvature * 0.3, u_curvature * 0.8, (t - 0.7) / 0.3);
        m *= 1.0 - dark;
    }
    col = clamp(col, 0.0, 1.0) * m;
    fragColor = vec4(mix(orig.rgb, clamp(col,0.0,1.0), u_opacity), 1.0);
}`;

// ── 4. Vignette (asymmetric + smoother falloff) ─────────────
const FRAG_VIGNETTE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform float u_radius;
uniform vec3 u_color;
uniform float u_opacity;
uniform vec2 u_resolution;
out vec4 fragColor;
${VIDEO_RECT_GLSL}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    // Same ring as the CPU version: clear inside maxDim*radius*0.4, fading linearly to the colour at
    // u_intensity strength by maxDim*map(radius, 0.2..1, 0.45..0.85), measured in pixels from the video's centre.
    vec2 vpx = vrRect().zw * u_resolution;
    float dist = length((vrToLocal(v_texCoord) - 0.5) * vpx);
    float maxDim = max(vpx.x, vpx.y);
    float inner = maxDim * u_radius * 0.4;
    float outer = maxDim * (0.45 + (u_radius - 0.2) * 0.5);
    float a = u_intensity * clamp((dist - inner) / max(outer - inner, 1.0), 0.0, 1.0);
    vec3 result = mix(orig.rgb, u_color, a);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 5. Duotone (smoothstep + BT.709) ────────────────────────
const FRAG_DUOTONE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec3 u_shadow;
uniform vec3 u_highlight;
uniform float u_intensity;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    float t = smoothstep(0.0, 1.0, lum);
    vec3 duo = mix(u_shadow, u_highlight, t);
    vec3 result = mix(orig.rgb, duo, u_intensity);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 6. Chromatic Aberration ──────────────────────────────────
const FRAG_CHROMATIC = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_offset;
uniform float u_radial;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 texel = 1.0 / u_resolution;
    vec3 result;
    if (u_radial > 0.5) {
        vec2 cc = v_texCoord - 0.5;
        float dist = length(cc);
        vec2 dir = normalize(cc + 0.0001);
        // Quadratic radial falloff — stronger at edges (mimics real lens)
        float falloff = dist * dist * 4.0;
        float radOff = falloff * u_offset * texel.x * 2.0;
        // 3-channel dispersion with green slightly offset too
        result = vec3(
            texture(u_texture, v_texCoord + dir * radOff * 1.0).r,
            texture(u_texture, v_texCoord + dir * radOff * 0.1).g,
            texture(u_texture, v_texCoord - dir * radOff * 1.0).b);
    } else {
        float off = u_offset * texel.x;
        // Wavelength-proportional offsets (R=1.0, G=0.1, B=-1.0)
        result = vec3(
            texture(u_texture, vec2(v_texCoord.x + off, v_texCoord.y)).r,
            texture(u_texture, vec2(v_texCoord.x + off * 0.1, v_texCoord.y)).g,
            texture(u_texture, vec2(v_texCoord.x - off, v_texCoord.y)).b);
    }
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 7. Noise ─────────────────────────────────────────────────
const FRAG_NOISE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_scale;
uniform float u_mono;
uniform float u_opacity;
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
// Value noise with smooth interpolation
float vnoise(vec2 p, float seed) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f); // smoothstep
    float a = hash(i + seed);
    float b = hash(i + vec2(1.0, 0.0) + seed);
    float c = hash(i + vec2(0.0, 1.0) + seed);
    float d = hash(i + vec2(1.0, 1.0) + seed);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float seed = floor(u_time * 30.0);
    vec2 p = v_texCoord * u_resolution / u_scale;
    // Luminance-aware masking (stronger in midtones like film grain)
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    float mask = mix(0.3, 1.0, 1.0 - abs(lum - 0.5) * 2.0);
    vec3 n;
    if (u_mono > 0.5) {
        float v = vnoise(p, seed) * 2.0 - 1.0;
        n = vec3(v);
    } else {
        n = vec3(vnoise(p, seed)*2.0-1.0, vnoise(p, seed+100.0)*2.0-1.0, vnoise(p, seed+200.0)*2.0-1.0);
    }
    vec3 result = clamp(orig.rgb + n * u_intensity * 0.5 * mask, 0.0, 1.0);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 8. Scanlines ─────────────────────────────────────────────
const FRAG_SCANLINES = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_intensity;
uniform float u_count;
uniform float u_vertical;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float coord = u_vertical > 0.5 ? v_texCoord.x : v_texCoord.y;
    float px = u_vertical > 0.5 ? v_texCoord.x * u_resolution.x : v_texCoord.y * u_resolution.y;
    // Sharp scanline with phosphor-like bright/dark pattern
    float phase = coord * u_count * 3.14159;
    float line = sin(phase);
    // Sharpen the sine into a more CRT-like pattern
    line = sign(line) * pow(abs(line), 0.6);
    line = line * 0.5 + 0.5;
    // Luminance-dependent: darks get stronger scanlines
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    float lumWeight = mix(1.0, 0.5, lum);
    // Phosphor glow on bright lines
    float glow = smoothstep(0.6, 1.0, line) * lum * 0.15;
    vec3 result = orig.rgb * (1.0 - (1.0 - line) * u_intensity * lumWeight) + glow;
    fragColor = vec4(mix(orig.rgb, clamp(result, 0.0, 1.0), u_opacity), 1.0);
}`;

// ── 9. Levels ────────────────────────────────────────────────
const FRAG_LEVELS = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_inBlack;
uniform float u_inWhite;
uniform float u_gamma;
uniform float u_outBlack;
uniform float u_outWhite;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float inRange = max(0.001, u_inWhite - u_inBlack);
    float invG = u_gamma > 0.0 ? 1.0/u_gamma : 1.0;
    vec3 v = clamp((orig.rgb - u_inBlack) / inRange, 0.0, 1.0);
    v = pow(v, vec3(invG));
    vec3 result = u_outBlack + v * (u_outWhite - u_outBlack);
    fragColor = vec4(mix(orig.rgb, clamp(result,0.0,1.0), u_opacity), 1.0);
}`;

// ── 10. Halftone (anti-aliased smoothstep dots) ─────────────
const FRAG_HALFTONE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_spacing;
uniform float u_angle;
uniform float u_contrast;
uniform vec3 u_ink;
uniform vec3 u_paper;
uniform float u_colorMode;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 px = v_texCoord * u_resolution;
    float cs = cos(u_angle), sn = sin(u_angle);
    vec2 rotPx = vec2(px.x*cs - px.y*sn, px.x*sn + px.y*cs);
    vec2 cell = floor(rotPx / u_spacing + 0.5) * u_spacing;
    vec2 samplePx = vec2(cell.x*cs + cell.y*sn, -cell.x*sn + cell.y*cs);
    vec2 sampleUV = clamp(samplePx / u_resolution, 0.0, 1.0);
    vec4 sampled = texture(u_texture, sampleUV);
    float dist = length(rotPx - cell);
    float lum = dot(sampled.rgb, vec3(0.2126, 0.7152, 0.0722));
    lum = clamp(0.5 + (lum-0.5)*u_contrast, 0.0, 1.0);
    float dotR = (1.0-lum) * u_spacing * 0.48;
    // Anti-aliased dot edge using smoothstep
    float dotMask = 1.0 - smoothstep(dotR - 1.0, dotR + 1.0, dist);
    vec3 inkColor = u_colorMode > 0.5 ? sampled.rgb * 0.8 : u_ink;
    vec3 result = mix(u_paper, inkColor, dotMask);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;


// ═══════════════════════════════════════════════════════════════
// Phase 2 — 10 Additional Effects
// ═══════════════════════════════════════════════════════════════

// ── 11. Sepia ────────────────────────────────────────────────
const FRAG_SEPIA = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform float u_warmth;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec3 s = vec3(
        min(1.0, orig.r*0.393 + orig.g*0.769 + orig.b*0.189),
        min(1.0, orig.r*0.349 + orig.g*0.686 + orig.b*0.168),
        min(1.0, orig.r*0.272 + orig.g*0.534 + orig.b*0.131));
    float w = u_warmth / 255.0;
    s.r = min(1.0, s.r + w*0.5);
    s.g = min(1.0, s.g + w*0.2);
    s.b = max(0.0, s.b - w*0.3);
    vec3 result = mix(orig.rgb, s, u_intensity);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 12. Tint ─────────────────────────────────────────────────
const FRAG_TINT = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform vec3 u_tintColor;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    // Soft light blend preserves saturation better than multiply
    vec3 tinted = mix(u_tintColor * lum, orig.rgb * u_tintColor, 0.5);
    // Preserve original luminance
    float tintLum = dot(tinted, vec3(0.2126, 0.7152, 0.0722));
    tinted *= lum / max(tintLum, 0.001);
    vec3 result = mix(orig.rgb, clamp(tinted, 0.0, 1.0), u_intensity);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 13. Brightness / Contrast / Saturation ───────────────────
const FRAG_BRICON = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_brightness;  // -1..+1 (from briValue/100)
uniform float u_contrast;    // 0..2 (from conValue/100)
uniform float u_saturation;  // 0..2 (from satValue/100)
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec3 c = orig.rgb + u_brightness;
    c = (c - 0.5) * u_contrast + 0.5;
    if (abs(u_saturation - 1.0) > 0.01) {
        float gray = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = gray + (c - gray) * u_saturation;
    }
    fragColor = vec4(mix(orig.rgb, clamp(c, 0.0, 1.0), u_opacity), 1.0);
}`;

// ── 14. Threshold ────────────────────────────────────────────
const FRAG_THRESHOLD = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_level;   // 0–1
uniform float u_invert;  // 0 or 1
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    // Smooth threshold with anti-aliased edge (softness ~2% of range)
    float soft = 0.02;
    float val = smoothstep(u_level - soft, u_level + soft, lum);
    if (u_invert > 0.5) val = 1.0 - val;
    fragColor = vec4(mix(orig.rgb, vec3(val), u_opacity), 1.0);
}`;

// ── 15. Exposure ─────────────────────────────────────────────
const FRAG_EXPOSURE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_ev;  // exposure value in EV stops
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec3 result = clamp(orig.rgb * pow(2.0, u_ev), 0.0, 1.0);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 16. Color Temperature ────────────────────────────────────
const FRAG_COLORTEMP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_temp;  // -1..+1 (warm to cool)
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec3 c = orig.rgb;
    float t = u_temp;
    // Perceptual warm/cool using luminance-preserving curves
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // Warm: boost R in highlights, orange in mids, reduce B
    // Cool: boost B in shadows, teal in mids, reduce R
    vec3 warm = vec3(
        c.r + t * 0.12 * (0.5 + lum * 0.5),
        c.g + t * 0.03 * (1.0 - abs(lum - 0.5) * 1.5),
        c.b - t * 0.10 * (0.3 + (1.0 - lum) * 0.7)
    );
    // Preserve overall luminance
    float newLum = dot(warm, vec3(0.2126, 0.7152, 0.0722));
    float lumAdj = lum / max(newLum, 0.001);
    vec3 result = clamp(warm * mix(1.0, lumAdj, 0.6), 0.0, 1.0);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 17. Grain (luminance-dependent intensity) ────────────────
const FRAG_GRAIN = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_size;
uniform float u_mono;
uniform float u_opacity;
uniform float u_animate; // 0.0 = static grain (default), 1.0 = animated (audio-linked)
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    // Grain strongest in midtones, weaker in shadows/highlights
    float grainMask = 1.0 - abs(lum - 0.5) * 2.0;
    grainMask = mix(0.3, 1.0, grainMask);
    vec2 cell = floor(v_texCoord * u_resolution / u_size);
    // Static grain uses fixed seed; animated grain changes per frame
    float seed = u_animate > 0.5 ? floor(u_time * 24.0) : 0.0;
    vec3 n;
    if (u_mono > 0.5) {
        float v = (hash(cell+seed) - 0.5) * u_intensity * 0.314;
        n = vec3(v);
    } else {
        n = vec3(
            (hash(cell+seed) - 0.5),
            (hash(cell+seed+100.0) - 0.5),
            (hash(cell+seed+200.0) - 0.5)) * u_intensity * 0.314;
    }
    vec3 result = clamp(orig.rgb + n * grainMask, 0.0, 1.0);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 18. Glitch ───────────────────────────────────────────────
const FRAG_GLITCH = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_freq;
uniform float u_speed;
uniform float u_channelShift;
uniform float u_blockSize;
uniform float u_mode;      // 0=shift,1=tear,2=corrupt,3=vhs,4=slice,5=drift,6=static
uniform float u_opacity;
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 uv = v_texCoord;
    float seed = floor(u_time * u_speed);
    float bsz = max(4.0, u_blockSize);
    float blockY = floor(uv.y * u_resolution.y / bsz);
    float h = hash(vec2(blockY, seed));
    float chrOff = u_channelShift / u_resolution.x;
    vec3 result;

    if (u_mode < 0.5) {
        // SHIFT: block row shift + RGB separation
        if (h > 1.0 - u_freq) {
            float offset = (hash(vec2(blockY+1.0, seed)) - 0.5) * u_intensity * 0.2;
            uv.x = fract(uv.x + offset);
        }
        result = vec3(
            texture(u_texture, vec2(uv.x + chrOff, uv.y)).r,
            texture(u_texture, uv).g,
            texture(u_texture, vec2(uv.x - chrOff, uv.y)).b);
        float h2 = hash(vec2(blockY + 50.0, seed));
        if (h2 > 1.0 - u_freq * 0.3) result = vec3(result.r, result.b, result.g);

    } else if (u_mode < 1.5) {
        // TEAR: horizontal tear bands
        float tearH = bsz * 1.5 / u_resolution.y;
        float tearSeed = hash(vec2(blockY * 0.7, seed));
        if (tearSeed > 1.0 - u_freq) {
            float shift = (hash(vec2(blockY + 3.0, seed)) - 0.5) * u_intensity * 0.3;
            uv.x = clamp(uv.x + shift, 0.0, 1.0);
        }
        result = texture(u_texture, uv).rgb;

    } else if (u_mode < 2.5) {
        // CORRUPT: block displacement + channel swap
        float blockX = floor(uv.x * u_resolution.x / bsz);
        float hb = hash(vec2(blockX + blockY * 100.0, seed));
        if (hb > 1.0 - u_freq * 0.5) {
            float ox = (hash(vec2(blockX + 10.0, seed + blockY)) - 0.5) * u_intensity * 0.15;
            float oy = (hash(vec2(blockY + 20.0, seed + blockX)) - 0.5) * u_intensity * 0.08;
            uv = clamp(uv + vec2(ox, oy), 0.0, 1.0);
            float sw = hash(vec2(blockX + blockY, seed + 77.0));
            vec4 s = texture(u_texture, uv);
            result = sw > 0.66 ? vec3(s.b, s.g, s.r) : (sw > 0.33 ? vec3(s.g, s.r, s.b) : s.rgb);
        } else {
            result = orig.rgb;
        }

    } else if (u_mode < 3.5) {
        // VHS: tracking lines + color bleed + noise band
        if (h > 1.0 - u_freq * 0.5) {
            float shift = (hash(vec2(blockY + 1.0, seed)) - 0.5) * u_intensity * 0.12;
            uv.x = clamp(uv.x + shift, 0.0, 1.0);
        }
        float bleed = chrOff * 1.5;
        result = vec3(
            texture(u_texture, vec2(clamp(uv.x + bleed, 0.0, 1.0), uv.y)).r,
            texture(u_texture, uv).g,
            texture(u_texture, vec2(clamp(uv.x - bleed, 0.0, 1.0), uv.y)).b);
        // Noise band
        float bandCenter = fract(seed * 0.1) ;
        float bandDist = abs(uv.y - bandCenter);
        if (bandDist < 0.015) {
            result += vec3(0.2);
        }

    } else if (u_mode < 4.5) {
        // SLICE: image cut into slices that shift independently
        float numSlices = floor(u_freq * 25.0) + 3.0;
        float sliceIdx = floor(uv.y * numSlices);
        float sliceH = hash(vec2(sliceIdx, seed));
        float shift = (sliceH - 0.5) * u_intensity * 0.25;
        // Some slices shift more
        if (hash(vec2(sliceIdx + 99.0, seed)) > 0.7) shift *= 2.5;
        uv.x = clamp(uv.x + shift, 0.0, 1.0);
        // Occasional black gap
        float gapChance = hash(vec2(sliceIdx + 200.0, seed));
        if (gapChance > 0.92 && u_intensity > 0.3) {
            result = vec3(0.0);
        } else {
            result = vec3(
                texture(u_texture, vec2(uv.x + chrOff * 0.5, uv.y)).r,
                texture(u_texture, uv).g,
                texture(u_texture, vec2(uv.x - chrOff * 0.5, uv.y)).b);
        }

    } else if (u_mode < 5.5) {
        // DRIFT: pixels melt downward with column-based displacement
        float colIdx = floor(uv.x * u_resolution.x / max(2.0, bsz * 0.5));
        float driftH = hash(vec2(colIdx, seed));
        float driftAmt = 0.0;
        if (driftH < u_freq) {
            driftAmt = hash(vec2(colIdx + 5.0, seed)) * u_intensity * 0.3;
            // Smoothed by neighboring columns
            float dL = hash(vec2(colIdx - 1.0, seed)) < u_freq ? hash(vec2(colIdx + 4.0, seed)) * u_intensity * 0.3 : 0.0;
            float dR = hash(vec2(colIdx + 1.0, seed)) < u_freq ? hash(vec2(colIdx + 6.0, seed)) * u_intensity * 0.3 : 0.0;
            driftAmt = driftAmt * 0.5 + (dL + dR) * 0.25;
        }
        vec2 dUv = vec2(uv.x, clamp(uv.y - driftAmt, 0.0, 1.0));
        result = texture(u_texture, dUv).rgb;
        // Channel split on drifted areas
        if (driftAmt > 0.01) {
            float rX = clamp(dUv.x + chrOff, 0.0, 1.0);
            result.r = texture(u_texture, vec2(rX, dUv.y)).r;
        }

    } else {
        // STATIC: TV static + scanline interference + rolling bar
        float inBand = 0.0;
        float bandCenter = fract(seed * 0.07);
        float bandSize = 0.1 + u_intensity * 0.15;
        if (abs(uv.y - bandCenter) < bandSize) inBand = 1.0;
        float rowNoise = inBand > 0.5 ? u_intensity * 0.8 : u_intensity * 0.12;
        float scanShift = inBand > 0.5 ? (hash(vec2(blockY + 7.0, seed)) - 0.5) * u_intensity * 0.15 : 0.0;
        vec2 sUv = vec2(clamp(uv.x + scanShift, 0.0, 1.0), uv.y);
        // Per-pixel snow
        float snowH = hash3(vec3(gl_FragCoord.xy, seed));
        if (snowH < rowNoise * u_freq) {
            float v = hash(gl_FragCoord.xy + seed);
            result = vec3(v);
        } else {
            result = texture(u_texture, sUv).rgb;
        }
        // Rolling bar
        float barPos = fract(u_time * 0.5);
        float barDist = abs(uv.y - barPos);
        if (barDist < 0.012 && u_intensity > 0.3) {
            result += vec3(0.15);
        }
    }

    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 19. Emboss ───────────────────────────────────────────────
const FRAG_EMBOSS = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_angle;     // radians
uniform float u_strength;  // 0–1
uniform float u_colorMode; // 0 = gray, 1 = color-preserve
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 texel = 1.0 / u_resolution;
    float dx = cos(u_angle), dy = sin(u_angle);
    vec2 d = vec2(dx, dy) * texel;
    vec3 s1 = texture(u_texture, v_texCoord + d).rgb;
    vec3 s2 = texture(u_texture, v_texCoord - d).rgb;
    vec3 result;
    if (u_colorMode > 0.5) {
        float eGray = dot(s1 - s2, vec3(1.0/3.0));
        float factor = (eGray + 0.5) / 0.5;
        result = mix(orig.rgb, clamp(orig.rgb * factor, 0.0, 1.0), u_strength);
    } else {
        vec3 embossed = s1 - s2 + 0.5;
        result = mix(orig.rgb, clamp(embossed, 0.0, 1.0), u_strength);
    }
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 20. Pixelate ─────────────────────────────────────────────
const FRAG_PIXELATE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_size;  // block size in pixels
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 cellSize = vec2(u_size) / u_resolution;
    vec2 cellPos = floor(v_texCoord / cellSize + 0.5) * cellSize;
    // 4-sample average for smoother color representation
    vec2 halfCell = cellSize * 0.25;
    vec3 result = (
        texture(u_texture, clamp(cellPos + vec2(-halfCell.x, -halfCell.y), 0.0, 1.0)).rgb +
        texture(u_texture, clamp(cellPos + vec2( halfCell.x, -halfCell.y), 0.0, 1.0)).rgb +
        texture(u_texture, clamp(cellPos + vec2(-halfCell.x,  halfCell.y), 0.0, 1.0)).rgb +
        texture(u_texture, clamp(cellPos + vec2( halfCell.x,  halfCell.y), 0.0, 1.0)).rgb
    ) * 0.25;
    // Subtle grid line at block edges
    vec2 edge = abs(fract(v_texCoord / cellSize) - 0.5) * 2.0;
    float grid = smoothstep(0.9, 1.0, max(edge.x, edge.y));
    result = mix(result, result * 0.7, grid * 0.3);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;


// ── ASCII ────────────────────────────────────────────────────
// Each cell of the video becomes one character. The characters are drawn once into u_glyphs (a row of
// slots: the tone ramp, least ink first, then the outline characters - / | \), and stamped per cell.
const FRAG_ASCII = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform sampler2D u_glyphs;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;     // video area: x, y (from the bottom), width, height, all 0..1
uniform float u_cell;         // cell width in canvas pixels (height is 1.5x)
uniform float u_rampCount;    // tone characters in u_glyphs
uniform float u_atlasCount;   // all slots: tone characters + 4 outline characters
uniform float u_contrast;     // 1 = as filmed
uniform float u_invert;
uniform float u_edgeLimit;    // Sobel strength that makes an outline; very large = off
uniform float u_colorMode;    // 0 mono, 1 colour, 2 green, 3 amber, 4 cyan
uniform float u_opacity;
out vec4 fragColor;

vec2 cellPx() { return vec2(u_cell, floor(u_cell * 1.5 + 0.5)); }
vec2 vidPx() { return u_videoRect.zw * u_resolution; }
// A point given in pixels from the video's top-left corner, as a texture coordinate.
vec2 toUV(vec2 px) { vec2 r = px / vidPx(); return u_videoRect.xy + vec2(r.x, 1.0 - r.y) * u_videoRect.zw; }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float cellLum(vec2 cell) { return lum(texture(u_texture, toUV((cell + 0.5) * cellPx())).rgb); }

void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 rel = (v_texCoord - u_videoRect.xy) / u_videoRect.zw;
    if (rel.x < 0.0 || rel.y < 0.0 || rel.x > 1.0 || rel.y > 1.0) { fragColor = orig; return; }
    vec2 cp = cellPx();
    vec2 p = vec2(rel.x, 1.0 - rel.y) * vidPx();
    vec2 q = p / cp;
    vec2 cell = floor(q);
    vec2 local = fract(q);

    // the cell's colour: four samples spread over it
    vec2 o = cp * 0.25;
    vec2 c0 = (cell + 0.5) * cp;
    vec3 rgb = (texture(u_texture, toUV(c0 + vec2(-o.x, -o.y))).rgb + texture(u_texture, toUV(c0 + vec2(o.x, -o.y))).rgb +
                texture(u_texture, toUV(c0 + vec2(-o.x, o.y))).rgb + texture(u_texture, toUV(c0 + vec2(o.x, o.y))).rgb) * 0.25;
    // colour mode judges a cell by how strong its colour is, so a red flower isn't read as a dark hole
    float base = u_colorMode > 0.5 && u_colorMode < 1.5 ? max(rgb.r, max(rgb.g, rgb.b)) : lum(rgb);
    float t = clamp((base - 0.5) * u_contrast + 0.5, 0.0, 1.0);
    if (u_invert > 0.5) t = 1.0 - t;
    float slot = min(floor(t * u_rampCount), u_rampCount - 1.0);

    if (u_edgeLimit < 100.0) {
        float tl = cellLum(cell + vec2(-1, -1)), tc = cellLum(cell + vec2(0, -1)), tr = cellLum(cell + vec2(1, -1));
        float ml = cellLum(cell + vec2(-1, 0)),                                    mr = cellLum(cell + vec2(1, 0));
        float bl = cellLum(cell + vec2(-1, 1)),  bc = cellLum(cell + vec2(0, 1)),  br = cellLum(cell + vec2(1, 1));
        float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
        float gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
        if (length(vec2(gx, gy)) > u_edgeLimit) {
            float a = mod(degrees(atan(gy, gx)) + 180.0, 180.0);
            float e = (a < 22.5 || a >= 157.5) ? 2.0 : a < 67.5 ? 1.0 : a < 112.5 ? 0.0 : 3.0; // | / - \
            slot = u_rampCount + e;
            t = max(t, 0.75);
        }
    }

    // smooth sampling of the character without seams at cell borders
    vec2 dx = dFdx(q) * vec2(1.0 / u_atlasCount, 1.0), dy = dFdy(q) * vec2(1.0 / u_atlasCount, 1.0);
    float ink = textureGrad(u_glyphs, vec2((slot + local.x) / u_atlasCount, local.y), dx, dy).r;

    vec3 tint = u_colorMode < 0.5 ? vec3(t) : u_colorMode < 1.5 ? rgb : u_colorMode < 2.5 ? vec3(0.0, t, 0.0)
              : u_colorMode < 3.5 ? vec3(t, t * 0.75, 0.0) : vec3(0.0, t, t);
    fragColor = vec4(mix(orig.rgb, tint * ink, u_opacity), 1.0);
}`;

// ═══════════════════════════════════════════════════════════════
// Phase 2.5 — 10 Additional Effects + Blend Modes
// ═══════════════════════════════════════════════════════════════

// ── 21. Gradient Map ─────────────────────────────────────────
const FRAG_GRADMAP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform float u_midpoint;
uniform float u_intensity;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.299, 0.587, 0.114));
    vec3 mapped;
    if (lum <= u_midpoint) {
        float t = u_midpoint > 0.0 ? lum / u_midpoint : 0.0;
        mapped = mix(u_color1, u_color3, t);
    } else {
        float t = u_midpoint < 1.0 ? (lum - u_midpoint) / (1.0 - u_midpoint) : 1.0;
        mapped = mix(u_color3, u_color2, t);
    }
    vec3 result = mix(orig.rgb, mapped, u_intensity);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 22. Thermal (HD palettes with more color stops) ─────────
const FRAG_THERMAL = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_intensity;
uniform float u_palette;
uniform float u_opacity;
out vec4 fragColor;
vec3 thermalLookup(float lum, float pal) {
    const vec3 d[14] = vec3[14](
        vec3(0,0,.125),vec3(0,0,.314),vec3(.063,0,.502),vec3(.188,0,.627),
        vec3(.314,0,.706),vec3(.502,0,.627),vec3(.627,0,.392),vec3(.753,.125,0),
        vec3(.863,.314,0),vec3(.941,.549,0),vec3(1,.784,0),vec3(1,.941,.235),
        vec3(1,1,.627),vec3(1,1,1));
    const vec3 ir[12] = vec3[12](
        vec3(0,0,0),vec3(.039,0,.118),vec3(.157,0,.314),vec3(.314,0,.471),
        vec3(.471,0,.549),vec3(.627,.078,.314),vec3(.784,.235,.078),
        vec3(.902,.471,0),vec3(.98,.706,.078),vec3(1,.902,.314),
        vec3(1,1,.706),vec3(1,1,1));
    const vec3 rb[10] = vec3[10](
        vec3(0,0,.502),vec3(0,0,.784),vec3(0,.314,1),vec3(0,.706,.863),
        vec3(0,.863,.471),vec3(.314,1,0),vec3(.784,1,0),
        vec3(1,.706,0),vec3(1,.314,0),vec3(1,0,.502));
    const vec3 ar[9] = vec3[9](
        vec3(0,.078,.235),vec3(0,.157,.392),vec3(0,.314,.588),
        vec3(.118,.471,.706),vec3(.314,.627,.824),vec3(.502,.784,.902),
        vec3(.706,.863,.941),vec3(.863,.941,1),vec3(1,1,1));
    const vec3 ni[9] = vec3[9](
        vec3(0,0,0),vec3(0,.039,0),vec3(0,.118,.024),
        vec3(0,.235,.059),vec3(0,.392,.098),vec3(.024,.549,.137),
        vec3(.059,.706,.235),vec3(.314,.863,.471),vec3(.706,1,.706));
    if (pal < 0.5) {
        float p = lum * 13.0; int lo = int(floor(p));
        return mix(d[min(lo,13)], d[min(lo+1,13)], fract(p));
    } else if (pal < 1.5) {
        float p = lum * 11.0; int lo = int(floor(p));
        return mix(ir[min(lo,11)], ir[min(lo+1,11)], fract(p));
    } else if (pal < 2.5) {
        float p = lum * 9.0; int lo = int(floor(p));
        return mix(rb[min(lo,9)], rb[min(lo+1,9)], fract(p));
    } else if (pal < 3.5) {
        float p = lum * 8.0; int lo = int(floor(p));
        return mix(ar[min(lo,8)], ar[min(lo+1,8)], fract(p));
    } else {
        float p = lum * 8.0; int lo = int(floor(p));
        return mix(ni[min(lo,8)], ni[min(lo+1,8)], fract(p));
    }
}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 thermal = thermalLookup(lum, u_palette);
    vec3 result = mix(orig.rgb, thermal, u_intensity);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 23. RGB Shift ────────────────────────────────────────────
const FRAG_RGBSHIFT = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec2 u_rOffset;
uniform vec2 u_bOffset;
uniform float u_intensity;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 texel = 1.0 / u_resolution;
    vec2 rOff = u_rOffset * texel * u_intensity;
    vec2 bOff = u_bOffset * texel * u_intensity;
    float r = texture(u_texture, v_texCoord + rOff).r;
    float b = texture(u_texture, v_texCoord + bOff).b;
    vec3 result = vec3(r, orig.g, b);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 24. Wave ─────────────────────────────────────────────────
const FRAG_WAVE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_amplitude;
uniform float u_frequency;
uniform float u_speed;
uniform float u_mode;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 uv = v_texCoord;
    float t = u_time * u_speed * 0.05;
    float amp = u_amplitude * 0.5 / u_resolution.x;
    if (u_mode < 0.5) {
        float off = sin(uv.y * u_frequency * 0.05 * u_resolution.y + t) * amp;
        uv.x = clamp(uv.x + off, 0.0, 1.0);
    } else if (u_mode < 1.5) {
        float off = sin(uv.x * u_frequency * 0.05 * u_resolution.x + t) * amp;
        uv.y = clamp(uv.y + off, 0.0, 1.0);
    } else {
        vec2 delta = uv - 0.5;
        float dist = length(delta * u_resolution);
        float wave = sin(dist * u_frequency * 0.05 + t) * amp;
        vec2 dir = normalize(delta + 0.0001);
        uv = clamp(uv + dir * wave, 0.0, 1.0);
    }
    vec3 result = texture(u_texture, uv).rgb;
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 25. Dither: ordered (Bayer 2/4/8) onto a palette ──────────
// Same rule as the CPU version (hod-fx.js applyDithering): each block is nudged by its Bayer threshold, then takes
// the nearest palette colour by redmean distance, blended with the original by Strength. FLOYD stays on the CPU
// (each pixel there waits for the error of the ones before it), see GPU_MISSING.
const FRAG_DITHER = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;     // video area: x, y (from the bottom), width, height, all 0..1
uniform float u_strength;     // 0..1 mix with the original
uniform float u_pixelation;   // block size in canvas pixels
uniform float u_matrix;       // 2, 4 or 8
uniform float u_palCount;     // colours used (2..18)
uniform vec3 u_pal[18];       // 0..255
uniform float u_opacity;
out vec4 fragColor;

float bayer(ivec2 b, int n) {
    if (n == 2) { const float m2[4] = float[4](0.0,2.0,3.0,1.0); return m2[b.y * 2 + b.x]; }
    if (n == 4) { const float m4[16] = float[16](0.0,8.0,2.0,10.0, 12.0,4.0,14.0,6.0, 3.0,11.0,1.0,9.0, 15.0,7.0,13.0,5.0); return m4[b.y * 4 + b.x]; }
    const float m8[64] = float[64](
        0.0,32.0,8.0,40.0,2.0,34.0,10.0,42.0,  48.0,16.0,56.0,24.0,50.0,18.0,58.0,26.0,
        12.0,44.0,4.0,36.0,14.0,46.0,6.0,38.0,  60.0,28.0,52.0,20.0,62.0,30.0,54.0,22.0,
        3.0,35.0,11.0,43.0,1.0,33.0,9.0,41.0,   51.0,19.0,59.0,27.0,49.0,17.0,57.0,25.0,
        15.0,47.0,7.0,39.0,13.0,45.0,5.0,37.0,  63.0,31.0,55.0,23.0,61.0,29.0,53.0,21.0);
    return m8[b.y * 8 + b.x];
}

void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 rel = (v_texCoord - u_videoRect.xy) / u_videoRect.zw;
    if (rel.x < 0.0 || rel.y < 0.0 || rel.x > 1.0 || rel.y > 1.0) { fragColor = orig; return; }
    vec2 vid = u_videoRect.zw * u_resolution;
    vec2 p = floor(vec2(rel.x, 1.0 - rel.y) * vid);            // pixel from the video's top-left
    float px = max(1.0, u_pixelation);
    vec2 block = floor(p / px);
    // the block's own colour (its middle), so Pixelation makes real blocks
    vec2 mid = min(block * px + floor(px * 0.5), vid - 1.0) + 0.5;
    vec2 uv = u_videoRect.xy + vec2(mid.x / vid.x, 1.0 - mid.y / vid.y) * u_videoRect.zw;
    vec3 src = texture(u_texture, uv).rgb * 255.0;
    int n = int(u_matrix + 0.5);
    ivec2 b = ivec2(mod(block, float(n)));
    float threshold = bayer(b, n) / float(n * n) * 255.0;
    vec3 c = src + (threshold - 128.0) * 0.5;
    // nearest palette colour, redmean distance (as the CPU version)
    vec3 best = u_pal[0]; float bestD = 1e20;
    int count = int(u_palCount + 0.5);
    for (int i = 0; i < 18; i++) {
        if (i >= count) break;
        vec3 q = u_pal[i], d = c - q;
        float rMean = (c.r + q.r) * 0.5;
        float dist = (2.0 + rMean / 256.0) * d.r * d.r + 4.0 * d.g * d.g + (2.0 + (255.0 - rMean) / 256.0) * d.b * d.b;
        if (dist < bestD) { bestD = dist; best = q; }
    }
    vec3 outc = mix(orig.rgb, best / 255.0, u_strength);
    fragColor = vec4(mix(orig.rgb, outc, u_opacity), 1.0);
}`;

// ── 26. Swirl ────────────────────────────────────────────────
const FRAG_SWIRL = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_angle;
uniform float u_radius;
uniform float u_opacity;
out vec4 fragColor;
${VIDEO_RECT_GLSL}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    // Work in pixels around the video's centre; radius is a share of the video's shorter side (like the CPU version)
    vec2 vpx = vrRect().zw * u_resolution;
    vec2 delta = (vrToLocal(v_texCoord) - 0.5) * vpx;
    float dist = length(delta) / (0.5 * min(vpx.x, vpx.y));
    float radius = u_radius;
    vec2 uv = v_texCoord;
    if (dist < radius) {
        float pct = (radius - dist) / radius;
        float theta = pct * pct * u_angle;
        float s = sin(theta), c = cos(theta);
        delta = vec2(delta.x * c - delta.y * s, delta.x * s + delta.y * c);
        uv = vrClamp(vrToCanvas(delta / vpx + 0.5), u_resolution);
    }
    vec3 result = texture(u_texture, uv).rgb;
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 27. Ripple ───────────────────────────────────────────────
const FRAG_RIPPLE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_amplitude;
uniform float u_frequency;
uniform float u_speed;
uniform float u_damping;
uniform float u_opacity;
out vec4 fragColor;
${VIDEO_RECT_GLSL}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    // Rings spread from the video's centre, measured in pixels so they stay round on any clip shape
    vec2 vpx = vrRect().zw * u_resolution;
    vec2 delta = (vrToLocal(v_texCoord) - 0.5) * vpx;
    float dist = length(delta);
    float maxR = length(vpx) * 0.5;
    float dampFactor = u_damping > 0.0 ? exp(-dist / maxR * u_damping * 3.0) : 1.0;
    float wave = sin(dist * u_frequency * 0.05 - u_time * u_speed * 0.1) * u_amplitude * 0.3 * dampFactor;
    vec2 dir = normalize(delta + 0.0001);
    vec2 uv = vrClamp(v_texCoord + dir * wave / u_resolution, u_resolution);
    vec3 result = texture(u_texture, uv).rgb;
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 28. NTSC ─────────────────────────────────────────────────
const FRAG_NTSC = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_chromaBleed;
uniform float u_instability;
uniform float u_noise;
uniform float u_rolling;
uniform float u_opacity;
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 texel = 1.0 / u_resolution;
    vec3 result = orig.rgb;
    if (u_chromaBleed > 0.0) {
        float bleed = u_chromaBleed * 8.0 * texel.x;
        result.r = result.r * 0.5 + texture(u_texture, vec2(v_texCoord.x + bleed, v_texCoord.y)).r * 0.5;
        result.b = result.b * 0.5 + texture(u_texture, vec2(v_texCoord.x - bleed, v_texCoord.y)).b * 0.5;
    }
    if (u_instability > 0.0) {
        float jitter = (hash(vec2(floor(v_texCoord.y * u_resolution.y * 0.5), floor(u_time * 30.0))) - 0.5) * u_instability * 0.118;
        result.r += jitter;
        result.g -= jitter * 0.5;
    }
    if (u_noise > 0.0) {
        float n = hash(v_texCoord * u_resolution + u_time * 1000.0);
        if (n > 1.0 - u_noise * 0.4) {
            float noiseVal = (hash(v_texCoord * u_resolution + u_time * 999.0) - 0.5) * u_noise * 0.314;
            result += vec3(noiseVal);
        }
    }
    if (u_rolling > 0.5) {
        float barPos = fract(u_time * 0.5);
        float barWidth = 0.08;
        float dist = abs(v_texCoord.y - barPos);
        if (dist < barWidth) result += vec3(0.118 * (1.0 - dist / barWidth));
    }
    fragColor = vec4(mix(orig.rgb, clamp(result, 0.0, 1.0), u_opacity), 1.0);
}`;

// ── 29. Color Balance ────────────────────────────────────────
const FRAG_COLORBAL = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec3 u_shadow;
uniform vec3 u_mid;
uniform vec3 u_hi;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float lum = dot(orig.rgb, vec3(0.299, 0.587, 0.114));
    float sw = max(0.0, 1.0 - lum * 3.0);
    float mw = max(0.0, 1.0 - abs(lum - 0.5) * 4.0);
    float hw = max(0.0, lum * 3.0 - 2.0);
    vec3 shift = u_shadow * sw + u_mid * mw + u_hi * hw;
    vec3 result = clamp(orig.rgb + shift, 0.0, 1.0);
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── 30. RGB Gain ─────────────────────────────────────────────
const FRAG_RGBGAIN = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_rGain;
uniform float u_gGain;
uniform float u_bGain;
uniform float u_gamma;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float invG = u_gamma > 0.0 ? 1.0 / u_gamma : 1.0;
    vec3 result = pow(clamp(orig.rgb * vec3(u_rGain, u_gGain, u_bGain), 0.0, 1.0), vec3(invG));
    fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
}`;

// ── Lens Curve (barrel/pincushion/fisheye/squeeze + chromatic fringe) ──
const FRAG_CURVE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_intensity;   // 0-1
uniform float u_mode;        // 0=barrel,1=pincushion,2=fisheye,3=squeeze,4=mustache
uniform float u_fringe;      // chromatic fringe amount 0-1
uniform float u_opacity;
uniform vec2 u_resolution;
out vec4 fragColor;
${VIDEO_RECT_GLSL}

vec2 distort(vec2 uv, float k) {
    vec2 centered = uv - 0.5;
    float r2 = dot(centered, centered);
    float mode = u_mode;
    float factor;
    if (mode < 0.5) {
        // Barrel: edges push outward
        factor = 1.0 + k * r2;
    } else if (mode < 1.5) {
        // Pincushion: edges pull inward
        factor = 1.0 - k * r2;
    } else if (mode < 2.5) {
        // Fisheye: stronger radial with r^4 term
        factor = 1.0 + k * r2 + k * 0.5 * r2 * r2;
    } else if (mode < 3.5) {
        // Squeeze: horizontal barrel + vertical pincushion
        float kx = 1.0 + k * centered.x * centered.x;
        float ky = 1.0 - k * 0.5 * centered.y * centered.y;
        return vec2(centered.x * kx, centered.y * ky) + 0.5;
    } else {
        // Mustache: barrel center + pincushion edges (r^2 - r^4)
        factor = 1.0 + k * (r2 - 2.5 * r2 * r2);
    }
    return centered * factor + 0.5;
}

void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    float k = u_intensity * 2.0;
    // Bend around the video's centre, not the canvas's, and never sample the bars beside it
    vec2 lv = vrToLocal(v_texCoord);

    if (u_fringe > 0.01) {
        // Chromatic fringe: offset R and B channels slightly
        float fk = u_fringe * 0.15;
        vec2 uvR = vrToCanvas(distort(lv, k * (1.0 + fk)));
        vec2 uvG = vrToCanvas(distort(lv, k));
        vec2 uvB = vrToCanvas(distort(lv, k * (1.0 - fk)));
        float r = texture(u_texture, vrClampInner(uvR, u_resolution)).r;
        float g = texture(u_texture, vrClampInner(uvG, u_resolution)).g;
        float b = texture(u_texture, vrClampInner(uvB, u_resolution)).b;
        vec3 result = vec3(r, g, b);
        fragColor = vec4(mix(orig.rgb, result, u_opacity), 1.0);
    } else {
        vec2 uv = vrToCanvas(distort(lv, k));
        vec4 result = texture(u_texture, vrClampInner(uv, u_resolution));
        fragColor = vec4(mix(orig.rgb, result.rgb, u_opacity), 1.0);
    }
}`;

// ── Blend Pass Shader ────────────────────────────────────────
const FRAG_BLEND = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform sampler2D u_original;
uniform float u_blendMode;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec3 base = texture(u_original, v_texCoord).rgb;
    vec3 blend = texture(u_texture, v_texCoord).rgb;
    vec3 result;
    if (u_blendMode < 0.5) {
        result = blend;
    } else if (u_blendMode < 1.5) {
        result = base * blend;
    } else if (u_blendMode < 2.5) {
        result = 1.0 - (1.0 - base) * (1.0 - blend);
    } else if (u_blendMode < 3.5) {
        result = vec3(
            base.r < 0.5 ? 2.0*base.r*blend.r : 1.0-2.0*(1.0-base.r)*(1.0-blend.r),
            base.g < 0.5 ? 2.0*base.g*blend.g : 1.0-2.0*(1.0-base.g)*(1.0-blend.g),
            base.b < 0.5 ? 2.0*base.b*blend.b : 1.0-2.0*(1.0-base.b)*(1.0-blend.b));
    } else if (u_blendMode < 4.5) {
        result = vec3(
            blend.r < 0.5 ? base.r-(1.0-2.0*blend.r)*base.r*(1.0-base.r) : base.r+(2.0*blend.r-1.0)*(sqrt(base.r)-base.r),
            blend.g < 0.5 ? base.g-(1.0-2.0*blend.g)*base.g*(1.0-base.g) : base.g+(2.0*blend.g-1.0)*(sqrt(base.g)-base.g),
            blend.b < 0.5 ? base.b-(1.0-2.0*blend.b)*base.b*(1.0-base.b) : base.b+(2.0*blend.b-1.0)*(sqrt(base.b)-base.b));
    } else if (u_blendMode < 5.5) {
        result = vec3(
            blend.r < 0.5 ? 2.0*base.r*blend.r : 1.0-2.0*(1.0-base.r)*(1.0-blend.r),
            blend.g < 0.5 ? 2.0*base.g*blend.g : 1.0-2.0*(1.0-base.g)*(1.0-blend.g),
            blend.b < 0.5 ? 2.0*base.b*blend.b : 1.0-2.0*(1.0-base.b)*(1.0-blend.b));
    } else if (u_blendMode < 6.5) {
        result = abs(base - blend);
    } else {
        result = base + blend - 2.0 * base * blend;
    }
    fragColor = vec4(mix(base, result, u_opacity), 1.0);
}`;

// ── Datamosh shader ──────────────────────────────────────────
// Simulates I-frame removal: motion vectors from frame differences
// displace pixels from the history buffer, compounding over time.
// Two modes: MELT (classic) and SHATTER (extreme multi-directional).
const FRAG_DATAMOSH = `#version 300 es
precision highp float;
in vec2 v_texCoord;
out vec4 fragColor;
uniform sampler2D u_texture;   // current frame
uniform sampler2D u_history;   // persistent history (accumulates)
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_opacity;
uniform float u_decay;         // 0=max melt persistence, 1=fast refresh
uniform float u_threshold;     // motion sensitivity (lower=more melt)
uniform float u_intensity;     // displacement magnitude
uniform float u_mode;          // 0=melt, 1=shatter

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Estimate motion direction from frame difference (poor-man's optical flow)
vec2 estimateMotion(vec2 uv, float px) {
    float cL = length(texture(u_texture, uv - vec2(px, 0.0)).rgb - texture(u_history, uv - vec2(px, 0.0)).rgb);
    float cR = length(texture(u_texture, uv + vec2(px, 0.0)).rgb - texture(u_history, uv + vec2(px, 0.0)).rgb);
    float cU = length(texture(u_texture, uv + vec2(0.0, px)).rgb - texture(u_history, uv + vec2(0.0, px)).rgb);
    float cD = length(texture(u_texture, uv - vec2(0.0, px)).rgb - texture(u_history, uv - vec2(0.0, px)).rgb);
    return vec2(cR - cL, cU - cD);
}

void main() {
    vec2 uv = v_texCoord;
    vec2 px = 1.0 / u_resolution;
    vec4 current = texture(u_texture, uv);
    vec4 history = texture(u_history, uv);

    // Motion vector at multiple scales for robust flow
    vec2 motionNear = estimateMotion(uv, px.x * 2.0);
    vec2 motionFar  = estimateMotion(uv, px.x * 5.0);
    vec2 motion = mix(motionNear, motionFar, 0.35);
    float motionMag = length(motion);

    // Refresh rate — very slow so melt persists hard
    float refresh = u_decay * 0.08;

    vec3 result;

    if (u_mode < 0.5) {
        // ── MELT MODE (classic I-frame removal) ──
        // Large displacement scale — this is what makes it dramatic
        float dispScale = u_intensity * 0.15;
        vec2 disp = motion * dispScale;

        // Multi-tap displaced history — smoother, more liquid melt
        vec2 d1 = clamp(uv + disp, 0.0, 1.0);
        vec2 d2 = clamp(uv + disp * 1.3, 0.0, 1.0);
        vec2 d3 = clamp(uv + disp * 0.6, 0.0, 1.0);
        vec3 melted = (texture(u_history, d1).rgb * 0.5 +
                       texture(u_history, d2).rgb * 0.25 +
                       texture(u_history, d3).rgb * 0.25);

        // Motion mask — even tiny motion keeps the melt going
        float motionMask = smoothstep(u_threshold * 0.02, u_threshold * 0.15, motionMag);

        // Almost always keep the displaced history — barely let current in
        float keepMelt = 1.0 - refresh - (1.0 - motionMask) * refresh * 4.0;
        keepMelt = clamp(keepMelt, 0.0, 0.99);
        result = mix(current.rgb, melted, keepMelt);

        // Chromatic aberration along motion direction
        float cShift = motionMag * u_intensity * 0.025;
        vec2 chromaDir = normalize(motion + vec2(0.001));
        result.r = mix(result.r, texture(u_history, clamp(d1 + chromaDir * cShift, 0.0, 1.0)).r, motionMask * 0.6);
        result.b = mix(result.b, texture(u_history, clamp(d1 - chromaDir * cShift, 0.0, 1.0)).b, motionMask * 0.6);

        // Boost saturation in melted areas — makes colors pop like real datamosh
        float lum = dot(result, vec3(0.299, 0.587, 0.114));
        result = mix(vec3(lum), result, 1.0 + motionMask * 0.4);

    } else {
        // ── SHATTER MODE (extreme melt + multi-directional) ──
        // Even larger displacement + perpendicular spread
        float dispScale = u_intensity * 0.22;
        vec2 disp = motion * dispScale;
        vec2 perpDisp = vec2(-motion.y, motion.x) * dispScale * 0.4;

        // 5-tap: forward, spread left/right, further forward, and a wild offset
        vec2 d1 = clamp(uv + disp, 0.0, 1.0);
        vec2 d2 = clamp(uv + disp + perpDisp, 0.0, 1.0);
        vec2 d3 = clamp(uv + disp - perpDisp, 0.0, 1.0);
        vec2 d4 = clamp(uv + disp * 1.8, 0.0, 1.0);
        vec2 d5 = clamp(uv + disp * 0.4 + perpDisp * 1.5, 0.0, 1.0);

        vec3 melted = texture(u_history, d1).rgb * 0.3 +
                      texture(u_history, d2).rgb * 0.2 +
                      texture(u_history, d3).rgb * 0.2 +
                      texture(u_history, d4).rgb * 0.15 +
                      texture(u_history, d5).rgb * 0.15;

        float motionMask = smoothstep(u_threshold * 0.01, u_threshold * 0.1, motionMag);

        float keepMelt = 1.0 - refresh * 0.5 - (1.0 - motionMask) * refresh * 2.0;
        keepMelt = clamp(keepMelt, 0.0, 0.995);
        result = mix(current.rgb, melted, keepMelt);

        // Heavy chromatic shatter
        float cShift = motionMag * u_intensity * 0.04;
        result.r = texture(u_history, clamp(d1 + vec2(cShift, cShift * 0.5), 0.0, 1.0)).r * keepMelt +
                   current.r * (1.0 - keepMelt);
        result.b = texture(u_history, clamp(d2 - vec2(cShift * 0.5, cShift), 0.0, 1.0)).b * keepMelt +
                   current.b * (1.0 - keepMelt);

        // Aggressive saturation boost
        float lum = dot(result, vec3(0.299, 0.587, 0.114));
        result = mix(vec3(lum), result, 1.0 + motionMask * 0.7);
    }

    fragColor = vec4(mix(current.rgb, result, u_opacity), 1.0);
}`;

// ── Dots: a rotated grid of black dots on a white veil, bigger where the picture is darker ──
// Same rule as the CPU version (hod-fx.js applyDots): the grid turns around the video's middle, each dot reads the
// brightness under its centre, radius = scale * 0.45 * (1 - brightness), dots under 0.3 px are left out.
const FRAG_DOTS = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;     // video area: x, y (from the bottom), width, height, all 0..1
uniform float u_scale;        // grid step in canvas pixels
uniform float u_angle;        // radians
uniform float u_veil;         // white veil 0..1 (Opacity)
uniform float u_opacity;
out vec4 fragColor;

void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 res = u_resolution;
    // the part of the video on the canvas, in pixels from the top-left (as the CPU's visible bounds)
    vec2 a = vec2(u_videoRect.x, 1.0 - u_videoRect.y - u_videoRect.w) * res;
    vec2 b = a + u_videoRect.zw * res;
    a = max(a, vec2(0.0)); b = min(b, res);
    vec2 p = vec2(v_texCoord.x, 1.0 - v_texCoord.y) * res;
    if (p.x < a.x || p.y < a.y || p.x > b.x || p.y > b.y) { fragColor = orig; return; }
    vec2 c = (a + b) * 0.5;
    float half_ = max(b.x - a.x, b.y - a.y) * 0.75;
    float cs = cos(u_angle), sn = sin(u_angle);
    vec2 d = p - c;
    vec2 local = vec2(d.x * cs + d.y * sn, -d.x * sn + d.y * cs);
    vec2 g = -half_ + floor((local + half_) / u_scale + 0.5) * u_scale;   // nearest dot centre on the grid
    vec2 at = vec2(g.x * cs - g.y * sn, g.x * sn + g.y * cs) + c;          // ...on the canvas
    vec2 texel = clamp(floor(at), vec2(0.0), res - 1.0) + 0.5;
    vec3 under = texture(u_texture, vec2(texel.x / res.x, 1.0 - texel.y / res.y)).rgb;
    float bri = dot(under, vec3(0.299, 0.587, 0.114));
    float r = u_scale * 0.45 * (1.0 - bri);
    float cover = r > 0.3 ? clamp(r - length(local - g) + 0.5, 0.0, 1.0) : 0.0;
    vec3 col = mix(mix(orig.rgb, vec3(1.0), u_veil), vec3(0.0), cover);
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// ── Remaps: four blurs and four bends that only move pixels around ──────────────────────
// One shader for Motion / Radial / Zoom / Circ Blur, Polar→Rect, Rect→Polar, Reed Glass and Elastic Grid
// (u_mode 0-7), each the same maths as its CPU version in hod-fx.js, worked in canvas pixels from the top-left
// of the visible video, reading whole pixels (rounded) as the CPU does. The blurs run every pixel, not 2x2 blocks.
const FRAG_REMAP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform float u_mode, u_a, u_b, u_c, u_d, u_time, u_opacity;
out vec4 fragColor;
const float TAU = 6.28318530718;
vec2 S, E;   // visible video: first pixel, one past the last
vec3 px(vec2 q) {               // the pixel at q (rounded), held inside the video
    q = clamp(floor(q + 0.5), S, E - 1.0);
    return texelFetch(u_texture, ivec2(q.x, u_resolution.y - 1.0 - q.y), 0).rgb;
}
float ch(vec2 q, int c) { return px(q)[c]; }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 res = u_resolution;
    vec2 a = vec2(u_videoRect.x, 1.0 - u_videoRect.y - u_videoRect.w) * res;
    S = floor(max(a, vec2(0.0)));
    E = floor(min(a + u_videoRect.zw * res, res));
    vec2 p = vec2(floor(v_texCoord.x * res.x), floor((1.0 - v_texCoord.y) * res.y));
    if (p.x < S.x || p.y < S.y || p.x >= E.x || p.y >= E.y) { fragColor = orig; return; }
    vec2 size = E - S, c = (S + E) * 0.5, d = p - c;
    int mode = int(u_mode + 0.5);
    vec3 col = orig.rgb;
    if (mode <= 3) {                                    // the blurs: 8 samples
        float dist = length(d), ang = atan(d.y, d.x);
        vec3 sum = vec3(0.0);
        for (int k = 0; k < 8; k++) {
            float f = float(k) / 7.0 - 0.5;
            vec2 q;
            if (mode == 0) q = p + vec2(cos(u_b), sin(u_b)) * (f * u_a);                 // motion: along an angle
            else if (mode == 1) { float a2 = ang + f * u_a * 0.01; q = c + dist * vec2(cos(a2), sin(a2)); }   // radial: around the middle
            else if (mode == 2) q = c + d * (1.0 + f * u_a * 0.15);                        // zoom: toward the middle
            else { float a2 = ang + f * u_a * 0.08; q = c + dist * vec2(cos(a2), sin(a2)); }                  // circ
            sum += px(q);
        }
        col = sum / 8.0;
    } else if (mode == 4) {                             // polar → rect
        vec2 n = (p - S) / size;
        float ang = n.x * TAU + u_a, r = n.y * min(size.x, size.y) * 0.5;
        vec2 q = floor(c + r * vec2(cos(ang), sin(ang)) + 0.5);
        col = (q.x >= S.x && q.x < E.x && q.y >= S.y && q.y < E.y) ? px(q) : vec3(0.0);
    } else if (mode == 5) {                             // rect → polar
        float ang = atan(d.y, d.x) - u_a;
        if (ang < 0.0) ang += TAU;
        col = px(vec2(S.x + ang / TAU * size.x, S.y + length(d) / (min(size.x, size.y) * 0.5) * size.y));
    } else if (mode == 6) {                             // reed glass: u_a rib width, u_b distortion
        float rib = mod(p.x - S.x, u_a) / u_a;
        float off = floor(sin(rib * 3.14159265359) * u_b * 0.3 + 0.5);
        if (u_c > 0.5) col = vec3(ch(vec2(p.x + off, p.y), 0), ch(vec2(p.x + floor(off * 0.7 + 0.5), p.y), 1), ch(vec2(p.x + floor(off * 0.4 + 0.5), p.y), 2));
        else col = px(vec2(p.x + off, p.y));
    } else {                                            // elastic grid: u_a size, u_b warp, u_c speed, u_d animated
        vec2 n = (p - S) / size;
        float t = u_d > 0.5 ? u_time * 1.2 * u_c : 0.0; // was frameCount * speed * 0.02: the same at 60 fps, now steady at any speed
        float ox = sin(n.y * u_a * 0.7 + t) * cos(n.x * u_a * 0.5 + t * 0.7) * u_b;
        float oy = cos(n.x * u_a * 0.6 + t * 1.1) * sin(n.y * u_a * 0.8 + t * 0.5) * u_b;
        col = px(p + vec2(ox, oy));
    }
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// ── Palette: every pixel to the nearest palette colour (straight distance), mixed by Intensity ──
const FRAG_PALETTE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform vec3 u_pal[18];
uniform float u_palCount, u_intensity, u_opacity;
out vec4 fragColor;
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 rel = (v_texCoord - u_videoRect.xy) / u_videoRect.zw;
    if (rel.x < 0.0 || rel.y < 0.0 || rel.x > 1.0 || rel.y > 1.0) { fragColor = orig; return; }
    vec3 c = orig.rgb * 255.0, best = u_pal[0]; float bestD = 1e20;
    for (int i = 0; i < 18; i++) {
        if (i >= int(u_palCount + 0.5)) break;
        vec3 d = c - u_pal[i]; float dist = dot(d, d);
        if (dist < bestD) { bestD = dist; best = u_pal[i]; }
    }
    vec3 col = mix(orig.rgb, best / 255.0, u_intensity);
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// Shared by LED and Print Stamp: the visible video in canvas pixels from the top-left, and a few helpers.
const GLSL_CANVAS_PX = `
vec2 cpS, cpE;
void canvasArea() {
    vec2 a = vec2(u_videoRect.x, 1.0 - u_videoRect.y - u_videoRect.w) * u_resolution;
    cpS = max(a, vec2(0.0)); cpE = min(a + u_videoRect.zw * u_resolution, u_resolution);
}
vec2 canvasPx() { return vec2(v_texCoord.x, 1.0 - v_texCoord.y) * u_resolution; }
vec3 colorAt(vec2 q) {          // the pixel under canvas point q (floored), as the CPU reads pixels[]
    q = clamp(floor(q), vec2(0.0), u_resolution - 1.0) + 0.5;
    return texture(u_texture, vec2(q.x / u_resolution.x, 1.0 - q.y / u_resolution.y)).rgb;
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float erfa(float x) { float x2 = x * x, a = 0.147; return sign(x) * sqrt(1.0 - exp(-x2 * (1.27324 + a * x2) / (1.0 + a * x2))); }
`;

// ── LED screen: coloured cells on black, each the colour under its middle; glow = the canvas shadow blur ──
// Same layout as the CPU version (hod-fx.js applyLED). The glow is a Gaussian (sigma = blur / 2, as canvas
// shadows are) of each cell, and cells are laid over one another in the order the CPU drew them.
const FRAG_LED = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform float u_cell, u_gap, u_blur, u_bright, u_circle, u_d, u_opacity;   // u_cell, u_gap, u_blur in CSS px; u_d = pixel density
out vec4 fragColor;
${GLSL_CANVAS_PX}
float shapeCover(vec2 q, vec2 o, float cs) {        // 0..1 of the cell shape at q (CSS px), cell top-left o
    if (u_circle > 0.5) return clamp(cs * 0.5 - length(q - o - cs * 0.5) + 0.5, 0.0, 1.0);
    vec2 h = vec2(cs * 0.5), r = vec2(cs * 0.15), dq = abs(q - o - h) - (h - r);
    float sd = length(max(dq, 0.0)) + min(max(dq.x, dq.y), 0.0) - r.x;
    return clamp(0.5 - sd, 0.0, 1.0);
}
float glowCover(vec2 q, vec2 o, float cs, float sig) {   // the cell's shape blurred (rounded corners ignored)
    if (sig <= 0.0) return 0.0;
    float k = 1.0 / (sig * 1.41421356);
    if (u_circle > 0.5) { float r = length(q - o - cs * 0.5); return clamp(0.5 * (1.0 - erfa((r - cs * 0.5) * k)), 0.0, 1.0); }
    vec2 a = (o - q) * k, b = (o + cs - q) * k;
    return 0.25 * (erfa(b.x) - erfa(a.x)) * (erfa(b.y) - erfa(a.y));
}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    canvasArea();
    vec2 P = canvasPx();
    if (P.x < cpS.x || P.y < cpS.y || P.x >= cpE.x || P.y >= cpE.y) { fragColor = orig; return; }
    vec2 q = P / u_d;                                // CSS px, like the CPU drawing
    vec2 start = floor(cpS / u_d);
    float step = u_cell + u_gap;
    vec2 cell = floor((q - start) / step);
    vec3 col = vec3(0.0);                            // black screen
    float sig = u_blur * 0.5;
    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
        vec2 c = cell + vec2(dx, dy);
        if (c.x < 0.0 || c.y < 0.0) continue;
        vec2 o = start + c * step;
        if (o.x >= cpE.x / u_d || o.y >= cpE.y / u_d) continue;
        vec3 cc = min(floor(colorAt((o + u_cell * 0.5) * u_d) * 255.0 * u_bright + 0.5), 255.0) / 255.0;
        float g = glowCover(q, o, u_cell, sig);
        col = mix(col, cc, g);                       // its glow, then the cell itself, over what is there
        col = mix(col, cc, shapeCover(q, o, u_cell));
    }
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// ── Print stamp: dark ink dots on paper, smaller where the picture is lighter, with grain ──
// Same rule as the CPU version (hod-fx.js applyPrintStamp): one dot per Dot size, radius (1 - contrasted
// brightness) * 0.48 * size, dots under 0.3 px left out, each nudged up to Grain px, plus faint specks. The nudges
// and specks change every frame, as they did.
const FRAG_PRINTSTAMP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform float u_size, u_contrast, u_grain, u_d, u_time, u_opacity;
out vec4 fragColor;
${GLSL_CANVAS_PX}
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    canvasArea();
    vec2 P = canvasPx();
    if (P.x < cpS.x || P.y < cpS.y || P.x >= cpE.x || P.y >= cpE.y) { fragColor = orig; return; }
    vec2 q = P / u_d, start = cpS / u_d;
    float frame = floor(u_time * 60.0);
    vec3 paper = vec3(245.0, 240.0, 230.0) / 255.0, ink = vec3(20.0, 15.0, 10.0) / 255.0;
    vec3 col = paper;
    vec2 cell = floor((q - start) / u_size);
    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
        vec2 c = cell + vec2(dx, dy);
        vec2 mid = start + (c + 0.5) * u_size;
        if (c.x < 0.0 || c.y < 0.0 || mid.x - u_size * 0.5 >= cpE.x / u_d || mid.y - u_size * 0.5 >= cpE.y / u_d) continue;
        float bri = dot(colorAt(mid * u_d), vec3(0.299, 0.587, 0.114));
        bri = clamp(0.5 + (bri - 0.5) * u_contrast, 0.0, 1.0);
        float r = (1.0 - bri) * u_size * 0.48;
        if (r < 0.3) continue;
        vec2 j = u_grain > 0.0 ? (vec2(hash12(c + frame * 1.31), hash12(c.yx + frame * 2.17)) - 0.5) * u_grain * 2.0 : vec2(0.0);
        col = mix(col, ink, clamp(r - length(q - mid - j) + 0.5, 0.0, 1.0));
    }
    // specks: about min(200, grain * 500) a frame over the video, each up to 30 * grain / 255 dark
    if (u_grain > 0.0) {
        vec2 area = (cpE - cpS) / u_d;
        float chance = min(200.0, floor(u_grain * 500.0 + 0.5)) / max(1.0, area.x * area.y);
        vec2 at = floor(q);
        if (hash12(at + frame * 7.7) < chance) col = mix(col, vec3(0.0), hash12(at.yx + frame * 3.3) * 30.0 * u_grain / 255.0);
    }
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// ── Xerox / Grunge / Y2K Blue: one-pixel-at-a-time looks with fresh grain each frame (u_mode 0, 1, 2) ──
// Same maths as hod-fx.js applyXerox / applyGrunge / applyY2KBlue; Math.random() becomes a hash of the pixel and frame.
const FRAG_TONE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform float u_mode, u_a, u_b, u_c, u_time, u_opacity;
uniform vec3 u_tint;
out vec4 fragColor;
float rnd(vec2 p, float k) { vec3 p3 = fract(vec3(p.xyx + k * 17.13) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 rel = (v_texCoord - u_videoRect.xy) / u_videoRect.zw;
    if (rel.x < 0.0 || rel.y < 0.0 || rel.x > 1.0 || rel.y > 1.0) { fragColor = orig; return; }
    vec3 c = orig.rgb * 255.0;
    vec2 p = floor(v_texCoord * u_resolution);
    float f = floor(u_time * 60.0);
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    int mode = int(u_mode + 0.5);
    vec3 col;
    if (mode == 0) {                                   // xerox: u_a contrast, u_b noise, u_c darkness (0..1)
        float th = 128.0 - (u_a - 0.5) * 80.0 + u_c * 40.0;
        if (u_b > 0.0) lum += (rnd(p, f) - 0.5) * u_b * 60.0;
        float v = lum > th ? 255.0 : 0.0;
        if (u_b > 0.0 && v == 255.0) v -= rnd(p, f + 0.5) * u_b * 20.0;
        col = vec3(clamp(floor(v + 0.5), 0.0, 255.0));
    } else if (mode == 1) {                            // grunge: u_a levels, u_b grain, u_tint
        float st = 255.0 / (u_a - 1.0);
        lum = floor(lum / st + 0.5) * st;
        if (u_b > 0.0) lum += (rnd(p, f) - 0.5) * u_b * 80.0;
        col = floor(u_tint * clamp(lum, 0.0, 255.0) / 255.0 + 0.5);
    } else {                                           // y2k blue: u_a shift, u_b glow, u_c grain
        vec3 t = vec3(lum * (1.0 - u_a * 0.7), lum * (1.0 - u_a * 0.3), min(255.0, lum + u_a * 80.0));
        if (u_b > 0.0 && lum > 150.0) { float gf = (lum - 150.0) / 105.0 * u_b; t += (255.0 - t) * gf * vec3(0.3, 0.5, 0.7); }
        if (u_c > 0.0) t += (rnd(p, f) - 0.5) * u_c * 40.0;
        col = clamp(floor(t + 0.5), 0.0, 255.0);
    }
    fragColor = vec4(mix(orig.rgb, col / 255.0, u_opacity), 1.0);
}`;

// ── Jitter: blocks pulled from a little way off: 'random' (new every frame), 'shake' (waving) or 'perlin' (drifting) ──
// Same as hod-fx.js applyJitter; perlin uses a noise built like p5's (below), with the same scale and strength.
const FRAG_JITTER = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_videoRect;
uniform float u_off, u_block, u_mode, u_time, u_opacity;   // u_off, u_block in canvas px; u_mode 0 random, 1 shake, 2 perlin
out vec4 fragColor;
float rnd(vec2 p, float k) { vec3 p3 = fract(vec3(p.xyx + k * 17.13) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// p5's noise(): value noise on a lattice, cosine-eased, 4 layers each half as strong (p5 reseeds it on every load,
// so only its character matters, not its exact pattern)
float vnoise(vec3 x) {
    vec3 i = floor(x), f = 0.5 * (1.0 - cos(fract(x) * 3.14159265359));
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float pnoise(vec3 x) { float r = 0.0, a = 0.5; for (int k = 0; k < 4; k++) { r += a * vnoise(x); x *= 2.0; a *= 0.5; } return r; }
void main() {
    vec4 orig = texture(u_texture, v_texCoord);
    vec2 res = u_resolution;
    vec2 a = vec2(u_videoRect.x, 1.0 - u_videoRect.y - u_videoRect.w) * res;
    vec2 S = floor(max(a, vec2(0.0))), E = floor(min(a + u_videoRect.zw * res, res));
    vec2 p = vec2(floor(v_texCoord.x * res.x), floor((1.0 - v_texCoord.y) * res.y));
    if (p.x < S.x || p.y < S.y || p.x >= E.x || p.y >= E.y) { fragColor = orig; return; }
    vec2 b = S + floor((p - S) / u_block) * u_block;   // the block's top-left
    vec2 o;
    if (u_mode > 1.5) { float t = u_time * 3.0; vec2 n = b * 0.02; o = floor((vec2(pnoise(vec3(n, t)), pnoise(vec3(n + 100.0, t))) - 0.5) * u_off * 4.0 + 0.5); }
    else if (u_mode > 0.5) { float t = u_time * 3.0; o = floor(vec2(sin(t * 7.0 + b.y * 0.01) * u_off, cos(t * 5.0 + b.x * 0.01) * u_off * 0.3) + 0.5); }
    else { float f = floor(u_time * 60.0); o = floor((vec2(rnd(b, f), rnd(b.yx, f + 0.5)) - 0.5) * u_off * 2.0 + 0.5); }
    vec2 q = clamp(b + o, S, E - 1.0);
    vec3 col = texelFetch(u_texture, ivec2(q.x, res.y - 1.0 - q.y), 0).rgb;
    fragColor = vec4(mix(orig.rgb, col, u_opacity), 1.0);
}`;

// ── GPU Pixel Sort shader ────────────────────────────────────
const FRAG_PXSORT_GPU = `#version 300 es
precision highp float;
in vec2 v_texCoord;
out vec4 fragColor;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_opacity;
uniform float u_lo;         // luminance low threshold (0-1)
uniform float u_hi;         // luminance high threshold (0-1)
uniform float u_direction;  // 0=horizontal, 1=vertical

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
    vec2 uv = v_texCoord;
    vec3 col = texture(u_texture, uv).rgb;
    float lum = dot(col, vec3(0.299, 0.587, 0.114));

    if (lum >= u_lo && lum <= u_hi) {
        // Normalized position in the threshold range
        float t = (lum - u_lo) / max(u_hi - u_lo, 0.001);
        // Displacement magnitude in pixels, scaled by range position
        float maxDisp = 30.0 / (u_direction < 0.5 ? u_resolution.x : u_resolution.y);
        // Add subtle noise to break up uniform bands
        float noise = hash(floor(uv * u_resolution)) * 0.3;
        float disp = (t - 0.5 + noise) * maxDisp;
        vec2 sortUV;
        if (u_direction < 0.5) {
            sortUV = vec2(clamp(uv.x + disp, 0.0, 1.0), uv.y);
        } else {
            sortUV = vec2(uv.x, clamp(uv.y + disp, 0.0, 1.0));
        }
        vec3 sorted = texture(u_texture, sortUV).rgb;
        fragColor = vec4(mix(col, sorted, u_opacity), 1.0);
    } else {
        fragColor = vec4(col, 1.0);
    }
}`;

// ── Kaleidoscope shader ──────────────────────────────────────
const FRAG_KALEID = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform float u_segments;
uniform float u_rotation;
uniform float u_opacity;
uniform vec2 u_resolution;
out vec4 fragColor;
${VIDEO_RECT_GLSL}
void main() {
    // Mirror around the video's centre in pixels (true angles on any clip shape)
    vec2 vpx = vrRect().zw * u_resolution;
    vec2 p = (vrToLocal(v_texCoord) - 0.5) * vpx;
    float angle = atan(p.y, p.x) + u_rotation;
    float r = length(p);
    float segAngle = 6.28318530718 / max(u_segments, 2.0);
    angle = mod(angle + segAngle * 100.0, segAngle);
    if (angle > segAngle * 0.5) angle = segAngle - angle;
    // Points that land past the video's edge fold back in like a mirror, so the corners never go black
    vec2 l = vec2(cos(angle), sin(angle)) * r / vpx + 0.5;
    l = 1.0 - abs(mod(l, 2.0) - 1.0);
    vec2 kaleidUV = vrClamp(vrToCanvas(l), u_resolution);
    vec4 orig = texture(u_texture, v_texCoord);
    vec4 kaleid = texture(u_texture, kaleidUV);
    fragColor = mix(orig, kaleid, u_opacity);
}`;

// ── Feedback / Echo Trail shader ─────────────────────────────
const FRAG_FEEDBACK = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform sampler2D u_history;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_opacity;
uniform float u_decay;
uniform float u_zoom;
uniform float u_rotation;
uniform float u_hueShift;
out vec4 fragColor;
vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
void main() {
    vec4 current = texture(u_texture, v_texCoord);
    vec2 uv = v_texCoord - 0.5;
    float cs = cos(u_rotation); float sn = sin(u_rotation);
    uv = mat2(cs, -sn, sn, cs) * uv;
    uv /= (1.0 + u_zoom);
    uv += 0.5;
    vec4 history = texture(u_history, clamp(uv, 0.0, 1.0));
    if (u_hueShift > 0.001) {
        vec3 hsv = rgb2hsv(history.rgb);
        hsv.x = fract(hsv.x + u_hueShift);
        history.rgb = hsv2rgb(hsv);
    }
    vec3 result = mix(current.rgb, history.rgb, u_decay);
    fragColor = mix(current, vec4(result, 1.0), u_opacity);
}`;

// ── Time Warp Scan shader ────────────────────────────────────
// Time Displacement, adapted from Kevin Raymond's slit_scan and the H.O.D. tester.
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
const FRAG_DELAY = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_texCoord;
out vec4 fragColor;
uniform sampler2D u_texture;
uniform sampler2DArray u_frames;
uniform vec2 u_ages[32], u_resolution;
uniform int u_count;
uniform float u_opacity, u_history, u_depth, u_split, u_clock, u_direction, u_map;
${VIDEO_RECT_GLSL}

vec3 past(vec2 uv, float age) {
    if (age <= 0.0) return texture(u_texture, uv).rgb;
    int lo = 0, hi = u_count - 1;
    for (int i = 0; i < 5; ++i) {
        int mid = (lo + hi) / 2;
        if (u_ages[mid].x < age) lo = mid + 1;
        else hi = mid;
    }
    vec2 b = u_ages[lo];
    // Stay inside the small saved frame, or its soft edge mixes in the black bars.
    vec2 saved = vrToCanvas(clamp(vrToLocal(uv),.0042,.9958));
    vec3 older = texture(u_frames, vec3(saved,b.y)).rgb;
    if (age >= b.x) return older;
    vec2 a = lo == 0 ? vec2(0.) : u_ages[lo-1];
    vec3 newer = lo == 0 ? texture(u_texture,uv).rgb : texture(u_frames,vec3(saved,a.y)).rgb;
    return mix(newer,older,(age-a.x)/max(.000001,b.x-a.x));
}
vec2 mapped(vec2 p) {
    p = 1. - abs(mod(p,2.)-1.);
    if (u_direction > .5) p = p.yx;
    return vrClamp(vrToCanvas(vec2(p.x,1.-p.y)),u_resolution);
}
void main() {
    vec4 live = texture(u_texture,v_texCoord);
    if (u_history <= 0. || u_ages[u_count-1].x <= 0.) { fragColor = live; return; }
    vec2 p = vrToLocal(v_texCoord);
    p.y = 1.-p.y;
    if (u_direction > .5) p = p.yx;
    float age = p.x;
    vec2 uv = v_texCoord;
    float blueAge;
    if (u_map == 1.) {
        age += sin(6.2831853*p.y+3.*p.x)*p.x*(1.-p.x)*u_depth;
    } else if (u_map == 2.) {
        age = length(p-.5)*1.41421356;
    } else if (u_map == 3.) {
        float x = (p.x-.5)*384./216., y = p.y-.5;
        float r = clamp(4.+(.6+3.2*u_depth)*(sin(4.2*x-2.1*u_clock+1.8*y)+.65*cos(5.*y+1.5*u_clock)),0.,7.99);
        uv = mapped(p+vec2(16.*sin(1.8*r)/384.,6.*cos(1.5*r)/216.));
        age = r/8.;
    }
    age = clamp(age,0.,1.);
    vec3 colour = past(uv,age*u_history);
    if (u_split > 0.) {
        blueAge = u_map == 3. ? (floor(age*8.)+1.)/8. : age;
        float blue = past(mapped(p+vec2(u_split*27./384.,0.)),blueAge*u_history).b;
        colour.b = mix(colour.b,blue,min(.5,u_split));
    }
    fragColor = vec4(mix(live.rgb,colour,u_opacity),live.a);
}`;

const FRAG_TIMEWARP = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform sampler2D u_history;
uniform float u_time;
uniform float u_speed;
uniform float u_direction;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 current = texture(u_texture, v_texCoord);
    vec4 history = texture(u_history, v_texCoord);
    float scanPos = fract(u_time * u_speed * 0.5);
    float coord = u_direction < 0.5 ? v_texCoord.x : v_texCoord.y;
    float edge = smoothstep(scanPos - 0.005, scanPos + 0.005, coord);
    vec3 result = mix(history.rgb, current.rgb, edge);
    float lineDist = abs(coord - scanPos);
    float line = smoothstep(0.01, 0.0, lineDist);
    result = mix(result, vec3(1.0), line * 0.9);
    fragColor = mix(current, vec4(result, 1.0), u_opacity);
}`;

// ── Flow Field (curl noise displacement) shader ──────────────
const FRAG_FLOWFIELD = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_scale;
uniform float u_strength;
uniform float u_speed;
uniform float u_opacity;
out vec4 fragColor;
vec3 mod289v3(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec2 mod289v2(vec2 x){return x-floor(x*(1.0/289.0))*289.0;}
vec3 permute(vec3 x){return mod289v3(((x*34.0)+1.0)*x);}
float snoise(vec2 v){
    const vec4 C=vec4(0.211324865405187,0.366025403784439,-0.577350269189626,0.024390243902439);
    vec2 i=floor(v+dot(v,C.yy));
    vec2 x0=v-i+dot(i,C.xx);
    vec2 i1=(x0.x>x0.y)?vec2(1.0,0.0):vec2(0.0,1.0);
    vec4 x12=x0.xyxy+C.xxzz;x12.xy-=i1;
    i=mod289v2(i);
    vec3 p=permute(permute(i.y+vec3(0.0,i1.y,1.0))+i.x+vec3(0.0,i1.x,1.0));
    vec3 m=max(0.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.0);
    m=m*m;m=m*m;
    vec3 x=2.0*fract(p*C.www)-1.0;
    vec3 h=abs(x)-0.5;
    vec3 ox=floor(x+0.5);
    vec3 a0=x-ox;
    m*=1.79284291400159-0.85373472095314*(a0*a0+h*h);
    vec3 g;g.x=a0.x*x0.x+h.x*x0.y;g.yz=a0.yz*x12.xz+h.yz*x12.yw;
    return 130.0*dot(m,g);
}
vec2 curlNoise(vec2 p){
    float eps=0.01;
    float dx=snoise(p+vec2(0.0,eps))-snoise(p-vec2(0.0,eps));
    float dy=snoise(p+vec2(eps,0.0))-snoise(p-vec2(eps,0.0));
    return vec2(dx,-dy)/(2.0*eps);
}
void main(){
    vec2 uv=v_texCoord;
    float t=u_time*u_speed*0.3;
    vec2 nc=uv*u_scale+vec2(t*0.1,t*0.07);
    vec2 d=curlNoise(nc);
    d+=curlNoise(nc*2.0+5.0)*0.5;
    d+=curlNoise(nc*4.0+10.0)*0.25;
    vec2 displaced=clamp(uv+d*u_strength*0.003,0.0,1.0);
    vec4 orig=texture(u_texture,v_texCoord);
    vec4 flowed=texture(u_texture,displaced);
    fragColor=mix(orig,flowed,u_opacity);
}`;

// ── Freeze / Stutter shader ─────────────────────────────────
const FRAG_FREEZE = `#version 300 es
precision highp float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform sampler2D u_history;
uniform float u_hold;
uniform float u_opacity;
out vec4 fragColor;
void main() {
    vec4 current = texture(u_texture, v_texCoord);
    vec4 frozen = texture(u_history, v_texCoord);
    vec3 result = mix(current.rgb, frozen.rgb, u_hold);
    fragColor = mix(current, vec4(result, 1.0), u_opacity);
}`;

// Blend mode constants
const BLEND_NORMAL = 0;
const BLEND_MULTIPLY = 1;
const BLEND_SCREEN = 2;
const BLEND_OVERLAY = 3;
const BLEND_SOFT_LIGHT = 4;
const BLEND_HARD_LIGHT = 5;
const BLEND_DIFFERENCE = 6;
const BLEND_EXCLUSION = 7;


// ═══════════════════════════════════════════════════════════════
// ShaderFX Pipeline Class
// ═══════════════════════════════════════════════════════════════

const MOTION_CARRY = ['fade','held','value','phase','eased','box','rows','travel','spin','angle','levels','shown'];

class ShaderFXPipeline {
    constructor() {
        this.gl = null;
        this.glCanvas = null;
        this.quadVAO = null;
        this._videoRect = new Float32Array([0, 0, 1, 1]);
        this.quadVBO = null;
        this.sourceTexture = null;
        this.framebuffers = [null, null];
        this.fbTextures = [null, null];
        this.programs = new Map();
        this.effectChain = [];
        this.activeEffects = new Set();
        this.effectOpacity = new Map();   // per-effect opacity (0–1)
        this.effectBlendMode = new Map(); // per-effect blend mode (0=normal)
        this.width = 0;
        this.height = 0;
        this.enabled = false;
        this.ready = false;
        this._pingPongIdx = 0;
        this._blendProgram = null;       // blend pass program entry
        this._historyFBO = null;         // datamosh persistent history
        this._historyTexture = null;
        this._historyValid = false;
        this._persistFBOs = new Map();   // named persistent FBOs for feedback/timewarp/freeze
    }

    init(width, height) {
        this.width = width;
        this.height = height;
        this.glCanvas = document.createElement('canvas');
        this.glCanvas.width = width;
        this.glCanvas.height = height;
        this.glCanvas.style.display = 'none';

        const gl = this.glCanvas.getContext('webgl2', {
            alpha: false, depth: false, stencil: false,
            antialias: false, premultipliedAlpha: false,
            preserveDrawingBuffer: true
        });
        if (!gl) {
            console.warn('[ShaderFX] WebGL2 not available');
            return false;
        }
        this.gl = gl;
        console.log('[ShaderFX] WebGL2 context created:', gl.getParameter(gl.VERSION));

        // Handle WebGL context loss/restore
        this.glCanvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            this.ready = false;
            this.clearDelay();
            this.dropPerson();
            this._persistFBOs.clear();
            this._historyFBO = this._historyTexture = this._blendProgram = null;
            this.programs.clear();
            for (const name of Object.keys(SHADER_EFFECT_REGISTRY)) delete SHADER_EFFECT_REGISTRY[name];
            console.warn('[ShaderFX] Context lost');
        });
        this.glCanvas.addEventListener('webglcontextrestored', () => {
            console.log('[ShaderFX] Context restored — reinitializing');
            this.ready = false;
            this._initQuad();
            this.sourceTexture = this._createTexture();
            this._initFramebuffers();
            this._initHistoryFBO();
            _asciiAtlas = null; // its texture died with the old context: draw the characters again
            this.registerEffect('passthrough', VERT_PASSTHROUGH, FRAG_PASSTHROUGH);
            this.ready = true;
            // Re-register effects on restore
            try { registerCoreShaderEffects(); shaderFX.setEffectChain(SHADER_CHAIN_ORDER); } catch(e) {}
        });

        this._initQuad();
        this.sourceTexture = this._createTexture();
        this._initFramebuffers();
        this._initHistoryFBO();
        this.registerEffect('passthrough', VERT_PASSTHROUGH, FRAG_PASSTHROUGH);
        this.ready = true;
        this.enabled = true;
        console.log('[ShaderFX] Pipeline ready (' + width + 'x' + height + ')');
        return true;
    }

    _initQuad() {
        const gl = this.gl;
        const vertices = new Float32Array([
            -1,-1, 0,0,  1,-1, 1,0,  -1,1, 0,1,  1,1, 1,1,
        ]);
        this.quadVAO = gl.createVertexArray();
        gl.bindVertexArray(this.quadVAO);
        this.quadVBO = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVBO);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
        gl.bindVertexArray(null);
    }

    _createTexture() {
        const gl = this.gl;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return tex;
    }

    _initFramebuffers() {
        const gl = this.gl;
        for (let i = 0; i < 2; i++) {
            const tex = this._createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height,
                          0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            const fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0,
                                    gl.TEXTURE_2D, tex, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                console.error('[ShaderFX] FBO ' + i + ' incomplete');
            this.framebuffers[i] = fbo;
            this.fbTextures[i] = tex;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _initHistoryFBO() {
        const gl = this.gl;
        if (this._historyFBO) { gl.deleteTexture(this._historyTexture); gl.deleteFramebuffer(this._historyFBO); }
        const tex = this._createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            console.error('[ShaderFX] History FBO incomplete');
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this._historyFBO = fbo;
        this._historyTexture = tex;
        this._historyValid = false;
    }

    _compileShader(type, source) {
        const gl = this.gl;
        const shader = gl.createShader(type);
        // flash-safe mode: random patterns that re-roll with time (glitch, noise, ntsc...) get a cap on
        // how often they may re-roll. u_reseedMax 0 means no cap, so passes that never set it are unchanged.
        if (type === gl.FRAGMENT_SHADER && /floor\(u_time \* /.test(source)) {
            source = source.replace(/floor\(u_time \* ([^)]+)\)/g, 'floor(u_time * (u_reseedMax > 0.0 ? min($1, u_reseedMax) : $1))');
            source = source.replace(/(precision [a-z]+ float;)/, '$1\nuniform float u_reseedMax;');
        }
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error('[ShaderFX] Compile error:\n' + gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    _linkProgram(vertSrc, fragSrc) {
        const gl = this.gl;
        const vert = this._compileShader(gl.VERTEX_SHADER, vertSrc);
        const frag = this._compileShader(gl.FRAGMENT_SHADER, fragSrc);
        if (!vert || !frag) return null;
        const program = gl.createProgram();
        gl.attachShader(program, vert);
        gl.attachShader(program, frag);
        gl.bindAttribLocation(program, 0, 'a_position');
        gl.bindAttribLocation(program, 1, 'a_texCoord');
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('[ShaderFX] Link error:\n' + gl.getProgramInfoLog(program));
            gl.deleteProgram(program);
            return null;
        }
        gl.detachShader(program, vert); gl.detachShader(program, frag);
        gl.deleteShader(vert); gl.deleteShader(frag);
        return program;
    }

    registerEffect(name, vertSrc, fragSrc) {
        const program = this._linkProgram(vertSrc, fragSrc);
        if (!program) { console.error('[ShaderFX] Failed:', name); return false; }
        const gl = this.gl;
        const uniforms = {};
        const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
            const info = gl.getActiveUniform(program, i);
            uniforms[info.name] = {
                location: gl.getUniformLocation(program, info.name),
                type: info.type, size: info.size
            };
        }
        this.programs.set(name, { program, uniforms });
        if (!this.effectOpacity.has(name)) this.effectOpacity.set(name, 1.0);
        console.log('[ShaderFX] Registered:', name, '(' + n + ' uniforms)');
        return true;
    }

    setUniform(effectName, uniformName, value) {
        const entry = this.programs.get(effectName);
        if (!entry) return;
        const u = entry.uniforms[uniformName];
        if (!u) return;
        const gl = this.gl;
        gl.useProgram(entry.program);
        switch (u.type) {
            case gl.FLOAT:      gl.uniform1f(u.location, value); break;
            case gl.FLOAT_VEC2: gl.uniform2fv(u.location, value); break;
            case gl.FLOAT_VEC3: gl.uniform3fv(u.location, value); break;
            case gl.FLOAT_VEC4: gl.uniform4fv(u.location, value); break;
            case gl.INT: case gl.SAMPLER_2D: gl.uniform1i(u.location, value); break;
            case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.location, false, value); break;
            case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.location, false, value); break;
            default: gl.uniform1f(u.location, value);
        }
    }

    // An extra picture an effect reads besides the video (ASCII's characters). Bound from texture unit 1 up.
    setTexture(effectName, uniformName, texture) {
        const entry = this.programs.get(effectName);
        if (entry) (entry.textures || (entry.textures = {}))[uniformName] = texture;
    }

    setEffectChain(effectNames) {
        this.effectChain = effectNames.filter(n => this.programs.has(n));
    }

    setEffectOpacity(name, opacity) {
        this.effectOpacity.set(name, Math.max(0, Math.min(1, opacity)));
    }

    setEffectBlendMode(name, mode) {
        this.effectBlendMode.set(name, mode);
    }

    _renderPass(entry, inputTexture, targetFBO, opacity, w = this.width, h = this.height) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFBO);
        gl.viewport(0, 0, w, h);
        gl.useProgram(entry.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, inputTexture);
        if (entry.uniforms['u_texture'])
            gl.uniform1i(entry.uniforms['u_texture'].location, 0);
        if (entry.uniforms['u_resolution'])
            gl.uniform2f(entry.uniforms['u_resolution'].location, this.width, this.height);
        if (entry.uniforms['u_videoRect'])
            gl.uniform4fv(entry.uniforms['u_videoRect'].location, this._videoRect);
        if (entry.uniforms['u_time'])
            gl.uniform1f(entry.uniforms['u_time'].location, performance.now() / 1000.0);
        if (entry.uniforms['u_opacity'])
            gl.uniform1f(entry.uniforms['u_opacity'].location, opacity);
        if (entry.uniforms['u_reseedMax'])
            gl.uniform1f(entry.uniforms['u_reseedMax'].location, window.HODFlashSafe ? HODFlashSafe.reseedMax() : 0);
        if (entry.textures) {
            let unit = 1;
            for (const name in entry.textures) {
                if (!entry.uniforms[name] || !entry.textures[name]) continue;
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_2D, entry.textures[name]);
                gl.uniform1i(entry.uniforms[name].location, unit++);
            }
            gl.activeTexture(gl.TEXTURE0);
        }
        gl.bindVertexArray(this.quadVAO);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
    }

    // Keep the rendered pixels on the GPU. The current write buffer is
    // always distinct from the input, even for the last pass in a stack.
    // Reuse the real result as history instead of sampling the prior layer.
    _commitHistory(targetFBO, historyFBO) {
        const gl = this.gl;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.framebuffers[this._pingPongIdx]);
        for (const destination of targetFBO ? [historyFBO] : [historyFBO, null]) {
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, destination);
            gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height,
                gl.COLOR_BUFFER_BIT, gl.NEAREST);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFBO);
        gl.activeTexture(gl.TEXTURE0);
    }

    _renderDatamosh(inputTexture, targetFBO, opacity) {
        const gl = this.gl;
        const entry = this.programs.get('datamosh');
        if (!entry) return;

        // First frame: seed history with current input
        if (!this._historyValid) {
            const pt = this.programs.get('passthrough');
            if (pt) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, this._historyFBO);
                gl.viewport(0, 0, this.width, this.height);
                gl.useProgram(pt.program);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, inputTexture);
                if (pt.uniforms['u_texture']) gl.uniform1i(pt.uniforms['u_texture'].location, 0);
                gl.bindVertexArray(this.quadVAO);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.bindVertexArray(null);
            }
            this._historyValid = true;
        }

        // Render datamosh: current (TEXTURE0) + history (TEXTURE1)
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFBO || this.framebuffers[this._pingPongIdx]);
        gl.viewport(0, 0, this.width, this.height);
        gl.useProgram(entry.program);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, inputTexture);
        if (entry.uniforms['u_texture']) gl.uniform1i(entry.uniforms['u_texture'].location, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this._historyTexture);
        if (entry.uniforms['u_history']) gl.uniform1i(entry.uniforms['u_history'].location, 1);

        if (entry.uniforms['u_resolution']) gl.uniform2f(entry.uniforms['u_resolution'].location, this.width, this.height);
        if (entry.uniforms['u_time']) gl.uniform1f(entry.uniforms['u_time'].location, performance.now() / 1000.0);
        if (entry.uniforms['u_opacity']) gl.uniform1f(entry.uniforms['u_opacity'].location, opacity);

        gl.bindVertexArray(this.quadVAO);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);

        this._commitHistory(targetFBO, this._historyFBO);
    }

    // ── Generic persistent FBO for feedback/timewarp/freeze ──
    _getPersistFBO(name) {
        if (this._persistFBOs.has(name)) return this._persistFBOs.get(name);
        const gl = this.gl;
        const tex = this._createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const entry = { fbo, texture: tex, valid: false };
        this._persistFBOs.set(name, entry);
        return entry;
    }

    _renderPersistentFX(effectName, inputTexture, targetFBO, opacity) {
        const gl = this.gl;
        const entry = this.programs.get(effectName);
        if (!entry) return;
        const persist = this._getPersistFBO(effectName);

        // Seed on first frame
        if (!persist.valid) {
            const pt = this.programs.get('passthrough');
            if (pt) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, persist.fbo);
                gl.viewport(0, 0, this.width, this.height);
                gl.useProgram(pt.program);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, inputTexture);
                if (pt.uniforms['u_texture']) gl.uniform1i(pt.uniforms['u_texture'].location, 0);
                gl.bindVertexArray(this.quadVAO);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.bindVertexArray(null);
            }
            persist.valid = true;
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFBO || this.framebuffers[this._pingPongIdx]);
        gl.viewport(0, 0, this.width, this.height);
        gl.useProgram(entry.program);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, inputTexture);
        if (entry.uniforms['u_texture']) gl.uniform1i(entry.uniforms['u_texture'].location, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, persist.texture);
        if (entry.uniforms['u_history']) gl.uniform1i(entry.uniforms['u_history'].location, 1);

        if (entry.uniforms['u_resolution']) gl.uniform2f(entry.uniforms['u_resolution'].location, this.width, this.height);
        if (entry.uniforms['u_time']) gl.uniform1f(entry.uniforms['u_time'].location, performance.now() / 1000.0);
        if (entry.uniforms['u_opacity']) gl.uniform1f(entry.uniforms['u_opacity'].location, opacity);

        // The caller already synced the uniforms. A second sync advances
        // Freeze twice in one draw and can skip its capture frame entirely.
        gl.bindVertexArray(this.quadVAO);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        this._commitHistory(targetFBO, persist.fbo);
    }

    // The video's place in the canvas as texture coords [x, y-from-bottom, w, h] (the source is uploaded
    // flipped, so y counts up from the bottom). Whole canvas when there is no video yet.
    _computeVideoRect() {
        const full = new Float32Array([0, 0, 1, 1]);
        if (typeof videoX === 'undefined' || typeof width === 'undefined' || !(videoW > 0) || !(videoH > 0) || !(width > 0) || !(height > 0)) return full;
        return new Float32Array([videoX / width, 1 - (videoY + videoH) / height, videoW / width, videoH / height]);
    }

    clearMotion() {
        // Saved pictures go. How far each effect is faded in, and where it had moved to, carries over,
        // so a looping clip never drops its effects and fades them back in every time round.
        if (this.motion?.size) this.carried = new Map([...this.motion].map(([id,layer]) =>
            [id,Object.fromEntries(MOTION_CARRY.filter(k => layer[k] !== undefined).map(k => [k,layer[k]]))]));
        for (const layer of this.motion?.values() || []) layer.dispose();
        this.motion = new Map();
    }

    // A new source starts by finding its own person.
    dropPerson() {
        this.personLayer?.dispose();
        this.personLayer = null;
    }

    clearDelay() {
        this.clearMotion();
        for (const ring of this.delays || []) ring.dispose();
        this.delays = [];
        this.clock?.reset();
        this.stamp = null;
        this.clean = false;
    }

    beginFrame(video, camera, crop, cleanInput) {
        this.delayWarning = '';
        this.clock ||= new SourceClock();
        this.delays ||= [];
        // A bypass or disconnected node cannot bring back an earlier shot.
        while (this.delays.length > (this.passes || 0)) this.delays.pop().dispose();
        this.passes = 0;
        this.clean = false;
        const prev = this.stamp;
        const cropChanged = crop !== this.clock.crop;
        if (video !== this.clock.video || video.currentSrc !== this.clock.url ||
            video.srcObject !== this.clock.stream) { this.clearDelay(); this.dropPerson(); }
        this.stamp = this.clock.read(video, camera, crop);
        // Reuse storage during smooth zoom. No layer from the old crop is addressable.
        if (cropChanged || this.stamp == null || this.stamp < prev) {
            this.clearMotion();
            for (const ring of this.delays) ring.times.length = 0;
        }
        if (!cleanInput || this.stamp == null || !this.ready || !this.enabled) return;
        // With no upstream nodes the source can be saved before any effects.
        const ring = this.delayRing(0, 'source');
        this.clean = true;
        if (!ring.texture) return;
        if (ring.due(this.stamp)) {
            const gl = this.gl;
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p5Canvas);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            ring.capture(this.stamp, this.sourceTexture, this.width, this.height);
        }
    }

    prepareMotion(ids) {
        if (!this.ready || !this.enabled || this.stamp == null) return;
        this.motion ||= new Map();
        let usesPerson = false;
        for (const id of new Set([...ids,...this.motion.keys()])) {
            const layer = this.motion.get(id) || Object.assign(new MotionLayer(this,id),this.carried?.get(id));
            if (id === 'outline' && layer.last == null) layer.fade = this.inkFade || 0;
            const dt = layer.last == null ? 0 : Math.min(.1,Math.max(0,this.stamp-layer.last));
            layer.last = this.stamp;
            // Ease only the effect mix. Quick reversals stay near the live picture.
            // A paper change can cover the whole image. Wait for a steady
            // request before raising ink, so repeat taps cannot pulse it.
            const on = ids.includes(id);
            const study = typeof BODY_EFFECTS !== 'undefined' && BODY_EFFECTS[id];
            const hold = id === 'outline' || study;
            if (hold) layer.held = on ? (layer.held || 0) + dt : 0;
            const rise = hold && layer.held < .36 ? 0 : .8;
            layer.fade = Math.min(1,Math.max(0,(layer.fade || 0) + dt*(on ? rise : -1.2)));
            if (this.clock.video?.paused) layer.fade = ids.includes(id) ? 1 : 0;
            if (id === 'outline') this.inkFade = layer.fade;
            layer.amount = layer.fade*layer.fade*(3-2*layer.fade);
            if (!ids.includes(id) && (!layer.amount || activeEffects.has(id) || HODPatch.isActive())) {
                if (id === 'outline') this.inkFade = 0;
                layer.dispose();
                this.motion.delete(id);
                continue;
            }
            this.motion.set(id,layer);
            try {
                if (!this.programs.has(id) || (id !== 'outline' && !this.programs.has('_motionMix')))
                    throw Error('Shader unavailable');
                if (id === 'feedback' || study?.person?.()) {
                    usesPerson = true;
                    const person = this.personLayer ||= new MotionLayer(this,'person');
                    person.samplePerson();
                    layer.mask = study && person.smooth || person.mask;
                    layer.present = person.present;
                    layer.maskStamp = person.maskStamp;
                }
                if (id === 'datamosh') layer.analyse();
            } catch (_) { this.motionFailure(id); }
        }
        this.carried = null;
        if (!usesPerson) this.dropPerson();
    }

    motionFailure(id) {
        this.motion.get(id)?.dispose();
        this.motion.delete(id);
        this.delayWarning = FX_UI_CONFIG[id].label + ' bypassed. GPU resources unavailable.';
    }

    delayRing(index, key) {
        let ring = this.delays[index];
        if (!ring || ring.key !== key) {
            ring?.dispose();
            ring = this.delays[index] = new FrameHistory(this.gl, this.width, this.height);
            ring.key = key;
        }
        return ring;
    }

    delayPass(input, key) {
        const entry = this.programs.get('_delay');
        if (this.stamp == null) return this.programs.get('passthrough');
        const index = this.passes++;
        if (!entry || index >= 2) {
            this.delayWarning = index >= 2 ? 'Only two Delay layers fit. Extra Delay bypassed.' : 'Delay bypassed. Shader unavailable.';
            return this.programs.get('passthrough');
        }
        const clean = this.clean && index === 0;
        const ring = this.delayRing(index, clean ? 'source' : key);
        if (!ring.texture) {
            this.delayWarning = 'Delay bypassed. Insufficient GPU memory.';
            return this.programs.get('passthrough');
        }
        if (ring.reduced) this.delayWarning = 'Delay is using lower resolution to fit GPU memory.';
        if (!clean) ring.capture(this.stamp, input, this.width, this.height);
        ring.bind(entry, this.stamp);
        // Rate-limit geometry from any controller in source seconds.
        const dt = Math.min(.1, Math.max(0, this.stamp - ring.lastTime));
        const target = timewarpDepth / 100;
        // Time Delta bends the picture hardest, so music may move it only gently or small areas flicker.
        const rate = timewarpMap === 'delta' ? .6 : 2;
        ring.depth = ring.lastTime == null || this.stamp < ring.lastTime ? target :
            Math.max(ring.depth - dt*rate, Math.min(ring.depth + dt*rate, target));
        ring.lastTime = this.stamp;
        this.setUniform('_delay','u_depth',ring.depth);
        this.setUniform('_delay','u_history',timewarpHistory);
        this.setUniform('_delay','u_split',timewarpSplit / 100);
        this.setUniform('_delay','u_direction',timewarpDir === 'vertical' ? 1 : 0);
        this.setUniform('_delay','u_map',['straight','wave','radial','delta'].indexOf(timewarpMap));
        // A fifth of the prototype's speed: faster ripples made over two big brightness changes a second.
        this.setUniform('_delay','u_clock',this.stamp * .2);
        return entry;
    }

    process(sourceCanvas, upstream = 'stack') {
        if (!this.ready || !this.enabled) return;
        const gl = this.gl;
        const chain = this.effectChain.filter(n => this.activeEffects.has(n));
        if (chain.length === 0) return;

        if (sourceCanvas.width !== this.width || sourceCanvas.height !== this.height)
            this.resize(sourceCanvas.width, sourceCanvas.height);

        this._videoRect = this._computeVideoRect();

        gl.activeTexture(gl.TEXTURE0);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

        this._pingPongIdx = 0;
        let inputTexture = this.sourceTexture;

        for (let i = 0; i < chain.length; i++) {
            const effectName = chain[i];
            const delay = effectName === 'timewarp' && timewarpMode === 'delay';
            const layer = this.motion?.get(effectName);
            const live = effectName === 'datamosh' && datamoshStyle === 'live';
            let entry = delay ? this.delayPass(inputTexture, upstream + ':' + chain.slice(0,i).join(','))
                : this.programs.get(effectName);
            let amount = 1;
            const subject = effectName === 'feedback' && feedbackStyle === 'subject';
            if (typeof BODY_EFFECTS !== 'undefined' && BODY_EFFECTS[effectName]) {
                if (!layer) continue;
                try {
                    entry = renderBodyStudy(layer,inputTexture,upstream + ':' + chain.slice(0,i).join(','));
                    amount = layer.amount;
                } catch (_) { this.motionFailure(effectName); continue; }
            }
            if (effectName === 'outline') {
                amount = layer?.amount ?? (this.inkFade || 0);
                layer?.advance(outlineWeight/100,.35);
                this.setUniform('outline','u_radius',1+4*(layer?.value ?? outlineWeight/100));
                this.setUniform('outline','u_ink',_hexToGL(outlineInk));
                this.setUniform('outline','u_paper',_hexToGL(outlinePaper));
            }
            if (live || subject) {
                entry = this.programs.get('passthrough');
                amount = 0;
                if (layer) try {
                    const route = upstream + ':' + chain.slice(0,i).join(',');
                    if (layer.route !== route) {
                        layer.route = route;
                        layer.time = null;
                        layer.recovery = null;
                        layer.painted = false;
                        if (live && layer.history) this._renderPass(this.programs.get('passthrough'),inputTexture,layer.history[0].fbo,1);
                    }
                    entry = subject ? layer.trail(inputTexture) : layer.carry(inputTexture);
                    amount = layer.amount;
                } catch (_) { this.motionFailure(effectName); }
            }
            if (!entry) continue;
            const isLast = (i === chain.length - 1);
            const bypass = delay && (timewarpHistory === 0 || entry === this.programs.get('passthrough'));
            const blendMode = bypass ? 0 : this.effectBlendMode.get(effectName) || 0;
            const opacity = amount * (this.effectOpacity.get(effectName) ?? 1.0);

            // Datamosh needs custom render path (2 texture inputs)
            if (effectName === 'datamosh' && !live) {
                const targetFBO = isLast ? null : this.framebuffers[this._pingPongIdx];
                this._renderDatamosh(inputTexture, targetFBO, opacity);
                if (!isLast) {
                    inputTexture = this.fbTextures[this._pingPongIdx];
                    this._pingPongIdx = 1 - this._pingPongIdx;
                }
                continue;
            }

            // Persistent FBO effects (feedback, timewarp, freeze)
            if ((effectName === 'feedback' && !subject) || (effectName === 'timewarp' && !delay) || effectName === 'freeze') {
                const targetFBO = isLast ? null : this.framebuffers[this._pingPongIdx];
                this._renderPersistentFX(effectName, inputTexture, targetFBO, opacity);
                if (!isLast) {
                    inputTexture = this.fbTextures[this._pingPongIdx];
                    this._pingPongIdx = 1 - this._pingPongIdx;
                }
                continue;
            }

            if (blendMode === 0) {
                // Normal blend: effect handles opacity internally
                const targetFBO = isLast ? null : this.framebuffers[this._pingPongIdx];
                this._renderPass(entry, inputTexture, targetFBO, opacity);
                if (!isLast) {
                    inputTexture = this.fbTextures[this._pingPongIdx];
                    this._pingPongIdx = 1 - this._pingPongIdx;
                }
            } else {
                // Non-normal blend: render effect at full strength, then blend pass
                const preEffectTexture = inputTexture;

                // Render effect to pingpong buffer (full opacity)
                this._renderPass(entry, inputTexture, this.framebuffers[this._pingPongIdx], 1.0);
                const effectTexture = this.fbTextures[this._pingPongIdx];
                const blendIdx = 1 - this._pingPongIdx;

                // Blend pass: combine pre-effect + effect output
                const blendEntry = this._blendProgram;
                if (!blendEntry) {
                    // Blend shader failed to compile — fall back to normal blend path
                    if (!isLast) {
                        inputTexture = this.fbTextures[this._pingPongIdx];
                        this._pingPongIdx = 1 - this._pingPongIdx;
                    }
                    continue;
                }
                // A middle blend reads the unmodified layer as well as its
                // effect. Never draw back into either of those two textures.
                const scratch = !isLast && preEffectTexture === this.fbTextures[blendIdx]
                    ? this._getPersistFBO('blendScratch') : null;
                const blendTarget = isLast ? null : (scratch?.fbo || this.framebuffers[blendIdx]);
                gl.bindFramebuffer(gl.FRAMEBUFFER, blendTarget);
                gl.viewport(0, 0, this.width, this.height);
                gl.useProgram(blendEntry.program);

                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, effectTexture);
                gl.uniform1i(blendEntry.uniforms['u_texture'].location, 0);

                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D, preEffectTexture);
                gl.uniform1i(blendEntry.uniforms['u_original'].location, 1);

                gl.uniform1f(blendEntry.uniforms['u_blendMode'].location, blendMode);
                gl.uniform1f(blendEntry.uniforms['u_opacity'].location, opacity);

                gl.bindVertexArray(this.quadVAO);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.bindVertexArray(null);

                if (!isLast) {
                    inputTexture = scratch?.texture || this.fbTextures[blendIdx];
                    // pingPongIdx stays same (we used both buffers, result in blendIdx)
                    this._pingPongIdx = 1 - blendIdx;
                }
            }
        }

        if (typeof drawingContext !== 'undefined' && drawingContext)
            drawingContext.drawImage(this.glCanvas, 0, 0);
    }

    resize(w, h) {
        if (w === this.width && h === this.height) return;
        this.clearDelay();
        this.width = w; this.height = h;
        this.glCanvas.width = w; this.glCanvas.height = h;
        const gl = this.gl;
        for (let i = 0; i < 2; i++) {
            gl.bindTexture(gl.TEXTURE_2D, this.fbTextures[i]);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            // Re-attach textures to framebuffers after reallocation
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[i]);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fbTextures[i], 0);
            let status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
            if (status !== gl.FRAMEBUFFER_COMPLETE) {
                console.warn('[ShaderFX] Framebuffer ' + i + ' incomplete after resize:', status);
            }
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        // Resize history FBO
        if (this._historyTexture) {
            gl.bindTexture(gl.TEXTURE_2D, this._historyTexture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this._historyFBO);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._historyTexture, 0);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this._historyValid = false;
        }
        // Resize persistent FBOs
        for (const [name, entry] of this._persistFBOs) {
            gl.bindTexture(gl.TEXTURE_2D, entry.texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, entry.texture, 0);
            gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            entry.valid = false;
        }
        console.log('[ShaderFX] Resized to', w, 'x', h);
    }

    enableEffect(name) { this.activeEffects.add(name); }
    disableEffect(name) { this.activeEffects.delete(name); }
    toggleEffect(name) {
        if (this.activeEffects.has(name)) this.activeEffects.delete(name);
        else this.activeEffects.add(name);
    }
    isEffectActive(name) { return this.activeEffects.has(name); }

    destroy() {
        if (!this.gl) return;
        const gl = this.gl;
        this.clearDelay();
        this.dropPerson();
        if (_asciiAtlas && _asciiAtlas.gl === gl) { gl.deleteTexture(_asciiAtlas.texture); _asciiAtlas = null; }
        this.programs.forEach(({ program }) => gl.deleteProgram(program));
        this.programs.clear();
        gl.deleteTexture(this.sourceTexture);
        for (let i = 0; i < 2; i++) {
            gl.deleteTexture(this.fbTextures[i]);
            gl.deleteFramebuffer(this.framebuffers[i]);
        }
        if (this._historyFBO) { gl.deleteTexture(this._historyTexture); gl.deleteFramebuffer(this._historyFBO); }
        for (const [, entry] of this._persistFBOs) { gl.deleteTexture(entry.texture); gl.deleteFramebuffer(entry.fbo); }
        this._persistFBOs.clear();
        gl.deleteBuffer(this.quadVBO);
        gl.deleteVertexArray(this.quadVAO);
        this.glCanvas.remove();
        this.gl = null; this.ready = false; this.enabled = false;
        console.log('[ShaderFX] Pipeline destroyed');
    }
}


// ═══════════════════════════════════════════════════════════════
// Shader Effect Registry
// ═══════════════════════════════════════════════════════════════

const SHADER_CHAIN_ORDER = [
    // Color tier
    'sepia', 'tint', 'palette', 'bricon', 'exposure', 'colortemp', 'levels', 'duotone', 'threshold',
    'gradmap', 'thermal', 'rgbgain', 'colorbal',
    // Distortion tier
    'chroma', 'rgbshift', 'blursharp', 'emboss',
    'jitter', 'mblur', 'wave', 'swirl', 'ripple', 'curve',
    'reedglass', 'polar2rect', 'rect2polar', 'radblur', 'zoomblur', 'circblur', 'elgrid',
    // Pattern tier
    'bloom', 'pixel', 'dither', 'pxsortgpu',
    // Overlay tier
    'glitch', 'noise', 'grain', 'crt', 'ntsc',
    // Phase 3 — new effects
    'kaleid', 'flowfield',
    // Persistent-FBO effects (post-overlay, need history from fully-processed frame)
    'datamosh', 'feedback', 'timewarp', 'freeze', 'outline', 'cityblocks', 'bluecarbon', 'thermalwave', 'gestures', 'depthecho',
    // Hybrid → shader
    'y2kblue', 'xerox', 'grunge',
    'halftone', 'ascii', 'dots', 'led', 'printstamp',
    // Draw → shader
    'scanlines', 'vignette',
];

const SHADER_EFFECT_REGISTRY = {};
const _pd = () => (typeof pixelDensity === 'function' ? pixelDensity() : 1);

function _hexToGL(hex) {
    hex = hex || '#000000';
    return [parseInt(hex.slice(1,3),16)/255, parseInt(hex.slice(3,5),16)/255, parseInt(hex.slice(5,7),16)/255];
}

// ASCII characters for the GPU: one slot per character (32 x 48 px), the sorted tone ramp then the four
// outline characters. Rebuilt only when the character set (or the font finishing loading) changes.
let _asciiAtlas = null;
function _asciiGlyphAtlas() {
    const gl = shaderFX.gl;
    if (!gl || typeof asciiRamp !== 'function') return null;
    const ramp = asciiRamp(ASCII_CHARSETS[asciiCharSet] || ASCII_CHARSETS.classic);
    const fontReady = !!(document.fonts && document.fonts.check('16px "Commit Mono"'));
    const key = ramp + '|' + fontReady;
    if (_asciiAtlas && _asciiAtlas.key === key && _asciiAtlas.gl === gl) return _asciiAtlas;
    const chars = Array.from(ramp + ASCII_EDGE_CHARS), W = 32, H = 48;
    const c = document.createElement('canvas'); c.width = W * chars.length; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, H);
    g.fillStyle = '#fff'; g.font = 'bold ' + ASCII_GLYPH_PX + 'px ' + ASCII_FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
    chars.forEach((ch, i) => g.fillText(ch, i * W + W / 2, H / 2 + 2));
    const texture = (_asciiAtlas && _asciiAtlas.gl === gl && _asciiAtlas.texture) || gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    _asciiAtlas = { key, gl, texture, ramp: Array.from(ramp).length, slots: chars.length };
    return _asciiAtlas;
}

function registerCoreShaderEffects() {
    const tints = { green:[0,1,0], amber:[1,0.749,0], cyan:[0,1,1], blue:[0,0.392,1] };
    const effects = [
        // Phase 1 — original 10
        { name:'bloom', frag:FRAG_BLOOM, sync:()=>{
            shaderFX.setUniform('bloom','u_intensity',bloomIntensity/100);
            shaderFX.setUniform('bloom','u_threshold',bloomThreshold/100);
            shaderFX.setUniform('bloom','u_radius',bloomRadius/100);
            shaderFX.setUniform('bloom','u_spread',bloomSpread/100);
            shaderFX.setUniform('bloom','u_exposure',bloomExposure/100);
            shaderFX.setUniform('bloom','u_blend',bloomBlendMode==='screen'?1:bloomBlendMode==='softlight'?2:0);
            shaderFX.setUniform('bloom','u_anamorphic',bloomAnamorphic?1:0);
        }},
        { name:'blursharp', frag:FRAG_BLUR_SHARP, sync:()=>{
            shaderFX.setUniform('blursharp','u_amount',blursharpAmount);
        }},
        { name:'crt', frag:FRAG_CRT, sync:()=>{
            shaderFX.setUniform('crt','u_chroma',crtChroma);
            shaderFX.setUniform('crt','u_static',crtStatic/100);
            shaderFX.setUniform('crt','u_scanWeight',crtScanWeight);
            shaderFX.setUniform('crt','u_curvature',crtCurvature/100);
            shaderFX.setUniform('crt','u_density',typeof pixelDensity === 'function' ? pixelDensity() : 1);
        }},
        { name:'vignette', frag:FRAG_VIGNETTE, sync:()=>{
            shaderFX.setUniform('vignette','u_intensity',vigIntensity/100);
            shaderFX.setUniform('vignette','u_radius',vigRadius/100);
            shaderFX.setUniform('vignette','u_color',_hexToGL(vigColor));
        }},
        { name:'duotone', frag:FRAG_DUOTONE, sync:()=>{
            shaderFX.setUniform('duotone','u_shadow',_hexToGL(duoShadow));
            shaderFX.setUniform('duotone','u_highlight',_hexToGL(duoHighlight));
            shaderFX.setUniform('duotone','u_intensity',duoIntensity/100);
        }},
        { name:'chroma', frag:FRAG_CHROMATIC, sync:()=>{
            shaderFX.setUniform('chroma','u_offset',chromaOffset);
            shaderFX.setUniform('chroma','u_radial',chromaMode==='radial'?1:0);
        }},
        { name:'noise', frag:FRAG_NOISE, sync:()=>{
            shaderFX.setUniform('noise','u_intensity',noiseIntensity/100);
            shaderFX.setUniform('noise','u_scale',noiseScale);
            shaderFX.setUniform('noise','u_mono',noiseColorMode==='mono'?1:0);
        }},
        { name:'scanlines', frag:FRAG_SCANLINES, sync:()=>{
            shaderFX.setUniform('scanlines','u_intensity',scanIntensity/100);
            shaderFX.setUniform('scanlines','u_count',scanCount);
            shaderFX.setUniform('scanlines','u_vertical',scanVertical?1:0);
        }},
        { name:'levels', frag:FRAG_LEVELS, sync:()=>{
            shaderFX.setUniform('levels','u_inBlack',levelsInBlack/255);
            shaderFX.setUniform('levels','u_inWhite',levelsInWhite/255);
            shaderFX.setUniform('levels','u_gamma',levelsGamma);
            shaderFX.setUniform('levels','u_outBlack',levelsOutBlack/255);
            shaderFX.setUniform('levels','u_outWhite',levelsOutWhite/255);
        }},
        { name:'halftone', frag:FRAG_HALFTONE, sync:()=>{
            shaderFX.setUniform('halftone','u_spacing',halfSpacing);
            shaderFX.setUniform('halftone','u_angle',halfAngle*Math.PI/180);
            shaderFX.setUniform('halftone','u_contrast',halfContrast/50);
            let ink=_hexToGL(halfInverted?halfPaperColor:halfInkColor);
            let paper=_hexToGL(halfInverted?halfInkColor:halfPaperColor);
            shaderFX.setUniform('halftone','u_ink',ink);
            shaderFX.setUniform('halftone','u_paper',paper);
            shaderFX.setUniform('halftone','u_colorMode',halfColorMode==='color'?1:0);
        }},
        // Phase 2 — 10 new effects
        { name:'sepia', frag:FRAG_SEPIA, sync:()=>{
            shaderFX.setUniform('sepia','u_intensity',sepiaIntensity/100);
            shaderFX.setUniform('sepia','u_warmth',sepiaWarmth);
        }},
        { name:'tint', frag:FRAG_TINT, sync:()=>{
            shaderFX.setUniform('tint','u_intensity',tintIntensity/100);
            let tc = tintPreset==='custom' ? _hexToGL(tintCustomColor) : (tints[tintPreset]||tints.green);
            shaderFX.setUniform('tint','u_tintColor',tc);
        }},
        { name:'bricon', frag:FRAG_BRICON, sync:()=>{
            shaderFX.setUniform('bricon','u_brightness',briValue/100);
            shaderFX.setUniform('bricon','u_contrast',conValue/100);
            shaderFX.setUniform('bricon','u_saturation',satValue/100);
        }},
        { name:'threshold', frag:FRAG_THRESHOLD, sync:()=>{
            shaderFX.setUniform('threshold','u_level',thresholdLevel/255);
            shaderFX.setUniform('threshold','u_invert',thresholdInvert?1:0);
        }},
        { name:'exposure', frag:FRAG_EXPOSURE, sync:()=>{
            shaderFX.setUniform('exposure','u_ev',exposureEV/10);
        }},
        { name:'colortemp', frag:FRAG_COLORTEMP, sync:()=>{
            shaderFX.setUniform('colortemp','u_temp',colortempValue/100);
        }},
        { name:'grain', frag:FRAG_GRAIN, sync:()=>{
            shaderFX.setUniform('grain','u_intensity',grainIntensity/100);
            let sz = Math.max(1, Math.round((grainSize-5)/(40-5)*7+1));
            shaderFX.setUniform('grain','u_size',sz);
            shaderFX.setUniform('grain','u_mono',grainColorMode==='mono'?1:0);
            // Animate grain only when audio sync is active (fxAudioSync is a plain object map, not a Map)
            const hasAudio = typeof fxAudioSync !== 'undefined' && fxAudioSync && fxAudioSync['grain'] && fxAudioSync['grain'].enabled;
            shaderFX.setUniform('grain','u_animate', hasAudio ? 1 : 0);
        }},
        { name:'glitch', frag:FRAG_GLITCH, sync:()=>{
            shaderFX.setUniform('glitch','u_intensity',glitchIntensity/100);
            shaderFX.setUniform('glitch','u_freq',glitchFreq/100);
            shaderFX.setUniform('glitch','u_speed',Math.max(1,glitchSpeed/10));
            shaderFX.setUniform('glitch','u_channelShift',glitchChannelShift*0.3);
            shaderFX.setUniform('glitch','u_blockSize',Math.max(4,glitchBlockSize*0.5));
            let modeIdx = {shift:0,tear:1,corrupt:2,vhs:3,slice:4,drift:5,static:6}[glitchMode]||0;
            shaderFX.setUniform('glitch','u_mode',modeIdx);
        }},
        { name:'emboss', frag:FRAG_EMBOSS, sync:()=>{
            shaderFX.setUniform('emboss','u_angle',embossAngle*Math.PI/180);
            shaderFX.setUniform('emboss','u_strength',embossStrength/100);
            shaderFX.setUniform('emboss','u_colorMode',embossColor?1:0);
        }},
        { name:'ascii', frag:FRAG_ASCII, sync:()=>{
            const atlas = _asciiGlyphAtlas();
            if (!atlas) return;
            shaderFX.setTexture('ascii', 'u_glyphs', atlas.texture);
            shaderFX.setUniform('ascii','u_rampCount',atlas.ramp);
            shaderFX.setUniform('ascii','u_atlasCount',atlas.slots);
            shaderFX.setUniform('ascii','u_cell',Math.max(2, asciiCellSize * (typeof pixelDensity === 'function' ? pixelDensity() : 1)));
            shaderFX.setUniform('ascii','u_contrast',asciiContrast / 100);
            shaderFX.setUniform('ascii','u_invert',asciiInvert ? 1 : 0);
            shaderFX.setUniform('ascii','u_edgeLimit',asciiEdges > 0 ? asciiEdgeLimit(asciiEdges) : 1000);
            shaderFX.setUniform('ascii','u_colorMode',{ mono:0, color:1, green:2, amber:3, cyan:4 }[asciiColorMode] ?? 0);
        }},
        ...[
            ['mblur', 0, () => [mblurIntensity / 100 * 15 * _pd(), mblurAngle * Math.PI / 180, 0, 0]],
            ['radblur', 1, () => [radblurIntensity / 100 * 20 * _pd(), 0, 0, 0]],
            ['zoomblur', 2, () => [zoomblurIntensity / 100, 0, 0, 0]],
            ['circblur', 3, () => [circblurIntensity / 100, 0, 0, 0]],
            ['polar2rect', 4, () => [polar2rectRotation * Math.PI / 180, 0, 0, 0]],
            ['rect2polar', 5, () => [rect2polarRotation * Math.PI / 180, 0, 0, 0]],
            ['reedglass', 6, () => [Math.max(2, reedWidth) * _pd(), reedDistortion * _pd(), reedChromatic ? 1 : 0, 0]],
            ['elgrid', 7, () => [Math.max(4, elgridSize), elgridWarp * 0.3 * _pd(), elgridSpeed, elgridAnimated ? 1 : 0]],
        ].map(([name, mode, vals]) => ({ name, frag: FRAG_REMAP, sync: () => {
            const [va, vb, vc, vd] = vals();
            shaderFX.setUniform(name, 'u_mode', mode);
            shaderFX.setUniform(name, 'u_a', va); shaderFX.setUniform(name, 'u_b', vb);
            shaderFX.setUniform(name, 'u_c', vc); shaderFX.setUniform(name, 'u_d', vd);
        }})),
        ...[
            ['xerox', 0, () => [xeroxContrast / 100, xeroxNoise / 100, xeroxDarkness / 100]],
            ['grunge', 1, () => [Math.max(2, grungePosterize), grungeGrain / 100, 0]],
            ['y2kblue', 2, () => [y2kBlueShift / 100, y2kGlow / 100, y2kGrain / 100]],
        ].map(([name, mode, vals]) => ({ name, frag: FRAG_TONE, sync: () => {
            const [va, vb, vc] = vals();
            shaderFX.setUniform(name, 'u_mode', mode);
            shaderFX.setUniform(name, 'u_a', va); shaderFX.setUniform(name, 'u_b', vb); shaderFX.setUniform(name, 'u_c', vc);
            const tint = typeof hexToRGBArray === 'function' ? hexToRGBArray(grungeTint) : [204, 102, 119];
            shaderFX.setUniform(name, 'u_tint', tint);
        }})),
        { name:'jitter', frag:FRAG_JITTER, sync:()=>{
            shaderFX.setUniform('jitter','u_off',Math.round(jitterIntensity / 100 * 15) * _pd());
            shaderFX.setUniform('jitter','u_block',Math.max(1, jitterBlockSize) * _pd());
            shaderFX.setUniform('jitter','u_mode',jitterMode === 'perlin' ? 2 : jitterMode === 'shake' ? 1 : 0);
        }},
        { name:'palette', frag:FRAG_PALETTE, sync:()=>{
            const pal = PALETTES[palettePreset] || PALETTES.noir;
            const flat = new Float32Array(18 * 3); pal.slice(0, 18).forEach((c, i) => flat.set(c, i * 3));
            shaderFX.setUniform('palette','u_pal[0]',flat);
            shaderFX.setUniform('palette','u_palCount',Math.min(18, pal.length));
            shaderFX.setUniform('palette','u_intensity',paletteIntensity / 100);
        }},
        { name:'led', frag:FRAG_LED, sync:()=>{
            const cell = Math.max(3, ledCellSize);
            shaderFX.setUniform('led','u_cell',cell);
            shaderFX.setUniform('led','u_gap',Math.max(1, ledGap));
            shaderFX.setUniform('led','u_blur',cell * (ledGlow / 100) * 0.5);
            shaderFX.setUniform('led','u_bright',ledBrightness / 100);
            shaderFX.setUniform('led','u_circle',ledShape === 'circle' ? 1 : 0);
            shaderFX.setUniform('led','u_d',_pd());
        }},
        { name:'printstamp', frag:FRAG_PRINTSTAMP, sync:()=>{
            shaderFX.setUniform('printstamp','u_size',Math.max(1, printstampDotSize));
            shaderFX.setUniform('printstamp','u_contrast',printstampContrast / 50);
            shaderFX.setUniform('printstamp','u_grain',printstampGrain / 100);
            shaderFX.setUniform('printstamp','u_d',_pd());
        }},
        { name:'dots', frag:FRAG_DOTS, sync:()=>{
            const d = typeof pixelDensity === 'function' ? pixelDensity() : 1;
            shaderFX.setUniform('dots','u_scale',Math.max(2, dotsScale) * d);
            shaderFX.setUniform('dots','u_angle',dotsAngle * Math.PI / 180);
            shaderFX.setUniform('dots','u_veil',dotsOpacity / 100);
        }},
        { name:'pixel', frag:FRAG_PIXELATE, sync:()=>{
            shaderFX.setUniform('pixel','u_size',Math.max(2,pixelSize));
        }},
        // Phase 2.5 — 10 new effects
        { name:'gradmap', frag:FRAG_GRADMAP, sync:()=>{
            shaderFX.setUniform('gradmap','u_color1',_hexToGL(gradColor1));
            shaderFX.setUniform('gradmap','u_color2',_hexToGL(gradColor2));
            shaderFX.setUniform('gradmap','u_color3',_hexToGL(gradColor3));
            shaderFX.setUniform('gradmap','u_midpoint',gradMidpoint/100);
            shaderFX.setUniform('gradmap','u_intensity',gradIntensity/100);
        }},
        { name:'thermal', frag:FRAG_THERMAL, sync:()=>{
            shaderFX.setUniform('thermal','u_intensity',thermalIntensity/100);
            let palIdx = {default:0,iron:1,rainbow:2,arctic:3,night:4}[thermalPalette]||0;
            shaderFX.setUniform('thermal','u_palette',palIdx);
        }},
        { name:'rgbshift', frag:FRAG_RGBSHIFT, sync:()=>{
            shaderFX.setUniform('rgbshift','u_rOffset',[rgbShiftRX,rgbShiftRY]);
            shaderFX.setUniform('rgbshift','u_bOffset',[rgbShiftBX,rgbShiftBY]);
            shaderFX.setUniform('rgbshift','u_intensity',rgbShiftIntensity/100);
        }},
        { name:'wave', frag:FRAG_WAVE, sync:()=>{
            shaderFX.setUniform('wave','u_amplitude',waveAmp);
            shaderFX.setUniform('wave','u_frequency',waveFreq);
            shaderFX.setUniform('wave','u_speed',waveSpeed);
            let modeIdx = {horizontal:0,vertical:1,circular:2}[waveMode]||0;
            shaderFX.setUniform('wave','u_mode',modeIdx);
        }},
        { name:'dither', frag:FRAG_DITHER, sync:()=>{
            const pal = ditherPaletteColors();
            const flat = new Float32Array(18 * 3);
            pal.forEach((c, i) => flat.set(c, i * 3));
            shaderFX.setUniform('dither','u_pal[0]',flat);
            shaderFX.setUniform('dither','u_palCount',pal.length);
            shaderFX.setUniform('dither','u_matrix',ditherAlgorithm === 'bayer2' ? 2 : ditherAlgorithm === 'bayer8' ? 8 : 4);
            shaderFX.setUniform('dither','u_strength',ditherStrength/100);
            shaderFX.setUniform('dither','u_pixelation',Math.max(1, Math.round(ditherPixelation)));   // canvas pixels, as the CPU version
        }},
        { name:'swirl', frag:FRAG_SWIRL, sync:()=>{
            shaderFX.setUniform('swirl','u_angle',swirlAngle*Math.PI/180);
            shaderFX.setUniform('swirl','u_radius',swirlRadius/100);
        }},
        { name:'ripple', frag:FRAG_RIPPLE, sync:()=>{
            shaderFX.setUniform('ripple','u_amplitude',rippleAmp);
            shaderFX.setUniform('ripple','u_frequency',rippleFreq);
            shaderFX.setUniform('ripple','u_speed',rippleSpeed);
            shaderFX.setUniform('ripple','u_damping',rippleDamping/100);
        }},
        { name:'ntsc', frag:FRAG_NTSC, sync:()=>{
            shaderFX.setUniform('ntsc','u_chromaBleed',ntscChromaBleed/100);
            shaderFX.setUniform('ntsc','u_instability',ntscInstability/100);
            shaderFX.setUniform('ntsc','u_noise',ntscNoise/100);
            shaderFX.setUniform('ntsc','u_rolling',ntscRolling?1:0);
        }},
        { name:'colorbal', frag:FRAG_COLORBAL, sync:()=>{
            shaderFX.setUniform('colorbal','u_shadow',[colorbalShadowR*0.5/255,colorbalShadowG*0.5/255,colorbalShadowB*0.5/255]);
            shaderFX.setUniform('colorbal','u_mid',[colorbalMidR*0.5/255,colorbalMidG*0.5/255,colorbalMidB*0.5/255]);
            shaderFX.setUniform('colorbal','u_hi',[colorbalHiR*0.5/255,colorbalHiG*0.5/255,colorbalHiB*0.5/255]);
        }},
        { name:'rgbgain', frag:FRAG_RGBGAIN, sync:()=>{
            shaderFX.setUniform('rgbgain','u_rGain',rgbGainR/100);
            shaderFX.setUniform('rgbgain','u_gGain',rgbGainG/100);
            shaderFX.setUniform('rgbgain','u_bGain',rgbGainB/100);
            shaderFX.setUniform('rgbgain','u_gamma',rgbGainGamma);
        }},
        { name:'curve', frag:FRAG_CURVE, sync:()=>{
            // Each mode's formula already bends the right way (same as the CPU version), so the strength goes in
            // unsigned. A minus sign here used to undo pinch and squeeze (pinch came out as barrel).
            let modeIdx = {barrel:0,pinch:1,fisheye:2,squeeze:3,mustache:4}[curveDirection]||0;
            shaderFX.setUniform('curve','u_intensity',curveIntensity/100);
            shaderFX.setUniform('curve','u_mode',modeIdx);
            shaderFX.setUniform('curve','u_fringe',curveFringe/100);
        }},
        // Datamosh — persistent history feedback
        { name:'datamosh', frag:FRAG_DATAMOSH, sync:()=>{
            shaderFX.setUniform('datamosh','u_decay',datamoshDecay/100);
            shaderFX.setUniform('datamosh','u_threshold',datamoshThreshold/100);
            shaderFX.setUniform('datamosh','u_intensity',datamoshIntensity/100);
            let m={melt:0,shatter:1}[datamoshMode]||0;
            shaderFX.setUniform('datamosh','u_mode',m);
        }},
        // GPU Pixel Sort — single-pass pseudo-sort
        { name:'pxsortgpu', frag:FRAG_PXSORT_GPU, sync:()=>{
            shaderFX.setUniform('pxsortgpu','u_lo',pxsortgpuLo/255);
            shaderFX.setUniform('pxsortgpu','u_hi',pxsortgpuHi/255);
            shaderFX.setUniform('pxsortgpu','u_direction',pxsortgpuDir==='vertical'?1:0);
        }},
        // Phase 3 — 5 new effects
        { name:'kaleid', frag:FRAG_KALEID, sync:()=>{
            shaderFX.setUniform('kaleid','u_segments',kaleidSegments);
            shaderFX.setUniform('kaleid','u_rotation',kaleidRotation*Math.PI/180);
        }},
        ...Object.entries(BODY_EFFECTS).map(([name,study]) => ({name,frag:study.frag,sync:()=>{}})),
        { name:'outline', frag:FRAG_OUTLINE, sync:()=>{} },
        { name:'feedback', frag:FRAG_FEEDBACK, sync:()=>{
            shaderFX.setUniform('feedback','u_decay',feedbackDecay/100);
            shaderFX.setUniform('feedback','u_zoom',feedbackZoom*0.01);
            shaderFX.setUniform('feedback','u_rotation',feedbackRotation*Math.PI/180*0.15);
            shaderFX.setUniform('feedback','u_hueShift',(window.HODFlashSafe ? HODFlashSafe.hueStep(feedbackHueShift) : feedbackHueShift)/360);
        }},
        { name:'timewarp', frag:FRAG_TIMEWARP, sync:()=>{
            shaderFX.setUniform('timewarp','u_speed',timewarpSpeed/100);
            shaderFX.setUniform('timewarp','u_direction',timewarpDir==='vertical'?1:0);
        }},
        { name:'flowfield', frag:FRAG_FLOWFIELD, sync:()=>{
            shaderFX.setUniform('flowfield','u_scale',flowfieldScale);
            shaderFX.setUniform('flowfield','u_strength',flowfieldStrength);
            shaderFX.setUniform('flowfield','u_speed',flowfieldSpeed);
        }},
        { name:'freeze', frag:FRAG_FREEZE, sync:()=>{
            _freezeCounter++;
            let hold = (_freezeCounter % Math.max(1,freezeRate)) !== 0 ? 1.0 : 0.0;
            shaderFX.setUniform('freeze','u_hold',hold);
        }},
    ];

    let count = 0;
    for (const fx of effects) {
        if (shaderFX.registerEffect(fx.name, VERT_PASSTHROUGH, fx.frag)) {
            SHADER_EFFECT_REGISTRY[fx.name] = { sync: fx.sync };
            count++;
        }
    }

    registerBodyPasses(shaderFX);
    registerStudyPasses(shaderFX);
    registerStreamPasses(shaderFX);
    registerParticlePass(shaderFX);
    for (const [id,frag] of Object.entries(MOTION_PROGRAMS)) shaderFX.registerEffect(id,VERT_PASSTHROUGH,frag);
    shaderFX.registerEffect('_delay', VERT_PASSTHROUGH, FRAG_DELAY);
    // Register blend pass shader
    if (shaderFX.registerEffect('_blend', VERT_PASSTHROUGH, FRAG_BLEND)) {
        shaderFX._blendProgram = shaderFX.programs.get('_blend');
    }

    console.log('[ShaderFX] Registered ' + count + '/' + effects.length + ' core effects + blend pass');
    return count;
}

// Some GPU versions don't have every setting yet (dither's FLOYD style; halftone's shape; hex pixels; CRT phosphor; glitch seed; noise style). When one of those is moved away
// from its starting value, that effect runs on the CPU version, which has them all, so presets look as designed.
const GPU_MISSING = {
    dither:   () => ditherAlgorithm === 'floyd',   // error diffusion is one pixel after another: the CPU does it
    halftone: () => halfSpread !== 0 || halfShape !== 'circle',
    pixel:    () => pixelMode !== 'square',
    crt:      () => crtPhosphor !== 'none',
    glitch:   () => glitchSeed !== 0,
    noise:    () => noiseAlgo !== 'random',
    particlesphere: () => sphereShape !== 'morph',   // Subject and Sphere keep their own drawing
};
function gpuSkips(name) {
    const test = GPU_MISSING[name];
    if (!test) return false;
    try { return !!test(); } catch (_) { return false; }
}

function syncShaderFromCPU() {
    shaderFX.activeEffects.clear();
    if (typeof activeEffects === 'undefined' || !masterFxEnabled) return;
    for (const name of activeEffects) {
        if (typeof hiddenEffects !== 'undefined' && hiddenEffects.has(name)) continue;
        if (SHADER_EFFECT_REGISTRY[name] && !gpuSkips(name)) {
            shaderFX.enableEffect(name);
            SHADER_EFFECT_REGISTRY[name].sync();
        }
    }
}

function hasShaderVersion(name) {
    return shaderFX.ready && shaderFX.enabled && !!SHADER_EFFECT_REGISTRY[name] && !gpuSkips(name);
}


// ═══════════════════════════════════════════════════════════════
// Global instance & integration hooks
// ═══════════════════════════════════════════════════════════════

const shaderFX = new ShaderFXPipeline();
window.shaderFX = shaderFX;

function delayNotice(message) {
    const status = document.getElementById('delay-status');
    if (status && status.textContent !== message) {
        status.textContent = message;
        status.hidden = !message;
    }
}

// A history effect must start with the new shot.
function resetShaderHistory() {
    delayNotice('');
    // Automata and Pixel Flow keep equivalent history on the CPU.
    _caBuffer = null;
    _flowBuffer = null;
    shaderFX.clearDelay();
    shaderFX._historyValid = false;
    for (const entry of shaderFX._persistFBOs.values()) entry.valid = false;
    _freezeCounter = 0;
}

function initShaderFX() {
    if (typeof p5Canvas === 'undefined' || !p5Canvas) {
        console.warn('[ShaderFX] p5Canvas not available — deferring init');
        return false;
    }
    const ok = shaderFX.init(p5Canvas.width, p5Canvas.height);
    if (ok) {
        registerCoreShaderEffects();
        shaderFX.setEffectChain(SHADER_CHAIN_ORDER);
        console.log('[ShaderFX] Phase 2.5 ready — 31 GPU effects + blend modes');
    }
    return ok;
}

function processShaderFX() {
    if (globalThis.HODLooks?.active) return;
    if (typeof HODPatch !== 'undefined' && HODPatch.isActive()) return;
    // Retry a deferred setup, but do not allocate a new canvas every frame
    // on a browser without WebGL 2. Context restoration has its own handler.
    if (!shaderFX.ready && !shaderFX.glCanvas && typeof p5Canvas !== 'undefined' && p5Canvas) {
        initShaderFX();
    }
    if (!shaderFX.ready || !shaderFX.enabled) return;
    syncShaderFromCPU();
    if (masterFxEnabled) for (const id of shaderFX.motion?.keys() || []) {
        if (!activeEffects.has(id) && !timelineSegments.some(s => s.effect === id)) shaderFX.enableEffect(id);
    }
    if (shaderFX.activeEffects.size === 0) return;
    // Clip GPU shader output to video bounds
    if (typeof drawingContext !== 'undefined' && typeof videoX !== 'undefined' && videoW > 0) {
        drawingContext.save();
        drawingContext.beginPath();
        drawingContext.rect(videoX, videoY, videoW, videoH);
        drawingContext.clip();
        shaderFX.process(p5Canvas);
        drawingContext.restore();
    } else {
        shaderFX.process(p5Canvas);
    }
}
