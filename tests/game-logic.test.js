import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampLane, moveLane, isColliding, isCollected,
  comboMultiplier, shardScore, updateCombo,
  getDifficulty, levelForDistance, speedForLevel, spawnIntervalForLevel,
  generateSpawnRow, rewardLane, pickPowerUp, jumpHeight, POWER_UPS,
} from '../src/game-logic.js';

// Deterministic rng (mulberry32) so fairness tests are reproducible.
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('lane movement clamps at both edges', () => {
  assert.equal(moveLane(1, -1), 0);
  assert.equal(moveLane(0, -1), 0);
  assert.equal(moveLane(1, 1), 2);
  assert.equal(moveLane(2, 1), 2);
  assert.equal(moveLane(1, 0), 1);
  assert.equal(clampLane(-5), 0);
  assert.equal(clampLane(99), 2);
  assert.equal(clampLane(Number.NaN), 1);
});

test('collision needs same lane, close distance and low jump height', () => {
  const barrier = { lane: 1, distance: 0.1, clearance: 0.45 };
  assert.equal(isColliding({ lane: 1, height: 0 }, barrier), true, 'grounded hit');
  assert.equal(isColliding({ lane: 0, height: 0 }, barrier), false, 'other lane is safe');
  assert.equal(isColliding({ lane: 2, height: 0 }, barrier), false);
  assert.equal(isColliding({ lane: 1, height: 0.9 }, barrier), false, 'jump clears barrier');
  assert.equal(isColliding({ lane: 1, height: 0 }, { ...barrier, distance: 2 }), false, 'too far away');
  assert.equal(isColliding({ lane: 1, height: 0 }, { ...barrier, distance: -0.4 }), true, 'just passed still hits');
});

test('drones cannot be jumped, only dodged', () => {
  const drone = { lane: 2, distance: 0, clearance: 99 };
  assert.equal(isColliding({ lane: 2, height: 1 }, drone), true);
  assert.equal(isColliding({ lane: 1, height: 0 }, drone), false);
});

test('shards collect in-lane at any height', () => {
  assert.equal(isCollected({ lane: 0 }, { lane: 0, distance: 0.5 }), true);
  assert.equal(isCollected({ lane: 0 }, { lane: 1, distance: 0 }), false);
  assert.equal(isCollected({ lane: 0 }, { lane: 0, distance: 3 }), false);
});

test('combo multiplier tiers and cap', () => {
  assert.equal(comboMultiplier(0), 1);
  assert.equal(comboMultiplier(4), 1);
  assert.equal(comboMultiplier(5), 2);
  assert.equal(comboMultiplier(10), 3);
  assert.equal(comboMultiplier(20), 5);
  assert.equal(comboMultiplier(500), 5, 'capped at 5x');
  assert.equal(comboMultiplier(-3), 1);
});

test('combo scoring rewards chained shards', () => {
  assert.equal(shardScore(0), 10);
  assert.equal(shardScore(4), 20, '5th shard reaches 2x');
  assert.equal(shardScore(19), 50, '20th shard reaches 5x');
  assert.ok(shardScore(9) > shardScore(0));
});

test('combo state: collect refreshes, timeout and hits reset', () => {
  let s = { combo: 0, timer: 0 };
  s = updateCombo(s, 'shard');
  s = updateCombo(s, 'shard');
  assert.equal(s.combo, 2);
  assert.ok(s.timer > 0);
  s = updateCombo(s, 'tick', 1);
  assert.equal(s.combo, 2, 'still alive inside the window');
  s = updateCombo(s, 'tick', 99);
  assert.deepEqual(s, { combo: 0, timer: 0 }, 'expired combo resets');
  s = updateCombo(updateCombo(s, 'shard'), 'hit');
  assert.deepEqual(s, { combo: 0, timer: 0 }, 'hit resets combo');
});

test('spawn rows always leave at least one free lane (fairness)', () => {
  for (const difficulty of ['chill', 'normal', 'overdrive']) {
    for (const level of [1, 5, 15, 40]) {
      const rng = seededRng(level * 1000 + difficulty.length);
      for (let i = 0; i < 500; i += 1) {
        const row = generateSpawnRow(rng, difficulty, level);
        assert.ok(row.freeLanes.length >= 1, `${difficulty} L${level} must leave a free lane`);
        assert.ok(row.blockedLanes.length >= 1 && row.blockedLanes.length <= 2);
        assert.equal(row.blockedLanes.length + row.freeLanes.length, 3);
        for (const lane of row.blockedLanes) assert.ok(!row.freeLanes.includes(lane));
        assert.ok(row.freeLanes.includes(rewardLane(row, rng)), 'reward lands in a free lane');
      }
    }
  }
});

test('difficulty presets are ordered and unknown ids fall back to normal', () => {
  assert.ok(getDifficulty('chill').baseSpeed < getDifficulty('normal').baseSpeed);
  assert.ok(getDifficulty('normal').baseSpeed < getDifficulty('overdrive').baseSpeed);
  assert.ok(getDifficulty('overdrive').scoreRate > getDifficulty('chill').scoreRate);
  assert.equal(getDifficulty('nope').id, 'normal');
});

test('speed and spawn rate scale with level, within caps', () => {
  for (const difficulty of ['chill', 'normal', 'overdrive']) {
    const d = getDifficulty(difficulty);
    let prevSpeed = 0;
    let prevInterval = Infinity;
    for (let level = 1; level <= 60; level += 1) {
      const speed = speedForLevel(difficulty, level);
      const interval = spawnIntervalForLevel(difficulty, level);
      assert.ok(speed >= prevSpeed, 'speed never decreases');
      assert.ok(speed <= d.maxSpeed, 'speed is capped');
      assert.ok(interval <= prevInterval, 'spawns never get sparser');
      assert.ok(interval >= d.minSpawnInterval, 'spawn interval has a floor');
      prevSpeed = speed;
      prevInterval = interval;
    }
    assert.ok(speedForLevel(difficulty, 10) > speedForLevel(difficulty, 1), 'game speeds up');
  }
  assert.ok(speedForLevel('overdrive', 5) > speedForLevel('chill', 5));
});

test('levels rise with distance', () => {
  assert.equal(levelForDistance(0), 1);
  assert.equal(levelForDistance(399), 1);
  assert.equal(levelForDistance(400), 2);
  assert.equal(levelForDistance(4000), 11);
  assert.equal(levelForDistance(-50), 1);
});

test('jump arc starts and ends grounded, peaks mid-jump', () => {
  assert.equal(jumpHeight(0), 0);
  assert.equal(jumpHeight(1), 0);
  assert.equal(jumpHeight(0.5), 1);
  assert.ok(jumpHeight(0.5) > jumpHeight(0.2));
  assert.ok(jumpHeight(0.5) > 0.45, 'peak clears a barrier');
});

test('power-up picker only returns known power-ups', () => {
  const rng = seededRng(42);
  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const p = pickPowerUp(rng);
    assert.ok(POWER_UPS.includes(p));
    seen.add(p);
  }
  assert.equal(seen.size, 3, 'all three power-ups can appear');
});
