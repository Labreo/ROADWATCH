// Bump Radar's detector on synthetic motion data (60 Hz), no phone needed.
//   cd mobile && node --experimental-strip-types --test tests/
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BumpDetector, RideCoverage } from '../src/lib/bumpDetector.ts';

const HZ = 60;
const G = 9.81;

/** Deterministic pseudo-random numbers, so every run sees the same road. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Roughly normal noise from a uniform source. */
function gauss(r) {
  return (r() + r() + r() + r() + r() + r() - 3) / Math.sqrt(0.5);
}

/**
 * A ride: `seconds` of road texture (sigma m/s² along gravity) with pothole
 * impacts at the given times (s). `up` is gravity's direction in phone axes.
 */
function ride({ seconds = 20, sigma = 0.6, potholes = [], breakers = [], speedKmh = 30, speedAt = null, rotation = 20, up = [0, 0, 1], seed = 1, impact = 9 }) {
  const r = rng(seed);
  const n = Math.hypot(...up);
  const u = up.map(c => c / n);
  const samples = [];
  for (let i = 0; i < seconds * HZ; i++) {
    const t = (i / HZ) * 1000;
    let v = gauss(r) * sigma;
    for (const p of potholes) {
      const dt = t / 1000 - p;
      // Drop into the hole, then the hard hit on the far edge (~80 ms).
      if (dt >= 0 && dt < 0.04) v += -impact * 0.6;
      if (dt >= 0.04 && dt < 0.08) v += impact;
    }
    for (const b of breakers) {
      const dt = t / 1000 - b;
      // Wheel climbs the hump (lift), then comes down the far side.
      if (dt >= 0 && dt < 0.1) v += impact * 0.75;
      if (dt >= 0.1 && dt < 0.2) v += -impact * 0.5;
    }
    const a = u.map(c => c * (G + v));
    samples.push({ t, ax: a[0], ay: a[1], az: a[2], rotation, speedKmh: speedAt ? speedAt(t / 1000) : speedKmh });
  }
  return samples;
}

function run(samples) {
  const shocks = [];
  const d = new BumpDetector(s => shocks.push(s));
  for (const s of samples) d.push(s);
  d.flush();
  return shocks;
}

test('finds each pothole on an ordinary road, once', () => {
  const shocks = run(ride({ potholes: [5, 12] }));
  assert.equal(shocks.length, 2);
  assert.ok(Math.abs(shocks[0].t - 5000) < 200);
  assert.ok(Math.abs(shocks[1].t - 12000) < 200);
});

test('a rough but even road files nothing', () => {
  assert.equal(run(ride({ sigma: 1.8, seed: 7 })).length, 0);
});

test('a smooth road files nothing', () => {
  assert.equal(run(ride({ sigma: 0.2, seed: 3 })).length, 0);
});

test('walking pace is ignored (speed below 8 km/h)', () => {
  assert.equal(run(ride({ potholes: [5], speedKmh: 5 })).length, 0);
});

test('a phone being handled is ignored (fast rotation)', () => {
  assert.equal(run(ride({ potholes: [5], rotation: 400 })).length, 0);
});

test('works with the phone tilted in a pocket', () => {
  const shocks = run(ride({ potholes: [6], up: [0.3, 0.8, 0.5], seed: 11 }));
  assert.equal(shocks.length, 1);
});

test('two hits 300 ms apart count as one jolt', () => {
  assert.equal(run(ride({ potholes: [5, 5.3] })).length, 1);
});

test('a small bump below the floor is not a pothole', () => {
  assert.equal(run(ride({ potholes: [5], impact: 3, sigma: 0.3 })).length, 0);
});

test('a pothole drops first and the rider did not brake', () => {
  const [s] = run(ride({ potholes: [15] }));
  assert.equal(s.firstSign, -1);
  assert.equal(s.slowed, false);
});

test('a speed breaker lifts first and the rider braked for it', () => {
  // Cruising at 35 km/h, brakes to 12 km/h over the 3 s before the hump at 15 s.
  const speedAt = s => (s < 12 ? 35 : s < 15 ? 35 - ((s - 12) / 3) * 23 : 12);
  const shocks = run(ride({ breakers: [15], speedAt }));
  assert.equal(shocks.length, 1);
  assert.equal(shocks[0].firstSign, 1);
  assert.equal(shocks[0].slowed, true);
});

test('braking hard for a pothole you saw still reads as a pothole by shape', () => {
  const speedAt = s => (s < 12 ? 35 : 15);
  const [s] = run(ride({ potholes: [15], speedAt }));
  assert.equal(s.firstSign, -1);
  assert.equal(s.slowed, true);
});

/** GPS every second, motion at 60 Hz except during `pause` = [fromS, toS]. */
function coverage({ seconds = 300, speedKmh = 30, pause = null }) {
  const c = new RideCoverage();
  for (let i = 0; i <= seconds * HZ; i++) {
    const ms = (i * 1000) / HZ;
    const s = i / HZ;
    if (!pause || s < pause[0] || s >= pause[1]) c.motion(ms);
    if (i % HZ === 0) c.fix(ms, speedKmh);
  }
  return c;
}

test('coverage: a steady sensor leaves nothing unchecked', () => {
  const c = coverage({});
  assert.ok(c.movingMs > 290_000);
  assert.equal(c.uncheckedMs, 0);
});

test('coverage: a sensor paused while locked is measured', () => {
  const c = coverage({ pause: [60, 180] }); // two minutes without motion data
  assert.ok(Math.abs(c.uncheckedMs - 117_000) < 3_000, `unchecked ${c.uncheckedMs}`);
});

test('coverage: standing still does not count', () => {
  const c = coverage({ speedKmh: 0, pause: [60, 180] });
  assert.equal(c.movingMs, 0);
  assert.equal(c.uncheckedMs, 0);
});
