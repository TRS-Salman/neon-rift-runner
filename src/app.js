import {
  clampLane, moveLane, isColliding, isCollected, comboMultiplier, shardScore,
  updateCombo, getDifficulty, levelForDistance, speedForLevel,
  spawnIntervalForLevel, generateSpawnRow, rewardLane, pickPowerUp, jumpHeight,
} from './game-logic.js';

const W = 480;
const H = 720;
const LANE_X = [120, 240, 360];
const PLAYER_Y = 598;
const BEST_KEY = 'neon-rift-runner-high-score';
const MUTE_KEY = 'neon-rift-runner-muted';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);
const els = {
  score: $('hudScore'), distance: $('hudDistance'), combo: $('hudCombo'), best: $('hudBest'),
  menu: $('menu'), pause: $('pauseOverlay'), gameOver: $('gameOver'), banner: $('banner'),
  powerBar: $('powerBar'), menuBest: $('menuBest'), mute: $('muteBtn'), pauseBtn: $('pauseBtn'),
};

// ---------- responsive, crisp canvas ----------
function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// ---------- synth audio (WebAudio, no external files) ----------
let audioCtx = null;
let muted = localStorage.getItem(MUTE_KEY) === '1';
function ensureAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx?.state === 'suspended') audioCtx.resume();
}
function tone(freq, dur = 0.12, type = 'sine', endFreq = null, volume = 0.16) {
  if (muted || !audioCtx) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t + dur);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}
const sfx = {
  move: () => tone(320, 0.07, 'triangle', 460, 0.07),
  jump: () => tone(380, 0.22, 'sine', 880, 0.13),
  shard: (combo) => tone(660 + Math.min(combo, 20) * 28, 0.11, 'sine', 990 + combo * 20, 0.12),
  power: () => { tone(523, 0.12, 'triangle'); setTimeout(() => tone(784, 0.14, 'triangle'), 70); setTimeout(() => tone(1046, 0.2, 'triangle'), 140); },
  shieldBreak: () => tone(900, 0.3, 'sawtooth', 180, 0.16),
  hit: () => tone(220, 0.45, 'sawtooth', 45, 0.22),
  level: () => { tone(440, 0.12, 'square', null, 0.07); setTimeout(() => tone(660, 0.12, 'square', null, 0.07), 100); setTimeout(() => tone(880, 0.22, 'square', null, 0.08), 200); },
  over: () => tone(392, 0.7, 'triangle', 98, 0.18),
};
function renderMute() { els.mute.textContent = muted ? '🔇' : '🔊'; }
renderMute();

// ---------- game state ----------
let state = 'menu'; // menu | playing | paused | gameover
let difficultyId = 'normal';
let best = Number(localStorage.getItem(BEST_KEY)) || 0;

const player = { lane: 1, x: LANE_X[1], jumpT: -1, height: 0, invuln: 0, tilt: 0 };
let entities = [];   // {kind:'barrier'|'drone'|'shard'|'power', lane, x, y, power?, resolved, spin}
let particles = [];
let stars = [];
let score = 0;
let distance = 0;
let shardsCollected = 0;
let comboState = { combo: 0, timer: 0 };
let bestCombo = 0;
let level = 1;
let spawnTimer = 0.6;
let powerTimer = 7;
let shake = 0;
let scroll = 0;
let elapsed = 0;
const powers = { magnet: 0, slowmo: 0, shield: false };

for (let i = 0; i < 130; i += 1) {
  stars.push({ x: Math.random() * W, y: Math.random() * H, layer: 0.25 + Math.random() * 0.95, r: 0.6 + Math.random() * 1.8 });
}

function currentLaneFromX() {
  return clampLane(Math.round((player.x - LANE_X[0]) / (LANE_X[1] - LANE_X[0])));
}

function resetRun() {
  entities = [];
  particles = [];
  score = 0; distance = 0; shardsCollected = 0;
  comboState = { combo: 0, timer: 0 }; bestCombo = 0;
  level = 1; spawnTimer = 0.9; powerTimer = 7 + Math.random() * 4;
  shake = 0;
  powers.magnet = 0; powers.slowmo = 0; powers.shield = false;
  player.lane = 1; player.x = LANE_X[1]; player.jumpT = -1; player.height = 0; player.invuln = 0;
  updateHud(true);
  renderPowers();
}

function showBanner(text) {
  els.banner.textContent = text;
  els.banner.hidden = false;
  els.banner.style.animation = 'none';
  void els.banner.offsetWidth; // restart CSS animation
  els.banner.style.animation = '';
  clearTimeout(showBanner.timer);
  showBanner.timer = setTimeout(() => { els.banner.hidden = true; }, 1600);
}

function burst(x, y, color, count = 16, speed = 190) {
  for (let i = 0; i < count; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.3 + Math.random() * 0.9);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0.45 + Math.random() * 0.4, age: 0, color, r: 1.5 + Math.random() * 2.6 });
  }
}

function spawnRow() {
  const row = generateSpawnRow(Math.random, difficultyId, level);
  for (const lane of row.blockedLanes) {
    const droneChance = Math.min(0.5, 0.3 + level * 0.02);
    const kind = Math.random() < droneChance ? 'drone' : 'barrier';
    entities.push({ kind, lane, x: LANE_X[lane], y: -70, resolved: false, spin: Math.random() * Math.PI * 2 });
  }
  // Shard trail down a guaranteed-free lane, slightly ahead of the row.
  if (Math.random() < 0.78) {
    const lane = rewardLane(row);
    const count = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i += 1) {
      entities.push({ kind: 'shard', lane, x: LANE_X[lane], y: -70 - 64 - i * 58, resolved: false, spin: i * 0.7 });
    }
  }
}

function spawnPowerUp() {
  const lane = Math.floor(Math.random() * 3);
  const blocked = entities.some((e) => e.kind !== 'shard' && e.kind !== 'power' && e.lane === lane && e.y < 60);
  if (blocked) { powerTimer = 1.2; return; }
  entities.push({ kind: 'power', power: pickPowerUp(), lane, x: LANE_X[lane], y: -70, resolved: false, spin: 0 });
}

function applyPower(kind) {
  if (kind === 'magnet') powers.magnet = 8;
  if (kind === 'slowmo') powers.slowmo = 5;
  if (kind === 'shield') powers.shield = true;
  const label = { magnet: '🧲 MAGNET', shield: '🛡 SHIELD', slowmo: '⏳ SLOW-MO' }[kind];
  showBanner(label);
  sfx.power();
  renderPowers();
}

function renderPowers() {
  const chips = [];
  if (powers.shield) chips.push('<span class="power-chip" style="color:#3dff9e">🛡 Shield ready</span>');
  if (powers.magnet > 0) chips.push(`<span class="power-chip" style="color:#ffd23f">🧲 Magnet ${Math.ceil(powers.magnet)}s</span>`);
  if (powers.slowmo > 0) chips.push(`<span class="power-chip" style="color:#b79bff">⏳ Slow-mo ${Math.ceil(powers.slowmo)}s</span>`);
  els.powerBar.innerHTML = chips.join('');
  els.powerBar.hidden = chips.length === 0;
}

function takeHit(entity) {
  entity.resolved = true;
  burst(player.x, PLAYER_Y - player.height * 46, '#ff5a5a', 30, 280);
  shake = 16;
  comboState = updateCombo(comboState, 'hit');
  if (powers.shield) {
    powers.shield = false;
    player.invuln = 1.6;
    showBanner('🛡 SHIELD DOWN');
    sfx.shieldBreak();
    renderPowers();
    return;
  }
  gameOver();
}

function gameOver() {
  state = 'gameover';
  shake = 22;
  sfx.hit();
  setTimeout(() => sfx.over(), 180);
  const finalScore = Math.floor(score);
  const isBest = finalScore > best;
  if (isBest) {
    best = finalScore;
    localStorage.setItem(BEST_KEY, String(best));
  }
  $('finalScore').textContent = finalScore.toLocaleString();
  $('finalDistance').textContent = `${Math.floor(distance)} m`;
  $('finalShards').textContent = shardsCollected;
  $('finalCombo').textContent = `×${comboMultiplier(bestCombo)} (${bestCombo})`;
  $('finalLevel').textContent = level;
  $('finalBest').textContent = best.toLocaleString();
  $('newBest').hidden = !isBest;
  els.gameOver.hidden = false;
  updateHud(true);
}

function update(dt) {
  elapsed += dt;
  const slowFactor = powers.slowmo > 0 ? 0.45 : 1;
  const speedUnits = speedForLevel(difficultyId, level) * slowFactor;
  const speedPx = speedUnits * 22;
  scroll += speedPx * dt;

  for (const s of stars) {
    s.y += speedPx * s.layer * 0.55 * dt;
    if (s.y > H + 4) { s.y = -4; s.x = Math.random() * W; }
  }
  particles = particles.filter((p) => {
    p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt;
    return p.age < p.life;
  });
  shake = Math.max(0, shake - dt * 46);

  if (state !== 'playing') return;

  distance += speedUnits * dt;
  score += speedUnits * dt * getDifficulty(difficultyId).scoreRate;
  comboState = updateCombo(comboState, 'tick', dt);
  if (powers.magnet > 0) powers.magnet -= dt;
  if (powers.slowmo > 0) powers.slowmo -= dt;
  if (player.invuln > 0) player.invuln -= dt;
  renderPowers();

  const newLevel = levelForDistance(distance);
  if (newLevel > level) {
    level = newLevel;
    showBanner(`⚡ LEVEL ${level}`);
    sfx.level();
    burst(player.x, PLAYER_Y - 60, '#22e6ff', 26, 240);
  }

  // Smooth lane movement (frame-rate independent exponential approach).
  const targetX = LANE_X[player.lane];
  player.x += (targetX - player.x) * Math.min(1, dt * 16);
  player.tilt = Math.max(-0.4, Math.min(0.4, (targetX - player.x) / 130));

  // Jump / phase arc.
  if (player.jumpT >= 0) {
    player.jumpT += dt / 0.62;
    if (player.jumpT >= 1) { player.jumpT = -1; player.height = 0; }
    else player.height = jumpHeight(player.jumpT);
  }

  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnRow();
    spawnTimer = spawnIntervalForLevel(difficultyId, level) / slowFactor;
  }
  powerTimer -= dt;
  if (powerTimer <= 0) {
    spawnPowerUp();
    powerTimer = 9 + Math.random() * 6;
  }

  const laneNow = currentLaneFromX();
  for (const e of entities) {
    e.y += speedPx * dt;
    e.spin += dt * 4;
    if (e.resolved) continue;

    if (e.kind === 'shard' && powers.magnet > 0) {
      const dy = PLAYER_Y - e.y;
      if (dy > -30 && dy < 300) e.x += (player.x - e.x) * Math.min(1, dt * 9);
    }

    const dist = (PLAYER_Y - e.y) / 80;
    if (e.kind === 'shard' || e.kind === 'power') {
      const magnetGrab = e.kind === 'shard' && powers.magnet > 0
        && Math.abs(e.y - PLAYER_Y) < 52 && Math.abs(e.x - player.x) < 58;
      if (magnetGrab || isCollected({ lane: laneNow }, { lane: e.lane, distance: dist })) {
        e.resolved = true;
        if (e.kind === 'shard') {
          score += shardScore(comboState.combo);
          comboState = updateCombo(comboState, 'shard');
          bestCombo = Math.max(bestCombo, comboState.combo);
          shardsCollected += 1;
          burst(e.x, e.y, '#22e6ff', 10, 150);
          sfx.shard(comboState.combo);
        } else {
          burst(e.x, e.y, '#ffd23f', 22, 220);
          applyPower(e.power);
        }
      }
    } else if (player.invuln <= 0) {
      const clearance = e.kind === 'barrier' ? 0.45 : 99;
      if (isColliding({ lane: laneNow, height: player.height }, { lane: e.lane, distance: dist, clearance })) {
        takeHit(e);
        if (state !== 'playing') return;
      }
    }
    if (e.y > H + 90) e.resolved = true;
  }
  entities = entities.filter((e) => e.y < H + 100 && !e.resolved);

  // Engine trail.
  if (Math.random() < 0.75) {
    particles.push({
      x: player.x + (Math.random() - 0.5) * 12, y: PLAYER_Y + 26 - player.height * 46,
      vx: (Math.random() - 0.5) * 30, vy: 170 + Math.random() * 90,
      life: 0.32, age: 0, color: Math.random() < 0.5 ? '#22e6ff' : '#ff2e9a', r: 1.6 + Math.random() * 2,
    });
  }
  updateHud();
}

let lastHud = '';
function updateHud(force = false) {
  const key = `${Math.floor(score)}|${Math.floor(distance)}|${comboMultiplier(comboState.combo)}|${best}`;
  if (!force && key === lastHud) return;
  lastHud = key;
  els.score.textContent = Math.floor(score).toLocaleString();
  els.distance.textContent = `${Math.floor(distance)} m`;
  els.combo.textContent = comboState.combo > 1
    ? `×${comboMultiplier(comboState.combo)} · ${comboState.combo}` : '×1';
  els.best.textContent = Math.max(best, Math.floor(score)).toLocaleString();
  els.menuBest.textContent = best.toLocaleString();
}

// ---------- drawing ----------
function roundedRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a0630');
  bg.addColorStop(0.55, '#07071c');
  bg.addColorStop(1, '#12042e');
  ctx.fillStyle = bg;
  ctx.fillRect(-30, -30, W + 60, H + 60);

  // Parallax stars.
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + s.layer * 0.6;
    ctx.fillStyle = s.layer > 0.9 ? '#bffcff' : '#8b9bff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Track.
  const track = ctx.createLinearGradient(0, 0, W, 0);
  track.addColorStop(0, 'rgba(139,92,255,0.10)');
  track.addColorStop(0.5, 'rgba(34,230,255,0.07)');
  track.addColorStop(1, 'rgba(255,46,154,0.10)');
  ctx.fillStyle = track;
  ctx.fillRect(48, 0, W - 96, H);

  // Moving grid lines.
  ctx.strokeStyle = 'rgba(139,92,255,0.28)';
  ctx.lineWidth = 1;
  const gridGap = 64;
  for (let y = (scroll % gridGap) - gridGap; y < H; y += gridGap) {
    ctx.beginPath(); ctx.moveTo(48, y); ctx.lineTo(W - 48, y); ctx.stroke();
  }
  // Lane rails + dividers.
  for (const [x, color] of [[48, '#ff2e9a'], [180, 'rgba(34,230,255,0.5)'], [300, 'rgba(34,230,255,0.5)'], [W - 48, '#22e6ff']]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = x === 48 || x === W - 48 ? 3 : 2;
    ctx.shadowColor = color; ctx.shadowBlur = 10;
    ctx.setLineDash(x === 180 || x === 300 ? [26, 30] : []);
    ctx.lineDashOffset = -scroll;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;

  for (const e of entities) drawEntity(e);
  drawPlayer();

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color; ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;

  if (powers.slowmo > 0 && state === 'playing') {
    ctx.fillStyle = 'rgba(139,92,255,0.12)';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

function drawEntity(e) {
  if (e.kind === 'shard') {
    const bob = Math.sin(e.spin) * 3;
    ctx.save();
    ctx.translate(e.x, e.y + bob);
    ctx.rotate(Math.sin(e.spin * 0.7) * 0.35);
    ctx.shadowColor = '#22e6ff'; ctx.shadowBlur = 16;
    ctx.fillStyle = '#a8f6ff';
    ctx.beginPath();
    ctx.moveTo(0, -15); ctx.lineTo(10, 0); ctx.lineTo(0, 15); ctx.lineTo(-10, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#22e6ff';
    ctx.beginPath();
    ctx.moveTo(0, -9); ctx.lineTo(5, 0); ctx.lineTo(0, 9); ctx.lineTo(-5, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    return;
  }
  if (e.kind === 'power') {
    const meta = {
      magnet: ['🧲', '#ffd23f'], shield: ['🛡', '#3dff9e'], slowmo: ['⏳', '#b79bff'],
    }[e.power];
    ctx.save();
    ctx.translate(e.x, e.y + Math.sin(e.spin) * 4);
    ctx.shadowColor = meta[1]; ctx.shadowBlur = 20;
    ctx.strokeStyle = meta[1]; ctx.lineWidth = 2.5;
    ctx.fillStyle = 'rgba(8,10,34,0.9)';
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.font = '22px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(meta[0], 0, 1);
    ctx.restore();
    return;
  }
  if (e.kind === 'barrier') {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.shadowColor = '#ff2e9a'; ctx.shadowBlur = 16;
    roundedRect(-46, -17, 92, 34, 8);
    ctx.fillStyle = 'rgba(60,4,36,0.92)'; ctx.fill();
    ctx.strokeStyle = '#ff2e9a'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.save();
    roundedRect(-46, -17, 92, 34, 8); ctx.clip();
    ctx.fillStyle = 'rgba(255,210,63,0.9)';
    for (let x = -58; x < 60; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 17); ctx.lineTo(x + 12, -17); ctx.lineTo(x + 22, -17); ctx.lineTo(x + 10, 17);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
    return;
  }
  // Drone — tall, must be dodged.
  ctx.save();
  ctx.translate(e.x, e.y + Math.sin(e.spin * 1.4) * 4);
  ctx.shadowColor = '#ff5a5a'; ctx.shadowBlur = 18;
  ctx.fillStyle = '#2a0a18';
  ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, 30); ctx.lineTo(34, 6); ctx.lineTo(22, -24); ctx.lineTo(-22, -24); ctx.lineTo(-34, 6);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.shadowBlur = 0;
  const pulse = 6 + Math.sin(elapsed * 8) * 2;
  ctx.fillStyle = '#ff2e4d';
  ctx.shadowColor = '#ff2e4d'; ctx.shadowBlur = 16;
  ctx.beginPath(); ctx.arc(0, 2, pulse, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,90,90,0.75)'; ctx.lineWidth = 3;
  for (const sx of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(sx * 24, -18); ctx.lineTo(sx * 46, -30); ctx.stroke();
    ctx.beginPath(); ctx.arc(sx * 48, -31, 7, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawPlayer() {
  const lift = player.height * 46;
  const scale = 1 + player.height * 0.28;
  // Shadow stays on the track while jumping.
  ctx.save();
  ctx.globalAlpha = 0.4 - player.height * 0.18;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(player.x, PLAYER_Y + 30, 30 - player.height * 8, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (player.invuln > 0 && Math.floor(elapsed * 14) % 2 === 0) ctx.globalAlpha = 0.35;
  ctx.save();
  ctx.translate(player.x, PLAYER_Y - lift + Math.sin(elapsed * 3) * 2);
  ctx.rotate(player.tilt);
  ctx.scale(scale, scale);

  if (powers.shield) {
    ctx.strokeStyle = 'rgba(61,255,158,0.9)';
    ctx.shadowColor = '#3dff9e'; ctx.shadowBlur = 18; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(0, 0, 42 + Math.sin(elapsed * 5) * 3, 0, Math.PI * 2); ctx.stroke();
  }
  if (powers.magnet > 0) {
    ctx.strokeStyle = 'rgba(255,210,63,0.45)';
    ctx.shadowColor = '#ffd23f'; ctx.shadowBlur = 12; ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]); ctx.lineDashOffset = -elapsed * 40;
    ctx.beginPath(); ctx.arc(0, 0, 56, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Ship.
  ctx.shadowColor = '#22e6ff'; ctx.shadowBlur = 22;
  const hull = ctx.createLinearGradient(0, -38, 0, 34);
  hull.addColorStop(0, '#c9fbff');
  hull.addColorStop(0.45, '#22e6ff');
  hull.addColorStop(1, '#2563eb');
  ctx.fillStyle = hull;
  ctx.beginPath();
  ctx.moveTo(0, -40);
  ctx.quadraticCurveTo(10, -14, 30, 22);
  ctx.lineTo(12, 16); ctx.lineTo(6, 30); ctx.lineTo(-6, 30); ctx.lineTo(-12, 16); ctx.lineTo(-30, 22);
  ctx.quadraticCurveTo(-10, -14, 0, -40);
  ctx.closePath(); ctx.fill();
  ctx.shadowColor = '#ff2e9a'; ctx.shadowBlur = 16;
  ctx.fillStyle = '#ff2e9a';
  ctx.beginPath(); ctx.ellipse(0, -8, 7, 15, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.ellipse(-2, -14, 2.4, 5, -0.3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ---------- main loop (delta-timed, FPS independent) ----------
let lastTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (state !== 'paused') update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- controls ----------
function move(dir) {
  if (state !== 'playing') return;
  const next = moveLane(player.lane, dir);
  if (next !== player.lane) { player.lane = next; sfx.move(); }
}
function jump() {
  if (state !== 'playing' || player.jumpT >= 0) return;
  player.jumpT = 0;
  sfx.jump();
  burst(player.x, PLAYER_Y + 28, '#8b5cff', 8, 110);
}
function startGame() {
  ensureAudio();
  resetRun();
  state = 'playing';
  els.menu.hidden = true;
  els.gameOver.hidden = true;
  els.pause.hidden = true;
  showBanner('GO!');
  tone(660, 0.16, 'triangle', 990, 0.14);
}
function togglePause(force) {
  if (state === 'playing' || force === true) {
    if (state !== 'playing' && force !== true) return;
    state = 'paused';
    els.pause.hidden = false;
    els.pauseBtn.textContent = '▶';
  } else if (state === 'paused') {
    state = 'playing';
    els.pause.hidden = true;
    els.pauseBtn.textContent = '⏸';
    lastTime = performance.now();
  }
}
function toMenu() {
  state = 'menu';
  resetRun();
  els.menu.hidden = false;
  els.pause.hidden = true;
  els.gameOver.hidden = true;
  els.pauseBtn.textContent = '⏸';
  updateHud(true);
}

document.querySelectorAll('.diff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    ensureAudio();
    difficultyId = btn.dataset.difficulty;
    document.querySelectorAll('.diff-btn').forEach((b) => {
      b.classList.toggle('selected', b === btn);
      b.setAttribute('aria-checked', String(b === btn));
    });
    tone(520, 0.08, 'triangle', 760, 0.08);
  });
});
$('startBtn').addEventListener('click', startGame);
$('restartBtn').addEventListener('click', startGame);
$('resumeBtn').addEventListener('click', () => togglePause());
$('quitBtn').addEventListener('click', toMenu);
$('menuBtn').addEventListener('click', toMenu);
els.pauseBtn.addEventListener('click', () => { ensureAudio(); togglePause(); });
els.mute.addEventListener('click', () => {
  muted = !muted;
  localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  renderMute();
  if (!muted) { ensureAudio(); tone(660, 0.1, 'triangle'); }
});

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(key)) event.preventDefault();
  if (event.repeat) return;
  ensureAudio();
  if (key === 'arrowleft' || key === 'a') move(-1);
  else if (key === 'arrowright' || key === 'd') move(1);
  else if (key === ' ' || key === 'arrowup' || key === 'w') {
    if (state === 'menu' || state === 'gameover') startGame();
    else jump();
  } else if (key === 'enter') {
    if (state === 'menu' || state === 'gameover') startGame();
    else if (state === 'paused') togglePause();
  } else if (key === 'p' || key === 'escape') togglePause();
  else if (key === 'm') els.mute.click();
});

// Touch: swipe to change lane / jump, tap a third of the screen.
let touchStart = null;
canvas.addEventListener('pointerdown', (event) => {
  ensureAudio();
  touchStart = { x: event.clientX, y: event.clientY, t: performance.now(), swiped: false };
});
canvas.addEventListener('pointermove', (event) => {
  if (!touchStart || touchStart.swiped || state !== 'playing') return;
  const dx = event.clientX - touchStart.x;
  const dy = event.clientY - touchStart.y;
  if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy)) {
    move(dx > 0 ? 1 : -1);
    touchStart.swiped = true;
  } else if (dy < -32) {
    jump();
    touchStart.swiped = true;
  }
});
canvas.addEventListener('pointerup', (event) => {
  if (!touchStart || touchStart.swiped || state !== 'playing') { touchStart = null; return; }
  const quick = performance.now() - touchStart.t < 300;
  const still = Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) < 14;
  if (quick && still) {
    const rect = canvas.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    if (ratio < 0.34) move(-1);
    else if (ratio > 0.66) move(1);
    else jump();
  }
  touchStart = null;
});

for (const [id, action] of [['touchLeft', () => move(-1)], ['touchRight', () => move(1)], ['touchJump', jump]]) {
  $(id).addEventListener('pointerdown', (event) => {
    event.preventDefault();
    ensureAudio();
    action();
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing') togglePause(true);
});

updateHud(true);
