const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// Game state
const state = {
  lastTime: 0,
  keys: new Set(),
};

// Player entity
const player = {
  x: canvas.width / 2 - 20,
  y: canvas.height / 2 - 20,
  width: 40,
  height: 40,
  speed: 260, // pixels per second
  color: '#4f9cff',
};

// Input listeners
window.addEventListener('keydown', (e) => {
  state.keys.add(e.key.toLowerCase());
});

window.addEventListener('keyup', (e) => {
  state.keys.delete(e.key.toLowerCase());
});

function update(dt) {
  let dx = 0;
  let dy = 0;

  if (state.keys.has('arrowleft') || state.keys.has('a')) dx -= 1;
  if (state.keys.has('arrowright') || state.keys.has('d')) dx += 1;
  if (state.keys.has('arrowup') || state.keys.has('w')) dy -= 1;
  if (state.keys.has('arrowdown') || state.keys.has('s')) dy += 1;

  // Normalize diagonal movement
  if (dx !== 0 && dy !== 0) {
    const length = Math.hypot(dx, dy);
    dx /= length;
    dy /= length;
  }

  player.x += dx * player.speed * dt;
  player.y += dy * player.speed * dt;

  // Keep player inside canvas bounds
  player.x = Math.max(0, Math.min(canvas.width - player.width, player.x));
  player.y = Math.max(0, Math.min(canvas.height - player.height, player.y));
}

function draw() {
  // Clear canvas
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Draw player
  ctx.fillStyle = player.color;
  ctx.fillRect(player.x, player.y, player.width, player.height);
}

function gameLoop(timestamp) {
  const dt = Math.min((timestamp - state.lastTime) / 1000, 0.05);
  state.lastTime = timestamp;

  update(dt);
  draw();

  requestAnimationFrame(gameLoop);
}

// Start loop
requestAnimationFrame((timestamp) => {
  state.lastTime = timestamp;
  gameLoop(timestamp);
});
