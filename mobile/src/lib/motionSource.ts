/**
 * Where Bump Radar's motion readings come from.
 *
 * - Android: the app's own RideMotion module (modules/ride-motion). expo-sensors
 *   stops on Android when the app is in the background and samples slowly.
 * - iOS: expo-sensors DeviceMotion, which keeps delivering in the background
 *   while the ride's location session runs.
 * - An Android build made before RideMotion existed falls back to DeviceMotion
 *   (foreground only); RideCoverage then tells the rider what went unchecked.
 */
import { DeviceMotion } from 'expo-sensors';
import { Platform } from 'react-native';

import { RideMotion } from '../../modules/ride-motion';
import { DEMO_ROUTE, startDemoMotion } from './demoRide';

export interface MotionReading { t: number; ax: number; ay: number; az: number; rotation: number }

const useNative = Platform.OS === 'android' && RideMotion != null;

export async function motionAvailable(): Promise<boolean> {
  if (DEMO_ROUTE) return true;
  if (useNative) return RideMotion!.isAvailable();
  return DeviceMotion.isAvailableAsync();
}

/** Starts readings (~60-100 Hz); returns a function that stops them. */
export function startMotion(onReading: (r: MotionReading) => void): () => void {
  if (DEMO_ROUTE) return startDemoMotion(onReading);
  if (useNative) {
    const sub = RideMotion!.addListener('onMotion', onReading);
    RideMotion!.start(10);
    return () => {
      sub.remove();
      RideMotion!.stop();
    };
  }
  DeviceMotion.setUpdateInterval(16);
  const sub = DeviceMotion.addListener(m => {
    const a = m.accelerationIncludingGravity;
    if (!a) return;
    const r = m.rotationRate;
    onReading({ t: Date.now(), ax: a.x, ay: a.y, az: a.z, rotation: r ? Math.hypot(r.alpha, r.beta, r.gamma) : 0 });
  });
  return () => sub.remove();
}
