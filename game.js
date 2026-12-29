const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// Offscreen cache for the static cartographer sea chart
const chartCanvas = document.createElement('canvas');
const chartCtx = chartCanvas.getContext('2d');

const BORDER_MARGIN = 28;

// Game state
const state = {
  width: 0,
  height: 0,
  dpr: 1,
  lastTime: 0,
  keys: new Set(),
  fireCooldown: 0,
  emptyFlash: 0,
  pickupSpawnTimer: 0,
};

// Ammunition system state
const ammo = {
  current: 6,
  max: 6,
  reserve: 12,
  maxReserve: 18,
  reloading: false,
  reloadTimer: 0,
  reloadDuration: 1.1,
  arrows: [],
  pickups: [],
  maxPickups: 3,
};

// Ranger character entity
const ranger = {
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  radius: 16,
  angle: -Math.PI / 2,
  maxSpeed: 240,
  acceleration: 1600,
  friction: 1400,
  turnSpeed: 12,
  moving: false,
  walkPhase: 0,
};

// Deterministic pseudo-random helper so the chart stays consistent on resize
function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawParchmentBackground(c, w, h, rand) {
  // Base aged sea-chart vellum gradient
  const grad = c.createRadialGradient(
    w * 0.48,
    h * 0.48,
    Math.min(w, h) * 0.1,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.72
  );
  grad.addColorStop(0, '#efe3c6');
  grad.addColorStop(0.55, '#e2cfab');
  grad.addColorStop(0.88, '#cbb082');
  grad.addColorStop(1, '#a9895a');
  c.fillStyle = grad;
  c.fillRect(0, 0, w, h);

  // Subtle sea-wash tint inside the border
  c.save();
  c.fillStyle = 'rgba(130, 152, 148, 0.18)';
  c.fillRect(
    BORDER_MARGIN,
    BORDER_MARGIN,
    w - BORDER_MARGIN * 2,
    h - BORDER_MARGIN * 2
  );
  c.restore();

  // Subtle parchment speckles & age stains
  for (let i = 0; i < 6; i++) {
    const sx = rand() * w;
    const sy = rand() * h;
    const sr = 60 + rand() * 140;
    const stain = c.createRadialGradient(sx, sy, 0, sx, sy, sr);
    stain.addColorStop(0, 'rgba(148, 112, 68, 0.09)');
    stain.addColorStop(1, 'rgba(148, 112, 68, 0)');
    c.fillStyle = stain;
    c.beginPath();
    c.arc(sx, sy, sr, 0, Math.PI * 2);
    c.fill();
  }

  for (let i = 0; i < 900; i++) {
    const px = rand() * w;
    const py = rand() * h;
    const alpha = 0.04 + rand() * 0.08;
    c.fillStyle = rand() > 0.5 ? `rgba(92, 66, 38, ${alpha})` : `rgba(255, 248, 228, ${alpha})`;
    c.fillRect(px, py, 1 + rand() * 1.5, 1 + rand() * 1.5);
  }
}

function drawRhumbLines(c, w, h) {
  c.save();
  c.beginPath();
  c.rect(BORDER_MARGIN, BORDER_MARGIN, w - BORDER_MARGIN * 2, h - BORDER_MARGIN * 2);
  c.clip();

  const origins = [
    { x: w * 0.5, y: h * 0.5, rays: 32, alpha: 0.22 },
    { x: w * 0.16, y: h * 0.24, rays: 16, alpha: 0.11 },
    { x: w * 0.84, y: h * 0.76, rays: 16, alpha: 0.11 },
  ];

  const diag = Math.hypot(w, h);

  origins.forEach((origin) => {
    c.strokeStyle = `rgba(68, 49, 30, ${origin.alpha})`;
    c.lineWidth = 0.8;
    for (let i = 0; i < origin.rays; i++) {
      const a = (i / origin.rays) * Math.PI * 2;
      c.beginPath();
      c.moveTo(origin.x, origin.y);
      c.lineTo(origin.x + Math.cos(a) * diag, origin.y + Math.sin(a) * diag);
      c.stroke();
    }
  });

  // Subtle latitude / longitude grid
  c.strokeStyle = 'rgba(68, 49, 30, 0.13)';
  c.lineWidth = 1;
  const cols = 8;
  const rows = 5;
  const innerW = w - BORDER_MARGIN * 2;
  const innerH = h - BORDER_MARGIN * 2;

  for (let i = 1; i < cols; i++) {
    const x = BORDER_MARGIN + (innerW / cols) * i;
    c.beginPath();
    c.moveTo(x, BORDER_MARGIN);
    c.lineTo(x, h - BORDER_MARGIN);
    c.stroke();
  }
  for (let j = 1; j < rows; j++) {
    const y = BORDER_MARGIN + (innerH / rows) * j;
    c.beginPath();
    c.moveTo(BORDER_MARGIN, y);
    c.lineTo(w - BORDER_MARGIN, y);
    c.stroke();
  }

  c.restore();
}

function drawIsland(c, cx, cy, rx, ry, points, rand, label) {
  const pts = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const wobble = 0.72 + rand() * 0.45;
    pts.push({
      x: cx + Math.cos(a) * rx * wobble,
      y: cy + Math.sin(a) * ry * wobble,
    });
  }

  const traceSmooth = (scale = 1) => {
    c.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const next = pts[(i + 1) % pts.length];
      const mx = cx + ((curr.x + next.x) * 0.5 - cx) * scale;
      const my = cy + ((curr.y + next.y) * 0.5 - cy) * scale;
      const px = cx + (curr.x - cx) * scale;
      const py = cy + (curr.y - cy) * scale;
      if (i === 0) {
        const prev = pts[pts.length - 1];
        c.moveTo(
          cx + ((prev.x + curr.x) * 0.5 - cx) * scale,
          cy + ((prev.y + curr.y) * 0.5 - cy) * scale
        );
      }
      c.quadraticCurveTo(px, py, mx, my);
    }
    c.closePath();
  };

  // Water depth ripple rings
  c.save();
  c.strokeStyle = 'rgba(58, 72, 68, 0.22)';
  c.lineWidth = 1;
  c.setLineDash([4, 4]);
  traceSmooth(1.24);
  c.stroke();
  c.setLineDash([]);

  c.strokeStyle = 'rgba(58, 72, 68, 0.34)';
  traceSmooth(1.1);
  c.stroke();

  // Landmass fill
  traceSmooth(1);
  c.fillStyle = '#dfd0b0';
  c.fill();
  c.lineWidth = 1.6;
  c.strokeStyle = '#4a3520';
  c.stroke();

  // Subtle interior contour
  traceSmooth(0.68);
  c.lineWidth = 0.8;
  c.strokeStyle = 'rgba(74, 53, 32, 0.38)';
  c.stroke();

  // Optional label
  if (label) {
    c.font = 'italic 13px Georgia, serif';
    c.fillStyle = 'rgba(64, 44, 24, 0.8)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, cx, cy);
  }
  c.restore();
}

function drawCompassRose(c, cx, cy, radius) {
  c.save();
  c.translate(cx, cy);

  // Outer rings
  c.strokeStyle = 'rgba(58, 40, 22, 0.72)';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(0, 0, radius, 0, Math.PI * 2);
  c.stroke();

  c.lineWidth = 0.9;
  c.beginPath();
  c.arc(0, 0, radius * 0.88, 0, Math.PI * 2);
  c.stroke();

  // Degree tick marks
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const inner = i % 4 === 0 ? radius * 0.8 : radius * 0.88;
    c.beginPath();
    c.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    c.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    c.stroke();
  }

  // Secondary 4-point star
  const drawPoint = (angle, length, width, filled) => {
    c.save();
    c.rotate(angle);
    // Dark half
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(length, 0);
    c.lineTo(0, width);
    c.closePath();
    c.fillStyle = filled ? '#3f2d1b' : '#efe3c6';
    c.fill();
    c.strokeStyle = '#3f2d1b';
    c.lineWidth = 0.8;
    c.stroke();

    // Light half
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(length, 0);
    c.lineTo(0, -width);
    c.closePath();
    c.fillStyle = filled ? '#d9c297' : '#8a6b44';
    c.fill();
    c.stroke();
    c.restore();
  };

  for (let i = 0; i < 4; i++) {
    drawPoint((i * Math.PI) / 2 + Math.PI / 4, radius * 0.62, radius * 0.14, false);
  }
  for (let i = 0; i < 4; i++) {
    drawPoint((i * Math.PI) / 2, radius * 0.96, radius * 0.18, true);
  }

  // Center pin
  c.beginPath();
  c.arc(0, 0, radius * 0.08, 0, Math.PI * 2);
  c.fillStyle = '#3f2d1b';
  c.fill();

  // Cardinal labels
  c.font = 'bold 14px Georgia, serif';
  c.fillStyle = '#3f2d1b';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const offset = radius + 14;
  c.fillText('N', 0, -offset);
  c.fillText('S', 0, offset);
  c.fillText('E', offset, 0);
  c.fillText('W', -offset, 0);

  c.restore();
}

function drawNauticalBorder(c, w, h) {
  const m = BORDER_MARGIN;
  const bar = 8;

  c.save();
  // Outer ink frame
  c.strokeStyle = '#3b2918';
  c.lineWidth = 2;
  c.strokeRect(m - bar, m - bar, w - (m - bar) * 2, h - (m - bar) * 2);

  // Inner ink frame
  c.lineWidth = 1.5;
  c.strokeRect(m, m, w - m * 2, h - m * 2);

  // Alternating degree bars along top & bottom
  const hSegs = 16;
  const hStep = (w - m * 2) / hSegs;
  for (let i = 0; i < hSegs; i++) {
    if (i % 2 === 0) {
      c.fillStyle = '#3b2918';
      c.fillRect(m + i * hStep, m - bar, hStep, bar);
      c.fillRect(m + i * hStep, h - m, hStep, bar);
    }
  }

  // Alternating degree bars along left & right
  const vSegs = 10;
  const vStep = (h - m * 2) / vSegs;
  for (let j = 0; j < vSegs; j++) {
    if (j % 2 === 0) {
      c.fillStyle = '#3b2918';
      c.fillRect(m - bar, m + j * vStep, bar, vStep);
      c.fillRect(w - m, m + j * vStep, bar, vStep);
    }
  }

  // Corner squares
  c.fillStyle = '#3b2918';
  c.fillRect(m - bar, m - bar, bar, bar);
  c.fillRect(w - m, m - bar, bar, bar);
  c.fillRect(m - bar, h - m, bar, bar);
  c.fillRect(w - m, h - m, bar, bar);

  c.restore();
}

function drawChartLabels(c, w, h) {
  c.save();
  c.fillStyle = 'rgba(64, 44, 24, 0.55)';
  c.font = 'italic 20px Georgia, serif';
  c.textAlign = 'center';
  c.fillText('MARE  INCOGNITUM', w * 0.5, h * 0.16);

  c.font = 'italic 12px Georgia, serif';
  c.fillText('Soundings in Fathoms', w * 0.5, h - BORDER_MARGIN - 16);

  // Subtle decorative title cartouche in lower-left corner
  const cw = 180;
  const ch = 46;
  const cx = BORDER_MARGIN + 22;
  const cy = h - BORDER_MARGIN - ch - 20;
  c.fillStyle = 'rgba(239, 227, 198, 0.85)';
  c.strokeStyle = 'rgba(59, 41, 24, 0.7)';
  c.lineWidth = 1.2;
  c.fillRect(cx, cy, cw, ch);
  c.strokeRect(cx, cy, cw, ch);
  c.strokeRect(cx + 3, cy + 3, cw - 6, ch - 6);

  c.fillStyle = '#3b2918';
  c.font = 'bold 12px Georgia, serif';
  c.fillText('TABULA MARIS', cx + cw / 2, cy + 19);
  c.font = 'italic 10px Georgia, serif';
  c.fillText('Single-Sheet Nautical Chart', cx + cw / 2, cy + 34);
  c.restore();
}

function renderChart() {
  const { width: w, height: h, dpr } = state;
  chartCanvas.width = Math.max(1, Math.floor(w * dpr));
  chartCanvas.height = Math.max(1, Math.floor(h * dpr));
  chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const rand = mulberry32(1642);

  drawParchmentBackground(chartCtx, w, h, rand);
  drawRhumbLines(chartCtx, w, h);

  // Coastal landmasses / islands placed around the edges
  drawIsland(chartCtx, w * 0.15, h * 0.24, Math.min(w, h) * 0.11, Math.min(w, h) * 0.08, 12, rand, 'Isle of Vellum');
  drawIsland(chartCtx, w * 0.83, h * 0.27, Math.min(w, h) * 0.09, Math.min(w, h) * 0.11, 11, rand, 'Caput Ventus');
  drawIsland(chartCtx, w * 0.78, h * 0.77, Math.min(w, h) * 0.12, Math.min(w, h) * 0.075, 13, rand, 'Siren Shoals');
  drawIsland(chartCtx, w * 0.24, h * 0.64, Math.min(w, h) * 0.05, Math.min(w, h) * 0.04, 9, rand, '');

  // Central compass rose
  drawCompassRose(chartCtx, w * 0.5, h * 0.5, Math.min(w, h) * 0.11);

  drawChartLabels(chartCtx, w, h);
  drawNauticalBorder(chartCtx, w, h);
}

function resize() {
  state.width = window.innerWidth;
  state.height = window.innerHeight;
  state.dpr = window.devicePixelRatio || 1;

  canvas.width = Math.max(1, Math.floor(state.width * state.dpr));
  canvas.height = Math.max(1, Math.floor(state.height * state.dpr));
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

  // Keep ranger centered below the compass rose on first load, clamped on subsequent resizes
  if (ranger.x === 0 && ranger.y === 0) {
    ranger.x = state.width * 0.5;
    ranger.y = state.height * 0.5 + Math.min(state.width, state.height) * 0.2;
    spawnInitialPickups();
  } else {
    clampRanger();
  }

  renderChart();
}

function spawnPickup() {
  if (ammo.pickups.length >= ammo.maxPickups) return;
  const pad = BORDER_MARGIN + 64;
  const x = pad + Math.random() * Math.max(40, state.width - pad * 2);
  const y = pad + Math.random() * Math.max(40, state.height - pad * 2);
  ammo.pickups.push({
    x,
    y,
    amount: 3,
    radius: 13,
    pulse: Math.random() * Math.PI * 2,
  });
}

function spawnInitialPickups() {
  ammo.pickups = [];
  for (let i = 0; i < 2; i++) {
    spawnPickup();
  }
}

function startReload() {
  if (ammo.reloading) return;
  if (ammo.current >= ammo.max) return;
  if (ammo.reserve <= 0) {
    state.emptyFlash = 0.6;
    return;
  }
  ammo.reloading = true;
  ammo.reloadTimer = ammo.reloadDuration;
}

function finishReload() {
  const needed = ammo.max - ammo.current;
  const loaded = Math.min(needed, ammo.reserve);
  ammo.current += loaded;
  ammo.reserve -= loaded;
  ammo.reloading = false;
  ammo.reloadTimer = 0;
}

function fireArrow(targetAngle = ranger.angle) {
  if (state.fireCooldown > 0 || ammo.reloading) return;

  if (ammo.current <= 0) {
    if (ammo.reserve > 0) {
      startReload();
    } else {
      state.emptyFlash = 0.6;
      state.fireCooldown = 0.25;
    }
    return;
  }

  ammo.current -= 1;
  state.fireCooldown = 0.22;
  ranger.angle = targetAngle;

  const speed = 560;
  ammo.arrows.push({
    x: ranger.x + Math.cos(targetAngle) * (ranger.radius + 4),
    y: ranger.y + Math.sin(targetAngle) * (ranger.radius + 4),
    vx: Math.cos(targetAngle) * speed,
    vy: Math.sin(targetAngle) * speed,
    angle: targetAngle,
    length: 22,
  });
}

function clampRanger() {
  const minX = BORDER_MARGIN + ranger.radius;
  const maxX = state.width - BORDER_MARGIN - ranger.radius;
  const minY = BORDER_MARGIN + ranger.radius;
  const maxY = state.height - BORDER_MARGIN - ranger.radius;
  ranger.x = Math.max(minX, Math.min(maxX, ranger.x));
  ranger.y = Math.max(minY, Math.min(maxY, ranger.y));
}

// Input listeners
window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
    e.preventDefault();
  }
  if (key === ' ') {
    fireArrow(ranger.angle);
  }
  if (key === 'r') {
    startReload();
  }
  state.keys.add(key);
});

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const angle = Math.atan2(my - ranger.y, mx - ranger.x);
  fireArrow(angle);
});

window.addEventListener('keyup', (e) => {
  state.keys.delete(e.key.toLowerCase());
});

window.addEventListener('blur', () => {
  state.keys.clear();
});

window.addEventListener('resize', resize);

function lerpAngle(current, target, factor) {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, factor);
}

function update(dt) {
  let ix = 0;
  let iy = 0;

  if (state.keys.has('arrowleft') || state.keys.has('a')) ix -= 1;
  if (state.keys.has('arrowright') || state.keys.has('d')) ix += 1;
  if (state.keys.has('arrowup') || state.keys.has('w')) iy -= 1;
  if (state.keys.has('arrowdown') || state.keys.has('s')) iy += 1;

  if (ix !== 0 || iy !== 0) {
    // Normalize diagonal input
    const len = Math.hypot(ix, iy);
    ix /= len;
    iy /= len;

    // Smoothly accelerate toward input direction
    ranger.vx += ix * ranger.acceleration * dt;
    ranger.vy += iy * ranger.acceleration * dt;

    // Cap to maxSpeed
    const speed = Math.hypot(ranger.vx, ranger.vy);
    if (speed > ranger.maxSpeed) {
      ranger.vx = (ranger.vx / speed) * ranger.maxSpeed;
      ranger.vy = (ranger.vy / speed) * ranger.maxSpeed;
    }
  } else {
    // Apply friction to glide to a smooth stop
    const speed = Math.hypot(ranger.vx, ranger.vy);
    if (speed > 0) {
      const drop = ranger.friction * dt;
      const newSpeed = Math.max(0, speed - drop);
      ranger.vx = (ranger.vx / speed) * newSpeed;
      ranger.vy = (ranger.vy / speed) * newSpeed;
    }
  }

  ranger.x += ranger.vx * dt;
  ranger.y += ranger.vy * dt;
  clampRanger();

  const currentSpeed = Math.hypot(ranger.vx, ranger.vy);
  if (currentSpeed > 6) {
    const targetAngle = Math.atan2(ranger.vy, ranger.vx);
    ranger.angle = lerpAngle(ranger.angle, targetAngle, ranger.turnSpeed * dt);
    ranger.moving = true;
    ranger.walkPhase += dt * (4 + (currentSpeed / ranger.maxSpeed) * 8);
  } else {
    ranger.moving = false;
  }

  // Cooldowns & feedback timers
  if (state.fireCooldown > 0) state.fireCooldown -= dt;
  if (state.emptyFlash > 0) state.emptyFlash -= dt;

  // Reload timer update
  if (ammo.reloading) {
    ammo.reloadTimer -= dt;
    if (ammo.reloadTimer <= 0) {
      finishReload();
    }
  }

  // Update arrows in flight
  for (let i = ammo.arrows.length - 1; i >= 0; i--) {
    const arrow = ammo.arrows[i];
    arrow.x += arrow.vx * dt;
    arrow.y += arrow.vy * dt;

    if (
      arrow.x < BORDER_MARGIN ||
      arrow.x > state.width - BORDER_MARGIN ||
      arrow.y < BORDER_MARGIN ||
      arrow.y > state.height - BORDER_MARGIN
    ) {
      ammo.arrows.splice(i, 1);
    }
  }

  // Update pickups & check ranger collection
  for (let i = ammo.pickups.length - 1; i >= 0; i--) {
    const p = ammo.pickups[i];
    p.pulse += dt * 3;
    const dist = Math.hypot(ranger.x - p.x, ranger.y - p.y);
    if (dist < ranger.radius + p.radius && ammo.reserve < ammo.maxReserve) {
      ammo.reserve = Math.min(ammo.maxReserve, ammo.reserve + p.amount);
      ammo.pickups.splice(i, 1);
    }
  }

  // Slowly replenish limited arrow bundles on the chart
  if (ammo.pickups.length < ammo.maxPickups) {
    state.pickupSpawnTimer += dt;
    if (state.pickupSpawnTimer >= 8) {
      state.pickupSpawnTimer = 0;
      spawnPickup();
    }
  }
}

function drawRanger() {
  const bob = ranger.moving ? Math.sin(ranger.walkPhase) * 2.2 : 0;
  const stride = ranger.moving ? Math.sin(ranger.walkPhase) * 5 : 0;

  ctx.save();
  ctx.translate(ranger.x, ranger.y);

  // Ground shadow
  ctx.fillStyle = 'rgba(45, 28, 16, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 6, 13, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.rotate(ranger.angle);

  // Boots (alternating stride when walking)
  ctx.fillStyle = '#4a2f1b';
  ctx.strokeStyle = '#2d1c10';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(stride, -7, 5, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(-stride, 7, 5, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Quiver with feathered arrows on the back
  ctx.save();
  ctx.translate(-8, -6);
  ctx.rotate(-0.45);
  ctx.fillStyle = '#6e4726';
  ctx.fillRect(-5, -3.5, 10, 7);
  ctx.strokeRect(-5, -3.5, 10, 7);
  // Arrow fletching
  ctx.fillStyle = '#efe3c6';
  ctx.fillRect(-7, -2.5, 3, 2);
  ctx.fillRect(-7, 0.5, 3, 2);
  ctx.restore();

  // Curved wooden bow in front
  ctx.save();
  ctx.translate(10, 0);
  ctx.strokeStyle = '#5c381e';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(-4, 0, 11, -Math.PI * 0.42, Math.PI * 0.42);
  ctx.stroke();
  // Bowstring
  ctx.strokeStyle = 'rgba(239, 227, 198, 0.9)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-4 + Math.cos(-Math.PI * 0.42) * 11, Math.sin(-Math.PI * 0.42) * 11);
  ctx.lineTo(-4 + Math.cos(Math.PI * 0.42) * 11, Math.sin(Math.PI * 0.42) * 11);
  ctx.stroke();
  ctx.restore();

  // Flowing green ranger cloak / shoulders
  ctx.fillStyle = '#2f5d3a';
  ctx.strokeStyle = '#22170e';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(-2 + bob * 0.25, 0, 11, 12.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hood
  ctx.fillStyle = '#3c7348';
  ctx.beginPath();
  ctx.arc(1 + bob * 0.25, 0, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hood peak pointing forward
  ctx.fillStyle = '#3c7348';
  ctx.beginPath();
  ctx.moveTo(6 + bob * 0.25, -4);
  ctx.lineTo(12 + bob * 0.25, 0);
  ctx.lineTo(6 + bob * 0.25, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Brass cloak clasp
  ctx.fillStyle = '#d4a64a';
  ctx.beginPath();
  ctx.arc(5 + bob * 0.25, 0, 1.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Reload progress bar beneath the ranger
  if (ammo.reloading) {
    const progress = 1 - Math.max(0, ammo.reloadTimer / ammo.reloadDuration);
    const bw = 36;
    const bh = 5;
    const bx = ranger.x - bw / 2;
    const by = ranger.y + ranger.radius + 10;
    ctx.save();
    ctx.fillStyle = 'rgba(239, 227, 198, 0.9)';
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#8b2e24';
    ctx.fillRect(bx + 1, by + 1, (bw - 2) * progress, bh - 2);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.restore();
  }
}

function drawArrows() {
  ammo.arrows.forEach((arrow) => {
    ctx.save();
    ctx.translate(arrow.x, arrow.y);
    ctx.rotate(arrow.angle);

    // Shaft
    ctx.strokeStyle = '#4a2f1b';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-arrow.length * 0.5, 0);
    ctx.lineTo(arrow.length * 0.5, 0);
    ctx.stroke();

    // Iron/ink arrowhead
    ctx.fillStyle = '#2d1c10';
    ctx.beginPath();
    ctx.moveTo(arrow.length * 0.5 + 4, 0);
    ctx.lineTo(arrow.length * 0.5 - 3, -3.5);
    ctx.lineTo(arrow.length * 0.5 - 3, 3.5);
    ctx.closePath();
    ctx.fill();

    // Fletching feathers
    ctx.strokeStyle = '#8b2e24';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-arrow.length * 0.5, 0);
    ctx.lineTo(-arrow.length * 0.5 - 4, -3.2);
    ctx.moveTo(-arrow.length * 0.5, 0);
    ctx.lineTo(-arrow.length * 0.5 - 4, 3.2);
    ctx.stroke();

    ctx.restore();
  });
}

function drawPickups() {
  ammo.pickups.forEach((p) => {
    const glow = 0.25 + (Math.sin(p.pulse) + 1) * 0.15;
    ctx.save();
    ctx.translate(p.x, p.y);

    // Subtle pulsing ring
    ctx.strokeStyle = `rgba(139, 46, 36, ${glow})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, p.radius + 4 + Math.sin(p.pulse) * 2, 0, Math.PI * 2);
    ctx.stroke();

    // Parchment token
    ctx.fillStyle = 'rgba(239, 227, 198, 0.92)';
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Crossed tiny arrows icon
    for (const a of [-0.45, 0.45]) {
      ctx.save();
      ctx.rotate(a);
      ctx.strokeStyle = '#4a2f1b';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.lineTo(6, 0);
      ctx.stroke();
      ctx.fillStyle = '#8b2e24';
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(4, -2.5);
      ctx.lineTo(4, 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // +3 label
    ctx.font = 'bold 10px Georgia, serif';
    ctx.fillStyle = '#3b2918';
    ctx.textAlign = 'center';
    ctx.fillText(`+${p.amount}`, 0, p.radius + 11);

    ctx.restore();
  });
}

function drawAmmoHUD() {
  const x = BORDER_MARGIN + 18;
  const y = BORDER_MARGIN + 18;
  const w = 192;
  const h = ammo.reloading ? 66 : 56;
  const totalEmpty = ammo.current === 0 && ammo.reserve === 0;

  ctx.save();
  // Parchment card
  ctx.fillStyle = state.emptyFlash > 0 ? 'rgba(232, 188, 178, 0.94)' : 'rgba(239, 227, 198, 0.9)';
  ctx.strokeStyle = state.emptyFlash > 0 || totalEmpty ? '#8b2e24' : 'rgba(59, 41, 24, 0.8)';
  ctx.lineWidth = 1.5;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);

  // Header & loaded / reserve counts
  ctx.font = 'bold 12px Georgia, serif';
  ctx.fillStyle = totalEmpty ? '#8b2e24' : '#3b2918';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`QUIVER ${ammo.current}/${ammo.max}`, x + 10, y + 8);

  ctx.font = 'bold 11px Georgia, serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = ammo.reserve === 0 ? '#8b2e24' : 'rgba(59, 41, 24, 0.8)';
  ctx.fillText(`RES ${ammo.reserve}`, x + w - 10, y + 9);

  // Individual arrow slots
  const slotX = x + 14;
  const slotY = y + 32;
  const gap = 16;
  for (let i = 0; i < ammo.max; i++) {
    const filled = i < ammo.current;
    ctx.strokeStyle = filled ? '#4a2f1b' : 'rgba(74, 47, 27, 0.25)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(slotX + i * gap, slotY + 13);
    ctx.lineTo(slotX + i * gap, slotY - 2);
    ctx.stroke();

    ctx.fillStyle = filled ? '#8b2e24' : 'rgba(139, 46, 36, 0.18)';
    ctx.beginPath();
    ctx.moveTo(slotX + i * gap, slotY - 5);
    ctx.lineTo(slotX + i * gap - 3.2, slotY);
    ctx.lineTo(slotX + i * gap + 3.2, slotY);
    ctx.closePath();
    ctx.fill();
  }

  // Reload progress bar inside HUD card
  if (ammo.reloading) {
    const progress = 1 - Math.max(0, ammo.reloadTimer / ammo.reloadDuration);
    ctx.fillStyle = 'rgba(74, 47, 27, 0.2)';
    ctx.fillRect(x + 10, y + 52, w - 20, 6);
    ctx.fillStyle = '#8b2e24';
    ctx.fillRect(x + 10, y + 52, (w - 20) * progress, 6);
  }

  // Dynamic controls / status hint below card
  ctx.textAlign = 'left';
  ctx.font = 'italic 11px Georgia, serif';
  ctx.fillStyle = totalEmpty || ammo.current === 0 ? '#8b2e24' : 'rgba(59, 41, 24, 0.78)';
  let hint = 'Space / Click: Shoot • R: Reload';
  if (ammo.reloading) hint = 'Reloading quiver…';
  else if (totalEmpty) hint = 'Out of arrows! Gather a bundle.';
  else if (ammo.current === 0) hint = 'Empty! Press R to reload.';
  ctx.fillText(hint, x + 2, y + h + 6);

  ctx.restore();
}

function draw() {
  ctx.clearRect(0, 0, state.width, state.height);
  ctx.drawImage(chartCanvas, 0, 0, state.width, state.height);
  drawPickups();
  drawArrows();
  drawRanger();
  drawAmmoHUD();
}

function gameLoop(timestamp) {
  const dt = Math.min((timestamp - state.lastTime) / 1000, 0.05);
  state.lastTime = timestamp;

  update(dt);
  draw();

  requestAnimationFrame(gameLoop);
}

resize();
requestAnimationFrame((timestamp) => {
  state.lastTime = timestamp;
  gameLoop(timestamp);
});
