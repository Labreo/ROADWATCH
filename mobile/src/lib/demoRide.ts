/**
 * Demo ride replay, for recording the pitch video in the iOS Simulator.
 *
 * The Simulator has no motion sensor and no way to ride a scooter, so in a
 * development build with EXPO_PUBLIC_DEMO_RIDE set, a ride follows a recorded
 * route along a real road and feels a pothole at a set spot. Everything after
 * the sensor is the real app: the same BumpDetector, the same upload, the same
 * submit_ride rules on the server.
 *
 * Never active in a release build (__DEV__ is false there).
 *
 *   EXPO_PUBLIC_DEMO_RIDE=ponda-bypass npx expo run:ios
 */
import { LogBox } from 'react-native';

import type { MotionReading } from './motionSource';
import { supabase } from './supabase';

interface DemoRoute {
  speedKmh: number;
  /** Real centre line, start to end (lat, lon). */
  line: [number, number][];
  /** Where the pothole is; the jolt fires when the rider reaches it. */
  potholes: [number, number][];
}

// Ponda Western Bypass (Goa PWD, Ponda Division), OpenStreetMap centre line.
const ROUTES: Record<string, DemoRoute> = {
  'ponda-bypass': {
    speedKmh: 28,
    line: [
      [15.39799, 73.99494], [15.397967, 73.995053], [15.397925, 73.995156], [15.397836, 73.995279],
      [15.397774, 73.995346], [15.397739, 73.995384], [15.397612, 73.995473], [15.397513, 73.995516],
      [15.397414, 73.995559], [15.397329, 73.995582], [15.397197, 73.995607], [15.397029, 73.995589],
      [15.396934, 73.995573], [15.396839, 73.995556], [15.396721, 73.995555], [15.396603, 73.995553],
      [15.396437, 73.995589], [15.396342, 73.995634], [15.396248, 73.995679], [15.396153, 73.995734],
      [15.396017, 73.995826], [15.395881, 73.995918], [15.395745, 73.99601], [15.395609, 73.996102],
    ],
    potholes: [[15.396934, 73.995573]],
  },
};

const key = __DEV__ ? process.env.EXPO_PUBLIC_DEMO_RIDE : undefined;
export const DEMO_ROUTE: DemoRoute | null = key ? ROUTES[key] ?? null : null;

// Screen recordings: no development warning toasts over the app.
if (DEMO_ROUTE) LogBox.ignoreAllLogs(true);

// Pick up account changes made on the server (e.g. a test user given a staff role)
// without waiting for the hourly token refresh.
if (DEMO_ROUTE) setTimeout(() => { supabase.auth.refreshSession().catch(() => undefined); }, 2500);

function metres(a: [number, number], b: [number, number]) {
  const k = Math.PI / 180;
  const x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k);
  const y = (b[0] - a[0]) * k;
  return Math.hypot(x, y) * 6_371_000;
}

const cumulative: number[] = [];
if (DEMO_ROUTE) {
  let d = 0;
  DEMO_ROUTE.line.forEach((p, i) => {
    if (i) d += metres(DEMO_ROUTE.line[i - 1], p);
    cumulative.push(d);
  });
}
const total = () => cumulative[cumulative.length - 1] ?? 0;

/** Distance along the line nearest to a point. */
function along(p: [number, number]) {
  let best = 0;
  let bestD = Infinity;
  DEMO_ROUTE?.line.forEach((q, i) => {
    const d = metres(p, q);
    if (d < bestD) { bestD = d; best = cumulative[i]; }
  });
  return best;
}

let startedAt: number | null = null;
/** Shared clock for GPS and motion, so the jolt lands where the fix says it is. */
function clock() {
  if (startedAt == null) startedAt = Date.now();
  return (Date.now() - startedAt) / 1000;
}
const distance = () => Math.min(total(), clock() * (DEMO_ROUTE!.speedKmh / 3.6));

function pointAt(d: number): [number, number] {
  const line = DEMO_ROUTE!.line;
  for (let i = 1; i < line.length; i++) {
    if (cumulative[i] >= d) {
      const f = (d - cumulative[i - 1]) / Math.max(1e-6, cumulative[i] - cumulative[i - 1]);
      return [line[i - 1][0] + f * (line[i][0] - line[i - 1][0]), line[i - 1][1] + f * (line[i][1] - line[i - 1][1])];
    }
  }
  return line[line.length - 1];
}

/** Fixes along the route, four a second. */
export function startDemoGps(onFix: (f: { lat: number; lon: number; speedKmh: number | null }) => void): () => void {
  clock();
  const id = setInterval(() => {
    const d = distance();
    const [lat, lon] = pointAt(d);
    const moving = d < total();
    onFix({ lat, lon, speedKmh: moving ? DEMO_ROUTE!.speedKmh + Math.sin(Date.now() / 900) : 0 });
  }, 250);
  return () => { clearInterval(id); startedAt = null; };
}

// Vertical shape of a pothole at 60 Hz: the wheel drops in, then slams the far edge.
const POTHOLE = [-3, -7.5, -11, -4, 6, 14.2, 8, -2, -4, 1.5, 0];

/** Phone-in-pocket motion at 60 Hz: light road texture plus the pothole hit. */
export function startDemoMotion(onReading: (r: MotionReading) => void): () => void {
  clock();
  const targets = (DEMO_ROUTE?.potholes ?? []).map(along);
  const hits = new Set<number>();
  let shape: number[] = [];
  const id = setInterval(() => {
    const d = distance();
    targets.forEach((t, i) => {
      if (!hits.has(i) && d >= t) { hits.add(i); shape = [...POTHOLE]; }
    });
    const bump = shape.length ? (shape.shift() as number) : 0;
    const texture = (Math.random() - 0.5) * 0.5 + Math.sin(Date.now() / 37) * 0.12;
    onReading({ t: Date.now(), ax: (Math.random() - 0.5) * 0.2, ay: (Math.random() - 0.5) * 0.2, az: -9.81 + texture - bump, rotation: 4 });
  }, 16);
  return () => clearInterval(id);
}
