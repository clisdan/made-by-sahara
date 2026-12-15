// Made by Sahara: solid 3D soap bar, drawn with WebGL (no libraries).
// Each soap has a small data file in assets/3d/<slug>.js holding the product
// photo (as an embedded image, so it also works when the page is opened as a
// file) and the outline of the bar. The outline is extruded into a solid bar
// with rounded edges; the sides take their colour from the edge of the photo.

(function () {
  const BEVEL = 0.05;        // radius of the rounded edges (bar height = 1)
  const BEVEL_STEPS = 6;
  const DEPTH = 0.42;        // bar thickness relative to its height
  const MAX_YAW = 72;
  const MAX_PITCH = 62;
  const HOLD_MS = 1800;

  const VERT = `
    attribute vec3 aPos; attribute vec3 aNormal; attribute vec2 aUV; attribute float aKind; attribute vec3 aExtra;
    uniform mat4 uProj; uniform mat4 uModel;
    varying vec3 vNormal; varying vec2 vUV; varying float vKind; varying vec3 vLocal; varying vec3 vExtra;
    void main() {
      vNormal = mat3(uModel) * aNormal;
      vUV = aUV; vKind = aKind; vLocal = aPos; vExtra = aExtra;
      gl_Position = uProj * uModel * vec4(aPos, 1.0);
    }`;
  const FRAG = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform sampler2D uTex;
    uniform vec3 uSeed;
    varying vec3 vNormal; varying vec2 vUV; varying float vKind; varying vec3 vLocal; varying vec3 vExtra;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise(vec3 p) {
      vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      float a = hash(i), b = hash(i + vec3(1,0,0)), c = hash(i + vec3(0,1,0)), d = hash(i + vec3(1,1,0));
      float e = hash(i + vec3(0,0,1)), g = hash(i + vec3(1,0,1)), h = hash(i + vec3(0,1,1)), k = hash(i + vec3(1,1,1));
      return mix(mix(mix(a,b,f.x), mix(c,d,f.x), f.y), mix(mix(e,g,f.x), mix(h,k,f.x), f.y), f.z);
    }
    void main() {
      vec3 n = normalize(vNormal);
      vec3 key = normalize(vec3(-0.45, 0.65, 0.75));
      vec3 fill = normalize(vec3(0.7, -0.2, 0.5));
      vec3 viewDir = vec3(0.0, 0.0, 1.0);
      float diffuse = max(dot(n, key), 0.0);
      float soft = max(dot(n, fill), 0.0);
      float spec = pow(max(dot(n, normalize(key + viewDir)), 0.0), 28.0);
      vec3 base = texture2D(uTex, vUV).rgb;
      vec3 warm = vec3(1.0, 0.97, 0.92);
      vec3 colour;
      if (vKind < 0.5) {
        colour = base * (0.84 + 0.2 * diffuse + 0.05 * soft) * warm + spec * 0.05;
      } else {
        float rough = clamp(vExtra.x, 0.0, 1.0);
        float h = vExtra.y;
        // Hand-cut top: mottled colour, pale crumbs, dark specks, shadowed crevices.
        float mottle = noise(vLocal * 9.0) * 0.6 + noise(vLocal * 21.0) * 0.4;
        float crumbs = smoothstep(0.70, 0.78, noise(vLocal * 34.0 + 4.0)) * smoothstep(0.35, 0.8, h);
        float specks = smoothstep(0.80, 0.86, noise(vLocal * 70.0 + 19.0));
        vec3 top = base * mix(0.8, 1.15, mottle);
        top = mix(top, mix(base, vec3(0.94, 0.92, 0.88), 0.7), crumbs * 0.75);
        top = mix(top, base * 0.45, specks * 0.5);
        top *= mix(0.62, 1.06, smoothstep(0.0, 0.7, h));
        float grain = (hash(floor(vLocal * 420.0)) - 0.5) * 0.05;
        // Flat bottom: marbled blotches, pale chunks, dark pores and tiny pits.
        float bottom = clamp(vExtra.z, 0.0, 1.0);
        vec3 q = vLocal * vec3(1.0, 1.0, 1.6) + uSeed;
        float warp = noise(q * 3.0);
        float marble = noise(q * 4.5 + warp * 3.0) * 0.55 + noise(q * 11.0 + warp * 2.0) * 0.3 + noise(q * 27.0) * 0.15;
        float chunk = smoothstep(0.7, 0.8, noise(q * 11.0 + warp * 3.0 + 9.0) * 0.7 + noise(q * 29.0 + 2.0) * 0.3);
        float pores = smoothstep(0.78, 0.84, noise(q * 95.0 + 3.0)) + smoothstep(0.8, 0.86, noise(q * 48.0 + 31.0)) * 0.6;
        float pit = smoothstep(0.83, 0.9, noise(q * 26.0 + 57.0));
        vec3 soft3 = texture2D(uTex, vUV, 6.0).rgb; // blurred soap colour, no streaks
        vec3 under = soft3 * mix(0.74, 1.18, marble);
        under = mix(under, mix(soft3, vec3(0.95, 0.93, 0.88), 0.75), chunk * 0.8);
        under = mix(under, soft3 * 0.38, clamp(pores, 0.0, 1.0) * 0.55);
        under *= 1.0 - pit * 0.22;
        vec3 surface = mix(mix(base, under, bottom), top, rough);
        float lightMix = mix(0.5, 0.42, rough);
        colour = surface * (lightMix + 0.55 * diffuse + 0.14 * soft + grain) * warm
          + spec * (mix(0.07, 0.03, rough) + bottom * 0.08);
      }
      gl_FragColor = vec4(colour, 1.0);
    }`;

  // ---------- small maths helpers ----------
  function perspective(fovY, aspect, near, far) {
    const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function modelMatrix(yawDeg, pitchDeg, lift, distance) {
    const y = yawDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
    const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
    // Rx(pitch) * Ry(yaw), then translate (column-major)
    return new Float32Array([
      cy, sp * sy, -cp * sy, 0,
      0, cp, sp, 0,
      sy, -sp * cy, cp * cy, 0,
      0, lift, -distance, 1,
    ]);
  }

  // ---------- geometry ----------
  function signedArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }
  function triangulate(pts) {
    // Ear clipping for a simple counter-clockwise polygon.
    const idx = pts.map((_, i) => i);
    const tris = [];
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
    let guard = 0;
    while (idx.length > 3 && guard < 20000) {
      guard += 1;
      let clipped = false;
      for (let i = 0; i < idx.length; i += 1) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
        const a = pts[ia], b = pts[ib], c = pts[ic];
        if (cross(a, b, c) <= 1e-9) continue;
        let ear = true;
        for (const j of idx) {
          if (j === ia || j === ib || j === ic) continue;
          if (inside(pts[j], a, b, c)) { ear = false; break; }
        }
        if (!ear) continue;
        tris.push(ia, ib, ic);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) idx.splice(0, 1); // degenerate spot: skip a vertex rather than hang
    }
    if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
    return tris;
  }

  // ---------- seeded noise for the hand-cut, craggy tops ----------
  function makeNoise(seedText) {
    let seed = 2166136261;
    for (const ch of seedText) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const table = new Float32Array(512);
    for (let i = 0; i < 512; i += 1) table[i] = rand();
    const lattice = (x, y) => table[((x * 73856093) ^ (y * 19349663)) & 511];
    const smooth = (t) => t * t * (3 - 2 * t);
    const value = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
      const a = lattice(xi, yi), b = lattice(xi + 1, yi), c = lattice(xi, yi + 1), d = lattice(xi + 1, yi + 1);
      return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
    };
    // Chiselled facets: the top breaks into chunks, each a tilted flat-ish plane
    // at its own height (like the hand-cut tops in the shop's photos).
    const cells = [];
    for (let i = 0; i < 46; i += 1) {
      cells.push({
        x: rand() * 1.8 - 0.9, z: rand() * 0.56 - 0.28,
        h: rand(), gx: (rand() - 0.5) * 5, gz: (rand() - 0.5) * 7,
      });
    }
    return function height(x, z) {
      let best = 1e9, second = 1e9, cell = cells[0];
      for (const c of cells) {
        const d = (x - c.x) ** 2 + ((z - c.z) * 1.6) ** 2;
        if (d < best) { second = best; best = d; cell = c; } else if (d < second) { second = d; }
      }
      let h = cell.h * 0.75 + cell.gx * (x - cell.x) * 0.12 + cell.gz * (z - cell.z) * 0.12;
      // small crevices along the breaks between chunks
      const edge = Math.sqrt(second) - Math.sqrt(best);
      h -= Math.max(0, 0.03 - edge) * 6;
      // fine crumbly roughness
      h += (value(x * 26 + 3, z * 26 + 9) - 0.5) * 0.22 + (value(x * 55, z * 55 + 4) - 0.5) * 0.1;
      return Math.max(0, Math.min(1, h + 0.15));
    };
  }

  function buildBar(data, slug) {
    const { aspect, outline } = data;
    let uv = [];
    // Double the outline resolution so the craggy top has detail.
    for (let i = 0; i < outline.length; i += 2) {
      const j = (i + 2) % outline.length;
      uv.push([outline[i], outline[i + 1]]);
      uv.push([(outline[i] + outline[j]) / 2, (outline[i + 1] + outline[j + 1]) / 2]);
    }
    let pts = uv.map(([u, v]) => [(u - 0.5) * aspect, 0.5 - v]);
    if (signedArea(pts) < 0) { pts = pts.reverse(); uv = uv.reverse(); }
    const n = pts.length;

    const normals = pts.map((_, i) => {
      const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n];
      const nx = (b[1] - a[1]) + (c[1] - b[1]);
      const ny = -(b[0] - a[0]) - (c[0] - b[0]);
      const len = Math.hypot(nx, ny) || 1;
      return [nx / len, ny / len];
    });
    // Smooth the "facing up" mask along the outline so the rough area blends in.
    const rawTop = normals.map(([, ny]) => Math.min(1, Math.max(0, (ny - 0.3) / 0.45)));
    const topMask = rawTop.map((_, i) => {
      let s = 0;
      for (let k = -4; k <= 4; k += 1) s += rawTop[(i + k + n) % n];
      return s / 9;
    });
    const rawBottom = normals.map(([, ny]) => Math.min(1, Math.max(0, (-ny - 0.3) / 0.45)));
    const bottomMask = rawBottom.map((_, i) => {
      let s = 0;
      for (let k = -4; k <= 4; k += 1) s += rawBottom[(i + k + n) % n];
      return s / 9;
    });
    const toUV = (x, y) => [x / aspect + 0.5, 0.5 - y];
    const height = makeNoise(slug || "soap");
    const AMP = 0.11;

    const positions = [], analytic = [], uvs = [], kinds = [], extras = [], indices = [];
    const half = DEPTH / 2;
    const rings = [];
    const steps = [];
    for (let s = BEVEL_STEPS; s >= 0; s -= 1) steps.push({ t: (s / BEVEL_STEPS) * Math.PI / 2, side: 1, band: 0 });
    const BAND = 26;
    for (let s = 1; s < BAND; s += 1) steps.push({ t: 0, side: 0, band: s / BAND });
    for (let s = 0; s <= BEVEL_STEPS; s += 1) steps.push({ t: (s / BEVEL_STEPS) * Math.PI / 2, side: -1, band: 1 });

    for (const { t, side, band } of steps) {
      rings.push(positions.length / 3);
      const inset = BEVEL * (1 - Math.cos(t));
      const z = side === 0
        ? (half - BEVEL) * (1 - 2 * band)
        : side * (half - BEVEL + BEVEL * Math.sin(t));
      // Crags fade out right at the front and back edges, so the photo's own outline stays true.
      const zf = (z + half) / DEPTH;
      const edgeFade = Math.min(1, Math.min(zf, 1 - zf) / 0.16) * Math.cos(t);
      for (let i = 0; i < n; i += 1) {
        const [nx, ny] = normals[i];
        const rough = topMask[i] * edgeFade;
        const h = rough > 0.001 ? height(pts[i][0], z) : 0;
        const lift = rough * (h - 0.35) * AMP;
        const x = pts[i][0] - nx * inset + nx * lift;
        const y = pts[i][1] - ny * inset + ny * lift;
        positions.push(x, y, z);
        analytic.push(nx * Math.cos(t), ny * Math.cos(t), (side || 0) * Math.sin(t));
        const edge = toUV(pts[i][0] - nx * 0.025, pts[i][1] - ny * 0.025);
        const face = toUV(x, y);
        const k = side > 0 ? Math.sin(t) : 0;
        // On the rough top, sample the soap a little further into the photo toward the
        // middle of the bar so the colour wanders instead of streaking front to back.
        const mid = 1 - Math.abs(2 * zf - 1);
        const wander = rough * mid;
        const du = (height(pts[i][0] * 0.7 + 3.1, z * 0.7) - 0.5) * 0.05 * wander;
        const under = bottomMask[i] * mid * Math.cos(t);
        const dv = (0.03 + 0.09 * height(pts[i][0] * 1.3, z * 1.3 + 7.7)) * wander
          - (0.02 + 0.07 * height(pts[i][0] * 1.7 + 5.3, z * 1.7)) * under;
        uvs.push(edge[0] + (face[0] - edge[0]) * k + du, edge[1] + (face[1] - edge[1]) * k + dv);
        kinds.push(1);
        const faceFade = Math.cos(t) * Math.min(1, Math.min(zf, 1 - zf) / 0.06);
        extras.push(topMask[i] * faceFade, h, bottomMask[i] * faceFade);
      }
    }
    for (let r = 0; r < rings.length - 1; r += 1) {
      const a = rings[r], b = rings[r + 1];
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        indices.push(a + i, b + i, a + j, a + j, b + i, b + j);
      }
    }

    // Lighting normals from the actual (bumpy) surface.
    const wallCount = positions.length / 3;
    const norms = new Float32Array(wallCount * 3);
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3;
      const ux = positions[ib] - positions[ia], uy = positions[ib + 1] - positions[ia + 1], uz = positions[ib + 2] - positions[ia + 2];
      const vx = positions[ic] - positions[ia], vy = positions[ic + 1] - positions[ia + 1], vz = positions[ic + 2] - positions[ia + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      for (const v of [ia, ib, ic]) { norms[v] += cx; norms[v + 1] += cy; norms[v + 2] += cz; }
    }
    for (let v = 0; v < wallCount; v += 1) {
      const o = v * 3;
      let x = norms[o], y = norms[o + 1], z = norms[o + 2];
      const len = Math.hypot(x, y, z) || 1;
      x /= len; y /= len; z /= len;
      if (x * analytic[o] + y * analytic[o + 1] + z * analytic[o + 2] < 0) { x = -x; y = -y; z = -z; }
      norms[o] = x; norms[o + 1] = y; norms[o + 2] = z;
    }
    const allNorms = Array.from(norms);

    // Front and back faces use the inset outline.
    const insetPts = pts.map((p, i) => [p[0] - normals[i][0] * BEVEL, p[1] - normals[i][1] * BEVEL]);
    const tris = triangulate(insetPts);
    for (const [z, nz, kind] of [[half, 1, 0], [-half, -1, 1]]) {
      const base = positions.length / 3;
      insetPts.forEach(([x, y]) => {
        positions.push(x, y, z);
        allNorms.push(0, 0, nz);
        const [u, v] = toUV(x, y);
        uvs.push(u, v);
        kinds.push(kind);
        extras.push(0, 0, 0);
      });
      for (let i = 0; i < tris.length; i += 3) {
        if (nz > 0) indices.push(base + tris[i], base + tris[i + 1], base + tris[i + 2]);
        else indices.push(base + tris[i], base + tris[i + 2], base + tris[i + 1]);
      }
    }
    return {
      positions: new Float32Array(positions), normals: new Float32Array(allNorms),
      uvs: new Float32Array(uvs), kinds: new Float32Array(kinds), extras: new Float32Array(extras),
      indices: new Uint16Array(indices), width: aspect,
    };
  }

  // ---------- data loading ----------
  const pending = {};
  function loadSoap(slug) {
    const cache = window.SAHARA_SOAPS || {};
    if (cache[slug]) return Promise.resolve(cache[slug]);
    if (pending[slug]) return pending[slug];
    pending[slug] = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `assets/3d/${slug}.js`;
      script.onload = () => (window.SAHARA_SOAPS?.[slug] ? resolve(window.SAHARA_SOAPS[slug]) : reject());
      script.onerror = () => { delete pending[slug]; reject(new Error("missing soap data")); };
      document.head.append(script);
    });
    return pending[slug];
  }
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  // ---------- the viewer ----------
  window.createSoapViewer3D = function createSoapViewer3D(stage, options = {}) {
    const canvas = document.createElement("canvas");
    canvas.className = "soap-canvas";
    const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true })
      || canvas.getContext("experimental-webgl");
    if (!gl) return null;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    let program;
    try {
      program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link failed");
    } catch {
      return null;
    }
    gl.useProgram(program);
    const loc = {
      pos: gl.getAttribLocation(program, "aPos"), normal: gl.getAttribLocation(program, "aNormal"),
      uv: gl.getAttribLocation(program, "aUV"), kind: gl.getAttribLocation(program, "aKind"), extra: gl.getAttribLocation(program, "aExtra"),
      proj: gl.getUniformLocation(program, "uProj"), model: gl.getUniformLocation(program, "uModel"),
      tex: gl.getUniformLocation(program, "uTex"), seed: gl.getUniformLocation(program, "uSeed"),
    };
    const buffers = { pos: gl.createBuffer(), normal: gl.createBuffer(), uv: gl.createBuffer(), kind: gl.createBuffer(), extra: gl.createBuffer(), index: gl.createBuffer() };
    const texture = gl.createTexture();
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);

    const shadow = document.createElement("div");
    shadow.className = "bar-shadow";
    stage.append(shadow, canvas);

    let mesh = null, showToken = 0;
    let yaw = -20, pitch = -8, lift = 0;
    let manualYaw = 0, manualPitch = 0, idleWeight = 1, holdUntil = 0;
    let dragging = false, pointerId = null, lastX = 0, lastY = 0;
    let running = false, raf = 0, start = performance.now();
    const reduce = () => (options.reduceMotion ? options.reduceMotion() : false);
    const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

    function upload(buffer, data, attrib, size) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(attrib);
      gl.vertexAttribPointer(attrib, size, gl.FLOAT, false, 0, 0);
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
    }

    function draw() {
      if (!mesh) return;
      resize();
      const aspect = canvas.width / canvas.height;
      const fov = 30 * Math.PI / 180;
      // Keep the bar comfortably inside the frame on narrow or wide stages.
      const needH = 1.4, needW = Math.max(mesh.width, 1) * 1.45;
      const distance = Math.max(needH, needW / aspect) / (2 * Math.tan(fov / 2));
      gl.uniformMatrix4fv(loc.proj, false, perspective(fov, aspect, 0.1, 20));
      gl.uniformMatrix4fv(loc.model, false, modelMatrix(yaw, -pitch, lift / 120, distance));
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      shadow.style.transform = `translateX(${(yaw * 0.3).toFixed(1)}px) scale(${(1 + lift / 70).toFixed(3)}, 1)`;
      shadow.style.opacity = (0.5 + lift / 40).toFixed(3);
    }

    function tick(now) {
      const t = (now - start) / 1000;
      if (!dragging && now > holdUntil) idleWeight = Math.min(1, idleWeight + 0.01);
      const still = reduce();
      const idleYaw = still ? -24 : -16 + Math.sin(t * 0.42) * 26;
      const idlePitch = still ? -10 : -10 + Math.sin(t * 0.31) * 5;
      const targetYaw = idleYaw * idleWeight + manualYaw * (1 - idleWeight);
      const targetPitch = idlePitch * idleWeight + manualPitch * (1 - idleWeight);
      const ease = dragging ? 0.35 : 0.07;
      yaw += (targetYaw - yaw) * ease;
      pitch += (targetPitch - pitch) * ease;
      lift = still ? 0 : Math.sin(t * 0.9) * 5 - 4;
      draw();
      if (running) raf = requestAnimationFrame(tick);
    }

    function takeControl() {
      manualYaw = yaw;
      manualPitch = pitch;
      idleWeight = 0;
      stage.classList.add("was-touched");
    }
    stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      dragging = true;
      pointerId = event.pointerId;
      stage.setPointerCapture?.(pointerId);
      lastX = event.clientX;
      lastY = event.clientY;
      takeControl();
      stage.classList.add("is-dragging");
    });
    stage.addEventListener("pointermove", (event) => {
      if (!dragging || event.pointerId !== pointerId) return;
      manualYaw = clamp(manualYaw + (event.clientX - lastX) * 0.45, MAX_YAW);
      manualPitch = clamp(manualPitch - (event.clientY - lastY) * 0.35, MAX_PITCH);
      lastX = event.clientX;
      lastY = event.clientY;
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      holdUntil = performance.now() + HOLD_MS;
      stage.classList.remove("is-dragging");
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("keydown", (event) => {
      const steps = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] };
      const step = steps[event.key];
      if (!step) return;
      event.preventDefault();
      if (idleWeight > 0) takeControl();
      manualYaw = clamp(manualYaw + step[0], MAX_YAW);
      manualPitch = clamp(manualPitch + step[1], MAX_PITCH);
      holdUntil = performance.now() + HOLD_MS * 2;
    });

    return {
      async show(slug, name) {
        const token = ++showToken;
        stage.setAttribute("aria-label", `${name} soap in 3D. Drag, or use the arrow keys, to turn it.`);
        stage.classList.add("is-loading");
        try {
          const data = await loadSoap(slug);
          const img = await loadImage(data.tex);
          if (token !== showToken) return;
          const bar = buildBar(data, slug);
          upload(buffers.pos, bar.positions, loc.pos, 3);
          upload(buffers.normal, bar.normals, loc.normal, 3);
          upload(buffers.uv, bar.uvs, loc.uv, 2);
          upload(buffers.kind, bar.kinds, loc.kind, 1);
          upload(buffers.extra, bar.extras, loc.extra, 3);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bar.indices, gl.STATIC_DRAW);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.uniform1i(loc.tex, 0);
          let hsh = 7;
          for (const ch of slug) hsh = (hsh * 31 + ch.charCodeAt(0)) % 100003;
          gl.uniform3f(loc.seed, (hsh % 97) / 9.7, (hsh % 89) / 8.9, (hsh % 83) / 8.3);
          mesh = { count: bar.indices.length, width: bar.width };
          stage.classList.remove("is-loading", "no-3d");
          draw();
        } catch {
          if (token !== showToken) return;
          mesh = null;
          stage.classList.remove("is-loading");
          stage.classList.add("no-3d"); // the flat photo shows instead
        }
      },
      play() {
        if (running) return;
        running = true;
        start = performance.now();
        idleWeight = 1;
        yaw = -38;
        pitch = -16;
        raf = requestAnimationFrame(tick);
      },
      stop() {
        running = false;
        cancelAnimationFrame(raf);
      },
    };
  };
})();
