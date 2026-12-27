/**
 * Claymation WebGL2 Image Processing Engine + Procedural Demo Source
 * Renders authentic stop-motion clay animation visuals in real time on GPU:
 * - Multi-pass Smooth Radial Kuwahara clay sculpting (edge-preserving rounded forms)
 * - 3D Sobel relief normals with warm tabletop studio lighting & waxy specular sheen
 * - Animated per-frame fingerprint & plasticine grain bump map ("clay boil")
 * - Soft smoothstep plasticine color palette & warm shadows
 * - Stop-motion micro camera jitter & studio lamp flicker
 * - Miniature diorama tilt-shift depth of field & vignette
 */

export const CLAY_PRESETS = [
  {
    id: 1,
    name: 'Lv.1 ほんのりクレイ',
    shortName: 'Lv.1 軽め',
    subtitle: '元の映像を活かしつつミニチュア質感をプラス',
    params: {
      fps: 15,
      sculpt: 26,
      texture: 22,
      relief: 28,
      color: 26,
      jitter: 14,
      miniature: 20,
    },
  },
  {
    id: 2,
    name: 'Lv.2 ソフトクレイ',
    shortName: 'Lv.2 やわらか',
    subtitle: '滑らかな粘土感と軽やかなコマ撮りリズム',
    params: {
      fps: 12,
      sculpt: 48,
      texture: 40,
      relief: 46,
      color: 46,
      jitter: 30,
      miniature: 34,
    },
  },
  {
    id: 3,
    name: 'Lv.3 スタンダード',
    shortName: 'Lv.3 標準',
    subtitle: '王道のクレイアニメ調・立体感と指紋のバランス',
    recommended: true,
    params: {
      fps: 10,
      sculpt: 70,
      texture: 60,
      relief: 66,
      color: 66,
      jitter: 48,
      miniature: 48,
    },
  },
  {
    id: 4,
    name: 'Lv.4 ディープクレイ',
    shortName: 'Lv.4 強め',
    subtitle: '濃厚な粘土造形・指紋ボイルと手作業コマ撮り感',
    params: {
      fps: 8,
      sculpt: 86,
      texture: 80,
      relief: 84,
      color: 82,
      jitter: 68,
      miniature: 64,
    },
  },
  {
    id: 5,
    name: 'Lv.5 極みストップモーション',
    shortName: 'Lv.5 極み',
    subtitle: '手づくり感MAXの本格コマ撮りジオラマ表現',
    params: {
      fps: 6,
      sculpt: 100,
      texture: 96,
      relief: 96,
      color: 95,
      jitter: 86,
      miniature: 78,
    },
  },
];

const VERT_SHADER = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Pass 0: Sub-pixel GPU Video Stabilization Warp (aspect-corrected rotation, auto-zoom & shift)
const STAB_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform float u_tx;
uniform float u_ty;
uniform float u_rot;
uniform float u_zoom;
uniform float u_aspect;

void main() {
  vec2 p = (v_uv - 0.5) / max(u_zoom, 0.5);
  vec2 pIso = vec2(p.x * u_aspect, p.y);
  float c = cos(u_rot);
  float s = sin(u_rot);
  vec2 rIso = vec2(pIso.x * c + pIso.y * s, -pIso.x * s + pIso.y * c);
  vec2 sampleUV = vec2(rIso.x / max(u_aspect, 0.001), rIso.y) + vec2(u_tx, -u_ty) + 0.5;
  outColor = texture(u_tex, clamp(sampleUV, vec2(0.0005), vec2(0.9995)));
}
`;

// Pass 1: Smooth Generalized Radial Kuwahara Filter for rounded sculpted clay volume
const KUWAHARA_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform float u_step;
uniform float u_strength;

void main() {
  if (u_strength <= 0.001) {
    outColor = texture(u_tex, v_uv);
    return;
  }

  vec3 mean[4];
  vec3 sqMean[4];
  for (int k = 0; k < 4; k++) {
    mean[k] = vec3(0.0);
    sqMean[k] = vec3(0.0);
  }

  // 4 overlapping sectors (3x3 samples each = 36 taps total)
  vec2 offsets[4];
  offsets[0] = vec2(-1.0, -1.0);
  offsets[1] = vec2( 1.0, -1.0);
  offsets[2] = vec2(-1.0,  1.0);
  offsets[3] = vec2( 1.0,  1.0);

  for (int q = 0; q < 4; q++) {
    vec2 dir = offsets[q];
    vec3 sum = vec3(0.0);
    vec3 sqSum = vec3(0.0);
    for (int y = 0; y <= 2; y++) {
      for (int x = 0; x <= 2; x++) {
        vec2 off = vec2(float(x) * dir.x, float(y) * dir.y) * u_step * u_texelSize;
        vec3 c = texture(u_tex, clamp(v_uv + off, vec2(0.001), vec2(0.999))).rgb;
        sum += c;
        sqSum += c * c;
      }
    }
    mean[q] = sum / 9.0;
    sqMean[q] = sqSum / 9.0;
  }

  // Soft exponential weighting over sector variance prevents blocky seams
  vec3 accum = vec3(0.0);
  float wSum = 0.0;
  float sharpness = mix(12.0, 42.0, u_strength);
  for (int q = 0; q < 4; q++) {
    vec3 varV = max(sqMean[q] - mean[q] * mean[q], vec3(0.0));
    float variance = dot(varV, vec3(0.299, 0.587, 0.114));
    float w = exp(-variance * sharpness);
    accum += mean[q] * w;
    wSum += w;
  }

  vec3 claySmooth = accum / max(wSum, 1e-5);
  vec3 orig = texture(u_tex, v_uv).rgb;
  outColor = vec4(mix(orig, claySmooth, u_strength), 1.0);
}
`;

// Pass 2: Clay Material, 3D Relief, Fingerprint Boil, Plasticine Color, Miniature Blur & Jitter
const CLAY_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_orig;
uniform sampler2D u_sculpted;
uniform sampler2D u_stab;
uniform vec2 u_texelSize;
uniform vec2 u_resolution;
uniform float u_frameSeed;
uniform float u_sculpt;
uniform float u_texture;
uniform float u_relief;
uniform float u_color;
uniform float u_jitter;
uniform float u_miniature;
uniform float u_grayscale;
uniform float u_lineArt;
uniform float u_splitPos;
uniform int u_compareMode; // 0 = clay full, 1 = split before/after, 2 = original only

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.02 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

// Organic thumbprint ridges + matte clay grain that subtly shifts per stop-motion frame
float claySurfaceHeight(vec2 uv, float seed) {
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 shift = vec2(hash11(seed * 1.37 + 3.1) * 89.0, hash11(seed * 2.13 + 7.9) * 73.0);
  vec2 p = uv * vec2(aspect, 1.0) * 95.0 + shift;

  // Domain-warped thumbprint whorls
  float w1 = fbm(p * 0.085);
  float w2 = fbm(p * 0.14 + vec2(w1 * 3.8, -w1 * 2.9));
  float ridges = sin((p.x * 0.55 + p.y * 0.35 + w2 * 7.2) * 2.2) * 0.5 + 0.5;
  float patchMask = smoothstep(0.32, 0.72, fbm(p * 0.045 + vec2(11.3, 5.7)));

  // Soft clay dimples & fine matte grain
  float dimples = fbm(p * 0.32);
  float microGrain = valueNoise(p * 2.4);

  return ridges * patchMask * 0.52 + dimples * 0.33 + microGrain * 0.15;
}

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec3 softQuantize(vec3 c, float levels, float amount) {
  vec3 scaled = c * levels;
  vec3 base = floor(scaled);
  vec3 frac = fract(scaled);
  // Smooth rounded steps emulate molded opaque plasticine instead of harsh 8-bit banding
  vec3 smoothFrac = smoothstep(0.18, 0.82, frac);
  vec3 q = (base + smoothFrac) / levels;
  return mix(c, q, amount);
}

vec2 applyJitterUV(vec2 uv, float seed, float jitterAmt) {
  if (jitterAmt <= 0.001) return uv;
  float jx = (hash11(seed * 3.17 + 1.1) - 0.5) * 0.0085 * jitterAmt;
  float jy = (hash11(seed * 5.41 + 9.3) - 0.5) * 0.0085 * jitterAmt;
  float ang = (hash11(seed * 7.89 + 4.7) - 0.5) * 0.013 * jitterAmt;
  float zoom = 1.0 / (1.0 + 0.022 * jitterAmt);

  vec2 centered = (uv - 0.5) * zoom;
  float cs = cos(ang);
  float sn = sin(ang);
  vec2 rotated = vec2(centered.x * cs - centered.y * sn, centered.x * sn + centered.y * cs);
  return clamp(rotated + 0.5 + vec2(jx, jy), vec2(0.001), vec2(0.999));
}

void main() {
  vec3 origCol = texture(u_orig, v_uv).rgb;

  if (u_compareMode == 2) {
    outColor = vec4(origCol, 1.0);
    return;
  }

  if (u_compareMode == 1 && v_uv.x < u_splitPos) {
    outColor = vec4(origCol, 1.0);
    return;
  }

  vec2 uv = applyJitterUV(v_uv, u_frameSeed, u_jitter);

  // Sample sculpted clay base
  vec3 clay = texture(u_sculpted, uv).rgb;
  vec3 raw = texture(u_stab, uv).rgb;
  clay = mix(raw, clay, smoothstep(0.0, 0.22, u_sculpt));

  // Optional miniature tilt-shift depth-of-field blur before lighting
  if (u_miniature > 0.01) {
    float dofMask = smoothstep(0.16, 0.52, abs(uv.y - 0.5));
    float blurRadius = dofMask * u_miniature * 4.8;
    if (blurRadius > 0.2) {
      vec3 blurSum = clay;
      float wTotal = 1.0;
      for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.78539816;
        vec2 off = vec2(cos(a), sin(a)) * blurRadius * u_texelSize;
        blurSum += texture(u_sculpted, clamp(uv + off, vec2(0.001), vec2(0.999))).rgb;
        wTotal += 1.0;
      }
      clay = mix(clay, blurSum / wTotal, dofMask * u_miniature * 0.85);
    }
  }

  // Plasticine Color Palette: warm tabletop studio color + vibrant matte clay pigment
  float lum = luma(clay);
  float satBoost = 1.0 + 0.36 * u_color;
  vec3 graded = mix(vec3(lum), clay, satBoost);
  // Warm incandescent studio tint
  graded *= mix(vec3(1.0), vec3(1.045, 1.01, 0.945), u_color * 0.8);
  // Soft matte bounce lift in dark shadows (clay never looks pure digital black)
  graded = mix(graded, graded * 0.91 + vec3(0.048, 0.040, 0.036), u_color * 0.55);
  graded = clamp(graded, 0.0, 1.0);

  // Soft smoothstep tonal quantization
  float qLevels = mix(22.0, 6.5, u_color);
  graded = softQuantize(graded, qLevels, u_color * 0.68);

  // 3D Sobel surface normals from sculpted luminance for thick molded clay relief
  vec2 s = u_texelSize * mix(1.4, 2.8, u_relief);
  float tl = luma(texture(u_sculpted, clamp(uv + vec2(-s.x,  s.y), vec2(0.001), vec2(0.999))).rgb);
  float tc = luma(texture(u_sculpted, clamp(uv + vec2( 0.0,  s.y), vec2(0.001), vec2(0.999))).rgb);
  float tr = luma(texture(u_sculpted, clamp(uv + vec2( s.x,  s.y), vec2(0.001), vec2(0.999))).rgb);
  float ml = luma(texture(u_sculpted, clamp(uv + vec2(-s.x,  0.0), vec2(0.001), vec2(0.999))).rgb);
  float mr = luma(texture(u_sculpted, clamp(uv + vec2( s.x,  0.0), vec2(0.001), vec2(0.999))).rgb);
  float bl = luma(texture(u_sculpted, clamp(uv + vec2(-s.x, -s.y), vec2(0.001), vec2(0.999))).rgb);
  float bc = luma(texture(u_sculpted, clamp(uv + vec2( 0.0, -s.y), vec2(0.001), vec2(0.999))).rgb);
  float br = luma(texture(u_sculpted, clamp(uv + vec2( s.x, -s.y), vec2(0.001), vec2(0.999))).rgb);

  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);

  float reliefGain = mix(0.5, 4.2, u_relief);
  vec3 normal = normalize(vec3(-gx * reliefGain, -gy * reliefGain, 1.0));

  // Fingerprint & clay grain bump perturbation ("clay boil")
  float hCenter = 0.5;
  if (u_texture > 0.005) {
    vec2 eps = vec2(0.0022, 0.0022);
    hCenter = claySurfaceHeight(uv, u_frameSeed);
    float hx = claySurfaceHeight(uv + vec2(eps.x, 0.0), u_frameSeed);
    float hy = claySurfaceHeight(uv + vec2(0.0, eps.y), u_frameSeed);
    vec2 bumpGrad = vec2(hx - hCenter, hy - hCenter) * (7.8 * u_texture);
    normal = normalize(normal + vec3(-bumpGrad.x, -bumpGrad.y, 0.0));
  }

  // Tabletop studio lighting: warm key + soft cool fill + waxy plasticine specular
  vec3 L1 = normalize(vec3(-0.46, 0.56, 0.69));
  vec3 L2 = normalize(vec3( 0.52, -0.22, 0.66));
  vec3 V  = vec3(0.0, 0.0, 1.0);
  vec3 H1 = normalize(L1 + V);

  float diff1 = max(dot(normal, L1), 0.0);
  float diff2 = max(dot(normal, L2), 0.0);
  float shade = diff1 * 0.72 + diff2 * 0.28;
  float lightMod = mix(1.0, 0.66 + 0.54 * shade, u_relief * 0.85);

  // Broad waxy specular sheen characteristic of oil-based modeling clay
  float spec = pow(max(dot(normal, H1), 0.0), 13.0) * 0.23 * u_relief;

  // Subtle crevice ambient occlusion along deep molded edges
  float edgeMag = length(vec2(gx, gy));
  float creviceAO = 1.0 - clamp(edgeMag * 1.15, 0.0, 0.28) * u_relief;

  // Subtle tactile tonal variation from fingerprint/clay dimples
  float texShade = mix(1.0, 0.90 + 0.20 * hCenter, u_texture * 0.65);

  vec3 lit = graded * lightMod * creviceAO * texShade + vec3(1.0, 0.96, 0.89) * spec;

  // Subtle stop-motion lamp exposure flicker per frame
  float flicker = 1.0 + (hash11(u_frameSeed * 9.73 + 21.4) - 0.5) * 0.042 * u_jitter;
  lit *= flicker;

  // Miniature tabletop optical vignette
  if (u_miniature > 0.01) {
    vec2 d = (v_uv - 0.5) * vec2(1.2, 1.0);
    float vig = 1.0 - dot(d, d) * (0.48 * u_miniature);
    lit *= clamp(vig, 0.55, 1.0);
  }

  lit = clamp(lit, 0.0, 1.0);

  // Optional Line Art conversion (multi-channel Sobel on sculpted clay for clean ink contours)
  if (u_lineArt > 0.005) {
    vec2 sl = u_texelSize * mix(1.0, 1.85, u_lineArt);
    vec3 lTL = texture(u_sculpted, clamp(uv + vec2(-sl.x,  sl.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 lTC = texture(u_sculpted, clamp(uv + vec2( 0.0,  sl.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 lTR = texture(u_sculpted, clamp(uv + vec2( sl.x,  sl.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 lML = texture(u_sculpted, clamp(uv + vec2(-sl.x,  0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 lMR = texture(u_sculpted, clamp(uv + vec2( sl.x,  0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 lBL = texture(u_sculpted, clamp(uv + vec2(-sl.x, -sl.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 lBC = texture(u_sculpted, clamp(uv + vec2( 0.0, -sl.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 lBR = texture(u_sculpted, clamp(uv + vec2( sl.x, -sl.y), vec2(0.001), vec2(0.999))).rgb;

    vec3 lGx = (lTR + 2.0 * lMR + lBR) - (lTL + 2.0 * lML + lBL);
    vec3 lGy = (lTL + 2.0 * lTC + lTR) - (lBL + 2.0 * lBC + lBR);
    float edgeColor = length(vec2(length(lGx), length(lGy)));
    float edgeLuma = length(vec2(luma(lGx), luma(lGy)));
    float edge = max(edgeColor * 0.72, edgeLuma * 1.15);

    float lo = mix(0.24, 0.075, u_lineArt);
    float hi = mix(0.58, 0.23, u_lineArt);
    float lineMask = smoothstep(lo, hi, edge);

    float paperGrain = mix(0.95, 1.02, hCenter);
    vec3 paperCol = vec3(0.968, 0.955, 0.928) * paperGrain;
    float shadowTone = smoothstep(0.56, 0.08, luma(lit));
    vec3 sketchPaper = paperCol * (1.0 - shadowTone * 0.22 * mix(0.84, 1.0, hCenter) * (1.0 - 0.35 * u_lineArt));

    float paperMix = smoothstep(0.26, 0.88, u_lineArt);
    vec3 baseFill = mix(lit, sketchPaper, paperMix);
    vec3 inkCol = vec3(0.10, 0.095, 0.09);
    lit = mix(baseFill, inkCol, lineMask * mix(0.60, 0.98, u_lineArt));
  }

  // Optional Grayscale conversion (adjustable monochrome intensity with subtle sculptural contrast)
  if (u_grayscale > 0.005) {
    float gray = dot(lit, vec3(0.2126, 0.7152, 0.0722));
    float sCurve = smoothstep(0.0, 1.0, gray);
    float mono = mix(gray, sCurve, 0.22 * u_grayscale);
    lit = mix(lit, vec3(mono), u_grayscale);
  }

  lit = clamp(lit, 0.0, 1.0);

  // Subtle split divider line when in Before/After preview mode
  if (u_compareMode == 1) {
    float pxDist = abs(v_uv.x - u_splitPos) * u_resolution.x;
    if (pxDist < 1.5) {
      lit = vec3(1.0, 0.98, 0.94);
    }
  }

  outColor = vec4(lit, 1.0);
}
`;

export class ClaymationEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    this.width = 640;
    this.height = 360;
    this.useWebGL = Boolean(this.gl);

    if (this.useWebGL) {
      this._initGL();
    } else {
      this.ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    }
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile error: ${info}`);
    }
    return shader;
  }

  _createProgram(vertSrc, fragSrc) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`Program link error: ${info}`);
    }
    return prog;
  }

  _createTexture(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return tex;
  }

  _initGL() {
    const gl = this.gl;
    this.stabProg = this._createProgram(VERT_SHADER, STAB_FRAG);
    this.kuwaharaProg = this._createProgram(VERT_SHADER, KUWAHARA_FRAG);
    this.clayProg = this._createProgram(VERT_SHADER, CLAY_FRAG);

    // Fullscreen quad VAO
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const kPos = gl.getAttribLocation(this.kuwaharaProg, 'a_pos');
    gl.enableVertexAttribArray(kPos);
    gl.vertexAttribPointer(kPos, 2, gl.FLOAT, false, 0, 0);

    for (const prog of [this.stabProg, this.clayProg]) {
      const posLoc = gl.getAttribLocation(prog, 'a_pos');
      if (posLoc !== kPos && posLoc >= 0) {
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      }
    }
    gl.bindVertexArray(null);

    this.srcTex = this._createTexture(2, 2);
    this.fboTexStab = this._createTexture(this.width, this.height);
    this.fboTexA = this._createTexture(this.width, this.height);
    this.fboTexB = this._createTexture(this.width, this.height);

    this.fboStab = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboStab);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTexStab, 0);

    this.fboA = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboA);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTexA, 0);

    this.fboB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTexB, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Cache uniform locations
    this.uS = {
      tex: gl.getUniformLocation(this.stabProg, 'u_tex'),
      tx: gl.getUniformLocation(this.stabProg, 'u_tx'),
      ty: gl.getUniformLocation(this.stabProg, 'u_ty'),
      rot: gl.getUniformLocation(this.stabProg, 'u_rot'),
      zoom: gl.getUniformLocation(this.stabProg, 'u_zoom'),
      aspect: gl.getUniformLocation(this.stabProg, 'u_aspect'),
    };
    this.uK = {
      tex: gl.getUniformLocation(this.kuwaharaProg, 'u_tex'),
      texelSize: gl.getUniformLocation(this.kuwaharaProg, 'u_texelSize'),
      step: gl.getUniformLocation(this.kuwaharaProg, 'u_step'),
      strength: gl.getUniformLocation(this.kuwaharaProg, 'u_strength'),
    };
    this.uC = {
      orig: gl.getUniformLocation(this.clayProg, 'u_orig'),
      sculpted: gl.getUniformLocation(this.clayProg, 'u_sculpted'),
      stab: gl.getUniformLocation(this.clayProg, 'u_stab'),
      texelSize: gl.getUniformLocation(this.clayProg, 'u_texelSize'),
      resolution: gl.getUniformLocation(this.clayProg, 'u_resolution'),
      frameSeed: gl.getUniformLocation(this.clayProg, 'u_frameSeed'),
      sculpt: gl.getUniformLocation(this.clayProg, 'u_sculpt'),
      texture: gl.getUniformLocation(this.clayProg, 'u_texture'),
      relief: gl.getUniformLocation(this.clayProg, 'u_relief'),
      color: gl.getUniformLocation(this.clayProg, 'u_color'),
      jitter: gl.getUniformLocation(this.clayProg, 'u_jitter'),
      miniature: gl.getUniformLocation(this.clayProg, 'u_miniature'),
      grayscale: gl.getUniformLocation(this.clayProg, 'u_grayscale'),
      lineArt: gl.getUniformLocation(this.clayProg, 'u_lineArt'),
      splitPos: gl.getUniformLocation(this.clayProg, 'u_splitPos'),
      compareMode: gl.getUniformLocation(this.clayProg, 'u_compareMode'),
    };
  }

  resize(width, height) {
    // Enforce even dimensions for H.264 compatibility
    const w = Math.max(2, width & ~1);
    const h = Math.max(2, height & ~1);
    if (this.width === w && this.height === h && this.canvas.width === w && this.canvas.height === h) {
      return;
    }
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;

    if (this.useWebGL) {
      const gl = this.gl;
      for (const tex of [this.fboTexStab, this.fboTexA, this.fboTexB]) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  /**
   * Render one video/canvas frame through the claymation shader pipeline.
   * @param {HTMLVideoElement|HTMLCanvasElement|ImageBitmap} source
   * @param {object} params { sculpt, texture, relief, color, jitter, miniature, grayscaleEnabled, grayscaleLevel, lineArtEnabled, lineArtLevel }
   * @param {number} frameSeed Stop-motion frame index (drives clay boil & jitter)
   * @param {object} options { compareMode: 0|1|2, splitPos: 0..1, stabilizeTransform?: { tx, ty, rot, zoom } }
   */
  render(source, params, frameSeed = 0, options = {}) {
    const compareMode = options.compareMode ?? 0;
    const splitPos = options.splitPos ?? 0.5;
    const stab = options.stabilizeTransform || null;

    if (!this.useWebGL) {
      this._render2DFallback(source, params, frameSeed, compareMode, splitPos);
      return;
    }

    const gl = this.gl;
    const w = this.width;
    const h = this.height;
    const sculpt = (params.sculpt ?? 70) / 100;
    const textureAmt = (params.texture ?? 60) / 100;
    const relief = (params.relief ?? 66) / 100;
    const color = (params.color ?? 66) / 100;
    let jitter = (params.jitter ?? 48) / 100;
    // Automatically suppress synthetic camera wobble when strong stabilization + suppress jitter is active
    if (stab && params.stabilizeEnabled && params.stabilizeSuppressJitter !== false) {
      const stabFrac = (params.stabilizeLevel ?? 85) / 100;
      jitter *= Math.max(0, 1.0 - stabFrac * 0.95);
    }
    const miniature = (params.miniature ?? 48) / 100;
    const grayscale = params.grayscaleEnabled ? (params.grayscaleLevel ?? 100) / 100 : 0;
    const lineArt = params.lineArtEnabled ? (params.lineArtLevel ?? 75) / 100 : 0;

    // Upload current video frame to GPU
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    gl.viewport(0, 0, w, h);
    gl.bindVertexArray(this.vao);

    // Pass 0 (Optional): Sub-pixel GPU Stabilization Warp (srcTex -> fboStab)
    let inputTex = this.srcTex;
    if (stab && (Math.abs(stab.tx) > 1e-5 || Math.abs(stab.ty) > 1e-5 || Math.abs(stab.rot) > 1e-5 || Math.abs((stab.zoom || 1) - 1) > 1e-4)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboStab);
      gl.useProgram(this.stabProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(this.uS.tex, 0);
      gl.uniform1f(this.uS.tx, stab.tx || 0);
      gl.uniform1f(this.uS.ty, stab.ty || 0);
      gl.uniform1f(this.uS.rot, stab.rot || 0);
      gl.uniform1f(this.uS.zoom, stab.zoom || 1);
      gl.uniform1f(this.uS.aspect, w / Math.max(1, h));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      inputTex = this.fboTexStab;
    }

    // Scale kernel step relative to resolution so clay smoothness looks consistent at 480p-1080p
    const resScale = Math.max(0.75, Math.min(2.2, Math.min(w, h) / 480));

    // Pass 1A: Smooth Kuwahara Sculpting (inputTex -> fboA)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboA);
    gl.useProgram(this.kuwaharaProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inputTex);
    gl.uniform1i(this.uK.tex, 0);
    gl.uniform2f(this.uK.texelSize, 1 / w, 1 / h);
    gl.uniform1f(this.uK.step, (0.85 + sculpt * 1.45) * resScale);
    gl.uniform1f(this.uK.strength, Math.min(1, sculpt * 1.2));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    let sculptedTex = this.fboTexA;

    // Pass 1B: Second sculpting pass for deeper rounded clay forms at medium/high levels
    if (sculpt > 0.35) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboB);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboTexA);
      gl.uniform1f(this.uK.step, (1.1 + sculpt * 1.9) * resScale);
      gl.uniform1f(this.uK.strength, Math.min(1, (sculpt - 0.3) * 1.35));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      sculptedTex = this.fboTexB;
    }

    // Pass 2: Final Clay Shading, Relief, Fingerprint Boil, Plasticine Color, Line Art & Grayscale
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.clayProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.uC.orig, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sculptedTex);
    gl.uniform1i(this.uC.sculpted, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, inputTex);
    gl.uniform1i(this.uC.stab, 2);

    gl.uniform2f(this.uC.texelSize, 1 / w, 1 / h);
    gl.uniform2f(this.uC.resolution, w, h);
    gl.uniform1f(this.uC.frameSeed, frameSeed);
    gl.uniform1f(this.uC.sculpt, sculpt);
    gl.uniform1f(this.uC.texture, textureAmt);
    gl.uniform1f(this.uC.relief, relief);
    gl.uniform1f(this.uC.color, color);
    gl.uniform1f(this.uC.jitter, jitter);
    gl.uniform1f(this.uC.miniature, miniature);
    gl.uniform1f(this.uC.grayscale, grayscale);
    gl.uniform1f(this.uC.lineArt, lineArt);
    gl.uniform1f(this.uC.splitPos, splitPos);
    gl.uniform1i(this.uC.compareMode, compareMode);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  /**
   * Purge GPU textures and clear canvas completely so zero frames of the uploaded video remain in VRAM.
   */
  purgeGPUMemory() {
    if (this.useWebGL && this.gl) {
      const gl = this.gl;
      const blank = new Uint8Array([0, 0, 0, 255]);
      for (const tex of [this.srcTex, this.fboTexStab, this.fboTexA, this.fboTexB]) {
        if (!tex) continue;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
      }
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0.08, 0.07, 0.06, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.finish();
    } else if (this.ctx2d) {
      this.ctx2d.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  _render2DFallback(source, params, frameSeed, compareMode, splitPos) {
    const ctx = this.ctx2d;
    const w = this.width;
    const h = this.height;
    ctx.save();
    ctx.drawImage(source, 0, 0, w, h);
    if (compareMode !== 2) {
      const img = ctx.getImageData(0, 0, w, h);
      const src = new Uint8ClampedArray(img.data);
      const d = img.data;
      const levels = Math.max(5, Math.round(18 - (params.color / 100) * 11));
      const splitX = compareMode === 1 ? Math.floor(w * splitPos) : 0;
      const grayAmt = params.grayscaleEnabled ? (params.grayscaleLevel ?? 100) / 100 : 0;
      const lineAmt = params.lineArtEnabled ? (params.lineArtLevel ?? 75) / 100 : 0;

      for (let y = 0; y < h; y++) {
        for (let x = splitX; x < w; x++) {
          const i = (y * w + x) * 4;
          const n = ((Math.sin(x * 0.35 + frameSeed * 1.7) * Math.cos(y * 0.35 + frameSeed)) * 10) * (params.texture / 100);
          let r = Math.min(255, Math.max(0, Math.round((src[i] / 255) * levels) / levels * 255 + n + 6));
          let g = Math.min(255, Math.max(0, Math.round((src[i + 1] / 255) * levels) / levels * 255 + n + 2));
          let b = Math.min(255, Math.max(0, Math.round((src[i + 2] / 255) * levels) / levels * 255 + n - 4));

          if (lineAmt > 0.005 && x > 0 && y > 0) {
            const leftIdx = (y * w + (x - 1)) * 4;
            const upIdx = ((y - 1) * w + x) * 4;
            const diff = Math.abs(src[i] - src[leftIdx]) + Math.abs(src[i + 1] - src[leftIdx + 1]) + Math.abs(src[i + 2] - src[leftIdx + 2])
              + Math.abs(src[i] - src[upIdx]) + Math.abs(src[i + 1] - src[upIdx + 1]) + Math.abs(src[i + 2] - src[upIdx + 2]);
            const edge = Math.min(1, Math.max(0, (diff / 255 - (0.35 - lineAmt * 0.22)) * 2.5));
            const paperMix = Math.min(1, Math.max(0, (lineAmt - 0.25) / 0.65));
            r = (r * (1 - paperMix) + 246 * paperMix) * (1 - edge) + 26 * edge;
            g = (g * (1 - paperMix) + 243 * paperMix) * (1 - edge) + 24 * edge;
            b = (b * (1 - paperMix) + 236 * paperMix) * (1 - edge) + 22 * edge;
          }

          if (grayAmt > 0.005) {
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            r = r * (1 - grayAmt) + lum * grayAmt;
            g = g * (1 - grayAmt) + lum * grayAmt;
            b = b * (1 - grayAmt) + lum * grayAmt;
          }

          d[i] = r;
          d[i + 1] = g;
          d[i + 2] = b;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    ctx.restore();
  }
}

/**
 * Procedural Demo Scene so users can test claymation levels & MP4 export right away
 * without needing a local video file on hand.
 */
export class ProceduralDemoSource {
  constructor(width = 720, height = 406, duration = 4.0, { shaky = false } = {}) {
    this.width = width & ~1;
    this.height = height & ~1;
    this.duration = duration;
    this.shaky = shaky;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.ctx = this.canvas.getContext('2d');
    this.renderAt(0);
  }

  renderAt(t) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const phase = (t % this.duration) / this.duration;
    const tau = Math.PI * 2;

    ctx.save();
    if (this.shaky) {
      // Simulate strong handheld walking camera shake (X/Y jolt + wrist roll)
      const sx = (Math.sin(t * 7.3) * 0.55 + Math.sin(t * 17.1 + 1.2) * 0.45) * (w * 0.048);
      const sy = (Math.cos(t * 9.1 + 0.6) * 0.55 + Math.sin(t * 14.7 + 2.4) * 0.45) * (h * 0.058);
      const srot = (Math.sin(t * 6.4 + 0.9) * 0.6 + Math.cos(t * 13.3) * 0.4) * 0.045;
      ctx.fillStyle = '#5a9bd4';
      ctx.fillRect(0, 0, w, h);
      ctx.translate(w * 0.5 + sx, h * 0.5 + sy);
      ctx.rotate(srot);
      ctx.scale(1.22, 1.22);
      ctx.translate(-w * 0.5, -h * 0.5);
    }

    // Warm sunlit sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, '#5a9bd4');
    sky.addColorStop(0.58, '#a6d4f2');
    sky.addColorStop(1, '#f7e4c2');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sun with soft glow
    const sunX = w * 0.80;
    const sunY = h * 0.21;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, w * 0.02, sunX, sunY, w * 0.14);
    sunGlow.addColorStop(0, '#fff5b8');
    sunGlow.addColorStop(0.4, '#ffd25a');
    sunGlow.addColorStop(1, 'rgba(255,210,90,0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, w * 0.14, 0, tau);
    ctx.fill();

    // Puffy drifting clouds
    const drawCloud = (cx, cy, s) => {
      ctx.fillStyle = '#fff9f0';
      const puffs = [[-26, 4, 20], [-8, -8, 26], [16, -4, 24], [34, 6, 18], [4, 10, 22]];
      for (const [ox, oy, r] of puffs) {
        ctx.beginPath();
        ctx.arc(cx + ox * s, cy + oy * s, r * s, 0, tau);
        ctx.fill();
      }
    };
    drawCloud(((phase * w * 0.5 + w * 0.18) % (w + 140)) - 70, h * 0.22, 1.0);
    drawCloud(((phase * w * 0.35 + w * 0.56) % (w + 140)) - 70, h * 0.15, 0.76);

    // Distant rolling hills
    ctx.fillStyle = '#6da665';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.68);
    ctx.quadraticCurveTo(w * 0.28, h * 0.48, w * 0.58, h * 0.64);
    ctx.quadraticCurveTo(w * 0.82, h * 0.50, w, h * 0.62);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Cozy terracotta cottage on right hill
    const hx = w * 0.72;
    const hy = h * 0.56;
    ctx.fillStyle = '#f2dfc4';
    ctx.fillRect(hx - 36, hy - 28, 72, 48);
    ctx.fillStyle = '#c95238';
    ctx.beginPath();
    ctx.moveTo(hx - 46, hy - 26);
    ctx.lineTo(hx, hy - 62);
    ctx.lineTo(hx + 46, hy - 26);
    ctx.closePath();
    ctx.fill();
    // Window & door
    ctx.fillStyle = '#5c3c28';
    ctx.fillRect(hx - 10, hy - 6, 20, 26);
    ctx.fillStyle = '#ffdf78';
    ctx.fillRect(hx + 16, hy - 14, 14, 14);

    // Foreground vibrant meadow
    const fg = ctx.createLinearGradient(0, h * 0.62, 0, h);
    fg.addColorStop(0, '#5a9448');
    fg.addColorStop(1, '#37662d');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.68);
    ctx.quadraticCurveTo(w * 0.45, h * 0.58, w, h * 0.73);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Winding clay-brown path
    ctx.strokeStyle = '#d4a373';
    ctx.lineWidth = 28;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(w * 0.14, h * 0.98);
    ctx.quadraticCurveTo(w * 0.36, h * 0.78, w * 0.72, h * 0.68);
    ctx.stroke();

    // Spinning windmill on the left
    const wx = w * 0.19;
    const wy = h * 0.56;
    ctx.fillStyle = '#e8c499';
    ctx.beginPath();
    ctx.moveTo(wx - 22, wy + 52);
    ctx.lineTo(wx - 13, wy - 36);
    ctx.lineTo(wx + 13, wy - 36);
    ctx.lineTo(wx + 22, wy + 52);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#9e4736';
    ctx.beginPath();
    ctx.arc(wx, wy - 36, 15, Math.PI, 0);
    ctx.fill();

    ctx.save();
    ctx.translate(wx, wy - 32);
    ctx.rotate(phase * tau * 2.0);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = '#734226';
      ctx.fillRect(-3, 0, 6, 48);
      ctx.fillStyle = '#f5ebd6';
      ctx.fillRect(3, 10, 14, 34);
    }
    ctx.fillStyle = '#d45d3b';
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, tau);
    ctx.fill();
    ctx.restore();

    // Playful bouncing character strolling across the scene
    const charX = w * 0.30 + Math.sin(phase * tau) * w * 0.17;
    const bounce = Math.abs(Math.sin(phase * tau * 4.0));
    const charY = h * 0.74 - bounce * 38;
    const squashX = 1.0 + (1.0 - bounce) * 0.12;
    const squashY = 1.0 - (1.0 - bounce) * 0.10;

    // Ground shadow
    ctx.fillStyle = 'rgba(26, 44, 22, 0.35)';
    ctx.beginPath();
    ctx.ellipse(charX, h * 0.80, 32 * (1 - bounce * 0.28), 10 * (1 - bounce * 0.25), 0, 0, tau);
    ctx.fill();

    ctx.save();
    ctx.translate(charX, charY);
    ctx.scale(squashX, squashY);

    // Body (warm terracotta-orange)
    const bodyGrad = ctx.createRadialGradient(-10, -14, 4, 0, 0, 36);
    bodyGrad.addColorStop(0, '#ff9c6e');
    bodyGrad.addColorStop(0.65, '#e05d38');
    bodyGrad.addColorStop(1, '#a3371c');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, tau);
    ctx.fill();

    // Cute scarf
    ctx.fillStyle = '#2d8c9e';
    ctx.beginPath();
    ctx.ellipse(0, 14, 26, 9, 0, 0, tau);
    ctx.fill();

    // Head
    const headGrad = ctx.createRadialGradient(-8, -42, 4, 0, -34, 28);
    headGrad.addColorStop(0, '#ffe3c4');
    headGrad.addColorStop(0.7, '#f0be8d');
    headGrad.addColorStop(1, '#c98e5b');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(0, -34, 24, 0, tau);
    ctx.fill();

    // Beret hat
    ctx.fillStyle = '#3b6ca8';
    ctx.beginPath();
    ctx.ellipse(-2, -55, 22, 9, -0.15, 0, tau);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-4, -63, 4, 0, tau);
    ctx.fill();

    // Expressive eyes & cheeks
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-8, -36, 6, 0, tau);
    ctx.arc(9, -36, 6, 0, tau);
    ctx.fill();
    ctx.fillStyle = '#221c18';
    ctx.beginPath();
    ctx.arc(-6.5, -36, 3.1, 0, tau);
    ctx.arc(10.5, -36, 3.1, 0, tau);
    ctx.fill();
    ctx.fillStyle = 'rgba(235, 100, 90, 0.45)';
    ctx.beginPath();
    ctx.arc(-14, -29, 4.5, 0, tau);
    ctx.arc(15, -29, 4.5, 0, tau);
    ctx.fill();

    // Smile
    ctx.strokeStyle = '#4a2618';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(1, -28, 7, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    // Floating red balloon in hand
    const balX = 36 + Math.sin(phase * tau * 2) * 5;
    const balY = -66 + Math.cos(phase * tau * 3) * 6;
    ctx.strokeStyle = '#5c4b3c';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(22, -4);
    ctx.quadraticCurveTo(32, -32, balX, balY + 18);
    ctx.stroke();

    const balGrad = ctx.createRadialGradient(balX - 5, balY - 6, 2, balX, balY, 18);
    balGrad.addColorStop(0, '#ff8e99');
    balGrad.addColorStop(0.6, '#e0364a');
    balGrad.addColorStop(1, '#991b2a');
    ctx.fillStyle = balGrad;
    ctx.beginPath();
    ctx.ellipse(balX, balY, 15, 19, 0.12, 0, tau);
    ctx.fill();

    ctx.restore();

    // Foreground wildflowers
    const flowers = [
      [w * 0.09, h * 0.86, '#ffd15c'],
      [w * 0.14, h * 0.90, '#ff7a70'],
      [w * 0.84, h * 0.85, '#ffd15c'],
      [w * 0.90, h * 0.89, '#ff85a1'],
      [w * 0.78, h * 0.91, '#ffffff'],
    ];
    for (const [fx, fy, fc] of flowers) {
      ctx.fillStyle = fc;
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * tau + phase * 0.8;
        ctx.beginPath();
        ctx.arc(fx + Math.cos(a) * 6, fy + Math.sin(a) * 6, 4.5, 0, tau);
        ctx.fill();
      }
      ctx.fillStyle = '#e07b24';
      ctx.beginPath();
      ctx.arc(fx, fy, 3.8, 0, tau);
      ctx.fill();
    }

    ctx.restore();
    return this.canvas;
  }

  /**
   * Create a playful synthesized marimba AudioBuffer for the demo video
   */
  createDemoAudioBuffer() {
    const sampleRate = 48000;
    const totalSamples = Math.floor(sampleRate * this.duration);
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);
    // Warm pentatonic claymation melody notes (Hz)
    const notes = [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 783.99, 1046.5, 880.0, 783.99, 659.25, 587.33, 523.25, 659.25, 783.99, 523.25];
    const stepDur = this.duration / notes.length;

    for (let n = 0; n < notes.length; n++) {
      const freq = notes[n];
      const start = Math.floor(n * stepDur * sampleRate);
      const len = Math.floor(stepDur * sampleRate);
      for (let i = 0; i < len && start + i < totalSamples; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 8.5);
        const s = (Math.sin(2 * Math.PI * freq * t) + 0.28 * Math.sin(2 * Math.PI * freq * 2 * t) * Math.exp(-t * 14)) * env * 0.24;
        left[start + i] += s;
        right[start + i] += s;
      }
    }
    return {
      sampleRate,
      numberOfChannels: 2,
      length: totalSamples,
      duration: this.duration,
      getChannelData: (ch) => (ch === 0 ? left : right),
      wipe: () => {
        left.fill(0);
        right.fill(0);
      },
    };
  }

  dispose() {
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }
}
