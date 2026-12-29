// Pure, framework-free game logic for Neon Rift Runner.
// Kept separate from rendering so every rule can be unit-tested in Node.

export const LANE_COUNT = 3;
export const CENTER_LANE = 1;

/** Clamp any lane value into the valid 0..2 range. */
export function clampLane(lane) {
  if (!Number.isFinite(lane)) return CENTER_LANE;
  return Math.min(LANE_COUNT - 1, Math.max(0, Math.trunc(lane)));
}

/** Move one lane in `direction` (-1 left, +1 right), clamped at the edges. */
export function moveLane(currentLane, direction) {
  const step = direction > 0 ? 1 : direction < 0 ? -1 : 0;
  return clampLane(clampLane(currentLane) + step);
}

/**
 * Collision test.
 * player: { lane, height }  height is jump height in "units" (0 = grounded).
 * entity: { lane, distance, clearance }
 *   distance  — signed distance along the track from the player (0 = same point)
 *   clearance — jump height needed to pass safely over it
 *               (low barriers ~0.45, tall drones are effectively unjumpable)
 * A hit needs the same lane, a close distance, and insufficient jump height.
 */
export function isColliding(player, entity, hitWindow = 0.55) {
  if (!player || !entity) return false;
  if (clampLane(player.lane) !== clampLane(entity.lane)) return false;
  if (Math.abs(entity.distance) > hitWindow) return false;
  const clearance = entity.clearance ?? Number.POSITIVE_INFINITY;
  return (player.height ?? 0) < clearance;
}

/** Shards are collected from the same lane at close range, at any jump height. */
export function isCollected(player, entity, collectWindow = 0.7) {
  if (!player || !entity) return false;
  if (clampLane(player.lane) !== clampLane(entity.lane)) return false;
  return Math.abs(entity.distance) <= collectWindow;
}

/** Combo multiplier: +1x for every 5 chained shards, capped at 5x. */
export function comboMultiplier(combo) {
  const safe = Math.max(0, Math.floor(combo) || 0);
  return Math.min(5, 1 + Math.floor(safe / 5));
}

/** Points for one shard given the combo count *before* collecting it. */
export function shardScore(comboBefore, basePoints = 10) {
  return basePoints * comboMultiplier(comboBefore + 1);
}

/**
 * Advance combo state.
 * state: { combo, timer }  event: 'shard' | 'hit' | 'tick'
 * Collecting refreshes the timer; letting it expire or taking a hit resets.
 */
export function updateCombo(state, event, dt = 0, comboWindow = 4) {
  const combo = Math.max(0, state?.combo ?? 0);
  const timer = Math.max(0, state?.timer ?? 0);
  if (event === 'shard') return { combo: combo + 1, timer: comboWindow };
  if (event === 'hit') return { combo: 0, timer: 0 };
  if (event === 'tick') {
    const nextTimer = timer - Math.max(0, dt);
    if (combo > 0 && nextTimer <= 0) return { combo: 0, timer: 0 };
    return { combo, timer: Math.max(0, nextTimer) };
  }
  return { combo, timer };
}

export const DIFFICULTIES = {
  chill: {
    id: 'chill', label: 'Chill',
    baseSpeed: 14, maxSpeed: 30, speedGainPerLevel: 1.1,
    spawnInterval: 1.25, minSpawnInterval: 0.85,
    doubleBlockChance: 0.12, scoreRate: 1,
  },
  normal: {
    id: 'normal', label: 'Normal',
    baseSpeed: 18, maxSpeed: 42, speedGainPerLevel: 1.6,
    spawnInterval: 1.05, minSpawnInterval: 0.68,
    doubleBlockChance: 0.28, scoreRate: 1.5,
  },
  overdrive: {
    id: 'overdrive', label: 'Overdrive',
    baseSpeed: 24, maxSpeed: 58, speedGainPerLevel: 2.2,
    spawnInterval: 0.88, minSpawnInterval: 0.55,
    doubleBlockChance: 0.45, scoreRate: 2.5,
  },
};

export function getDifficulty(id) {
  return DIFFICULTIES[id] ?? DIFFICULTIES.normal;
}

/** Level rises every 400 metres. Level 1 at the start. */
export function levelForDistance(distanceMetres) {
  return 1 + Math.floor(Math.max(0, distanceMetres) / 400);
}

/** World speed (units/second) for a difficulty at a given level. Monotonic, capped. */
export function speedForLevel(difficultyId, level) {
  const d = getDifficulty(difficultyId);
  const lvl = Math.max(1, Math.floor(level) || 1);
  return Math.min(d.maxSpeed, d.baseSpeed + (lvl - 1) * d.speedGainPerLevel);
}

/** Seconds between obstacle rows; shrinks with level but never below the floor. */
export function spawnIntervalForLevel(difficultyId, level) {
  const d = getDifficulty(difficultyId);
  const lvl = Math.max(1, Math.floor(level) || 1);
  return Math.max(d.minSpawnInterval, d.spawnInterval - (lvl - 1) * 0.045);
}

/**
 * Generate one obstacle row with a fairness guarantee:
 * at most two lanes are ever blocked, so at least one lane is always free.
 * `rng` is injectable for deterministic tests. Returns
 * { blockedLanes: number[], freeLanes: number[] }.
 */
export function generateSpawnRow(rng = Math.random, difficultyId = 'normal', level = 1) {
  const d = getDifficulty(difficultyId);
  const doubleChance = Math.min(
    0.65,
    d.doubleBlockChance + Math.max(0, level - 1) * 0.02,
  );
  const blockCount = rng() < doubleChance ? 2 : 1;
  const lanes = [0, 1, 2];
  // Fisher-Yates shuffle driven by the injected rng.
  for (let i = lanes.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
  }
  const blockedLanes = lanes.slice(0, blockCount).sort((a, b) => a - b);
  const freeLanes = lanes.slice(blockCount).sort((a, b) => a - b);
  return { blockedLanes, freeLanes };
}

/** Pick a lane for a reward, preferring a free lane so rewards stay reachable. */
export function rewardLane(row, rng = Math.random) {
  const pool = row?.freeLanes?.length ? row.freeLanes : [0, 1, 2];
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}

export const POWER_UPS = ['magnet', 'shield', 'slowmo'];

/** Deterministic-with-rng power-up choice. */
export function pickPowerUp(rng = Math.random) {
  return POWER_UPS[Math.min(POWER_UPS.length - 1, Math.floor(rng() * POWER_UPS.length))];
}

/** Jump physics helper: height over a jump of `duration`, peaking at `peak`. */
export function jumpHeight(progress, peak = 1) {
  const p = Math.min(1, Math.max(0, progress));
  return peak * 4 * p * (1 - p); // parabola: 0 -> peak -> 0
}
