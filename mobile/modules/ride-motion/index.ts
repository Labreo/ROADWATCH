import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export interface RideMotionSample { t: number; ax: number; ay: number; az: number; rotation: number }

interface RideMotionNative {
  isAvailable(): boolean;
  start(periodMs: number): void;
  stop(): void;
  addListener(event: 'onMotion', listener: (sample: RideMotionSample) => void): EventSubscription;
}

/** The Android ride sensor module, or null (iOS, web, or an app built before it existed). */
export const RideMotion = requireOptionalNativeModule<RideMotionNative>('RideMotion');
