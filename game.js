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
  score: 0,
  wavesCompleted: 0,
  waveDamageTaken: false,
  highScore: Number(localStorage.getItem('chartRangerHighScore')) || 0,
  bestWave: Number(localStorage.getItem('chartRangerBestWave')) || 0,
  combo: 0,
  bestCombo: 0,
  shakeTimer: 0,
  shakeIntensity: 0,
  started: false,
  lowHazard: true,
  level: 1,
  level2Unlocked: localStorage.getItem('chartRangerLevel2Unlocked') === 'true',
  victory: false,
  gameOver: false,
  defeatReason: '',
  invulnTimer: 0,
};

// Wave & enemy system state
const waves = {
  current: 1,
  enemies: [],
  effects: [],
  particles: [],
  popups: [],
  toSpawn: 0,
  spawnTimer: 0,
  spawnInterval: 1.2,
  betweenTimer: 0,
  bannerTimer: 0,
  timeLeft: 0,
  timeLimit: 45,
};

// Dynamic arena geometry (reef obstacles that change with each wave)
const stage = {
  layoutName: 'Open Sea',
  obstacles: [],
  fadeProgress: 1,
};

// Ammunition system state
const ammo = {
  current: 6,
  max: 6,
  reserve: 9,
  maxReserve: 12,
  reloading: false,
  reloadTimer: 0,
  reloadDuration: 1.35,
  arrows: [],
  pickups: [],
  maxPickups: 2,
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
  hp: 3,
  maxHp: 3,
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

function selectLevel(levelNum) {
  if (levelNum === 2 && !state.level2Unlocked) {
    waves.popups.push({
      x: state.width * 0.5,
      y: state.height * 0.36,
      text: 'Clear 2 waves in Level 1 to unlock!',
      color: '#8b2e24',
      alpha: 1,
      vy: -20,
    });
    return;
  }
  state.level = levelNum;
  state.lowHazard = levelNum === 1;
  state.started = true;
  resetGame();
}

function buildStageLayout(waveNum) {
  const cx = state.width * 0.5;
  const cy = state.height * 0.5;
  const rx = Math.min(state.width, state.height);
  // Level 1 stays Open Sea; Level 2 cycles through shifting arena geometry
  const layoutIndex = state.level === 1 ? 0 : ((waveNum - 1) % 3) + 1;
  stage.fadeProgress = 0;

  if (layoutIndex === 0) {
    stage.layoutName = 'Open Sea';
    stage.obstacles = [];
  } else if (layoutIndex === 1) {
    stage.layoutName = 'Twin Reefs';
    stage.obstacles = [
      { x: cx - rx * 0.28, y: cy, radius: rx * 0.068 },
      { x: cx + rx * 0.28, y: cy, radius: rx * 0.068 },
    ];
  } else if (layoutIndex === 2) {
    stage.layoutName = 'Four Bastions';
    const ox = state.width * 0.22;
    const oy = state.height * 0.2;
    stage.obstacles = [
      { x: cx - ox, y: cy - oy, radius: rx * 0.056 },
      { x: cx + ox, y: cy - oy, radius: rx * 0.056 },
      { x: cx - ox, y: cy + oy, radius: rx * 0.056 },
      { x: cx + ox, y: cy + oy, radius: rx * 0.056 },
    ];
  } else {
    stage.layoutName = 'The Strait';
    stage.obstacles = [
      { x: cx - rx * 0.16, y: cy - rx * 0.2, radius: rx * 0.058 },
      { x: cx + rx * 0.16, y: cy - rx * 0.2, radius: rx * 0.058 },
      { x: cx - rx * 0.16, y: cy + rx * 0.2, radius: rx * 0.058 },
      { x: cx + rx * 0.16, y: cy + rx * 0.2, radius: rx * 0.058 },
    ];
  }
}

function resolveObstacleCollision(entity) {
  for (let i = 0; i < stage.obstacles.length; i++) {
    const ob = stage.obstacles[i];
    const r = ob.radius * stage.fadeProgress;
    if (r <= 1) continue;
    const dx = entity.x - ob.x;
    const dy = entity.y - ob.y;
    const dist = Math.hypot(dx, dy) || 0.001;
    const minDist = entity.radius + r;
    if (dist < minDist) {
      const push = minDist - dist;
      entity.x += (dx / dist) * push;
      entity.y += (dy / dist) * push;
    }
  }
}

function beginWaveChallenge() {
  if (state.started) return;
  state.started = true;
  waves.enemies = [];
  waves.effects = [];
  waves.particles = [];
  waves.popups = [];
  state.keys.clear();
  startWave(1);
}

function startWave(waveNum) {
  waves.current = waveNum;
  waves.toSpawn = waveNum === 1 ? 4 : 4 + waveNum * 3;
  const baseInterval = waveNum === 1 ? 1.5 : Math.max(0.32, 1.15 - waveNum * 0.11);
  waves.spawnInterval = state.lowHazard ? baseInterval * 1.4 : baseInterval;
  waves.spawnTimer = 0.6;
  waves.betweenTimer = 0;
  waves.bannerTimer = 2.2;
  const baseTime = Math.max(18, 42 - (waveNum - 1) * 3);
  waves.timeLimit = state.lowHazard ? baseTime + 10 : baseTime;
  waves.timeLeft = waves.timeLimit;
  state.waveDamageTaken = false;
  buildStageLayout(waveNum);
}

function spawnEnemy() {
  const m = BORDER_MARGIN + 22;
  const edge = Math.floor(Math.random() * 4);
  let x = m;
  let y = m;
  if (edge === 0) {
    x = m + Math.random() * (state.width - m * 2);
    y = m;
  } else if (edge === 1) {
    x = m + Math.random() * (state.width - m * 2);
    y = state.height - m;
  } else if (edge === 2) {
    x = m;
    y = m + Math.random() * (state.height - m * 2);
  } else {
    x = state.width - m;
    y = m + Math.random() * (state.height - m * 2);
  }

  const w = waves.current;
  const roll = Math.random();
  let type = 'scout';
  if (w >= 3 && roll > 0.74) type = 'wraith';
  else if (w >= 2 && roll > 0.56) type = 'skirmisher';
  else if (w >= 2 && roll > 0.34) type = 'raider';

  const speedScale = (1 + (w - 1) * 0.11) * (state.lowHazard ? 0.68 : 1);
  const raiderHp = w >= 4 ? 3 : 2;
  const specs = {
    scout: { radius: 13, hp: 1, speed: 96 * speedScale, color: '#6b3e26', points: 10 },
    raider: { radius: 17, hp: raiderHp, speed: 66 * speedScale, color: '#3b3532', points: 30 },
    wraith: { radius: 12, hp: 1, speed: 128 * speedScale, color: '#2b5559', points: 25 },
    skirmisher: { radius: 13, hp: 1, speed: 112 * speedScale, color: '#5c3b5c', points: 20 },
  };
  const s = specs[type];

  waves.enemies.push({
    x,
    y,
    vx: 0,
    vy: 0,
    type,
    radius: s.radius,
    hp: s.hp,
    maxHp: s.hp,
    speed: s.speed,
    color: s.color,
    points: s.points,
    angle: 0,
    hitFlash: 0,
    phase: Math.random() * Math.PI * 2,
    orbitDir: Math.random() < 0.5 ? 1 : -1,
    actionTimer: 1.8 + Math.random() * 2.2,
    dashTimer: 0,
  });
}

function triggerGameOver(reason) {
  if (state.gameOver) return;
  state.defeatReason = reason;
  if (state.score > state.highScore) {
    state.highScore = state.score;
    localStorage.setItem('chartRangerHighScore', String(state.highScore));
  }
  state.gameOver = true;
}

function resetGame() {
  state.score = 0;
  state.wavesCompleted = 0;
  state.waveDamageTaken = false;
  state.combo = 0;
  state.bestCombo = 0;
  state.shakeTimer = 0;
  state.shakeIntensity = 0;
  state.victory = false;
  state.gameOver = false;
  state.defeatReason = '';
  state.invulnTimer = 0;
  state.fireCooldown = 0;
  state.emptyFlash = 0;
  state.pickupSpawnTimer = 0;

  ranger.x = state.width * 0.5;
  ranger.y = state.height * 0.5 + Math.min(state.width, state.height) * 0.2;
  ranger.vx = 0;
  ranger.vy = 0;
  ranger.hp = ranger.maxHp;

  ammo.current = ammo.max;
  ammo.reserve = 9;
  ammo.reloading = false;
  ammo.reloadTimer = 0;
  ammo.arrows = [];

  waves.enemies = [];
  waves.effects = [];
  waves.particles = [];
  waves.popups = [];
  state.keys.clear();

  spawnInitialPickups();
  startWave(1);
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

function spawnParticles(x, y, color, count = 6, speed = 90) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = speed * (0.4 + Math.random() * 0.8);
    waves.particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      size: 1.8 + Math.random() * 2.4,
      color,
      alpha: 0.9,
      life: 0.3 + Math.random() * 0.25,
    });
  }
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

  const sx = ranger.x + Math.cos(targetAngle) * (ranger.radius + 4);
  const sy = ranger.y + Math.sin(targetAngle) * (ranger.radius + 4);
  spawnParticles(sx, sy, '#8b6a42', 4, 65);

  const speed = 560;
  ammo.arrows.push({
    x: sx,
    y: sy,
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

// Sprite collision detection helpers
function checkCircleCollision(a, b, padding = 0) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const minDist = a.radius + b.radius + padding;
  return dx * dx + dy * dy < minDist * minDist;
}

function checkSegmentCircleCollision(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return (cx - x1) * (cx - x1) + (cy - y1) * (cy - y1) <= r * r;
  }
  const t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / lenSq));
  const nearX = x1 + t * dx;
  const nearY = y1 + t * dy;
  const nx = cx - nearX;
  const ny = cy - nearY;
  return nx * nx + ny * ny <= r * r;
}

// Input listeners
window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) {
    e.preventDefault();
  }
  if (key === 'h') {
    state.lowHazard = !state.lowHazard;
    return;
  }
  if (key === '1') {
    selectLevel(1);
    return;
  }
  if (key === '2') {
    selectLevel(2);
    return;
  }
  if (!state.started && key === 'enter') {
    beginWaveChallenge();
    return;
  }
  if (state.victory) {
    if (state.level === 1 && (key === 'enter' || key === '2')) {
      selectLevel(2);
    } else if (key === 'r' || key === ' ') {
      resetGame();
    }
    return;
  }
  if (state.gameOver) {
    if (key === 'r' || key === ' ') resetGame();
    return;
  }
  if (key === ' ') {
    fireArrow(ranger.angle);
  }
  if (key === 'r' || key === 'e') {
    startReload();
  }
  state.keys.add(key);
});

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  if (state.gameOver) {
    resetGame();
    return;
  }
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
  if (state.gameOver || state.victory) return;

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
  resolveObstacleCollision(ranger);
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
  if (state.invulnTimer > 0) state.invulnTimer -= dt;
  if (state.shakeTimer > 0) state.shakeTimer -= dt;
  if (waves.bannerTimer > 0) waves.bannerTimer -= dt;
  if (stage.fadeProgress < 1) {
    stage.fadeProgress = Math.min(1, stage.fadeProgress + dt * 2.2);
  }

  // Reload timer update
  if (ammo.reloading) {
    ammo.reloadTimer -= dt;
    if (ammo.reloadTimer <= 0) {
      finishReload();
    }
  }

  // Wave spawning logic (only runs after challenge begins)
  if (state.started) {
    // Countdown timer during active wave combat
    if (waves.toSpawn > 0 || waves.enemies.length > 0) {
      waves.timeLeft -= dt;
      if (waves.timeLeft <= 0) {
        waves.timeLeft = 0;
        ranger.hp -= 1;
        state.waveDamageTaken = true;
        state.shakeTimer = 0.25;
        state.shakeIntensity = 7;
        if (ranger.hp <= 0) {
          triggerGameOver('Time Expired');
        } else {
          // Grant brief extension after timeout penalty
          waves.timeLeft = 12;
          waves.popups.push({
            x: state.width * 0.5,
            y: state.height * 0.36,
            text: "Time's Up! -1 Health (+12s)",
            color: '#8b2e24',
            alpha: 1,
            vy: -22,
          });
        }
      }
    }

    if (waves.toSpawn > 0) {
      waves.spawnTimer -= dt;
      if (waves.spawnTimer <= 0) {
        spawnEnemy();
        waves.toSpawn -= 1;
        waves.spawnTimer = waves.spawnInterval;
      }
    } else if (waves.enemies.length === 0) {
      if (waves.betweenTimer === 0) {
        state.wavesCompleted += 1;
        const baseBonus = 100 * waves.current;
        const cleanBonus = state.waveDamageTaken ? 0 : 50;
        const timeBonus = Math.floor(waves.timeLeft) * 5;
        const waveBonus = baseBonus + cleanBonus + timeBonus;
        state.score += waveBonus;

        if (state.score > state.highScore) {
          state.highScore = state.score;
          localStorage.setItem('chartRangerHighScore', String(state.highScore));
        }
        if (state.wavesCompleted > state.bestWave) {
          state.bestWave = state.wavesCompleted;
          localStorage.setItem('chartRangerBestWave', String(state.bestWave));
        }

        // Unlock Level 2 & trigger Level 1 Victory after completing 2 waves
        if (state.level === 1 && state.wavesCompleted >= 2) {
          state.level2Unlocked = true;
          localStorage.setItem('chartRangerLevel2Unlocked', 'true');
          state.victory = true;
        } else if (state.level === 2 && state.wavesCompleted >= 4) {
          state.victory = true;
        }

        waves.popups.push({
          x: state.width * 0.5,
          y: state.height * 0.42,
          text: cleanBonus > 0
            ? `Wave ${waves.current} Cleared! +${baseBonus} (Clean +${cleanBonus})`
            : `Wave ${waves.current} Cleared! +${baseBonus}`,
          color: '#2f5d3a',
          alpha: 1,
          vy: -24,
        });
        if (ammo.pickups.length < ammo.maxPickups) spawnPickup();
      }
      waves.betweenTimer += dt;
      if (waves.betweenTimer >= 2.0) {
        startWave(waves.current + 1);
      }
    }
  }

  // Update arrows in flight & check swept sprite collision against enemies
  for (let i = ammo.arrows.length - 1; i >= 0; i--) {
    const arrow = ammo.arrows[i];
    const prevX = arrow.x;
    const prevY = arrow.y;
    arrow.x += arrow.vx * dt;
    arrow.y += arrow.vy * dt;

    let hit = false;
    // Check arrow collision against solid stage reefs
    for (let k = 0; k < stage.obstacles.length; k++) {
      const ob = stage.obstacles[k];
      const r = ob.radius * stage.fadeProgress;
      if (r > 1 && checkSegmentCircleCollision(prevX, prevY, arrow.x, arrow.y, ob.x, ob.y, r)) {
        hit = true;
        waves.effects.push({ x: arrow.x, y: arrow.y, r: 3, alpha: 0.7, maxR: 12 });
        break;
      }
    }
    if (!hit) {
      for (let j = waves.enemies.length - 1; j >= 0; j--) {
      const e = waves.enemies[j];
      if (checkSegmentCircleCollision(prevX, prevY, arrow.x, arrow.y, e.x, e.y, e.radius + 4)) {
        hit = true;
        e.hp -= 1;
        e.hitFlash = 0.14;
        e.dashTimer = 0;

        // Knockback along arrow travel direction
        const aSpeed = Math.hypot(arrow.vx, arrow.vy) || 1;
        e.vx += (arrow.vx / aSpeed) * 180;
        e.vy += (arrow.vy / aSpeed) * 180;

        // Increment hit combo
        state.combo += 1;
        if (state.combo > state.bestCombo) state.bestCombo = state.combo;

        if (e.hp <= 0) {
          const mult = Math.min(4, 1 + Math.floor((state.combo - 1) / 3));
          const pts = e.points * mult;
          state.score += pts;
          waves.effects.push({ x: e.x, y: e.y, r: e.radius * 0.5, alpha: 0.9, maxR: e.radius + 18 });
          spawnParticles(e.x, e.y, e.color, 9, 130);
          waves.popups.push({
            x: e.x,
            y: e.y - 10,
            text: mult > 1 ? `+${pts} x${mult}` : `+${pts}`,
            color: mult > 1 ? '#8b2e24' : '#3b2918',
            alpha: 1,
            vy: -36,
          });
          // Chance to drop a limited arrow bundle where enemy fell
          const dropChance = state.lowHazard ? 0.28 : 0.18;
          if (ammo.pickups.length < ammo.maxPickups && Math.random() < dropChance) {
            ammo.pickups.push({
              x: e.x,
              y: e.y,
              amount: 2,
              radius: 12,
              pulse: 0,
            });
          }
          waves.enemies.splice(j, 1);
        }
        break;
      }
      }
    }

    const outOfBounds =
      arrow.x < BORDER_MARGIN ||
      arrow.x > state.width - BORDER_MARGIN ||
      arrow.y < BORDER_MARGIN ||
      arrow.y > state.height - BORDER_MARGIN;

    if (outOfBounds && !hit) {
      // Missing resets active combo streak
      state.combo = 0;
    }

    if (hit || outOfBounds) {
      ammo.arrows.splice(i, 1);
    }
  }

  // Update enemies with dynamic steering, separation, and flanking across the arena
  const steerLerp = Math.min(1, dt * 6);
  const minX = BORDER_MARGIN + 18;
  const maxX = state.width - BORDER_MARGIN - 18;
  const minY = BORDER_MARGIN + 18;
  const maxY = state.height - BORDER_MARGIN - 18;

  for (let i = waves.enemies.length - 1; i >= 0; i--) {
    const e = waves.enemies[i];
    const dx = ranger.x - e.x;
    const dy = ranger.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;

    e.phase += dt * 4.5;
    e.actionTimer -= dt;
    if (e.dashTimer > 0) e.dashTimer -= dt;

    let mx = nx;
    let my = ny;
    let targetSpeed = e.speed;

    if (e.type === 'scout') {
      // Periodic lunge burst when at mid-range
      if (e.actionTimer <= 0 && dist < 280 && dist > 90) {
        e.dashTimer = 0.32;
        e.actionTimer = 2.6 + Math.random() * 1.8;
      }
      if (e.dashTimer > 0) {
        targetSpeed *= 1.85;
      }
    } else if (e.type === 'wraith') {
      // Dynamic sine-wave weaving across the chart
      const wave = Math.sin(e.phase * 1.15) * 0.9;
      mx = nx - ny * wave;
      my = ny + nx * wave;
    } else if (e.type === 'skirmisher') {
      // Orbit smoothly and periodically reverse direction
      if (e.actionTimer <= 0) {
        e.orbitDir *= -1;
        e.actionTimer = 2.4 + Math.random() * 2.0;
      }
      if (dist < 210) {
        const orbitX = -ny * e.orbitDir;
        const orbitY = nx * e.orbitDir;
        const radialBias = dist < 120 ? -0.25 : 0.22;
        mx = orbitX * 0.9 + nx * radialBias;
        my = orbitY * 0.9 + ny * radialBias;
      }
    }

    // Soft enemy-to-enemy separation so foes fan out across the arena
    let sepX = 0;
    let sepY = 0;
    for (let j = 0; j < waves.enemies.length; j++) {
      if (i === j) continue;
      const other = waves.enemies[j];
      const ox = e.x - other.x;
      const oy = e.y - other.y;
      const odist = Math.hypot(ox, oy);
      const minGap = e.radius + other.radius + 14;
      if (odist > 0 && odist < minGap) {
        const force = (minGap - odist) / minGap;
        sepX += (ox / odist) * force * 1.3;
        sepY += (oy / odist) * force * 1.3;
      }
    }

    mx += sepX;
    my += sepY;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;

    // Smooth velocity steering
    const targetVx = mx * targetSpeed;
    const targetVy = my * targetSpeed;
    e.vx += (targetVx - e.vx) * steerLerp;
    e.vy += (targetVy - e.vy) * steerLerp;

    e.x += e.vx * dt;
    e.y += e.vy * dt;
    resolveObstacleCollision(e);
    e.angle = lerpAngle(e.angle, Math.atan2(e.vy, e.vx), dt * 10);

    // Keep enemies inside chart bounds
    if (e.x < minX) {
      e.x = minX;
      e.vx = Math.abs(e.vx);
    } else if (e.x > maxX) {
      e.x = maxX;
      e.vx = -Math.abs(e.vx);
    }
    if (e.y < minY) {
      e.y = minY;
      e.vy = Math.abs(e.vy);
    } else if (e.y > maxY) {
      e.y = maxY;
      e.vy = -Math.abs(e.vy);
    }

    if (e.hitFlash > 0) e.hitFlash -= dt;

    if (checkCircleCollision(ranger, e, -2) && state.invulnTimer <= 0) {
      ranger.hp -= 1;
      state.waveDamageTaken = true;
      state.combo = 0;
      state.invulnTimer = 1.2;
      state.shakeTimer = 0.22;
      state.shakeIntensity = 6;
      waves.effects.push({ x: ranger.x, y: ranger.y, r: 8, alpha: 0.9, maxR: 38 });
      // Push nearby enemies back slightly to give breathing room
      waves.enemies.forEach((other) => {
        const pdx = other.x - ranger.x;
        const pdy = other.y - ranger.y;
        const pdist = Math.hypot(pdx, pdy) || 1;
        if (pdist < 110) {
          other.vx += (pdx / pdist) * 260;
          other.vy += (pdy / pdist) * 260;
        }
      });
      if (ranger.hp <= 0) {
        triggerGameOver('Defeated by Sea Raiders');
      }
    }
  }

  // Solid enemy-vs-enemy sprite collision resolution so sprites never overlap
  for (let i = 0; i < waves.enemies.length; i++) {
    for (let j = i + 1; j < waves.enemies.length; j++) {
      const a = waves.enemies[i];
      const b = waves.enemies[j];
      if (checkCircleCollision(a, b)) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const overlap = (a.radius + b.radius - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
      }
    }
  }

  // Update floating score/status popups
  for (let i = waves.popups.length - 1; i >= 0; i--) {
    const p = waves.popups[i];
    p.y += p.vy * dt;
    p.alpha -= dt * 1.1;
    if (p.alpha <= 0) waves.popups.splice(i, 1);
  }

  // Update ink-burst effects
  for (let i = waves.effects.length - 1; i >= 0; i--) {
    const fx = waves.effects[i];
    fx.r += (fx.maxR - fx.r) * Math.min(1, dt * 10);
    fx.alpha -= dt * 2.2;
    if (fx.alpha <= 0) waves.effects.splice(i, 1);
  }

  // Update ink & dust particles
  for (let i = waves.particles.length - 1; i >= 0; i--) {
    const p = waves.particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.life -= dt;
    p.alpha = Math.max(0, p.life * 2.2);
    if (p.life <= 0) waves.particles.splice(i, 1);
  }

  // Update pickups & check ranger collection
  for (let i = ammo.pickups.length - 1; i >= 0; i--) {
    const p = ammo.pickups[i];
    p.pulse += dt * 3;
    const dist = Math.hypot(ranger.x - p.x, ranger.y - p.y);
    if (checkCircleCollision(ranger, p) && ammo.reserve < ammo.maxReserve) {
      ammo.reserve = Math.min(ammo.maxReserve, ammo.reserve + p.amount);
      ammo.pickups.splice(i, 1);
    }
  }

  // Slowly replenish limited arrow bundles on the chart
  if (ammo.pickups.length < ammo.maxPickups) {
    state.pickupSpawnTimer += dt;
    if (state.pickupSpawnTimer >= 12) {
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

    // Subtle flight trail
    const trailGrad = ctx.createLinearGradient(-arrow.length * 0.5, 0, -arrow.length * 2.2, 0);
    trailGrad.addColorStop(0, 'rgba(139, 46, 36, 0.36)');
    trailGrad.addColorStop(1, 'rgba(139, 46, 36, 0)');
    ctx.strokeStyle = trailGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-arrow.length * 0.5, 0);
    ctx.lineTo(-arrow.length * 2.2, 0);
    ctx.stroke();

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

function drawEnemies() {
  waves.enemies.forEach((e) => {
    ctx.save();
    ctx.translate(e.x, e.y);

    // Shadow
    ctx.fillStyle = 'rgba(45, 28, 16, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 5, e.radius, e.radius * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(e.angle);

    // Body
    ctx.fillStyle = e.hitFlash > 0 ? '#efe3c6' : e.color;
    ctx.strokeStyle = '#1f150c';
    ctx.lineWidth = e.type === 'raider' ? 2.4 : 1.6;
    ctx.beginPath();
    if (e.type === 'wraith') {
      const flutter = Math.sin(e.phase * 2) * 3;
      ctx.moveTo(e.radius + 4, 0);
      ctx.lineTo(-e.radius, -e.radius * 0.8 + flutter);
      ctx.lineTo(-e.radius * 0.35, 0);
      ctx.lineTo(-e.radius, e.radius * 0.8 + flutter);
      ctx.closePath();
    } else if (e.type === 'skirmisher') {
      // Diamond-cloaked orbiting skirmisher
      ctx.moveTo(e.radius + 3, 0);
      ctx.lineTo(0, -e.radius * 0.9);
      ctx.lineTo(-e.radius, 0);
      ctx.lineTo(0, e.radius * 0.9);
      ctx.closePath();
    } else {
      ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();

    // Brass shield rim on armored raiders
    if (e.type === 'raider') {
      ctx.strokeStyle = '#b98f46';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.68, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
    }

    // Small glowing lantern dot on skirmishers
    if (e.type === 'skirmisher') {
      ctx.fillStyle = '#e6c86e';
      ctx.beginPath();
      ctx.arc(e.radius * 0.65, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glowing ink eyes pointing toward ranger
    ctx.fillStyle = e.type === 'wraith' ? '#b8ece6' : '#e0c080';
    ctx.beginPath();
    ctx.arc(e.radius * 0.35, -3.2, 2, 0, Math.PI * 2);
    ctx.arc(e.radius * 0.35, 3.2, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Small HP pips for multi-HP enemies
    if (e.maxHp > 1) {
      for (let i = 0; i < e.maxHp; i++) {
        const px = e.x - ((e.maxHp - 1) * 8) / 2 + i * 8;
        const py = e.y - e.radius - 8;
        ctx.fillStyle = i < e.hp ? '#8b2e24' : 'rgba(59, 41, 24, 0.25)';
        ctx.beginPath();
        ctx.arc(px, py, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

function drawEffects() {
  waves.effects.forEach((fx) => {
    ctx.save();
    ctx.strokeStyle = `rgba(139, 46, 36, ${Math.max(0, fx.alpha)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, fx.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });

  // Ink & dust particles
  waves.particles.forEach((p) => {
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Floating score & wave bonus popups
  waves.popups.forEach((p) => {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.font = 'bold 13px Georgia, serif';
    ctx.fillStyle = p.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.text, p.x, p.y);
    ctx.restore();
  });
}

function drawWaveHUD() {
  const w = 188;
  const h = 82;
  const x = state.width - BORDER_MARGIN - w - 18;
  const y = BORDER_MARGIN + 18;
  const remaining = waves.enemies.length + waves.toSpawn;

  ctx.save();
  ctx.fillStyle = 'rgba(239, 227, 198, 0.9)';
  ctx.strokeStyle = 'rgba(59, 41, 24, 0.8)';
  ctx.lineWidth = 1.5;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);

  ctx.font = 'bold 12px Georgia, serif';
  ctx.fillStyle = '#3b2918';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`WAVE ${waves.current}`, x + 10, y + 8);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#8b2e24';
  ctx.fillText(`FOES ${remaining}`, x + w - 10, y + 8);

  ctx.textAlign = 'left';
  ctx.font = '12px Georgia, serif';
  ctx.fillStyle = '#3b2918';
  ctx.fillText(`SCORE ${state.score}`, x + 10, y + 27);

  ctx.textAlign = 'right';
  ctx.font = '11px Georgia, serif';
  ctx.fillStyle = 'rgba(59, 41, 24, 0.78)';
  ctx.fillText(`BEST ${state.highScore}`, x + w - 10, y + 28);

  ctx.textAlign = 'left';
  ctx.font = '11px Georgia, serif';
  ctx.fillStyle = '#2f5d3a';
  ctx.fillText(`CLEARED ${state.wavesCompleted}`, x + 10, y + 45);

  // HP seals
  ctx.textAlign = 'right';
  for (let i = 0; i < ranger.maxHp; i++) {
    ctx.fillStyle = i < ranger.hp ? '#8b2e24' : 'rgba(139, 46, 36, 0.2)';
    ctx.beginPath();
    ctx.arc(x + w - 16 - i * 16, y + 66, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.textAlign = 'left';
  ctx.font = 'bold 11px Georgia, serif';
  ctx.fillStyle = '#3b2918';
  ctx.fillText('HEALTH', x + 10, y + 61);

  ctx.restore();

  // Centered wave banner
  if (waves.bannerTimer > 0 && !state.gameOver) {
    const alpha = Math.min(1, waves.bannerTimer * 1.4);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = 'bold 28px Georgia, serif';
    ctx.fillStyle = '#3b2918';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      waves.current === 1 ? '— BEGINNER WAVE 1 —' : `— WAVE ${waves.current} —`,
      state.width * 0.5,
      state.height * 0.3
    );
    ctx.restore();
  }

  // Victory overlay
  if (state.victory) {
    ctx.save();
    ctx.fillStyle = 'rgba(43, 33, 22, 0.48)';
    ctx.fillRect(0, 0, state.width, state.height);

    const vw = 360;
    const vh = 176;
    const vx = state.width * 0.5 - vw / 2;
    const vy = state.height * 0.5 - vh / 2;
    ctx.fillStyle = '#efe3c6';
    ctx.strokeStyle = '#2f5d3a';
    ctx.lineWidth = 2.5;
    ctx.fillRect(vx, vy, vw, vh);
    ctx.strokeRect(vx, vy, vw, vh);
    ctx.strokeRect(vx + 6, vy + 6, vw - 12, vh - 12);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#2f5d3a';
    ctx.font = 'bold 23px Georgia, serif';
    ctx.fillText(
      state.level === 1 ? 'LEVEL 1 COMPLETE!' : 'CHART MASTERED!',
      state.width * 0.5,
      vy + 42
    );

    ctx.fillStyle = '#3b2918';
    ctx.font = '14px Georgia, serif';
    ctx.fillText(
      state.level === 1
        ? 'Shifting Reefs (Level 2) Unlocked!'
        : `All ${state.wavesCompleted} waves conquered in Shifting Reefs!`,
      state.width * 0.5,
      vy + 74
    );

    ctx.font = 'bold 14px Georgia, serif';
    ctx.fillText(`Score ${state.score}  •  Best ${state.highScore}`, state.width * 0.5, vy + 104);

    ctx.font = 'italic 12px Georgia, serif';
    ctx.fillStyle = 'rgba(59, 41, 24, 0.85)';
    ctx.fillText(
      state.level === 1
        ? 'Press Enter / 2 for Level 2  •  R to Replay'
        : 'Press R to Replay  •  1 for Level 1',
      state.width * 0.5,
      vy + 138
    );
    ctx.restore();
  }

  // Game Over overlay
  if (state.gameOver) {
    ctx.save();
    ctx.fillStyle = 'rgba(43, 33, 22, 0.52)';
    ctx.fillRect(0, 0, state.width, state.height);

    const ow = 300;
    const oh = 150;
    const ox = state.width * 0.5 - ow / 2;
    const oy = state.height * 0.5 - oh / 2;
    ctx.fillStyle = '#efe3c6';
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 2.5;
    ctx.fillRect(ox, oy, ow, oh);
    ctx.strokeRect(ox, oy, ow, oh);
    ctx.strokeRect(ox + 6, oy + 6, ow - 12, oh - 12);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8b2e24';
    ctx.font = 'bold 24px Georgia, serif';
    ctx.fillText('VOYAGE LOST', state.width * 0.5, oy + 36);

    if (state.defeatReason) {
      ctx.fillStyle = '#5c261e';
      ctx.font = 'italic 12px Georgia, serif';
      ctx.fillText(state.defeatReason, state.width * 0.5, oy + 58);
    }

    ctx.fillStyle = '#3b2918';
    ctx.font = '14px Georgia, serif';
    ctx.fillText(`Cleared ${state.wavesCompleted}  •  Score ${state.score}`, state.width * 0.5, oy + 84);

    ctx.fillStyle = '#2f5d3a';
    ctx.font = '12px Georgia, serif';
    ctx.fillText(`Best: ${state.highScore} (Waves: ${state.bestWave})`, state.width * 0.5, oy + 104);

    ctx.font = 'italic 12px Georgia, serif';
    ctx.fillStyle = 'rgba(59, 41, 24, 0.85)';
    ctx.fillText('Click or press R to chart again', state.width * 0.5, oy + 128);
    ctx.restore();
  }
}

function drawStageObstacles() {
  stage.obstacles.forEach((ob) => {
    const r = ob.radius * stage.fadeProgress;
    if (r <= 1) return;
    ctx.save();
    ctx.translate(ob.x, ob.y);

    // Dashed shallow-water contour ring
    ctx.strokeStyle = 'rgba(58, 72, 68, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Reef / rock mass
    ctx.fillStyle = '#c8b48e';
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner stone contour
    ctx.strokeStyle = 'rgba(59, 41, 24, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(-r * 0.08, -r * 0.08, r * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  });
}

function draw() {
  ctx.clearRect(0, 0, state.width, state.height);

  ctx.save();
  if (state.shakeTimer > 0) {
    const sx = (Math.random() - 0.5) * 2 * state.shakeIntensity * (state.shakeTimer / 0.22);
    const sy = (Math.random() - 0.5) * 2 * state.shakeIntensity * (state.shakeTimer / 0.22);
    ctx.translate(sx, sy);
  }
  ctx.drawImage(chartCanvas, 0, 0, state.width, state.height);
  drawStageObstacles();
  drawPickups();
  drawEffects();
  drawArrows();
  drawEnemies();
  if (state.invulnTimer <= 0 || Math.floor(state.invulnTimer * 12) % 2 === 0) {
    drawRanger();
  }
  ctx.restore();

  drawAmmoHUD();
  drawWaveHUD();

  // Low Hazard mode badge & pre-challenge banner
  ctx.save();
  const badgeW = 148;
  const badgeH = 26;
  const badgeX = state.width * 0.5 - badgeW / 2;
  const badgeY = BORDER_MARGIN + 18;
  ctx.fillStyle = state.lowHazard ? 'rgba(218, 232, 210, 0.92)' : 'rgba(239, 227, 198, 0.88)';
  ctx.strokeStyle = state.lowHazard ? '#2f5d3a' : 'rgba(59, 41, 24, 0.7)';
  ctx.lineWidth = 1.4;
  ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
  ctx.strokeRect(badgeX, badgeY, badgeW, badgeH);

  ctx.font = 'bold 11px Georgia, serif';
  ctx.fillStyle = state.lowHazard ? '#2f5d3a' : '#3b2918';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    state.lowHazard ? 'LOW HAZARD: ON (H)' : 'LOW HAZARD: OFF (H)',
    state.width * 0.5,
    badgeY + badgeH / 2
  );

  // Wave countdown timer displayed under the mode badge once started
  if (state.started && !state.gameOver) {
    const secs = Math.max(0, Math.ceil(waves.timeLeft));
    const urgent = secs <= 10;
    const tw = 112;
    const th = 28;
    const tx = state.width * 0.5 - tw / 2;
    const ty = badgeY + badgeH + 6;
    ctx.fillStyle = urgent ? 'rgba(232, 188, 178, 0.94)' : 'rgba(239, 227, 198, 0.9)';
    ctx.strokeStyle = urgent ? '#8b2e24' : 'rgba(59, 41, 24, 0.78)';
    ctx.lineWidth = urgent ? 2 : 1.4;
    ctx.fillRect(tx, ty, tw, th);
    ctx.strokeRect(tx, ty, tw, th);

    ctx.font = 'bold 14px Georgia, serif';
    ctx.fillStyle = urgent ? '#8b2e24' : '#3b2918';
    ctx.fillText(`TIME  ${String(secs).padStart(2, '0')}s`, state.width * 0.5, ty + th / 2);
  }

  if (!state.started && !state.gameOver) {
    const pw = 300;
    const ph = 54;
    const px = state.width * 0.5 - pw / 2;
    const py = state.height - BORDER_MARGIN - ph - 36;
    ctx.fillStyle = 'rgba(239, 227, 198, 0.94)';
    ctx.strokeStyle = '#3b2918';
    ctx.lineWidth = 2;
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeRect(px, py, pw, ph);

    ctx.font = 'bold 15px Georgia, serif';
    ctx.fillStyle = '#3b2918';
    ctx.fillText(
      state.level === 1 ? 'LVL 1: BEGINNER CHART — PRESS ENTER' : 'LVL 2: SHIFTING REEFS — PRESS ENTER',
      state.width * 0.5,
      py + 21
    );

    ctx.font = 'italic 11px Georgia, serif';
    ctx.fillStyle = 'rgba(59, 41, 24, 0.8)';
    ctx.fillText(
      state.level2Unlocked
        ? '1: Beginner  •  2: Shifting Reefs  •  H: Low Hazard'
        : 'Clear 2 waves to unlock Level 2  •  H: Low Hazard',
      state.width * 0.5,
      py + 39
    );
  }
  ctx.restore();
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
