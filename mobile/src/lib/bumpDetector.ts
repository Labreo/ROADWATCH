/**
 * Pothole shock detector for a phone riding in a vehicle.
 *
 * 1. Gravity is tracked with a low-pass filter on accelerationIncludingGravity, so the
 *    phone can sit in any orientation (pocket, dashboard mount, handlebar).
 * 2. Each sample's vertical shock is the linear acceleration projected on that gravity
 *    direction: a_v = (a - g) . g/|g|.
 * 3. A shock counts when |a_v| exceeds both a floor and 4x the recent RMS road noise
 *    (so rough but even roads do not trigger), the phone is not being handled (high
 *    rotation rate), and the vehicle is moving. Hits closer than the refractory gap
 *    merge into one, keeping the peak.
 * 4. Each jolt carries its shape. `firstSign` is the direction of the first big swing
 *    (at least 40% of the peak, within 250 ms before it): a pothole drops the wheel
 *    first (-1), a speed breaker lifts it first (+1). `slowed` says the rider braked
 *    before it (slowest speed in the last 4 s at most 70% of the 10 s before), which
 *    riders do for breakers they know and rarely for a pothole they didn't see.
 */
export interface MotionSample {
  t: number;                 // ms
  ax: number; ay: number; az: number;   // accelerationIncludingGravity, m/s²
  rotation?: number;         // |rotationRate|, deg/s
  speedKmh?: number | null;
}

export interface Shock {
  t: number;
  intensity: number;
  vertical: number;
  /** -1: dropped first (pothole shape). 1: lifted first (speed breaker shape). */
  firstSign: -1 | 1;
  /** The rider slowed down just before the jolt. */
  slowed: boolean;
}

export const DETECTOR = {
  gravityAlpha: 0.92,
  floor: 5.5,           // m/s², minimum vertical shock
  noiseFactor: 4,       // shock must beat this many times the running RMS
  noiseWindow: 120,     // samples (~2 s at 60 Hz)
  refractoryMs: 700,
  maxRotation: 250,     // deg/s, above this the phone is being handled
  minSpeedKmh: 8,
  shapeWindowMs: 250,   // look back this far for the first big swing
  shapeShare: 0.4,      // a swing counts if it reaches this share of the peak
  brakeWindowMs: 4000,  // "just before" the jolt
  cruiseWindowMs: 10000,// the riding speed before that
  brakeShare: 0.7,      // slowed if the slowest recent speed is at most this share of cruising
};

/** Slowest speed in the brake window vs average speed in the cruise window before it. */
export function slowedBefore(speeds: { t: number; v: number }[], t: number): boolean {
  const recent = speeds.filter(s => s.t <= t && s.t > t - DETECTOR.brakeWindowMs);
  const before = speeds.filter(s => s.t <= t - DETECTOR.brakeWindowMs && s.t > t - DETECTOR.brakeWindowMs - DETECTOR.cruiseWindowMs);
  if (!recent.length || before.length < 3) return false;
  const cruise = before.reduce((a, s) => a + s.v, 0) / before.length;
  const slowest = Math.min(...recent.map(s => s.v));
  return cruise >= 12 && slowest <= DETECTOR.brakeShare * cruise;
}

export class BumpDetector {
  private g: [number, number, number] | null = null;
  private window: number[] = [];
  private sumSq = 0;
  private pending: Shock | null = null;
  private recent: { t: number; v: number }[] = [];
  private speeds: { t: number; v: number }[] = [];
  /** Last computed vertical acceleration, for the live chart. */
  vertical = 0;
  threshold: number = DETECTOR.floor;

  private onShock: (shock: Shock) => void;
  private requireSpeed: boolean;

  constructor(onShock: (shock: Shock) => void, requireSpeed = true) {
    this.onShock = onShock;
    this.requireSpeed = requireSpeed;
  }

  push(s: MotionSample) {
    const a: [number, number, number] = [s.ax, s.ay, s.az];
    if (!this.g) this.g = [...a];
    const k = DETECTOR.gravityAlpha;
    this.g = [k * this.g[0] + (1 - k) * a[0], k * this.g[1] + (1 - k) * a[1], k * this.g[2] + (1 - k) * a[2]];
    const gn = Math.hypot(...this.g) || 9.81;
    const v = ((a[0] - this.g[0]) * this.g[0] + (a[1] - this.g[1]) * this.g[1] + (a[2] - this.g[2]) * this.g[2]) / gn;
    this.vertical = v;
    this.recent.push({ t: s.t, v });
    while (this.recent.length && this.recent[0].t < s.t - DETECTOR.shapeWindowMs) this.recent.shift();
    if (s.speedKmh != null && (!this.speeds.length || s.t - this.speeds[this.speeds.length - 1].t >= 250)) {
      this.speeds.push({ t: s.t, v: s.speedKmh });
      const keep = s.t - DETECTOR.brakeWindowMs - DETECTOR.cruiseWindowMs;
      while (this.speeds.length && this.speeds[0].t < keep) this.speeds.shift();
    }

    const rms = this.window.length ? Math.sqrt(this.sumSq / this.window.length) : 0;
    this.threshold = Math.max(DETECTOR.floor, DETECTOR.noiseFactor * rms);
    const moving = !this.requireSpeed || (s.speedKmh ?? 0) >= DETECTOR.minSpeedKmh;
    const steady = (s.rotation ?? 0) < DETECTOR.maxRotation;

    if (Math.abs(v) > this.threshold && moving && steady) {
      if (this.pending && s.t - this.pending.t < DETECTOR.refractoryMs) {
        if (Math.abs(v) > this.pending.intensity) this.pending = { ...this.pending, intensity: Math.abs(v), vertical: v, firstSign: this.firstSign(v) };
      } else {
        this.flush();
        this.pending = { t: s.t, intensity: Math.abs(v), vertical: v, firstSign: this.firstSign(v), slowed: slowedBefore(this.speeds, s.t) };
      }
    } else {
      // Only calm samples feed the noise estimate, so a pothole does not raise its own bar.
      this.window.push(v);
      this.sumSq += v * v;
      if (this.window.length > DETECTOR.noiseWindow) {
        const old = this.window.shift() as number;
        this.sumSq -= old * old;
      }
      if (this.pending && s.t - this.pending.t >= DETECTOR.refractoryMs) this.flush();
    }
  }

  /** Direction of the earliest swing in the last 250 ms that reaches 40% of this peak. */
  private firstSign(peak: number): -1 | 1 {
    const bar = DETECTOR.shapeShare * Math.abs(peak);
    const first = this.recent.find(r => Math.abs(r.v) >= bar);
    return (first ? first.v : peak) < 0 ? -1 : 1;
  }

  flush() {
    if (this.pending) this.onShock(this.pending);
    this.pending = null;
  }
}

/**
 * How much of a ride was actually felt. Some phones pause the motion sensor
 * while locked even though GPS keeps running; then a stretch of road goes
 * unchecked. GPS fixes keep arriving either way, so each fix taken while
 * moving checks whether motion data arrived recently.
 */
export class RideCoverage {
  private lastMotion: number | null = null;
  private lastFix: number | null = null;
  /** Time moving at riding speed, ms. */
  movingMs = 0;
  /** Of that, time with no motion data (sensor paused), ms. */
  uncheckedMs = 0;

  static GAP_MS = 3000;

  motion(t: number) {
    this.lastMotion = t;
  }

  fix(t: number, speedKmh: number | null) {
    const since = this.lastFix == null ? 0 : Math.min(t - this.lastFix, 10_000); // cap long GPS gaps
    this.lastFix = t;
    if ((speedKmh ?? 0) < DETECTOR.minSpeedKmh || since <= 0) return;
    this.movingMs += since;
    const quiet = this.lastMotion == null ? Infinity : t - this.lastMotion;
    if (quiet > RideCoverage.GAP_MS) this.uncheckedMs += Math.min(since, quiet);
  }
}
