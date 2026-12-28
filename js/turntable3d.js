/* ==========================================================================
   Mesa giratoria 3D de Rhea Supplements (WebGL puro, sin librerías).
   - Los frascos se generan por revolución de un perfil (misma geometría para los 5).
   - Las etiquetas son texturas recortadas de la foto original (js/textures.js).
   - Mesa de mármol con reflejo, sombras de contacto y un halo del color del producto.
   Si el navegador no soporta WebGL, se muestra assets/hero-fallback.png.
   ========================================================================== */
(() => {
  'use strict';

  const SNAP = window.RHEA_SNAP || null;           // modo captura (genera las imágenes estáticas)
  const root = document.querySelector('[data-turntable]');
  if (!root) return;
  const canvas = root.querySelector('canvas');
  const scene = root.closest('.hero') || document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let gl;
  try {
    gl = canvas.getContext('webgl', { alpha: true, antialias: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: !!SNAP });
  } catch (e) { gl = null; }
  if (!gl) { root.classList.add('no-webgl'); return; }

  /* ---------- Datos de producto (vienen del HTML) ---------- */
  const products = [...root.querySelectorAll('[data-products] li')].map(li => ({ ...li.dataset }));
  const N = products.length;
  const STEP = 360 / N;
  const RING = 1.75;                 // radio del anillo de frascos
  const TABLE_R = 2.94;              // radio de la mesa (ancho total ≈ 6 unidades)

  /* ---------- Matemática mínima ---------- */
  const m4 = {
    id() { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); },
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
    look(e, c) {
      let z = [e[0] - c[0], e[1] - c[1], e[2] - c[2]]; const lz = Math.hypot(...z); z = z.map(v => v / lz);
      let x = [z[2], 0, -z[0]]; const lx = Math.hypot(...x); x = x.map(v => v / lx);
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
        -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1]);
    },
    trans(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); },
    rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
    scale(x, y, z) { return new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]); }
  };

  /* ---------- Geometría por revolución ---------- */
  // pts: [[r, y], ...] de abajo hacia arriba. Normales suavizadas (promedio de segmentos).
  function profileFromPoints(pts) {
    const segN = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dr = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dr, dy) || 1;
      segN.push([dy / l, -dr / l]);
    }
    return pts.map((p, i) => {
      const a = segN[Math.max(0, i - 1)], b = segN[Math.min(segN.length - 1, i)];
      let nr = a[0] + b[0], ny = a[1] + b[1]; const l = Math.hypot(nr, ny) || 1;
      return { r: p[0], y: p[1], nr: nr / l, ny: ny / l };
    });
  }
  // mat: 0 mármol (planar), 1 dorado, 2 mármol lateral
  function lathe(profile, segs, mat) {
    const v = [], idx = [], n = profile.length;
    for (let j = 0; j <= segs; j++) {
      const ph = j / segs * Math.PI * 2, s = Math.sin(ph), c = Math.cos(ph);
      for (const p of profile) v.push(p.r * s, p.y, p.r * c, p.nr * s, p.ny, p.nr * c, j / segs * p.r * 1.1, p.y * 0.9, mat);
    }
    for (let j = 0; j < segs; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx.push(a, b, c, b, d, c); }
    return { v: new Float32Array(v), i: new Uint16Array(idx) };
  }
  function flat(pts, mat) {            // polilínea con normales explícitas [r,y,nr,ny]
    return pts.map(p => ({ r: p[0], y: p[1], nr: p[2], ny: p[3] }));
  }

  // Perfil del frasco (alto 2, diámetro 1), tomado de las proporciones de la foto
  const BOTTLE = profileFromPoints([
    [0, 0.012], [0.22, 0.0], [0.34, 0.006], [0.41, 0.022], [0.455, 0.05], [0.485, 0.09], [0.498, 0.13], [0.5, 0.17],
    [0.5, 0.8], [0.5, 1.43], [0.499, 1.465],
    [0.494, 1.52], [0.482, 1.575], [0.462, 1.62], [0.43, 1.66], [0.40, 1.688], [0.386, 1.70],
    [0.38, 1.712], [0.376, 1.724], [0.40, 1.728], [0.412, 1.736], [0.412, 1.752], [0.396, 1.758],
    [0.396, 1.775], [0.408, 1.782], [0.41, 1.80], [0.408, 1.93], [0.402, 1.955], [0.388, 1.975],
    [0.36, 1.988], [0.31, 1.994], [0.28, 1.992], [0.27, 1.984], [0.22, 1.984], [0.2, 1.99], [0, 1.99]
  ]);
  const PARTS = {
    bottle: lathe(BOTTLE, 96, 0),
    top: lathe(flat([[0, 0, 0, 1], [TABLE_R, 0, 0, 1]]), 128, 0),
    gold: lathe(flat([[TABLE_R, 0, .6, .8], [2.985, -0.03, .9, .43], [3.0, -0.07, 1, 0], [3.0, -0.13, 1, 0], [2.975, -0.15, .6, -.8]]), 128, 1),
    side1: lathe(flat([[2.975, -0.15, 1, 0], [2.96, -0.5, 1, 0]]), 128, 2),
    ledge: lathe(flat([[2.96, -0.5, 0, 1], [3.6, -0.5, 0, 1]]), 128, 0),
    side2: lathe(flat([[3.6, -0.5, 1, 0], [3.6, -2.6, 1, 0]]), 128, 2)
  };

  /* ---------- Shaders ---------- */
  const ENV = `
  vec3 env(vec3 r){
    float h = r.y;
    vec3 top = vec3(0.98,0.99,1.0), mid = vec3(0.80,0.79,0.76), bot = vec3(0.42,0.37,0.31);
    vec3 c = h > 0.0 ? mix(mid, top, smoothstep(0.0,0.8,h)) : mix(mid, bot, smoothstep(0.0,0.6,-h));
    float az = atan(r.x, r.z);
    float b1 = smoothstep(0.50,0.10,abs(az+1.0)) * smoothstep(-0.05,0.20,h) * smoothstep(0.95,0.60,h);
    float b2 = smoothstep(0.40,0.08,abs(az-1.5)) * smoothstep(-0.05,0.20,h) * smoothstep(0.9,0.55,h);
    float strip = smoothstep(0.10,0.0,abs(h-0.55)) * smoothstep(1.2,0.3,abs(az-0.2));
    return c + vec3(1.0)*b1*1.7 + vec3(1.0,0.96,0.9)*b2*0.9 + vec3(1.0)*strip*0.35;
  }`;
  const VERT = `
  attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aUV; attribute float aMat;
  uniform mat4 uVP; uniform mat4 uModel;
  varying vec3 vL; varying vec3 vW; varying vec3 vN; varying vec3 vT; varying vec2 vUV; varying float vM;
  void main(){
    vec4 w = uModel * vec4(aPos,1.0);
    vL = aPos; vW = w.xyz; vN = mat3(uModel) * aNrm; vUV = aUV; vM = aMat;
    vT = mat3(uModel) * normalize(vec3(aPos.z, 0.0, -aPos.x) + vec3(1e-5));
    gl_Position = uVP * w;
  }`;
  const FRAG_BOTTLE = `
  precision highp float;
  uniform sampler2D uLabel; uniform vec3 uBase; uniform vec3 uCam; uniform vec3 uTint; uniform float uRefl;
  varying vec3 vL; varying vec3 vW; varying vec3 vN; varying vec3 vT;
  ${ENV}
  float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
  float vnoise(vec3 p){
    vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x), mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x), f.y),
               mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x), mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x), f.y), f.z);
  }
  void main(){
    vec3 N = normalize(vN); vec3 V = normalize(uCam - vW);
    float rad = length(vL.xz);
    float ang = atan(vL.x, vL.z);
    float onLabel = step(0.17, vL.y) * step(vL.y, 1.43) * step(0.488, rad);
    float onCap = step(1.76, vL.y) * step(vL.y, 1.95) * step(0.395, rad);

    /* Micro-relieve del plástico (piel de naranja) y estrías de la tapa */
    vec3 bump = vec3(vnoise(vL*120.0), vnoise(vL*120.0+7.3), vnoise(vL*120.0+3.1)) - 0.5;
    N = normalize(N + bump * 0.045 * (1.0 - onLabel*0.7));
    N = normalize(N + vT * 0.20 * cos(ang * 72.0) * onCap);

    vec3 alb = vec3(0.955,0.96,0.97);
    float spec = 1.0, F0 = 0.05;
    float edgeLine = 1.0;
    if (onLabel > 0.5) {
      float s = vL.x / 0.5, v = (vL.y - 0.17) / (1.43 - 0.17), fz = vL.z / 0.5;
      vec3 tf = texture2D(uLabel, vec2(0.25 + 0.25*s, 1.0 - v)).rgb;
      vec3 tb = texture2D(uLabel, vec2(0.75 - 0.25*s, 1.0 - v)).rgb;
      alb = mix(uBase, fz > 0.0 ? tf : tb, smoothstep(0.06, 0.40, abs(fz)));
      edgeLine = 0.80 + 0.20*smoothstep(0.0, 0.025, min(v, 1.0 - v));       // borde del papel
      spec = 0.55; F0 = 0.04;
    }
    vec3 L1 = normalize(vec3(-0.5, 0.75, 0.62)), L2 = normalize(vec3(0.75, 0.25, 0.45));
    float d1 = max(dot(N, L1), 0.0), d2 = max(dot(N, L2), 0.0);
    float nv = max(dot(N, V), 0.0);
    float fr = F0 + (1.0 - F0) * pow(1.0 - nv, 5.0);
    float ao = mix(0.55, 1.0, smoothstep(0.0, 0.38, vL.y)) * mix(0.9, 1.0, smoothstep(1.55, 1.7, vL.y) + (1.0 - step(1.55, vL.y)));
    vec3 col;
    if (onLabel > 0.5) {
      col = alb * (0.78 + 0.26*d1 + 0.10*d2) * (0.86 + 0.14*nv) * edgeLine;
    } else {
      vec3 amb = mix(vec3(0.58,0.56,0.52), vec3(0.93,0.96,1.0), N.y*0.5+0.5);
      col = alb * (amb*0.62 + d1*0.52 + d2*0.14);
    }
    col *= ao;
    vec3 R = reflect(-V, N);
    col = mix(col, env(R), clamp(fr * 2.8 * spec, 0.0, 0.72));
    vec3 H1 = normalize(L1 + V), H2 = normalize(L2 + V);
    col += vec3(1.0,0.98,0.95) * (pow(max(dot(N,H1),0.0), 260.0)*0.9 + pow(max(dot(N,H1),0.0), 36.0)*0.07) * spec;
    col += vec3(0.9,0.95,1.0) * pow(max(dot(N,H2),0.0), 120.0) * 0.25 * spec;
    col += uTint * pow(1.0 - nv, 2.6) * 0.20;                 // reflejo de color de la pared
    float a = 1.0;
    if (uRefl > 0.5) { a = 0.20 * (1.0 - smoothstep(0.0, 1.5, -vW.y)); col *= 0.92; }
    gl_FragColor = vec4(col * a, a);
  }`;
  const VERT_WALL = `attribute vec2 aPos; varying vec2 vUV; void main(){ vUV = aPos*0.5+0.5; gl_Position = vec4(aPos, 0.9999, 1.0); }`;
  const FRAG_WALL = `
  precision highp float;
  uniform vec3 uTint, uDeep; uniform vec2 uRes, uPar; uniform float uShift, uDpr; uniform sampler2D uLeaf;
  varying vec2 vUV;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
  void main(){
    vec2 uv = vUV; float asp = uRes.x / uRes.y;
    vec2 c = vec2(0.5 + uShift*0.5, 0.60);
    float d = length((uv - c) * vec2(asp, 1.0));
    vec3 col = mix(uTint * 1.07, uDeep, smoothstep(0.12, 1.25, d));
    /* haces de luz diagonales, suaves */
    float t = uv.x*0.80 + uv.y*0.60 + uPar.x*0.02;
    float beam = smoothstep(0.52, 0.95, sin(t*6.2 + 0.8)*0.5 + 0.5) * 0.15 + smoothstep(0.7, 1.0, sin(t*13.0 + 2.0)*0.5+0.5) * 0.05;
    col += beam * vec3(1.0, 0.98, 0.92);
    /* tela tejida */
    vec2 q = gl_FragCoord.xy / uDpr;
    float weave = sin(q.x*2.4) * sin(q.y*2.4) * 0.5 + 0.5;
    float twill = sin((q.x + q.y) * 1.55) * 0.5 + 0.5;
    float cloth = (weave*0.55 + twill*0.45) - 0.5;
    float folds = vnoise(q*vec2(0.012, 0.03)) - 0.5;
    col *= 1.0 + cloth*0.030 + folds*0.10 + (hash(floor(q*0.7)) - 0.5)*0.030;
    /* sombra de hojas (arriba a la derecha) */
    vec2 lu = vec2((uv.x - 0.55 + uPar.x*0.012) * asp * 0.62, (uv.y - 0.34 + uPar.y*0.01) * 0.95);
    float leaf = 0.0;
    if (lu.x > 0.0 && lu.x < 1.0 && lu.y > 0.0 && lu.y < 1.0) leaf = texture2D(uLeaf, vec2(lu.x, 1.0 - lu.y)).r;
    leaf *= smoothstep(0.0, 0.10, lu.y) * smoothstep(0.0, 0.08, lu.x) * (1.0 - smoothstep(0.90, 1.0, lu.x)) * (1.0 - smoothstep(0.90, 1.0, lu.y));
    col = mix(col, uDeep * 0.55, smoothstep(0.25, 0.75, leaf) * 0.40);
    /* viñeta y base más oscura (zona de la mesa) */
    col *= 1.0 - 0.18 * smoothstep(0.5, 1.15, length(uv - 0.5));
    col *= mix(0.88, 1.0, smoothstep(0.0, 0.35, uv.y));
    gl_FragColor = vec4(col, 1.0);
  }`;
  const FRAG_TABLE = `
  precision highp float;
  uniform sampler2D uMarble; uniform vec3 uCam;
  varying vec3 vW; varying vec3 vN; varying vec2 vUV; varying float vM;
  ${ENV}
  void main(){
    vec3 N = normalize(vN); vec3 V = normalize(uCam - vW);
    bool gold = vM > 0.5 && vM < 1.5;
    vec2 uv = vM < 0.5 ? vW.xz * 0.17 + 0.5 : vUV * 0.35;
    vec3 alb = texture2D(uMarble, uv).rgb;
    if (gold) alb = vec3(0.90,0.68,0.26);
    float d = length(vW.xz);
    if (vM < 0.5 && N.y > 0.5) alb *= mix(1.0, 0.92, smoothstep(1.4, 3.0, d));
    vec3 L = normalize(vec3(-0.45, 0.85, 0.55));
    float df = max(dot(N, L), 0.0) * 0.55 + 0.45;
    vec3 col = alb * df;
    vec3 R = reflect(-V, N);
    float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N,V),0.0), 5.0);
    vec3 e = env(R);
    col = gold ? mix(col, e * alb * 1.5, 0.78) : mix(col, e, 0.04 + 0.22*fr);
    if (N.y < 0.5) col *= mix(0.62, 1.0, smoothstep(-2.4, -0.2, vW.y));
    gl_FragColor = vec4(col, 1.0);
  }`;
  const VERT_BLOB = `
  attribute vec2 aPos; uniform mat4 uVP; uniform vec3 uC; uniform vec2 uS; varying vec2 vP;
  void main(){ vP = aPos; gl_Position = uVP * vec4(uC + vec3(aPos.x*uS.x, 0.0, aPos.y*uS.y), 1.0); }`;
  const FRAG_BLOB = `
  precision highp float; uniform vec3 uColor; uniform float uAlpha; uniform float uGlow; varying vec2 vP;
  void main(){
    float d = length(vP);
    float a = uGlow > 0.5 ? pow(1.0 - smoothstep(0.0, 1.0, d), 1.6)
                          : 0.60*exp(-3.4*d*d) + 0.40*(1.0 - smoothstep(0.0, 1.0, d));
    a *= uAlpha;
    gl_FragColor = uGlow > 0.5 ? vec4(uColor * a, 0.0) : vec4(uColor * a, a);
  }`;

  function program(vs, fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }
  let PB, PT, PBL, PW;
  try { PB = program(VERT, FRAG_BOTTLE); PT = program(VERT, FRAG_TABLE); PBL = program(VERT_BLOB, FRAG_BLOB); PW = program(VERT_WALL, FRAG_WALL); }
  catch (e) { console.error(e); root.classList.add('no-webgl'); return; }

  /* ---------- Buffers ---------- */
  const buf = (data, target) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
  Object.values(PARTS).forEach(m => { m.vb = buf(m.v, gl.ARRAY_BUFFER); m.ib = buf(m.i, gl.ELEMENT_ARRAY_BUFFER); });
  const quad = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.ARRAY_BUFFER);

  function drawMesh(prog, m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib);
    const A = (name, size, off) => { const l = gl.getAttribLocation(prog.p, name); if (l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 36, off * 4); };
    A('aPos', 3, 0); A('aNrm', 3, 3); A('aUV', 2, 6); A('aMat', 1, 8);
    gl.drawElements(gl.TRIANGLES, m.i.length, gl.UNSIGNED_SHORT, 0);
  }

  /* ---------- Texturas ---------- */
  const TEX = window.RHEA_TEX || {}, BASE = window.RHEA_LABEL_BASE || {};
  const textures = {}; let pending = 0;
  function loadTex(key) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([230, 230, 230]));
    textures[key] = t; pending++;
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      const wrap = key === 'marble' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      if (--pending === 0) { ready = true; request(); }
    };
    img.src = TEX[key];
  }
  let ready = false;
  ['marble', ...new Set(products.map(p => p.key))].forEach(loadTex);

  /* Sombra de hojas de palmera, dibujada en un canvas y suavizada al reducirla */
  const leafTex = (() => {
    /* Sombra de palmera nítida: hojas pinnadas con folíolos afilados (textura 512 con mipmaps, ya no se ve borrosa). */
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
    x.fillStyle = x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineJoin = 'round';
    function frond(ox, oy, ang, len, curl, density) {
      x.save(); x.translate(ox, oy); x.rotate(ang);
      const N = density, pt = t => [t * len, Math.sin(t * 1.5) * len * curl];
      const tan = t => { const e = 0.005, a0 = pt(Math.max(0, t - e)), a1 = pt(Math.min(1, t + e)); return Math.atan2(a1[1] - a0[1], a1[0] - a0[0]); };
      x.lineWidth = 5; x.beginPath(); x.moveTo(0, 0);
      for (let i = 1; i <= 40; i++) { const q = pt(i / 40); x.lineTo(q[0], q[1]); } x.stroke();
      for (let i = 3; i <= N; i++) {
        const t = i / N, [px, py] = pt(t), th = tan(t);
        const env = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.06)), 0.75);
        const L = len * 0.30 * env + 6, w = 3.2 + 3.2 * env * (1 - t * 0.5);
        for (const g of [-1, 1]) {
          const a = th + g * (1.12 - t * 0.5) + g * 0.10 * Math.sin(i * 1.7);        // ligera irregularidad
          const ex = px + Math.cos(a) * L, ey = py + Math.sin(a) * L + g * L * 0.20;   // el folíolo cae un poco
          const mx = px + Math.cos(a) * L * 0.5, my = py + Math.sin(a) * L * 0.5 + g * L * 0.02;
          const nx = -Math.sin(a) * w * 0.5, ny = Math.cos(a) * w * 0.5;
          x.beginPath(); x.moveTo(px - nx * 0.3, py - ny * 0.3);
          x.quadraticCurveTo(mx + nx, my + ny, ex, ey);
          x.quadraticCurveTo(mx - nx, my - ny, px + nx * 0.3, py + ny * 0.3);
          x.closePath(); x.fill();
        }
      }
      x.restore();
    }
    frond(24, 478, -0.55, 470, 0.10, 46);
    frond(44, 500, -1.05, 390, -0.12, 40);
    frond(18, 452, -0.10, 350, 0.09, 36);
    frond(70, 505, -1.38, 300, 0.10, 30);
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  })();

  /* ---------- Estado ---------- */
  let cur = 0, target = 0, active = -1, raf = 0;
  let W = 1, H = 1, dpr = 1, ppu = 100, dist = 9, shiftX = 0, shiftY = 0;
  const par = { x: 0, y: 0, tx: 0, ty: 0 };
  const FOV = 26 * Math.PI / 180, ELEV = 15 * Math.PI / 180;
  const mod = (n, m) => ((n % m) + m) % m;
  const pad = n => String(n).padStart(2, '0');
  const out = {}; root.querySelectorAll('[data-out]').forEach(el => { out[el.dataset.out] = el; });
  let VP = m4.id(), eye = [0, 2, 9];

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth || 800, ch = canvas.clientHeight || 600;
    W = canvas.width = Math.round(cw * dpr); H = canvas.height = Math.round(ch * dpr);
    const bp = cw > 1000 ? 'd' : cw > 640 ? 't' : 'm';
    const tableFrac = { d: 0.50, t: 0.82, m: 1.12 }[bp];
    ppu = (cw * tableFrac) / 6.0;                        // píxeles CSS por unidad
    dist = ch / (2 * Math.tan(FOV / 2) * ppu);
    shiftX = { d: 0.30, t: 0, m: 0 }[bp];
    shiftY = { d: -0.10, t: -0.08, m: 0.14 }[bp];
    if (SNAP === 'lineup') { ppu = cw * 0.72 / 6.0; dist = ch / (2 * Math.tan(FOV / 2) * ppu); shiftX = 0; shiftY = -0.02; }
    else if (SNAP) { dist = 6.4; shiftX = 0; shiftY = 0; }
  }

  function camera() {
    const el = ELEV + par.y * 0.05, az = par.x * 0.12;
    const tgt = [0, 0.95, 0];
    eye = [tgt[0] + dist * Math.sin(az) * Math.cos(el), tgt[1] + dist * Math.sin(el), tgt[2] + dist * Math.cos(az) * Math.cos(el)];
    const P = m4.persp(FOV, W / H, 1, 80);
    P[8] = -shiftX; P[9] = -shiftY;
    VP = m4.mul(P, m4.look(eye, tgt));
  }

  function bottleState(i) {
    // Se normaliza a (-180°, 180°]: si no, tras girar varias vueltas el frasco queda mirando hacia atrás.
    const deg = mod(i * STEP - cur + 180, 360) - 180;
    const a = deg * Math.PI / 180;
    return { a, x: RING * Math.sin(a), z: RING * Math.cos(a) };
  }

  /* Los frascos miran siempre hacia la cámara (algo girados hacia el centro) y se balancean mientras la mesa se mueve */
  const yawOf = s => -s.a * 0.30 + Math.max(-0.45, Math.min(0.45, (target - cur) * 0.010));

  /* ---------- Dibujo ---------- */
  function setAttribsOff() { for (let i = 0; i < 4; i++) gl.disableVertexAttribArray(i); }
  function useProg(P) { gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uVP, false, VP); if (P.u.uCam) gl.uniform3fv(P.u.uCam, eye); }
  function bindTex(unit, key, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[key]); gl.uniform1i(loc, unit); }

  function drawBottle(i, model, refl) {
    const p = products[i];
    gl.uniform3fv(PB.u.uTint, tint.cur);
    gl.uniformMatrix4fv(PB.u.uModel, false, model);
    gl.uniform3fv(PB.u.uBase, BASE[p.key] || [.8, .8, .8]);
    gl.uniform1f(PB.u.uRefl, refl ? 1 : 0);
    bindTex(0, p.key, PB.u.uLabel);
    drawMesh(PB, PARTS.bottle);
  }
  function blob(cx, cz, sx, sz, color, alpha, glow) {
    gl.useProgram(PBL.p);
    gl.uniformMatrix4fv(PBL.u.uVP, false, VP);
    gl.uniform3f(PBL.u.uC, cx, 0.004, cz); gl.uniform2f(PBL.u.uS, sx, sz);
    gl.uniform3fv(PBL.u.uColor, color); gl.uniform1f(PBL.u.uAlpha, alpha); gl.uniform1f(PBL.u.uGlow, glow ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const l = gl.getAttribLocation(PBL.p, 'aPos'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(l);
  }
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  let glowColor = [1, 1, 1];
  const tint = { cur: [0.97, 0.80, 0.26], tgt: [0.97, 0.80, 0.26], deepCur: [0.91, 0.64, 0.11], deepTgt: [0.91, 0.64, 0.11] };

  function render() {
    raf = 0;
    if (!ready) return;
    camera();
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    /* Animación suave del color de la pared */
    let moving = false;
    for (let k = 0; k < 3; k++) {
      tint.cur[k] += (tint.tgt[k] - tint.cur[k]) * 0.08; tint.deepCur[k] += (tint.deepTgt[k] - tint.deepCur[k]) * 0.08;
      if (Math.abs(tint.tgt[k] - tint.cur[k]) > 0.002 || Math.abs(tint.deepTgt[k] - tint.deepCur[k]) > 0.002) moving = true;
    }
    if (!SNAP) {
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.useProgram(PW.p);
      gl.uniform3fv(PW.u.uTint, tint.cur); gl.uniform3fv(PW.u.uDeep, tint.deepCur);
      gl.uniform2f(PW.u.uRes, W, H); gl.uniform2f(PW.u.uPar, par.x, par.y); gl.uniform1f(PW.u.uShift, shiftX); gl.uniform1f(PW.u.uDpr, dpr);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, leafTex); gl.uniform1i(PW.u.uLeaf, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      const lw = gl.getAttribLocation(PW.p, 'aPos'); gl.enableVertexAttribArray(lw); gl.vertexAttribPointer(lw, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disableVertexAttribArray(lw);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    }

    const single = SNAP && SNAP !== 'lineup';
    const idList = single ? [products.findIndex(p => p.key === SNAP)] : products.map((_, i) => i);
    const states = idList.map(i => single ? { i, a: 0, x: 0, z: 0 } : { i, ...bottleState(i) });

    if (!single) {
      /* Mesa */
      useProg(PT); bindTex(0, 'marble', PT.u.uMarble); gl.uniformMatrix4fv(PT.u.uModel, false, m4.id());
      gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.ALWAYS, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      drawMesh(PT, PARTS.top);
      gl.disable(gl.STENCIL_TEST);
      ['gold', 'side1', 'ledge', 'side2'].forEach(k => drawMesh(PT, PARTS[k]));

      /* Reflejo de los frascos sobre el mármol (solo donde hay tapa de mesa) */
      gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.disable(gl.DEPTH_TEST);
      useProg(PB);
      states.slice().sort((p, q) => p.z - q.z).forEach(s => {
        const model = m4.mul(m4.scale(1, -1, 1), m4.mul(m4.trans(s.x, 0, s.z), m4.rotY(yawOf(s))));
        drawBottle(s.i, model, true);
      });
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST);

      /* Halo del producto activo */
      gl.depthMask(false);
      blob(0, RING, 1.9, 1.45, glowColor, 0.55, true);
    }
    /* Sombras */
    gl.depthMask(false);
    states.forEach(s => blob(s.x + 0.24, s.z - 0.14, 0.82, 0.52, [0.05, 0.07, 0.12], single ? 0.55 : 0.50, false));
    gl.depthMask(true);

    /* Frascos */
    useProg(PB);
    states.forEach(s => {
      const model = m4.mul(m4.trans(s.x, 0, s.z), m4.rotY(single ? -0.2 : yawOf(s)));
      drawBottle(s.i, model, false);
    });
    if (moving) request();
    if (SNAP) window.__rheaReady = true;
  }
  function request() { if (!raf) raf = requestAnimationFrame(render); }

  /* ---------- Animación y selección ---------- */
  let animRaf = 0;
  function tick() {
    const diff = target - cur;
    if (Math.abs(diff) < 0.04) { cur = target; animRaf = 0; request(); return; }
    cur += diff * 0.12; request();
    animRaf = requestAnimationFrame(tick);
  }
  function animate() { if (reduceMotion) { cur = target; request(); } else if (!animRaf) animRaf = requestAnimationFrame(tick); }

  function setActive(i) {
    if (i === active) return;
    active = i;
    const p = products[i];
    if (out.name) {
      out.name.textContent = p.name; out.detail.textContent = p.detail; out.price.textContent = p.price;
      if (out.add) { out.add.dataset.add = p.key; out.add.setAttribute('aria-label', 'Agregar ' + p.name + ' al carrito'); }
      out.index.textContent = pad(i + 1); out.total.textContent = pad(N);
    }
    scene.style.setProperty('--tint', p.tint);
    scene.style.setProperty('--tint-deep', p.deep);
    glowColor = hex(p.tint).map(c => Math.min(1, c * 0.85));
    tint.tgt = hex(p.tint); tint.deepTgt = hex(p.deep);
    if (!tint.ready) { tint.ready = true; tint.cur = tint.tgt.slice(); tint.deepCur = tint.deepTgt.slice(); }
    root.dispatchEvent(new CustomEvent('rhea:product', { bubbles: true, detail: { key: p.key, name: p.name, index: i } }));
    request();
  }
  function snapTo(angle) { target = Math.round(angle / STEP) * STEP; setActive(mod(Math.round(target / STEP), N)); animate(); }
  const next = () => snapTo(target + STEP), prev = () => snapTo(target - STEP);
  function goTo(i) { let d = mod(i - active, N); if (d > N / 2) d -= N; snapTo(target + d * STEP); }

  /* Arrastre y clic */
  let pressed = false, dragged = false, startX = 0, startAngle = 0, downX = 0, downY = 0;
  const degPerPx = () => STEP / (ppu * 1.7);
  canvas.addEventListener('pointerdown', e => { pressed = true; dragged = false; startX = downX = e.clientX; downY = e.clientY; startAngle = cur; stopAuto(); });
  canvas.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    par.tx = ((e.clientX - r.left) / r.width - 0.5) * 2; par.ty = ((e.clientY - r.top) / r.height - 0.5) * 2; startParallax();
    if (!pressed) return;
    const dx = e.clientX - startX;
    if (!dragged && Math.abs(dx) > 6) { dragged = true; canvas.classList.add('is-dragging'); canvas.setPointerCapture(e.pointerId); }
    if (dragged) { cur = target = startAngle - dx * degPerPx(); setActive(mod(Math.round(cur / STEP), N)); request(); }
  });
  const release = e => {
    if (!pressed) return; pressed = false; canvas.classList.remove('is-dragging');
    if (dragged) { snapTo(cur); return; }
    pick(e.clientX, e.clientY);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', () => { pressed = false; canvas.classList.remove('is-dragging'); });
  canvas.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { e.preventDefault(); stopAuto(); next(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stopAuto(); prev(); }
  });

  function pick(cx, cy) {                           // clic sobre un frasco lateral lo trae al frente
    const r = canvas.getBoundingClientRect(); let best = -1, bd = 1e9;
    products.forEach((_, i) => {
      const s = bottleState(i); const c = [s.x, 1.0, s.z];
      const w = VP[3] * c[0] + VP[7] * c[1] + VP[11] * c[2] + VP[15];
      const x = (VP[0] * c[0] + VP[4] * c[1] + VP[8] * c[2] + VP[12]) / w, y = (VP[1] * c[0] + VP[5] * c[1] + VP[9] * c[2] + VP[13]) / w;
      const sx = r.left + (x * 0.5 + 0.5) * r.width, sy = r.top + (1 - (y * 0.5 + 0.5)) * r.height;
      const d = Math.hypot(sx - cx, (sy - cy) * 0.7);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0 && bd < ppu * 0.9) goTo(best);
  }
  root.querySelector('[data-next]')?.addEventListener('click', () => { stopAuto(); next(); });
  root.querySelector('[data-prev]')?.addEventListener('click', () => { stopAuto(); prev(); });

  /* Paralaje suave del puntero */
  let parRaf = 0;
  function startParallax() { if (!reduceMotion && !parRaf) parRaf = requestAnimationFrame(parTick); }
  function parTick() {
    par.x += (par.tx - par.x) * 0.06; par.y += (par.ty - par.y) * 0.06; request();
    if (Math.abs(par.tx - par.x) + Math.abs(par.ty - par.y) > 0.002) parRaf = requestAnimationFrame(parTick); else parRaf = 0;
  }

  /* Giro automático hasta que la persona interactúa */
  let timer = 0, visible = true;
  function stopAuto() { clearInterval(timer); timer = 0; }
  if (!reduceMotion && !SNAP) {
    timer = setInterval(() => { if (visible && !document.hidden) next(); }, 6000);
    new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(root);
  }

  /* API pública (la usa el asistente) */
  window.RheaTurntable = {
    goToKey(key) { const i = products.findIndex(p => p.key === key); if (i >= 0) { stopAuto(); goTo(i); } },
    products: () => products.map(p => ({ ...p }))
  };

  /* Inicio */
  layout(); setActive(SNAP && SNAP !== 'lineup' ? products.findIndex(p => p.key === SNAP) : 0);
  new ResizeObserver(() => { layout(); request(); }).observe(canvas);
  addEventListener('resize', () => { layout(); request(); });
})();
