/* =========================================================
   Hərəkətli fon (WebGL): risograf çapı kimi dither edilmiş tüstü.
   - Siçan fənərdir: tüstünü işıqlandırır və sürətli hərəkətlə qarışdırır
   - Klik / toxunuş qırmızı dalğa yaradır
   - Scroll tüstünü axıdır, sürətli scroll onu sürətləndirir
   - Səhifə açılanda fon foto kimi "aşkarlanır"
     ?bg=dither — iki rəngli nöqtəli çap (standart)
     ?bg=smoke  — yumşaq tüstü
     ?bg=off    — fonu söndürür
   Seçim yadda saxlanılır. Rənglər aktiv temadan götürülür.
   ========================================================= */
(function () {
  "use strict";
  const MODES = ["dither", "smoke", "off"];
  const DEFAULT = "dither";
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  const qs = new URLSearchParams(location.search).get("bg");
  if (MODES.includes(qs)) store.set("bg", qs);
  const mode = [qs, store.get("bg")].find((m) => MODES.includes(m)) || DEFAULT;
  if (mode === "off") return;

  const canvas = document.createElement("canvas");
  canvas.className = "bg-fx bg-" + mode;
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true });
  if (!gl) return; // WebGL yoxdursa, sadə fon qalır
  document.body.prepend(canvas);

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DITHER = mode === "dither";
  const DOT = 2;          // dither nöqtəsinin ölçüsü (CSS piksel)
  const RIPPLES = 4;

  const VERT = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 u_res, u_mouse, u_vel;
uniform float u_time, u_scroll, u_dither, u_dev, u_gain, u_inkA, u_hotA, u_center;
uniform vec3 u_ink, u_hot;
uniform vec3 u_rip[${RIPPLES}];

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x),
             mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0., a = .5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= .5; }
  return v;
}
// 8x8 Bayer matrisi (bit əməliyyatı olmadan)
float bayer2(vec2 a){ a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }
float bayer4(vec2 a){ return bayer2(.5 * a) * .25 + bayer2(a); }
float bayer8(vec2 a){ return bayer4(.5 * a) * .25 + bayer2(a) + 1. / 128.; } // 0 həddi olmasın

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / u_res.y;
  vec2 m = u_mouse / u_res.y;
  float dm = distance(uv, m);

  // siçan tüstünü hərəkət istiqamətində itələyir
  vec2 p = uv - u_vel * exp(-dm * dm * 14.) * .09;

  // klik dalğaları
  float ring = 0.;
  for (int i = 0; i < ${RIPPLES}; i++) {
    vec3 r = u_rip[i];
    float age = u_time - r.z;
    if (age > 0. && age < 2.6) {
      vec2 dv = uv - r.xy / u_res.y;
      float d = length(dv);
      float fade = 1. - age / 2.6;
      float w = exp(-pow((d - age * .5) * 16., 2.)) * fade * fade;
      p += dv / (d + 1e-4) * w * .035;
      ring += w;
    }
  }

  p = p * 1.35 + vec2(0., -u_scroll);
  float t = u_time * .03;

  // domain warping: tüstünün burulması
  vec2 q = vec2(fbm(p + vec2(0., t)), fbm(p + vec2(5.2, 1.3) - t));
  vec2 r = vec2(fbm(p + 3.6 * q + vec2(1.7, 9.2) + 1.4 * t),
                fbm(p + 3.6 * q + vec2(8.3, 2.8) - 1.1 * t));
  float f = fbm(p + 3.8 * r);
  float dens = smoothstep(.38, .95, f * f * 1.7 + .35 * length(r) - .1);
  float vein = smoothstep(.55, .9, length(q) * f * 1.4);

  // fənər
  float lamp = exp(-dm * dm * 7.);
  float core = exp(-dm * dm * 30.);

  // mətn olan orta zolaqda fon bir az sakit olur
  float edge = smoothstep(.1, .45, abs(frag.x / u_res.x - .5));
  float ambient = .3 * mix(u_center, 1., edge);

  float ink = (dens * (ambient + .9 * lamp) + vein * .25 * lamp) * u_dev;
  float hot = (dens * core * 1.1 + vein * core * .6 + ring * (.35 + dens * .8)) * u_dev;

  vec3 col; float a;
  if (u_dither > .5) {
    // iki lövhəli risograf çapı: qırmızı lövhə bir az sürüşük çap olunur
    float inkOn = step(bayer8(frag), ink * u_gain);
    float hotOn = step(bayer8(frag + vec2(3., 5.)), hot * u_gain * .9);
    float ai = inkOn * u_inkA, ah = hotOn * u_hotA;
    a = ah + ai * (1. - ah);
    col = (u_hot * ah + u_ink * ai * (1. - ah)) / max(a, 1e-4);
  } else {
    float ai = clamp(ink * u_inkA * 1.05, 0., 1.);
    float ah = clamp(hot * u_hotA * .45, 0., 1.);
    a = ah + ai * (1. - ah);
    col = (u_hot * ah + u_ink * ai * (1. - ah)) / max(a, 1e-4);
    a += (hash(frag + fract(u_time)) - .5) * .02;
  }
  a = clamp(a, 0., 1.);
  gl_FragColor = vec4(col * a, a);
}`;

  function sh(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(s)); return null; }
    return s;
  }
  const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) { canvas.remove(); return; }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.remove(); return; }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ["u_res", "u_mouse", "u_vel", "u_time", "u_scroll", "u_dither", "u_dev", "u_gain", "u_inkA", "u_hotA",
   "u_center", "u_ink", "u_hot", "u_rip"].forEach((n) => (U[n] = gl.getUniformLocation(prog, n)));

  function hex3(c, d) {
    c = (c || "").trim();
    if (c[0] !== "#") c = d;
    let h = c.slice(1);
    if (h.length === 3) h = h.split("").map((x) => x + x).join("");
    const n = parseInt(h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const light = document.documentElement.dataset.theme === "paper";
    gl.uniform3fv(U.u_ink, hex3(cs.getPropertyValue("--chalk"), "#ece4d2"));
    gl.uniform3fv(U.u_hot, hex3(cs.getPropertyValue("--blood-2"), "#ff2a44"));
    gl.uniform1f(U.u_dither, DITHER ? 1 : 0);
    gl.uniform1f(U.u_gain, light ? 0.72 : 0.62);          // nöqtə sıxlığı
    gl.uniform1f(U.u_inkA, DITHER ? (light ? 0.26 : 0.34) : (light ? 0.30 : 0.26)); // krem nöqtələrin şəffaflığı
    gl.uniform1f(U.u_hotA, light ? 0.6 : 0.7);             // qırmızı nöqtələrin şəffaflığı
  }

  let W = 0, H = 0, RW = 0, RH = 0, S = 1;
  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    S = DITHER ? 1 / DOT : 0.5 * Math.min(window.devicePixelRatio || 1, 2);
    RW = Math.max(1, Math.ceil(W * S)); RH = Math.max(1, Math.ceil(H * S));
    canvas.width = RW; canvas.height = RH;
    gl.viewport(0, 0, RW, RH);
    gl.uniform2f(U.u_res, RW, RH);
    gl.uniform1f(U.u_center, W < 700 ? 0.5 : 0.7);  // mətn zolağının sakitliyi (1 = fərq yoxdur)
    if (reduced) frame(performance.now());
  }

  // ---- giriş: fənər, sürət, dalğalar, scroll ----
  const lamp = { x: 0.7, y: 0.35, tx: 0.7, ty: 0.35, vx: 0, vy: 0 };
  let mouseAt = -1e9;
  const rip = new Float32Array(RIPPLES * 3).fill(-100);
  let ripI = 0;
  let simT = 0, lastNow = 0, dev = reduced ? 1 : 0;
  let scrollY = window.scrollY || 0, scrollV = 0;

  window.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    lamp.tx = e.clientX / W; lamp.ty = e.clientY / H; mouseAt = performance.now();
  }, { passive: true });
  window.addEventListener("pointerdown", (e) => {
    rip[ripI * 3] = e.clientX * S; rip[ripI * 3 + 1] = (H - e.clientY) * S; rip[ripI * 3 + 2] = simT;
    ripI = (ripI + 1) % RIPPLES;
    if (e.pointerType !== "mouse") { lamp.tx = e.clientX / W; lamp.ty = e.clientY / H; mouseAt = performance.now(); }
  }, { passive: true });

  function frame(now) {
    const dt = Math.min(0.05, (now - (lastNow || now)) / 1000);
    lastNow = now;
    const wall = now / 1000;

    // scroll sürəti tüstünü sürətləndirir
    const sy = window.scrollY || 0;
    scrollV = scrollV * 0.9 + (dt > 0 ? Math.abs(sy - scrollY) / Math.max(1, H) / dt : 0) * 0.1;
    scrollY = sy;
    simT += dt * (1 + Math.min(4, scrollV * 2.5));

    // siçan yoxdursa fənər öz-özünə gəzir
    if (now - mouseAt > 4000) {
      lamp.tx = 0.5 + 0.32 * Math.sin(wall * 0.13); lamp.ty = 0.45 + 0.25 * Math.sin(wall * 0.19 + 1.3);
    }
    const k = reduced ? 1 : 1 - Math.pow(0.0001, dt); // kadr sürətindən asılı olmayan yumşaq izləmə
    const px = lamp.x, py = lamp.y;
    lamp.x += (lamp.tx - lamp.x) * k; lamp.y += (lamp.ty - lamp.y) * k;
    if (dt > 0) {
      const ar = W / H;
      const ivx = (lamp.x - px) / dt * ar, ivy = -(lamp.y - py) / dt;
      lamp.vx = lamp.vx * 0.85 + ivx * 0.15; lamp.vy = lamp.vy * 0.85 + ivy * 0.15;
      const mag = Math.hypot(lamp.vx, lamp.vy);
      if (mag > 2.5) { lamp.vx *= 2.5 / mag; lamp.vy *= 2.5 / mag; }
    }

    // giriş "aşkarlanma" effekti
    if (dev < 1) dev = Math.min(1, dev + dt / 1.8);
    const devE = 1 - Math.pow(1 - dev, 3);

    gl.uniform1f(U.u_time, reduced ? 40 : simT);
    gl.uniform1f(U.u_dev, devE);
    gl.uniform1f(U.u_scroll, sy / Math.max(1, H) * 0.35);
    gl.uniform2f(U.u_mouse, lamp.x * RW, (1 - lamp.y) * RH);
    gl.uniform2f(U.u_vel, reduced ? 0 : lamp.vx, reduced ? 0 : lamp.vy);
    gl.uniform3fv(U.u_rip, rip);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  let raf = 0, running = false, lastDraw = 0;
  function loop(now) {
    // ~40 fps kifayətdir: batareyaya qənaət
    if (now - lastDraw > 24) { lastDraw = now; frame(now); }
    raf = requestAnimationFrame(loop);
  }
  function start() { if (!running && !reduced) { running = true; lastNow = 0; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }

  readColors();
  resize();
  let rt = 0;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(resize, 120); });
  if (reduced) window.addEventListener("scroll", () => frame(performance.now()), { passive: true });
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  new MutationObserver(() => { readColors(); if (reduced) frame(performance.now()); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  start();
})();
