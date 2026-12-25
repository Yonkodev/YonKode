(() => {
  'use strict';

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d', { alpha: true });
  const cursorAura = document.getElementById('cursorAura');
  const monolith = document.getElementById('monolith');

  let width = 0;
  let height = 0;
  let dpr = 1;
  let nodes = [];
  let packets = [];
  let ripples = [];
  let lastAutoPulse = 0;

  const pointer = {
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    active: false,
    lastMoveAt: 0,
  };

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!pointer.active) {
      pointer.x = pointer.targetX = width * 0.5;
      pointer.y = pointer.targetY = height * 0.5;
    }

    initField();
  }

  function initField() {
    const area = width * height;
    const count = Math.max(46, Math.min(120, Math.floor(area / 14000)));
    nodes = [];

    const aspect = width / Math.max(1, height);
    const cols = Math.max(6, Math.round(Math.sqrt(count * aspect)));
    const rows = Math.max(5, Math.round(count / cols));
    const cellW = width / cols;
    const cellH = height / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx = (c + 0.18 + Math.random() * 0.64) * cellW;
        const by = (r + 0.18 + Math.random() * 0.64) * cellH;
        const depth = 0.55 + Math.random() * 0.75; // parallax layer
        nodes.push({
          bx,
          by,
          x: bx,
          y: by,
          vx: 0,
          vy: 0,
          depth,
          radius: (1.1 + Math.random() * 1.45) * depth,
          phase: Math.random() * Math.PI * 2,
          speed: 0.35 + Math.random() * 0.5,
          amp: (7 + Math.random() * 14) * depth,
          energy: 0,
          isMint: Math.random() < 0.28,
        });
      }
    }

    packets = [];
    const packetCount = Math.min(26, Math.max(12, Math.floor(nodes.length / 4)));
    for (let i = 0; i < packetCount; i++) {
      spawnPacket();
    }
  }

  function spawnPacket(originNode = null) {
    if (nodes.length < 2) return;
    const from = originNode || nodes[Math.floor(Math.random() * nodes.length)];
    const maxDist = Math.min(250, Math.max(150, width * 0.19));
    let best = null;
    let bestDist = Infinity;

    for (let i = 0; i < nodes.length; i++) {
      const cand = nodes[i];
      if (cand === from) continue;
      const dist = Math.hypot(cand.bx - from.bx, cand.by - from.by);
      if (dist > 36 && dist < maxDist && dist < bestDist * (0.75 + Math.random() * 0.7)) {
        best = cand;
        bestDist = dist;
      }
    }

    if (!best) return;
    packets.push({
      from,
      to: best,
      t: originNode ? 0 : Math.random() * 0.4,
      speed: 0.007 + Math.random() * 0.011,
      isMint: Math.random() < 0.35,
    });
  }

  function emitRipple(x, y, strength = 1) {
    ripples.push({
      x,
      y,
      r: 10,
      maxR: Math.max(width, height) * 0.62 * strength,
      speed: 5.8 * strength,
      alpha: 0.9,
      isMint: Math.random() < 0.4,
    });
  }

  function render(now) {
    const t = now * 0.001;
    ctx.clearRect(0, 0, width, height);

    // Gentle autonomous radial wave from center every 5.2s
    if (now - lastAutoPulse > 5200) {
      lastAutoPulse = now;
      emitRipple(width * 0.5, height * 0.46, 0.92);
    }

    // Smooth autonomous orbital pointer when idle
    const idle = !pointer.active || now - pointer.lastMoveAt > 4000;
    if (idle) {
      pointer.targetX = width * (0.5 + Math.cos(t * 0.36) * 0.28);
      pointer.targetY = height * (0.5 + Math.sin(t * 0.48) * 0.22);
    }

    pointer.x += (pointer.targetX - pointer.x) * 0.085;
    pointer.y += (pointer.targetY - pointer.y) * 0.085;

    if (cursorAura && pointer.active) {
      cursorAura.style.transform = `translate3d(${pointer.x.toFixed(1)}px, ${pointer.y.toFixed(1)}px, 0)`;
    }

    // Subtle 3D tilt on centered monolith
    if (monolith && !prefersReducedMotion) {
      const nx = (pointer.x / Math.max(1, width) - 0.5) * 2;
      const ny = (pointer.y / Math.max(1, height) - 0.5) * 2;
      monolith.style.transform = `rotateX(${(-ny * 5.5).toFixed(2)}deg) rotateY(${(nx * 6.5).toFixed(2)}deg)`;
    }

    // Update shockwave ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.r += rp.speed;
      rp.speed *= 0.993;
      rp.alpha = Math.max(0, 1 - rp.r / rp.maxR) * 0.72;
      if (rp.r >= rp.maxR || rp.alpha <= 0.01) {
        ripples.splice(i, 1);
      }
    }

    const offsetX = (pointer.x - width * 0.5) * 0.025;
    const offsetY = (pointer.y - height * 0.5) * 0.025;
    const influenceR = Math.min(270, Math.max(180, width * 0.19));

    // Update node physics
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const homeX = n.bx + Math.cos(t * n.speed + n.phase) * n.amp - offsetX * n.depth;
      const homeY = n.by + Math.sin(t * n.speed * 0.88 + n.phase) * n.amp - offsetY * n.depth;

      n.vx += (homeX - n.x) * 0.032;
      n.vy += (homeY - n.y) * 0.032;

      const dx = pointer.x - n.x;
      const dy = pointer.y - n.y;
      const dist = Math.hypot(dx, dy);
      let targetEnergy = 0;

      if (dist < influenceR && dist > 1) {
        const ratio = 1 - dist / influenceR;
        const push = ratio * ratio * 1.85;
        n.vx -= (dx / dist) * push;
        n.vy -= (dy / dist) * push;
        targetEnergy = Math.max(targetEnergy, ratio);
      }

      for (let r = 0; r < ripples.length; r++) {
        const rp = ripples[r];
        const rdx = n.x - rp.x;
        const rdy = n.y - rp.y;
        const rDist = Math.hypot(rdx, rdy);
        const band = Math.abs(rDist - rp.r);
        if (band < 52 && rDist > 1) {
          const wave = (1 - band / 52) * rp.alpha;
          n.vx += (rdx / rDist) * wave * 4.6;
          n.vy += (rdy / rDist) * wave * 4.6;
          targetEnergy = Math.max(targetEnergy, Math.min(1, wave * 1.75));
        }
      }

      n.vx *= 0.86;
      n.vy *= 0.86;
      n.x += n.vx;
      n.y += n.vy;
      n.energy += (targetEnergy - n.energy) * 0.14;
    }

    // Draw topological edges
    const connectDist = Math.min(210, Math.max(135, width * 0.15));
    ctx.lineWidth = 0.85;

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) > connectDist || Math.abs(dy) > connectDist) continue;
        const dist = Math.hypot(dx, dy);
        if (dist > connectDist) continue;

        const baseAlpha = (1 - dist / connectDist) * 0.18;
        const boost = Math.max(a.energy, b.energy) * 0.48;
        const alpha = Math.min(0.72, baseAlpha + boost);

        ctx.strokeStyle =
          a.isMint && b.isMint
            ? `rgba(34, 245, 158, ${alpha.toFixed(3)})`
            : `rgba(56, 242, 255, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Draw expanding ripples
    for (let i = 0; i < ripples.length; i++) {
      const rp = ripples[i];
      const mainColor = rp.isMint ? '34, 245, 158' : '56, 242, 255';
      const subColor = rp.isMint ? '56, 242, 255' : '34, 245, 158';
      ctx.save();
      ctx.strokeStyle = `rgba(${mainColor}, ${(rp.alpha * 0.5).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(${subColor}, ${(rp.alpha * 0.24).toFixed(3)})`;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([4, 9]);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, Math.max(2, rp.r - 14), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw glowing data packets
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.t += p.speed;
      if (p.t >= 1) {
        p.to.energy = Math.min(1, p.to.energy + 0.72);
        const nextOrigin = Math.random() < 0.65 ? p.to : null;
        packets.splice(i, 1);
        spawnPacket(nextOrigin);
        continue;
      }

      const px = p.from.x + (p.to.x - p.from.x) * p.t;
      const py = p.from.y + (p.to.y - p.from.y) * p.t;
      const tailT = Math.max(0, p.t - 0.18);
      const tx = p.from.x + (p.to.x - p.from.x) * tailT;
      const ty = p.from.y + (p.to.y - p.from.y) * tailT;

      const rgb = p.isMint ? '34, 245, 158' : '56, 242, 255';
      const grad = ctx.createLinearGradient(tx, ty, px, py);
      grad.addColorStop(0, `rgba(${rgb}, 0)`);
      grad.addColorStop(1, `rgba(${rgb}, 0.95)`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(px, py);
      ctx.stroke();

      ctx.fillStyle = `rgba(${rgb}, 1)`;
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw nodes
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const r = n.radius + n.energy * 2.2;
      const alpha = 0.28 + n.energy * 0.72;
      const rgb = n.isMint ? '34, 245, 158' : '56, 242, 255';

      if (n.energy > 0.12) {
        ctx.fillStyle = `rgba(${rgb}, ${(n.energy * 0.24).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 3.6, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!prefersReducedMotion) {
      requestAnimationFrame(render);
    }
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });

  window.addEventListener(
    'pointermove',
    (e) => {
      pointer.active = true;
      pointer.lastMoveAt = performance.now();
      pointer.targetX = e.clientX;
      pointer.targetY = e.clientY;
      if (cursorAura) cursorAura.classList.add('is-visible');
    },
    { passive: true }
  );

  window.addEventListener('pointerdown', (e) => {
    emitRipple(e.clientX, e.clientY, 1.15);
    for (let i = 0; i < 4; i++) spawnPacket();
  });

  if (!prefersReducedMotion) {
    requestAnimationFrame(render);
  } else {
    render(performance.now());
  }
})();
