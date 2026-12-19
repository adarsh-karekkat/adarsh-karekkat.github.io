// Background: tracer particles advected by the superfluid flow of a triangular
// (Abrikosov) lattice of quantised vortices, seen in the co-rotating frame.
// Each tracer follows its own closed streamline around a vortex.
(function () {
  const canvas = document.getElementById('vortex-bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Tuning knobs
  const SPEED = 0.55;               // tracer speed (1 = original; smaller = slower)
  const TRAIL_SECONDS = 12;          // roughly how long a path stays visible before it is black again
  const HOP_AREA = 400000;          // one concurrent hopper allowed per this many px^2 (smaller = more)
  const HOP_RATE = 0.0;            // chance per frame of launching a new hop (larger = more frequent)

  // Trails fade by erasing a small fraction (3%) of their opacity every FADE_EVERY frames.
  // 8-bit rounding leaves a faint residue (opacity < ~6%) that never fades; the SVG
  // filter "trail-cut" in index.html hides it, so the background returns to true black.
  // ~62 fade steps take a fresh trail down to that residue.
  const FADE = 0.03, FADE_EVERY = Math.max(1, Math.round(TRAIL_SECONDS * 60 / 62));

  // gold vortex cores live on their own static layer, untouched by the fading
  const cores = document.createElement('canvas');
  cores.setAttribute('aria-hidden', 'true');
  cores.style.cssText = 'position:fixed;inset:0;z-index:-2;pointer-events:none';
  canvas.after(cores);
  const cctx = cores.getContext('2d');

  let W, H, dpr, vortices, particles, spacing, cut2, cells, nCx, raf, frame = 0, maxHop = 2;

  function setup() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = Math.max(window.innerHeight, screen.height || 0);
    for (const [c, x] of [[canvas, ctx], [cores, cctx]]) {
      c.width = W * dpr; c.height = H * dpr;
      c.style.width = W + 'px'; c.style.height = H + 'px';
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.clearRect(0, 0, W, H);

    // perfect triangular lattice, centred on the screen
    spacing = Math.max(120, Math.min(170, Math.sqrt(W * H / 80)));
    const dy = spacing * Math.sqrt(3) / 2, margin = 4 * spacing, cut = 3.2 * spacing;
    cut2 = cut * cut;
    vortices = [];
    const nRow = Math.ceil((H + 2 * margin) / dy), nCol = Math.ceil((W + 2 * margin) / spacing);
    const y0 = H / 2 - Math.floor(nRow / 2) * dy, x0 = W / 2 - Math.floor(nCol / 2) * spacing;
    for (let j = 0; j < nRow; j++)
      for (let i = 0; i < nCol; i++)
        vortices.push([x0 + i * spacing + (j % 2) * spacing / 2, y0 + j * dy]);

    // for each screen cell (size = spacing), the vortices that can reach it
    nCx = Math.ceil(W / spacing) + 1;
    const nCy = Math.ceil(H / spacing) + 1, reach2 = (cut + spacing) ** 2;
    cells = [];
    for (let cy = 0; cy < nCy; cy++)
      for (let cx = 0; cx < nCx; cx++) {
        const mx = (cx + .5) * spacing, my = (cy + .5) * spacing;
        cells.push(vortices.filter(([x, y]) => (x - mx) ** 2 + (y - my) ** 2 < reach2));
      }

    // gold cores, drawn once
    cctx.clearRect(0, 0, W, H);
    const GLOW = 6;                          // soft halo radius (px)
    for (const [x, y] of vortices) {
      if (x < -GLOW || x > W + GLOW || y < -GLOW || y > H + GLOW) continue;
      const g = cctx.createRadialGradient(x, y, 0, x, y, GLOW);
      g.addColorStop(0, 'rgba(255, 212, 115, 0.35)');
      g.addColorStop(1, 'rgba(255, 212, 115, 0)');
      cctx.fillStyle = g;
      cctx.fillRect(x - GLOW, y - GLOW, 2 * GLOW, 2 * GLOW);
    }
    cctx.fillStyle = 'rgb(255, 212, 115)';   // bright gold, fully opaque
    cctx.beginPath();
    for (const [x, y] of vortices) {
      if (x < -5 || x > W + 5 || y < -5 || y > H + 5) continue;
      cctx.moveTo(x + 2, y); cctx.arc(x, y, 2, 0, 6.283);
    }
    cctx.fill();

    // tracers on a jittered grid: even coverage of all orbits, inner and outer
    maxHop = Math.max(2, Math.round(W * H / HOP_AREA));   // ~5 on a 1080p screen
    particles = [];
    const g = W < 700 ? 46 : 38;
    for (let y = g / 2; y < H; y += g)
      for (let x = g / 2; x < W; x += g)
        particles.push({ x: x + (Math.random() - .5) * g, y: y + (Math.random() - .5) * g, life: Math.random() * 1200 });
  }

  function respawn(p) {
    p.x = Math.random() * W; p.y = Math.random() * H; p.life = 800 + Math.random() * 800;
  }

  function cellList(x, y) {
    const cx = Math.min(nCx - 1, Math.max(0, Math.floor(x / spacing)));
    const cy = Math.max(0, Math.floor(y / spacing));
    return cells[Math.min(cells.length - 1, cy * nCx + cx)];
  }

  function nearestVortex(x, y) {
    let best, d2 = Infinity;
    for (const q of cellList(x, y)) {
      const e = (x - q[0]) ** 2 + (y - q[1]) ** 2;
      if (e < d2) { d2 = e; best = q; }
    }
    return best;
  }

  // Not strictly physics: now and then a tracer escapes its vortex and is
  // captured by a neighbouring one. Hoppers are drawn in violet.
  function startHop() {
    const p = particles[Math.floor(Math.random() * particles.length)];
    if (p.hop) return;
    const [vx, vy] = nearestVortex(p.x, p.y);
    const a = (Math.floor(Math.random() * 6) + .5 * (Math.random() < .5)) * Math.PI / 3;
    const d = Math.random() < .5 ? spacing : spacing * Math.sqrt(3);   // 1st or 2nd neighbour
    const tx = vx + d * Math.cos(a), ty = vy + d * Math.sin(a);
    if (tx < 20 || tx > W - 20 || ty < 20 || ty > H - 20) return;
    p.hop = { tx, ty, t: 600 / SPEED };
  }

  function velocity(x, y) {
    const list = cellList(x, y);
    let u = 0, v = 0;
    const a2 = 30;
    for (let i = 0; i < list.length; i++) {
      const rx = x - list[i][0], ry = y - list[i][1];
      const r2 = rx * rx + ry * ry;
      if (r2 > cut2) continue;
      // smooth window centred on the tracer: the uniform (rigid-rotation) part of the
      // lattice cancels by symmetry, leaving the local swirl of each vortex
      const s = 1 - r2 / cut2, f = s * s / (r2 + a2);
      u -= ry * f; v += rx * f;
    }
    // compress the speed so slow outer orbits stay visible next to fast inner ones
    const m = Math.hypot(u, v) + 1e-9, k = SPEED * 0.9 * Math.pow(m * spacing, 0.4) / m;
    return [u * k, v * k];
  }

  function step() {
    if (++frame % FADE_EVERY === 0) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0, 0, 0, ${FADE})`;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(110, 200, 235, 0.42)';
    const hoppers = [];
    ctx.beginPath();
    for (const p of particles) {
      // midpoint (RK2) step keeps tracers on their closed streamlines
      const [u1, v1] = velocity(p.x, p.y);
      const [u2, v2] = velocity(p.x + u1 / 2, p.y + v1 / 2);
      let nx = p.x + u2, ny = p.y + v2;
      if (p.hop) {
        // drift towards the target vortex on top of the swirl; captured when close
        const dx = p.hop.tx - p.x, dy = p.hop.ty - p.y, d = Math.hypot(dx, dy);
        nx += SPEED * 1.3 * dx / d; ny += SPEED * 1.3 * dy / d;
        hoppers.push([p.x, p.y, nx, ny]);
        if (d < 0.22 * spacing || --p.hop.t < 0) { p.hop = null; p.life = 500 + Math.random() * 500; }
      } else {
        ctx.moveTo(p.x, p.y); ctx.lineTo(nx, ny);
      }
      p.x = nx; p.y = ny;
      if ((!p.hop && --p.life < 0) || p.x < -10 || p.x > W + 10 || p.y < -10 || p.y > H + 10) { p.hop = null; respawn(p); }
    }
    ctx.stroke();
    if (hoppers.length) {
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(200, 160, 255, 0.8)';
      ctx.beginPath();
      for (const [x0, y0, x1, y1] of hoppers) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
      ctx.stroke();
    }
    if (hoppers.length < maxHop && Math.random() < HOP_RATE) startHop();
  }

  function loop() {
    step();
    raf = requestAnimationFrame(loop);
  }

  function start() {
    cancelAnimationFrame(raf);
    setup();
    if (reduceMotion) { for (let i = 0; i < 240; i++) step(); }
    else loop();
  }

  let t;
  // restart only when the width changes (mobile address bars change the height while scrolling)
  window.addEventListener('resize', () => {
    if (window.innerWidth === W) return;
    clearTimeout(t); t = setTimeout(start, 200);
  });
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && !reduceMotion) loop();
  });
  start();
})();
