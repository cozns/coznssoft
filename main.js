// coznssoft LP の試作。天球に焼いた PBR の絵の組を照らし、看板に作品を映す。
// データの約束は ../PANO_CONTRACT.md
const query = new URLSearchParams(location.search);
const PANO = query.get('pano') === 'test' ? 'pano_test' : 'pano';
const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s) => document.querySelector(s);
const canvas = $('#view');
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a, s) => a.map((x) => x * s);
const LIGHT = Number(query.get('light')) || 3.2;   // 看板の光が街を照らす強さ
const storeName = (w) => ({ 'store.steampowered.com': 'Steam', 'www.roblox.com': 'Roblox', 'www.fab.com': 'Fab', 'cozns.github.io': '作品ページ' })[new URL(w.url).hostname] ?? 'ストアページ';

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const sceneFS = (n, layers, mask, blink) => `#version 300 es
precision highp float; precision highp sampler2DArray;
#define N ${n}
#define LAYERS ${layers}
#define MASK ${mask ? 1 : 0}
#define BLINK ${blink ? 1 : 0}
out vec4 o;
uniform vec2 uRes; uniform float uTan, uTime, uBase;
uniform vec3 uF, uR, uU;
uniform sampler2D tBase, tAlbedo, tNormal, tOrm, tInv, tMask, tBlink;
uniform sampler2DArray tLight, tWide, tTall;
uniform vec3 sC[N], sR[N], sU[N], sCol[N];
uniform vec4 sA[N];   // 今の作品, 次の作品, 混ぜ具合, 明るさ
uniform vec2 sB[N];   // 0=wide 1=tall, 光の目盛り
uniform vec3 uLampPos, uLampCol; uniform float uBlink;
const float PI = 3.14159265;

vec3 content(int i, vec2 q, float lod){
  vec2 uv = vec2(q.x, -q.y) * 0.5 + 0.5;
  vec3 a, b;
  if (sB[i].x < 0.5) { a = textureLod(tWide, vec3(uv, sA[i].x), lod).rgb; b = textureLod(tWide, vec3(uv, sA[i].y), lod).rgb; }
  else { a = textureLod(tTall, vec3(uv, sA[i].x), lod).rgb; b = textureLod(tTall, vec3(uv, sA[i].y), lod).rgb; }
  return mix(a, b, sA[i].z);
}
// 光線と看板の四角の交わり。q は中心からの -1〜1
bool hit(int i, vec3 p, vec3 d, out float t, out vec2 q, out float facing){
  vec3 nn = normalize(cross(sR[i], sU[i]));
  float dn = dot(d, nn);
  facing = -dn;
  if (dn > -1e-3) return false;
  t = dot(sC[i] - p, nn) / dn;
  if (t <= 0.02) return false;
  vec3 h = p + d * t - sC[i];
  q = vec2(dot(h, sR[i]) / dot(sR[i], sR[i]), dot(h, sU[i]) / dot(sU[i], sU[i]));
  return true;
}
float ripple(vec2 p, out vec2 g){
  g = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 c = floor(p) ; vec2 f = fract(p) - 0.5;
    float h = fract(sin(dot(c + float(k) * 17.0, vec2(127.1, 311.7))) * 43758.5453);
    float age = fract(uTime * 0.35 + h);
    vec2 off = f - (vec2(fract(h * 7.3), fract(h * 13.7)) - 0.5) * 0.5;
    float r = length(off);
    float w = sin((r - age * 0.45) * 40.0) * exp(-pow((r - age * 0.45) * 14.0, 2.0)) * (1.0 - age);
    g += off / max(r, 1e-3) * w;
    p = p * 1.7 + 3.1;
  }
  return 0.0;
}
// 星空。解像度に縛られないよう、方向から直接描く。立方体の面を升目に切り、1 升に 1 つまで置く
vec3 h33(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
vec3 starLayer(vec3 d, float K, float keep, float gain, float pix){
  vec3 a = abs(d); vec3 f; vec2 q; float id;
  if (a.z >= a.x && a.z >= a.y) { q = d.xy / a.z; id = d.z > 0.0 ? 0.0 : 1.0; }
  else if (a.x >= a.y) { q = d.yz / a.x; id = d.x > 0.0 ? 2.0 : 3.0; }
  else { q = d.xz / a.y; id = d.y > 0.0 ? 4.0 : 5.0; }
  vec2 c = floor(q * K); vec3 h = h33(vec3(c + 200.0, id * 57.0 + K)), k = h33(vec3(c.yx + 411.0, id * 31.0 + K));
  if (k.x > keep) return vec3(0.0);
  vec2 sp = (c + 0.2 + 0.6 * h.xy) / K;
  if (id < 1.5) f = vec3(sp, id < 0.5 ? 1.0 : -1.0); else if (id < 3.5) f = vec3(id < 2.5 ? 1.0 : -1.0, sp); else f = vec3(sp.x, id < 4.5 ? 1.0 : -1.0, sp.y);
  float mag = pow(h.z, 14.0);                                      // 明るい星ほど少ない
  float px = length(d - normalize(f)) / pix, w = 0.42 + 0.16 * mag;   // 粒は 1 画素ほど。看板より目立たせない
  float tw = 1.0 + (0.25 + 0.2 * k.y) * sin(uTime * (1.5 + 4.0 * k.z) + h.x * 40.0) * smoothstep(1.0, 0.1, d.z);
  vec3 tint = mix(vec3(0.66, 0.79, 1.0), vec3(1.0, 0.82, 0.62), smoothstep(0.35, 1.0, k.y));
  return tint * (0.02 + 0.05 * h.z * h.z * h.z + 0.42 * mag) * gain * exp(-px * px / (2.0 * w * w)) * tw;
}
float noise3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  #define H(ia,ib,ic) h33(i + vec3(ia,ib,ic) + 90.0).x
  return mix(mix(mix(H(0,0,0),H(1,0,0),f.x),mix(H(0,1,0),H(1,1,0),f.x),f.y),mix(mix(H(0,0,1),H(1,0,1),f.x),mix(H(0,1,1),H(1,1,1),f.x),f.y),f.z);
}
vec3 stars(vec3 d, float pix){
  vec3 m = normalize(vec3(0.88, 0.12, 0.30));                     // 天の川の面に垂直な向き
  float b = dot(d, m), n = noise3(d * 5.0) * 0.55 + noise3(d * 12.0) * 0.3 + noise3(d * 28.0) * 0.15;
  float band = exp(-b * b * 22.0), core = exp(-b * b * 90.0), dust = smoothstep(0.42, 0.68, noise3(d * 7.0 + 9.0) * 0.6 + noise3(d * 19.0) * 0.4) * core;
  vec3 c = mix(vec3(0.30, 0.40, 0.70), vec3(0.85, 0.70, 0.62), core * n) * (band * 0.02 + core * 0.07) * smoothstep(0.2, 0.75, n) * (1.0 - 0.8 * dust);
  c += starLayer(d, 22.0, 0.5, 1.0, pix) + starLayer(d, 60.0, 0.6, 0.55, pix) + starLayer(d, 150.0, 0.12 + 0.7 * band, 0.3 + 0.25 * band, pix);
  return c * smoothstep(-0.02, 0.35, d.z);                         // 地平線の近くは街明かりに負ける
}
void main(){
  vec2 s = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  vec3 d = normalize(uF + (uR * s.x + uU * s.y) * uTan);
  float pix = 2.0 * uTan / uRes.y;
  vec2 uv = vec2(0.5 + atan(d.x, d.y) / (2.0 * PI), 0.5 - asin(clamp(d.z, -1.0, 1.0)) / PI);
  // 継ぎ目 (u が 1 から 0 へ跳ぶ所) で微分が壊れないようにする
  vec2 gx = dFdx(uv), gy = dFdy(uv);
  gx.x -= round(gx.x); gy.x -= round(gy.x);

  float inv = textureGrad(tInv, uv, gx, gy).r;
  vec3 b = pow(textureGrad(tBase, uv, gx, gy).rgb, vec3(2.2));
  vec3 col = b / max(1.0 - b, 0.02) * uBase;
  float sky = 1.0 - smoothstep(0.0, 0.012, inv);
  if (sky > 0.0 && d.z > -0.02) col += stars(d, pix) * sky * uBase;
#if BLINK
  vec3 k = pow(textureGrad(tBlink, uv, gx, gy).rgb, vec3(2.2));
  col += k / max(1.0 - k, 0.02) * uBlink * uBase;                  // 赤信号
#endif

  if (inv > 1e-3) {
    vec3 P = d / inv;
    vec3 alb = textureGrad(tAlbedo, uv, gx, gy).rgb;
    vec3 n = normalize(textureGrad(tNormal, uv, gx, gy).rgb * 2.0 - 1.0);
    vec3 orm = textureGrad(tOrm, uv, gx, gy).rgb;
    float rough = clamp(orm.g, 0.02, 1.0);
    float bump = min(length(fwidth(n)), 0.25);                       // 1 画素の中で法線が散る分だけ、映り込みをぼかす
    // 水面: 8 ビットの法線の段差が映り込みの縞になるので、わずかな傾きは平らとみなす
    if (n.z > 0.98 && rough < 0.16) { n.xy *= smoothstep(0.02, 0.12, length(n.xy)); n = normalize(n); }
    if (n.z > 0.9 && rough < 0.16) { vec2 g; ripple(P.xy * 1.3, g); n = normalize(n + vec3(g * 0.018 * smoothstep(0.03, 0.2, inv), 0.0)); }

    vec3 E = vec3(0.0);
    float vis[N];
    for (int l = 0; l < LAYERS; l++) {
      vec3 m = textureGrad(tLight, vec3(uv, float(l)), gx, gy).rgb; m *= m;
      for (int c = 0; c < 3; c++) { int i = l * 3 + c; if (i < N) { float e = m[c] * sB[i].y; vis[i] = e; E += e * sCol[i] * sA[i].w; } }
    }
    col += alb * E * (1.0 - orm.b);

    // 看板の映り込み。四角の位置が分かっているので式で解く
    float ndv = max(dot(n, -d), 0.0);
    vec3 F0 = mix(vec3(0.04), alb, orm.b);
    vec3 F = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - ndv, 5.0);
    float gloss = 1.0 - smoothstep(0.35, 0.75, rough);
    if (gloss > 0.0) {
      vec3 r = reflect(d, n);
      float best = 1e9; vec3 rc = vec3(0.0);
      for (int i = 0; i < N; i++) {
        float t, fc; vec2 q;
        if (!hit(i, P, r, t, q, fc) || t > best) continue;
        float w = length(sR[i]);
        float blur = (rough * rough * 1.6 + bump) * t + pix / inv * 0.5;       // 面の上でのぼけの幅 (m)
        vec2 e = blur / vec2(w, length(sU[i])) + 0.01;
        vec2 m = 1.0 - smoothstep(1.0 - e, 1.0 + e, abs(q));
        float a = m.x * m.y;
        if (a <= 0.0) continue;
        float lod = log2(max(blur * (sB[i].x < 0.5 ? 460.0 : 374.0) / w, 1.0));
        a *= smoothstep(0.0, 0.0006, vis[i]);                       // 看板が見えない所には映さない
        rc = mix(rc, content(i, clamp(q, -1.0, 1.0), lod) * sA[i].w * 1.6, a);
        if (a > 0.5) best = t;
      }
      col += rc * F * gloss * mix(1.0, orm.r, 0.5);
    }

    // カーソルについて動く小さな灯り (拡散 + GGX)
    vec3 L = uLampPos - P; float d2 = dot(L, L); L /= sqrt(d2);
    float nl = max(dot(n, L), 0.0);
    if (nl > 0.0) {
      vec3 h = normalize(L - d); float nh = max(dot(n, h), 0.0);
      float a2 = max(pow(rough, 4.0), 1e-4); float k = nh * nh * (a2 - 1.0) + 1.0;
      vec3 spec = (F0 + (1.0 - F0) * pow(1.0 - max(dot(h, L), 0.0), 5.0)) * min(a2 / (PI * k * k), 6.0) * 0.25;
      col += (alb * (1.0 - orm.b) / PI + spec) * nl * uLampCol / (d2 + 0.5);
    }
  }

  // 看板そのもの。カプセル画像を直接引くので、絵の組の解像度に縛られない
  float bt = 1e9;
  for (int i = 0; i < N; i++) {
    float t, fc; vec2 q;
    if (!hit(i, vec3(0.0), d, t, q, fc) || t > bt) continue;
    float w = length(sR[i]), foot = pix * t;
    vec2 e = foot / vec2(w, length(sU[i])) / max(fc, 0.15);
    vec2 m = 1.0 - smoothstep(1.0 - e, vec2(1.0), abs(q));
    float a = m.x * m.y;
    if (a <= 0.0) continue;
    // 手前に物があれば隠れる。電線や葉の縁はマスクのほうがなめらか
#if MASK
    a *= smoothstep(0.02, 0.98, textureGrad(tMask, uv, gx, gy).r);
#else
    a *= 1.0 - smoothstep(0.0, 0.06, inv * t - 1.03);
#endif
    float tex = sB[i].x < 0.5 ? 460.0 : 374.0;
    vec3 c = content(i, q, max(log2(foot * tex / w / sqrt(max(fc, 0.1))), 0.0));
    float led = foot / w * tex * 0.5;
    vec2 cell = abs(fract((q * 0.5 + 0.5) * vec2(tex, tex * length(sU[i]) / w)) - 0.5);
    c *= mix(1.0 - 0.7 * smoothstep(0.32, 0.5, max(cell.x, cell.y)), 1.0, smoothstep(0.1, 0.35, led));
    col = mix(col, c * sA[i].w * 1.3 + 0.004, a);
    if (a > 0.5) bt = t;
  }
  o = vec4(min(col, 60.0), 1.0);
}`;

const DOWN = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D t; uniform vec2 px; uniform float first;
void main(){ vec2 u = gl_FragCoord.xy * px * 2.0; vec2 h = px * 0.5; u = gl_FragCoord.xy * px;
  vec3 c = texture(t,u+vec2(-h.x,-h.y)).rgb+texture(t,u+vec2(h.x,-h.y)).rgb+texture(t,u+vec2(-h.x,h.y)).rgb+texture(t,u+h).rgb; c*=0.25;
  if(first>0.5){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(0.5,1.6,l); c=min(c,2.2);} o=vec4(c,1.0);} `;
const UP = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D t; uniform vec2 px; uniform float first;
void main(){ vec2 u=gl_FragCoord.xy*px; vec2 h=px; vec3 c=texture(t,u).rgb*4.0;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){ if(x==0&&y==0)continue; c+=texture(t,u+vec2(x,y)*h*2.0).rgb*((x==0||y==0)?2.0:1.0);} o=vec4(c/16.0,1.0);} `;
const FINAL = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D t, tb; uniform vec2 uRes; uniform float uTime;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
void main(){ vec2 u=gl_FragCoord.xy/uRes; vec3 c=texture(t,u).rgb+texture(tb,u).rgb*0.22;
  vec2 v=u-0.5; c*=1.0-dot(v,v)*0.55; c=pow(aces(c*0.85),vec3(1.0/2.2));
  c+=(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.0,vec2(12.9898,78.233)))*43758.5453)-0.5)/160.0; o=vec4(c,1.0);} `;

async function start() {
  const works = await (await fetch('works/works.json', { cache: 'no-cache' })).json();
  buildNav(works);
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return fallback(works);
  gl.getExtension('OES_texture_float_linear');
  const res = await fetch(`${PANO}/pano.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${PANO}/pano.json が読めません (${res.status})`);
  const pano = await res.json();
  const maxW = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), matchMedia('(pointer: coarse)').matches ? 4096 : 8192);

  let done = 0; const total = 5 + !!pano.mask + !!pano.blink + pano.lights + works.length * 2;
  const step = () => { $('#bar').style.transform = `scaleX(${++done / total})`; };
  const bitmap = async (url, w) => {
    const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${url} (${r.status})`);
    const opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
    let b = await createImageBitmap(await r.blob(), opt);
    if (w && b.width > w) b = await createImageBitmap(b, { ...opt, resizeWidth: w, resizeHeight: w / 2, resizeQuality: 'high' });
    return b;
  };
  const params = (target, wrapS, mip) => {
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrapS); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  };
  const tex2D = async (name, fmt) => {
    const b = await bitmap(`${PANO}/${name}`, maxW), t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, fmt, gl.RGBA, gl.UNSIGNED_BYTE, b);
    gl.generateMipmap(gl.TEXTURE_2D); params(gl.TEXTURE_2D, gl.REPEAT, true); b.close(); step(); return t;
  };
  const texArray = async (urls, fmt, wrap, onBitmap) => {
    const bs = await Promise.all(urls.map((u) => bitmap(u))), t = gl.createTexture(), { width: w, height: h } = bs[0];
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(Math.max(w, h))) + 1, fmt, w, h, bs.length);
    bs.forEach((b, i) => {
      if (b.width !== w || b.height !== h) throw new Error(`${urls[i]}: 大きさが違います (${b.width}×${b.height}、正しくは ${w}×${h})`);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); onBitmap?.(b); b.close(); step();
    });
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY); params(gl.TEXTURE_2D_ARRAY, wrap, true); return t;
  };
  let depth;
  const texDepth = async () => {
    const b = await bitmap(`${PANO}/depth.png`), c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(b, 0, 0); const p = x.getImageData(0, 0, b.width, b.height).data, f = new Float32Array(b.width * b.height);
    for (let i = 0; i < f.length; i++) f[i] = (p[i * 4] * 256 + p[i * 4 + 1]) / 65535 * 2;   // 1 / 距離
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, b.width, b.height, 0, gl.RED, gl.FLOAT, f); params(gl.TEXTURE_2D, gl.REPEAT, false);
    depth = { f, w: b.width, h: b.height }; step(); return t;
  };
  // 作品の平均の色 (線形)。看板の光の色になる
  const colors = { wide: [], tall: [] };
  const average = (kind) => (b) => {
    const c = new OffscreenCanvas(16, 16), x = c.getContext('2d'); x.drawImage(b, 0, 0, 16, 16);
    const p = x.getImageData(0, 0, 16, 16).data, s = [0, 0, 0];
    for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) s[k] += (p[i + k] / 255) ** 2.2 / 256;
    const g = (s[0] + s[1] + s[2]) / 3; colors[kind].push(s.map((v) => Math.max(0, g + (v - g) * 1.35)));
  };
  const lightUrls = Array.from({ length: pano.lights }, (_, i) => `${PANO}/light_${String(i).padStart(2, '0')}.webp`);
  const [tBase, tAlbedo, tNormal, tOrm, tInv, tLight, tWide, tTall, tMask, tBlink] = await Promise.all([
    tex2D('base.webp', gl.RGBA8), tex2D('albedo.webp', gl.SRGB8_ALPHA8), tex2D('normal.png', gl.RGBA8), tex2D('orm.png', gl.RGBA8), texDepth(),
    texArray(lightUrls, gl.RGBA8, gl.REPEAT),
    texArray(works.map((w) => `works/${w.id}.wide.jpg`), gl.SRGB8_ALPHA8, gl.CLAMP_TO_EDGE, average('wide')),
    texArray(works.map((w) => `works/${w.id}.tall.jpg`), gl.SRGB8_ALPHA8, gl.CLAMP_TO_EDGE, average('tall')),
    pano.mask ? tex2D(pano.mask, gl.RGBA8) : null, pano.blink ? tex2D(pano.blink, gl.RGBA8) : null,
  ]);

  const program = (fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); }
    return { p, u };
  };
  const signs = pano.signs, N = signs.length;
  const scene = program(sceneFS(N, pano.lights, pano.mask, pano.blink)), down = program(DOWN), up = program(UP), fin = program(FINAL);
  gl.bindVertexArray(gl.createVertexArray());

  // 看板ごとの作品。向きの順に並べて配り、隣どうしで同じ作品にならないようにする
  const lonOf = (c) => Math.atan2(c[0], c[1]);
  const ring = [...signs].sort((a, b) => lonOf(a.center) - lonOf(b.center));
  // いつも同じ作品を出す看板 (最初の視点でいちばん大きい 0 番)。ここを起点に配るので、隣とは重ならない
  const PIN = { sign: 0, work: '06_daddyswaiting' }, pinned = works.findIndex((w) => w.id === PIN.work);
  const shift = pinned < 0 ? 0 : pinned - ring.findIndex((s) => s.id === PIN.sign) + N * works.length;
  ring.forEach((s, i) => { s.near = [-2, -1, 1, 2].map((k) => ring[(i + k + N) % N]); s.work = s.next = (i + shift) % works.length; s.mix = 0; s.swap = pinned >= 0 && s.id === PIN.sign ? Infinity : 9 + (i * 5) % 17; });
  // 次の作品: 近くの看板に出ていない物のうち、いちばん出番の少ない物
  const nextWork = (s) => {
    const count = works.map((_, w) => signs.filter((o) => o.next === w).length + (s.near.some((o) => o.next === w) ? 100 : 0) + (w === s.work ? 1000 : 0));
    return count.indexOf(Math.min(...count));
  };
  for (const s of signs) { s.glow = 0; s.normal = cross(s.right, s.up); s.on = STILL ? 0 : 0.5 + Math.abs(lonOf(s.center)) * 0.75 + (s.id % 3) * 0.13; }
  const flat = (k) => new Float32Array(signs.flatMap((s) => s[k]));
  gl.useProgram(scene.p);
  gl.uniform3fv(scene.u.sC, flat('center')); gl.uniform3fv(scene.u.sR, flat('right')); gl.uniform3fv(scene.u.sU, flat('up'));
  gl.uniform2fv(scene.u.sB, new Float32Array(signs.flatMap((s) => [s.kind === 'wide' ? 0 : 1, s.light_scale])));
  [['tBase', tBase], ['tAlbedo', tAlbedo], ['tNormal', tNormal], ['tOrm', tOrm], ['tInv', tInv], ['tLight', tLight, 1], ['tWide', tWide, 1], ['tTall', tTall, 1], ...(tMask ? [['tMask', tMask]] : []), ...(tBlink ? [['tBlink', tBlink]] : [])]
    .forEach(([n, t, arr], i) => { gl.uniform1i(scene.u[n], i); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(arr ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t); });

  // 描き先: 場面の HDR 1 枚と、にじみの段
  let targets = [];
  const resize = () => {
    const r = Math.min(devicePixelRatio || 1, 1.5), w = Math.max(2, Math.round(canvas.clientWidth * r)), h = Math.max(2, Math.round(canvas.clientHeight * r));
    if (canvas.width === w && canvas.height === h && targets.length) return;
    canvas.width = w; canvas.height = h;
    targets.forEach((t) => { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }); targets = [];
    gl.activeTexture(gl.TEXTURE10);
    for (let i = 0; i < 7; i++) {
      const t = gl.createTexture(), f = gl.createFramebuffer(), tw = Math.max(1, w >> i), th = Math.max(1, h >> i);
      gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, tw, th); params(gl.TEXTURE_2D, gl.CLAMP_TO_EDGE, false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      targets.push({ t, f, w: tw, h: th });
    }
  };

  const view = { lon: -0.22, lat: 0.12, fov: 72, vLon: 0, vLat: 0, goal: null };
  const mouse = { x: 0, y: 0, inside: false }; let active = null, touched = false, lampAmt = 0, lamp = [0, 1, 0];
  const tan = () => { const v = Math.tan(view.fov * Math.PI / 360); return canvas.clientWidth < canvas.clientHeight ? v * 1.15 : v; };
  const axes = () => {
    const { lon, lat } = view, f = [Math.sin(lon) * Math.cos(lat), Math.cos(lon) * Math.cos(lat), Math.sin(lat)], r = [Math.cos(lon), -Math.sin(lon), 0];
    return { f, r, u: cross(r, f) };
  };
  const rayAt = (x, y) => {
    const { f, r, u } = axes(), h = canvas.clientHeight, a = (2 * x - canvas.clientWidth) / h * tan(), b = (h - 2 * y) / h * tan();
    const d = f.map((v, i) => v + r[i] * a + u[i] * b); return scale(d, 1 / Math.hypot(...d));
  };
  const invAt = (d) => {
    const x = Math.floor((0.5 + Math.atan2(d[0], d[1]) / (2 * Math.PI)) * depth.w) % depth.w, y = clamp(Math.floor((0.5 - Math.asin(clamp(d[2], -1, 1)) / Math.PI) * depth.h), 0, depth.h - 1);
    return depth.f[y * depth.w + x];
  };
  const pick = (x, y) => {
    const d = rayAt(x, y), inv = invAt(d); let best = null, bt = 1e9;
    for (const s of signs) {
      const dn = dot(d, s.normal); if (dn >= 0) continue;
      const t = dot(s.center, s.normal) / dn; if (t <= 0 || t > bt) continue;
      const h = d.map((v, i) => v * t - s.center[i]);
      if (Math.abs(dot(h, s.right)) > dot(s.right, s.right) || Math.abs(dot(h, s.up)) > dot(s.up, s.up) || inv * t > 1.09) continue;
      best = s; bt = t;
    }
    return best;
  };
  const shown = (s) => works[s.mix > 0.5 ? s.next : s.work];
  const setActive = (s) => {
    if (s === active) return; active = s; canvas.style.cursor = s ? 'pointer' : '';
    $('#label').classList.toggle('on', !!s); if (s) { $('#label b').textContent = shown(s).title; $('#label span').textContent = `${storeName(shown(s))} で見る`; }
    document.querySelectorAll('nav a').forEach((a, i) => a.classList.toggle('on', !!s && works[i] === shown(s)));
  };
  const open = (s) => window.open(shown(s).url, '_blank', 'noopener');   // 街は開いたままにする

  let drag = null; const fingers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); touched = true; view.goal = null; $('#hint').classList.add('off');
    drag = { x: e.clientX, y: e.clientY, moved: fingers.size > 1 ? 99 : 0 }; view.vLon = view.vLat = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = e.pointerType === 'mouse';
    if (!drag || !fingers.has(e.pointerId)) { if (e.pointerType === 'mouse') setActive(pick(e.clientX, e.clientY)); return; }
    if (fingers.size === 2) {
      const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
      const before = gap(); fingers.set(e.pointerId, [e.clientX, e.clientY]); view.fov = clamp(view.fov * before / Math.max(gap(), 1), 28, 95); drag.moved = 99; return;
    }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const k = 2 * tan() / canvas.clientHeight, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.hypot(dx, dy); drag.x = e.clientX; drag.y = e.clientY;
    view.lon -= dx * k; view.lat = clamp(view.lat + dy * k, -1.3, 1.4); view.vLon = clamp(-dx * k, -0.04, 0.04); view.vLat = clamp(dy * k, -0.03, 0.03);
  });
  const release = (e) => {
    if (!fingers.delete(e.pointerId) || !drag) return; const tap = drag.moved < 6; if (!fingers.size) drag = null;
    if (e.type !== 'pointerup' || !tap || e.button) return;
    view.vLon = view.vLat = 0; const s = pick(e.clientX, e.clientY);
    if (s && (e.pointerType === 'mouse' || s === active)) open(s); else setActive(s);
  };
  canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', (e) => { mouse.inside = false; if (e.pointerType === 'mouse' && !drag) setActive(null); });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.fov = clamp(view.fov * Math.exp(e.deltaY * 0.0008), 28, 95); }, { passive: false });
  // 下の作品名: 重ねるかフォーカスで、その作品の看板へ向く
  document.querySelectorAll('nav a').forEach((a, i) => {
    const look = () => {
      const score = (s) => { const c = s.center, l = Math.hypot(...c); return Math.cos(lonOf(c) - view.lon) + 2.5 * -dot(c, s.normal) / l / Math.hypot(...s.normal) + (s.kind === 'wide' ? 0.4 : 0); };
      const c = signs.filter((s) => works.indexOf(shown(s)) === i && clear(s)).sort((p, q) => score(q) - score(p))[0]; if (!c) return;
      touched = true; const l = Math.hypot(...c.center); view.goal = { lon: lonOf(c.center), lat: Math.asin(c.center[2] / l), sign: c }; setActive(c);
    };
    a.addEventListener('mouseenter', look); a.addEventListener('focus', look);
    const leave = () => { view.goal = null; setActive(null); }; a.addEventListener('mouseleave', leave); a.addEventListener('blur', leave);
  });
  const clear = (s) => { const l = Math.hypot(...s.center); return invAt(scale(s.center, 1 / l)) * l < 1.09; };
  addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!k) return;
    e.preventDefault(); touched = true; view.goal = null; view.vLon = k[0] * 0.03; view.vLat = k[1] * 0.02;
  });

  const draw = (prog, to, from, first) => {
    gl.useProgram(prog.p); gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, to.w, to.h);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform1i(prog.u.t, 10);
    gl.uniform2f(prog.u.px, 1 / to.w, 1 / to.h); if (prog.u.first) gl.uniform1f(prog.u.first, first ? 1 : 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  let last = performance.now(), time = 0, dim = 1; const sA = new Float32Array(N * 4), sCol = new Float32Array(N * 3);
  const render = (dt) => {
    time += dt; resize();
    if (view.goal) {
      const g = view.goal, k = STILL ? 1 : 1 - Math.exp(-dt * 4); let dl = (g.lon - view.lon) % (2 * Math.PI);
      if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI; view.lon += dl * k; view.lat += (g.lat - view.lat) * k;
    } else if (!drag) {
      view.lon += view.vLon; view.lat = clamp(view.lat + view.vLat, -1.3, 1.4); const k = Math.exp(-dt * 5); view.vLon *= k; view.vLat *= k;
      if (!touched && !STILL) view.lon += dt * 0.035;
    }
    if (mouse.inside && !drag && !view.goal) setActive(pick(mouse.x, mouse.y));
    dim += ((active ? 0.38 : 1) - dim) * (1 - Math.exp(-dt * 6));
    for (const s of signs) {
      const age = time - s.on; let on = STILL ? 1 : clamp(age / 0.5, 0, 1); if (age > 0 && age < 0.5) on *= Math.sin(age * 70) > -0.2 ? 1 : 0.15;   // 点くときのちらつき
      const goal = s === active ? 1.45 : dim; s.glow += (goal - s.glow) * (1 - Math.exp(-dt * 9)); const w = s.glow * on;
      if (!STILL && works.length > 1 && s !== active) {
        s.swap -= dt; if (s.swap < 0 && s.next === s.work) s.next = nextWork(s);
        if (s.next !== s.work) { s.mix += dt / 0.8; if (s.mix >= 1) { s.work = s.next; s.mix = 0; s.swap = 16 + (s.id * 7) % 11; } }
      }
      const m = clamp(s.mix, 0, 1), e = m * m * (3 - 2 * m), a = colors[s.kind][s.work], b = colors[s.kind][s.next];
      sA.set([s.work, s.next, e, w], s.id * 4); for (let k = 0; k < 3; k++) sCol[s.id * 3 + k] = (a[k] + (b[k] - a[k]) * e) * LIGHT;
    }
    // 灯りは、カーソルの下の面から少し手前に浮かせる
    const d = rayAt(mouse.x, mouse.y), dist = 1 / Math.max(invAt(d), 1 / 30), want = scale(d, Math.max(0.5, dist - 1.2)), k = 1 - Math.exp(-dt * 12);
    lamp = lamp.map((v, i) => v + (want[i] - v) * k); lampAmt += ((mouse.inside && !active ? 1 : 0) - lampAmt) * k;
    const { f, r, u } = axes(), S = scene.u;
    gl.useProgram(scene.p); gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].f); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(S.uRes, canvas.width, canvas.height); gl.uniform1f(S.uTan, tan()); gl.uniform1f(S.uTime, STILL ? 0 : time); // 赤信号: 1 秒周期で半分ずつ。灯りらしく、点くのも消えるのも少しだけ遅れる
    const beat = time % 1; if (S.uBlink) gl.uniform1f(S.uBlink, STILL ? 1 : clamp(beat / 0.06, 0, 1) * clamp((0.56 - beat) / 0.06, 0, 1));
    gl.uniform1f(S.uBase, 0.55 + 0.45 * dim);
    gl.uniform3fv(S.uF, f); gl.uniform3fv(S.uR, r); gl.uniform3fv(S.uU, u); gl.uniform4fv(S.sA, sA); gl.uniform3fv(S.sCol, sCol);
    gl.uniform3fv(S.uLampPos, lamp); gl.uniform3f(S.uLampCol, 2.4 * lampAmt, 1.7 * lampAmt, 1.0 * lampAmt); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND); for (let i = 1; i < targets.length; i++) draw(down, targets[i], targets[i - 1], i === 1);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); for (let i = targets.length - 1; i > 1; i--) draw(up, targets[i - 1], targets[i]); gl.disable(gl.BLEND);
    gl.useProgram(fin.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, targets[0].t); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, targets[1].t);
    gl.uniform1i(fin.u.t, 10); gl.uniform1i(fin.u.tb, 11); gl.uniform2f(fin.u.uRes, canvas.width, canvas.height); gl.uniform1f(fin.u.uTime, STILL ? 0 : time); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (active) {
      const c = active.center.map((v, i) => v - active.up[i]), z = dot(c, f), h = canvas.clientHeight, L = $('#label');
      const x = canvas.clientWidth / 2 + dot(c, r) / z / tan() * h / 2, y = h / 2 - dot(c, u) / z / tan() * h / 2;
      L.style.transform = `translate(${clamp(x, 90, canvas.clientWidth - 90)}px, ${clamp(y + 14, 60, h - 130)}px) translateX(-50%)`;
    }
  };
  const loop = (now) => { const dt = Math.min((now - last) / 1000, 0.05); last = now; render(dt); requestAnimationFrame(loop); };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fallback(works); });
  window.lp = { view, signs, works, render, pick, gl, setActive };   // 確認用
  document.body.classList.add('ready'); requestAnimationFrame((n) => { last = n; loop(n); });
}

function buildNav(works) {
  $('nav').append(...works.map((w) => Object.assign(document.createElement('a'), { href: w.url, target: '_blank', rel: 'noopener', textContent: w.title })));
}
// WebGL が使えないとき: カプセル画像を並べるだけのページ
function fallback(works) {
  document.body.className = 'nogl';
  document.querySelectorAll('nav a').forEach((a, i) => a.prepend(Object.assign(new Image(), { src: `works/${works[i].id}.wide.jpg`, alt: '' })));
}
start().catch((e) => { console.error(e); $('#error').textContent = `読み込めませんでした: ${e.message}`; });
