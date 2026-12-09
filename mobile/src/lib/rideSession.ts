/**
 * Bump Radar with the screen off.
 *
 * A background location task (TaskManager) keeps the app running during a ride:
 * on iOS through the "location" background mode (blue status-bar pill), on
 * Android through a foreground-service notification. While it runs, the motion
 * listener keeps feeding the detector, and each fix here gives jolts their place.
 * Every jolt is saved to the phone as it happens, so a ride survives the app
 * being closed and can be sent later.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { ApiError, rpc } from './api';
import { DEMO_ROUTE, startDemoGps } from './demoRide';
import { ensureSession } from './supabase';

export const RIDE_TASK = 'roadwatch-bump-radar';
const UNSENT_KEY = 'ride:unsent';

export interface Fix { lat: number; lon: number; speedKmh: number | null }
export interface RideJolt {
  t: number; lat: number; lon: number; intensity: number; speedKmh: number | null;
  /** -1 dropped first (pothole shape), 1 lifted first (speed breaker shape). */
  firstSign?: -1 | 1;
  slowed?: boolean;
  /** Within 15 m of a mapped speed breaker. */
  knownBreaker?: boolean;
}
export interface SavedRide { rideId: string; startedAt: number; jolts: RideJolt[] }

type Listener = (fix: Fix) => void;
const listeners = new Set<Listener>();

function toFix(loc: Location.LocationObject): Fix {
  const s = loc.coords.speed;
  return { lat: loc.coords.latitude, lon: loc.coords.longitude, speedKmh: s != null && s >= 0 ? s * 3.6 : null };
}

// Must be defined at start-up (imported from the root layout), before any ride begins.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(RIDE_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const fix = toFix(data.locations[data.locations.length - 1]);
  listeners.forEach(l => l(fix));
});

/**
 * Start GPS for a ride. Returns "background" when the ride keeps going with the
 * screen off, "foreground" when the person declined background location.
 */
export async function startRideGps(onFix: Listener): Promise<{ mode: 'background' | 'foreground'; stop: () => Promise<void> }> {
  if (DEMO_ROUTE) {
    const stop = startDemoGps(onFix);
    return { mode: 'background', stop: async () => stop() };
  }
  listeners.add(onFix);
  const bg = await Location.requestBackgroundPermissionsAsync().catch(() => null);
  if (bg?.status === 'granted') {
    await Location.startLocationUpdatesAsync(RIDE_TASK, {
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: 3,
      timeInterval: 1000,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'Bump Radar is on',
        notificationBody: 'Feeling the road for potholes. Open ROADWATCH to end the ride.',
        notificationColor: '#F08A3C',
      },
    });
    return {
      mode: 'background',
      stop: async () => {
        listeners.delete(onFix);
        if (await Location.hasStartedLocationUpdatesAsync(RIDE_TASK).catch(() => false)) {
          await Location.stopLocationUpdatesAsync(RIDE_TASK);
        }
      },
    };
  }
  const watch = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 2, timeInterval: 1000 },
    loc => onFix(toFix(loc)),
  );
  return { mode: 'foreground', stop: async () => { listeners.delete(onFix); watch.remove(); } };
}

/** Stop a ride left running when the app was killed. */
export async function stopStrayRide() {
  if (await Location.hasStartedLocationUpdatesAsync(RIDE_TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(RIDE_TASK);
  }
}

export async function saveRide(ride: SavedRide) {
  try {
    await AsyncStorage.setItem(UNSENT_KEY, JSON.stringify({ ...ride, jolts: ride.jolts.slice(-500) }));
  } catch {
    /* storage full or unavailable: the ride still uploads at the end */
  }
}

export async function loadUnsentRide(): Promise<SavedRide | null> {
  try {
    const raw = await AsyncStorage.getItem(UNSENT_KEY);
    const ride = raw ? (JSON.parse(raw) as SavedRide) : null;
    return ride?.jolts?.length ? ride : null;
  } catch {
    return null;
  }
}

export async function clearUnsentRide() {
  await AsyncStorage.removeItem(UNSENT_KEY).catch(() => undefined);
}

/** Upload a ride. Sending the same ride twice is safe: the server keeps the first copy. */
export async function sendRide(ride: SavedRide): Promise<{ saved: number; filed: number; breakers: number }> {
  try {
    // Uploads need the install's quiet account (a spot needs two different people).
    await ensureSession().catch(() => null);
    const res = await rpc<{ saved: number; new_reports: { id: number }[]; speed_breakers?: number }>('submit_ride', {
      p_ride_id: ride.rideId,
      p_bumps: ride.jolts.slice(0, 500).map(j => ({
        lat: j.lat, lon: j.lon, intensity: Math.min(200, j.intensity), speed_kmh: j.speedKmh,
        first_sign: j.firstSign ?? null, slowed: j.slowed ?? null,
      })),
    });
    await clearUnsentRide();
    return { saved: res.saved, filed: res.new_reports.length, breakers: res.speed_breakers ?? 0 };
  } catch (e) {
    if (e instanceof ApiError && /already uploaded/i.test(e.message)) {
      await clearUnsentRide();
      return { saved: 0, filed: 0, breakers: 0 };
    }
    throw e;
  }
}

export interface Breaker { lat: number; lon: number; kind: string }

/** Mapped speed breakers (OpenStreetMap) within 5 km, fetched once at the start of a ride. */
export async function loadBreakers(lat: number, lon: number): Promise<Breaker[]> {
  try {
    return await rpc<Breaker[]>('speed_breakers_near', { p_lat: lat, p_lon: lon, p_radius_m: 5000 });
  } catch {
    return [];
  }
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = Math.PI / 180;
  const x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k);
  const y = (bLat - aLat) * k;
  return Math.hypot(x, y) * 6_371_000;
}

export function nearBreaker(breakers: Breaker[], lat: number, lon: number, within = 15) {
  return breakers.some(b => metres(lat, lon, b.lat, b.lon) <= within);
}

/** Same rule as the database's bump_spots(): near a mapped breaker, or lifted first and braked. */
export function looksLikeBreaker(j: RideJolt) {
  return !!j.knownBreaker || (j.firstSign === 1 && !!j.slowed);
}
