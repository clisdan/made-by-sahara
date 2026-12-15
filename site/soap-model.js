// Made by Sahara: hand-cut soap models for the product dialog.
// Each soap has a data file in assets/models/<slug>.js with its texture sheet
// (front, right side, back / left side, top, bottom, as an embedded image so it
// also works when the page is opened as a file) and a height map of its
// hand-cut top. The bar is drawn on a plain 2D canvas, so no WebGL is needed.

(function () {
  const DEPTH = 0.225, HALF_H = 0.5, RADIUS = 0.033;
  const START_YAW = 16, START_PITCH = 10;
  // Same feel as the earlier preview: it turns and tilts within limits, so the
  // label side stays the star, and it sways and floats gently when left alone.
  const MAX_YAW = 72, MAX_PITCH = 62;
  const HOLD_MS = 1800;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mix = (a, b, f) => a + (b - a) * f;

  const loading = new Map();
  function loadModel(slug) {
    if (window.SAHARA_MODELS?.[slug]) return Promise.resolve(window.SAHARA_MODELS[slug]);
    if (!loading.has(slug)) {
      loading.set(slug, new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = `assets/models/${slug}.js`;
        script.onload = () => (window.SAHARA_MODELS?.[slug] ? resolve(window.SAHARA_MODELS[slug]) : reject(new Error("no model")));
        script.onerror = () => { loading.delete(slug); reject(new Error("model failed")); };
        document.head.append(script);
      }));
    }
    return loading.get(slug);
  }

  // Build the rounded solid with the hand-cut relief on top.
  function buildMesh(model) {
    const width = model.width;
    const heights = new Int8Array(Uint8Array.from(atob(model.heightMap), (c) => c.charCodeAt(0)).buffer);
    const ridge = (x, z) => {
      const u = clamp((x / width + 1) * 32, 0, 64), t = clamp((1 - z / DEPTH) * 15, 0, 30);
      const i = Math.floor(u), j = Math.floor(t), next = Math.min(i + 1, 64);
      const row = (k) => mix(heights[k * 65 + i], heights[k * 65 + next], u - i);
      return mix(row(j), row(Math.min(j + 1, 30)), t - j) / 420;
    };
    const points = [], triangles = [];
    function addFace(face, cols, rows) {
      const start = points.length;
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const u = i / cols, v = j / rows, a = 2 * u - 1, b = 1 - 2 * v;
        let [x, y, z] = [
          [a * width, b * HALF_H, DEPTH], [width, b * HALF_H, -a * DEPTH],
          [-a * width, b * HALF_H, -DEPTH], [-width, b * HALF_H, a * DEPTH],
          [a * width, HALF_H, b * -DEPTH], [a * width, -HALF_H, b * DEPTH],
        ][face];
        const core = [clamp(x, -width + RADIUS, width - RADIUS), clamp(y, -HALF_H + RADIUS, HALF_H - RADIUS), clamp(z, -DEPTH + RADIUS, DEPTH - RADIUS)];
        const dx = x - core[0], dy = y - core[1], dz = z - core[2], scale = RADIUS / (Math.hypot(dx, dy, dz) || 1);
        x = core[0] + dx * scale; y = core[1] + dy * scale; z = core[2] + dz * scale;
        const topWeight = clamp((y - 0.205) / (0.5 - 0.205), 0, 1);
        y += ridge(x, z) * topWeight;
        points.push([x, y, z, u, v]);
      }
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const a = start + j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
        for (const ids of [[a, c, b], [b, c, d]]) {
          const [p, q, r] = ids.map((k) => points[k]);
          const ab = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], ac = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
          const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
          const len = Math.hypot(...n) || 1;
          triangles.push({ ids, face, n: [n[0] / len, n[1] / len, n[2] / len] });
        }
      }
    }
    [0, 1, 2, 3, 4, 5].forEach((f) => addFace(f, f === 1 || f === 3 ? 20 : 54, f === 4 ? 28 : f === 5 ? 8 : 20));
    return { points, triangles };
  }

  // Download, build and decode one soap so it is ready to draw. Each soap is
  // only prepared once; calling this again returns the same promise.
  const prepared = new Map();
  function prepare(slug) {
    if (!prepared.has(slug)) {
      prepared.set(slug, (async () => {
        const model = await loadModel(slug);
        if (!model.mesh) model.mesh = buildMesh(model);
        if (!model.texture) model.texture = await loadTexture(model.tex);
        return model;
      })().catch((error) => { prepared.delete(slug); throw error; }));
    }
    return prepared.get(slug);
  }
  window.prepareSoapModel = prepare;

  async function loadTexture(src) {
    const picture = new Image();
    picture.src = src;
    await picture.decode();
    const sheet = document.createElement("canvas");
    sheet.width = picture.width;
    sheet.height = picture.height;
    const g = sheet.getContext("2d");
    g.drawImage(picture, 0, 0);
    return { pixels: g.getImageData(0, 0, sheet.width, sheet.height).data, texWidth: sheet.width, tileSize: sheet.width / 3 };
  }

  window.createSoapViewer3D = function createSoapViewer3D(stage, options = {}) {
    const canvas = document.createElement("canvas");
    canvas.className = "soap-canvas soap-model-canvas";
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || typeof ctx.getImageData !== "function") return null;
    stage.append(canvas);

    const reduce = () => (options.reduceMotion ? options.reduceMotion() : false);
    let current = null, ticket = 0;
    let yaw = START_YAW, pitch = START_PITCH, manualYaw = START_YAW, manualPitch = START_PITCH;
    let idleWeight = 1, holdUntil = 0, dragging = null;
    let running = false, raf = 0, start = performance.now(), lastDraw = 0, dirty = true, lift = 0;

    function draw() {
      if (!current) return;
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.65, 920 / box.width);
      const w = Math.max(1, Math.round(box.width * ratio)), h = Math.max(1, Math.round(box.height * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.clearRect(0, 0, w, h);
      const { points, triangles, pixels, texWidth, tileSize } = current;
      const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180;
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      const size = Math.min(w * 0.66, h * 0.72);
      const world = points.map(([x, y, z]) => {
        const forward = x * sa + z * ca;
        return [w * 0.5 + size * (x * ca - z * sa), h * 0.49 - lift * ratio - size * (y * cb - forward * sb), y * sb + forward * cb];
      });
      if (pitch >= 0) {
        const shadowWidth = size * (0.46 * Math.abs(ca) + 0.23 * Math.abs(sa) + 0.07);
        const floorY = h * 0.49 + size * HALF_H * cb;
        ctx.save();
        ctx.translate(w * 0.5 + size * 0.042, floorY + size * 0.022);
        ctx.scale(shadowWidth * (1 - lift / 90), size * (0.045 + 0.12 * sb));
        ctx.globalAlpha = Math.max(0.4, 1 - lift / 30);
        const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.35);
        shadow.addColorStop(0, "rgba(58, 46, 28, 0.28)");
        shadow.addColorStop(1, "rgba(58, 46, 28, 0)");
        ctx.fillStyle = shadow;
        ctx.fillRect(-1.4, -1.4, 2.8, 2.8);
        ctx.restore();
      }
      const frame = ctx.getImageData(0, 0, w, h), out = frame.data;
      const zBuffer = new Float32Array(w * h).fill(-Infinity);
      for (const { ids, face, n } of triangles) {
        const nf = n[0] * sa + n[2] * ca, nz = n[1] * sb + nf * cb;
        if (nz <= 0) continue;
        const nx = n[0] * ca - n[2] * sa, ny = n[1] * cb - nf * sb;
        const lighting = 0.83 + 0.2 * Math.max(0, -0.42 * nx + 0.65 * ny + 0.64 * nz) + 0.025 * nz;
        const [ia, ib, ic] = ids, p = world[ia], q = world[ib], r = world[ic];
        const den = (q[1] - r[1]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[1] - r[1]);
        if (Math.abs(den) < 0.001) continue;
        const minX = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0]))), maxX = Math.min(w - 1, Math.ceil(Math.max(p[0], q[0], r[0])));
        const minY = Math.max(0, Math.floor(Math.min(p[1], q[1], r[1]))), maxY = Math.min(h - 1, Math.ceil(Math.max(p[1], q[1], r[1])));
        const t0 = points[ia], t1 = points[ib], t2 = points[ic];
        const ox = (face % 3) * tileSize, oy = Math.floor(face / 3) * tileSize;
        for (let j = minY; j <= maxY; j++) for (let i = minX; i <= maxX; i++) {
          const dx = i + 0.5 - r[0], dy = j + 0.5 - r[1];
          const l = ((q[1] - r[1]) * dx + (r[0] - q[0]) * dy) / den, m = ((r[1] - p[1]) * dx + (p[0] - r[0]) * dy) / den, k = 1 - l - m;
          if (Math.min(k, l, m) < -0.0001) continue;
          const zi = p[2] * l + q[2] * m + r[2] * k, idx = j * w + i;
          if (zi < zBuffer[idx]) continue;
          zBuffer[idx] = zi;
          const tx = ox + Math.round((t0[3] * l + t1[3] * m + t2[3] * k) * (tileSize - 1));
          const ty = oy + Math.round((t0[4] * l + t1[4] * m + t2[4] * k) * (tileSize - 1));
          const src = 4 * (ty * texWidth + tx), dst = 4 * idx;
          out[dst] = pixels[src] * lighting;
          out[dst + 1] = pixels[src + 1] * lighting;
          out[dst + 2] = pixels[src + 2] * lighting;
          out[dst + 3] = 255;
        }
      }
      ctx.putImageData(frame, 0, 0);
      dirty = false;
    }

    function tick(now) {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      const still = reduce();
      if (!dragging && now > holdUntil && !still) idleWeight = Math.min(1, idleWeight + 0.008);
      const t = (now - start) / 1000;
      const idleYaw = still ? START_YAW + 8 : START_YAW + Math.sin(t * 0.42) * 26;
      const idlePitch = still ? START_PITCH : START_PITCH + Math.sin(t * 0.31) * 5;
      const targetYaw = still && idleWeight === 1 ? START_YAW + 8 : idleYaw * idleWeight + manualYaw * (1 - idleWeight);
      const targetPitch = still && idleWeight === 1 ? START_PITCH : idlePitch * idleWeight + manualPitch * (1 - idleWeight);
      const ease = dragging ? 0.35 : 0.07;
      const newLift = still ? 0 : Math.sin(t * 0.9) * 5 + 4;
      if (Math.abs(newLift - lift) > 0.05) { lift = newLift; dirty = true; }
      const ny = yaw + (targetYaw - yaw) * ease, np = pitch + (targetPitch - pitch) * ease;
      if (Math.abs(ny - yaw) > 0.02 || Math.abs(np - pitch) > 0.02) { yaw = ny; pitch = np; dirty = true; }
      // about 30 frames a second is plenty for a slow sway and kinder to phones
      if (dirty && (dragging || now - lastDraw > 32)) { lastDraw = now; draw(); }
    }

    function takeControl() {
      manualYaw = yaw;
      manualPitch = pitch;
      idleWeight = 0;
      stage.classList.add("was-touched");
    }
    stage.addEventListener("pointerdown", (event) => {
      if (!current || dragging || event.button !== 0) return;
      stage.setPointerCapture?.(event.pointerId);
      dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
      takeControl();
      stage.classList.add("is-dragging");
    });
    stage.addEventListener("pointermove", (event) => {
      if (!dragging || dragging.id !== event.pointerId) return;
      manualYaw = clamp(manualYaw - (event.clientX - dragging.x) * 0.45, -MAX_YAW, MAX_YAW);
      manualPitch = clamp(manualPitch + (event.clientY - dragging.y) * 0.35, -MAX_PITCH, MAX_PITCH);
      dragging.x = event.clientX;
      dragging.y = event.clientY;
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = null;
      holdUntil = performance.now() + HOLD_MS;
      stage.classList.remove("is-dragging");
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("lostpointercapture", endDrag);
    stage.addEventListener("keydown", (event) => {
      const steps = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] };
      const step = steps[event.key];
      if (!step || !current) return;
      event.preventDefault();
      if (idleWeight > 0) takeControl();
      manualYaw = clamp(manualYaw + step[0], -MAX_YAW, MAX_YAW);
      manualPitch = clamp(manualPitch + step[1], -MAX_PITCH, MAX_PITCH);
      holdUntil = performance.now() + HOLD_MS * 2;
      if (!running) { yaw = manualYaw; pitch = manualPitch; draw(); }
    });
    if (window.ResizeObserver) new ResizeObserver(() => { dirty = true; if (!running) draw(); }).observe(canvas);

    return {
      async show(slug, name) {
        const token = ++ticket;
        stage.setAttribute("aria-label", `${name} soap in 3D. Drag, or use the arrow keys, to turn and tilt it.`);
        stage.classList.add("is-loading");
        try {
          const model = await prepare(slug);
          if (token !== ticket) return;
          current = { ...model.mesh, ...model.texture };
          dirty = true;
          stage.classList.remove("is-loading", "no-3d");
          draw();
        } catch {
          if (token !== ticket) return;
          current = null;
          stage.classList.remove("is-loading");
          stage.classList.add("no-3d"); // the catalogue photo shows instead
        }
      },
      play() {
        if (running) return;
        running = true;
        start = performance.now();
        idleWeight = 1;
        yaw = 38;
        pitch = 16;
        dirty = true;
        raf = requestAnimationFrame(tick);
      },
      stop() {
        running = false;
        cancelAnimationFrame(raf);
      },
    };
  };
})();
