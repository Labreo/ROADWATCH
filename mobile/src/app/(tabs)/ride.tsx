import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { Button, Card } from 'heroui-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ScreenTitle, SectionLabel } from '@/components/ui';
import { useT } from '@/lib/i18n';
import { BumpDetector, DETECTOR, RideCoverage } from '@/lib/bumpDetector';
import { motionAvailable, startMotion } from '@/lib/motionSource';
import {
  clearUnsentRide, loadBreakers, loadUnsentRide, looksLikeBreaker, nearBreaker, saveRide, sendRide, startRideGps, stopStrayRide,
  type Breaker, type Fix, type RideJolt, type SavedRide,
} from '@/lib/rideSession';

/**
 * Bump Radar: while you ride, the phone feels each jolt (vertical acceleration with
 * gravity removed) and GPS marks where. It keeps going with the screen off (see
 * rideSession). When the ride ends the jolts are uploaded; the database files a
 * report once 3 jolts from 2 separate rides by 2 different people agree within 15 m.
 */
export default function RideScreen() {
  const [riding, setRiding] = useState(false);
  const [mode, setMode] = useState<'background' | 'foreground' | null>(null);
  const [shocks, setShocks] = useState<RideJolt[]>([]);
  const [speed, setSpeed] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [explain, setExplain] = useState(false);
  const [unsent, setUnsent] = useState<SavedRide | null>(null);
  const level = useSharedValue(0);
  const fix = useRef<Fix | null>(null);
  const ride = useRef<SavedRide | null>(null);
  const stop = useRef<(() => Promise<void>) | null>(null);
  const coverage = useRef<RideCoverage | null>(null);
  const breakers = useRef<Breaker[] | null>(null);
  const { t } = useT();

  const bar = useAnimatedStyle(() => ({ width: `${Math.min(100, (level.value / (DETECTOR.floor * 2)) * 100)}%` }));

  useEffect(() => {
    // A ride left from last time (app closed mid-ride, or no signal at the end).
    stopStrayRide();
    loadUnsentRide().then(setUnsent);
    return () => { stop.current?.(); };
  }, []);

  async function start() {
    setStatus(null);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      setStatus('Bump Radar needs your location to mark where each jolt happened.');
      return;
    }
    if (!(await motionAvailable())) {
      setStatus('This device has no motion sensor.');
      return;
    }
    setShocks([]);
    breakers.current = null;
    ride.current = { rideId: Crypto.randomUUID(), startedAt: Date.now(), jolts: [] };
    const cover = new RideCoverage();
    coverage.current = cover;
    const detector = new BumpDetector(shock => {
      const f = fix.current;
      if (!f || !ride.current) return;
      const jolt: RideJolt = {
        t: shock.t, intensity: shock.intensity, ...f, firstSign: shock.firstSign, slowed: shock.slowed,
        knownBreaker: breakers.current ? nearBreaker(breakers.current, f.lat, f.lon) : false,
      };
      ride.current.jolts.push(jolt);
      saveRide(ride.current);
      if (looksLikeBreaker(jolt)) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      else Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setShocks(s => [...s, jolt]);
    });
    const stopMotion = startMotion(m => {
      cover.motion(m.t);
      detector.push({ t: m.t, ax: m.ax, ay: m.ay, az: m.az, rotation: m.rotation, speedKmh: fix.current?.speedKmh ?? null });
      level.value = withTiming(Math.abs(detector.vertical), { duration: 60 });
    });
    const gps = await startRideGps(f => {
      // Mapped speed breakers around the start, so jolts can be labelled as they happen.
      if (!fix.current && !breakers.current) {
        breakers.current = [];
        loadBreakers(f.lat, f.lon).then(b => { breakers.current = b; });
      }
      fix.current = f;
      cover.fix(Date.now(), f.speedKmh);
      setSpeed(f.speedKmh);
    });
    setMode(gps.mode);
    stop.current = async () => { stopMotion(); detector.flush(); await gps.stop(); };
    setRiding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }

  async function send(r: SavedRide, note = '') {
    setUploading(true);
    try {
      const res = await sendRide(r);
      setUnsent(null);
      const potholes = res.saved - res.breakers;
      const skipped = res.breakers ? ` ${res.breakers} ${res.breakers === 1 ? 'was a speed breaker' : 'were speed breakers'}, so ${res.breakers === 1 ? 'it was' : 'they were'} skipped.` : '';
      setStatus(note + `Sent ${res.saved} jolt${res.saved === 1 ? '' : 's'}.${skipped}${res.filed
        ? ` ${res.filed} new pothole report${res.filed === 1 ? '' : 's'} filed where other riders felt the same spot.`
        : potholes > 0 ? ' Each pothole is reported once a second rider feels the same spot. Every extra rider raises its priority.' : ''}`);
    } catch (e) {
      setUnsent(r);
      setStatus(`${(e as Error).message} The ride is saved on this phone; send it when you’re back online.`);
    } finally {
      setUploading(false);
    }
  }

  async function finish() {
    await stop.current?.();
    stop.current = null;
    setRiding(false);
    setMode(null);
    level.value = withTiming(0);
    const r = ride.current;
    ride.current = null;
    // Be honest about stretches the phone did not feel (sensor paused while locked).
    const c = coverage.current;
    coverage.current = null;
    const unchecked = c ? Math.round(c.uncheckedMs / 60_000) : 0;
    const note = c && c.uncheckedMs > 20_000
      ? `Your phone paused its motion sensor for about ${unchecked < 1 ? 'a minute' : `${unchecked} min`} of riding, probably while locked, so that stretch wasn’t checked. Next time keep the app open or the screen on. `
      : '';
    if (!r || r.jolts.length === 0) {
      await clearUnsentRide();
      setStatus(note + 'Ride ended. No jolts above the threshold, so nothing to send.');
      return;
    }
    await send(r, note);
  }

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }} className="flex-1 bg-background">
      <ScrollView contentContainerStyle={{ paddingBottom: 130 }}>
       <ScreenTitle title={t('tab.ride')} subtitle="Your phone feels the potholes. No photo, no typing." />

      <Card className="mx-4">
        <Card.Body className="gap-4">
          <View className="flex-row justify-between">
            <View>
              <Text className="text-[13px] text-muted">{t('ride.potholes')}</Text>
              <Text className="font-bold text-[40px] text-foreground" style={{ fontVariant: ['tabular-nums'] }}>{shocks.filter(j => !looksLikeBreaker(j)).length}</Text>
              {shocks.some(looksLikeBreaker) ? (
                <Text className="text-[13px] text-muted">{t('ride.skipped', { n: shocks.filter(looksLikeBreaker).length })}</Text>
              ) : null}
            </View>
            <View className="items-end">
              <Text className="text-[13px] text-muted">{t('ride.speed')}</Text>
              <Text className="font-bold text-[40px] text-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                {speed != null ? Math.round(speed) : '–'}<Text className="text-[16px] font-medium text-muted"> km/h</Text>
              </Text>
            </View>
          </View>
          <View>
            <View className="h-3 overflow-hidden rounded-full bg-default">
              <Animated.View className="h-3 rounded-full bg-accent" style={bar} />
            </View>
            <Text className="mt-1.5 text-[12px] text-muted">
              Vertical jolt · counts above {DETECTOR.floor} m/s² and {DETECTOR.noiseFactor}× the road’s normal shake, while moving over {DETECTOR.minSpeedKmh} km/h
            </Text>
          </View>
          {riding ? (
            <Button variant="danger" onPress={finish}><Button.Label>{t('ride.end')}</Button.Label></Button>
          ) : (
            <Button onPress={start} isDisabled={uploading}><Button.Label>{uploading ? 'Sending…' : t('ride.start')}</Button.Label></Button>
          )}
          {riding && mode ? (
            <Text className="text-[13px] leading-[18px] text-muted">
              {mode === 'background'
                ? 'You can lock the phone or switch apps; Bump Radar keeps listening until you end the ride.'
                : 'Keep ROADWATCH open: background location is off, so the ride pauses when you leave the app. Allow “Always” in Settings to ride with the screen off.'}
            </Text>
          ) : null}
          {status ? <Text className="text-[14px] leading-[20px] text-foreground">{status}</Text> : null}
          {!riding && unsent ? (
            <View className="flex-row items-center gap-3 rounded-xl bg-background px-3 py-2.5">
              <Text className="flex-1 text-[14px] text-foreground">
                Unsent ride from {new Date(unsent.startedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}: {unsent.jolts.length} jolt{unsent.jolts.length === 1 ? '' : 's'}
              </Text>
              <Button size="sm" isDisabled={uploading} onPress={() => send(unsent)}><Button.Label>Send</Button.Label></Button>
              <Button size="sm" variant="ghost" isDisabled={uploading} onPress={() => { clearUnsentRide(); setUnsent(null); }}><Button.Label>Discard</Button.Label></Button>
            </View>
          ) : null}
        </Card.Body>
      </Card>

      {shocks.length > 0 && (
        <>
          <SectionLabel>Jolts</SectionLabel>
          {shocks.slice(-6).reverse().map(s => {
            const breaker = looksLikeBreaker(s);
            return (
              <View key={`${s.t}-${s.lat}`} className="mx-4 mb-2 flex-row items-center justify-between rounded-xl bg-surface px-4 py-3">
                <View className="flex-row items-center gap-2.5">
                  <View className={`h-2.5 w-2.5 rounded-full ${breaker ? 'bg-default' : 'bg-hazard'}`} />
                  <View>
                    <Text className={`font-semibold text-[15px] ${breaker ? 'text-muted' : 'text-foreground'}`}>
                      {breaker ? t('ride.breaker') : t('ride.pothole')}
                    </Text>
                    <Text className="text-[12px] text-muted">
                      {s.intensity.toFixed(1)} m/s² · {breaker
                        ? s.knownBreaker ? 'on the map' : 'lifted first, you slowed'
                        : s.firstSign === -1 ? 'dropped first' : 'sharp jolt'}
                    </Text>
                  </View>
                </View>
                <Text className="text-[12px] text-muted">{s.lat.toFixed(5)}, {s.lon.toFixed(5)}</Text>
              </View>
            );
          })}
        </>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: explain }}
        onPress={() => setExplain(e => !e)}
        className="mx-4 mt-5 flex-row items-center justify-between rounded-2xl bg-surface px-4 py-3"
      >
        <Text className="font-semibold text-[15px] text-foreground">How Bump Radar works</Text>
        {explain ? <ChevronUp size={18} color="#8C93A3" /> : <ChevronDown size={18} color="#8C93A3" />}
      </Pressable>
      {explain ? (
        <View className="mx-4 mt-2 gap-3 rounded-2xl bg-surface px-4 py-3">
          {[
            ['Gravity is taken out', `The phone always feels gravity (9.8 m/s²). A slow filter follows gravity’s direction, which only changes when the phone tilts. Subtracting it leaves the jolt, and measuring the jolt along gravity’s direction gives the up-down part, however the phone sits in your pocket.`],
            ['Only real jolts count', `A jolt must beat ${DETECTOR.floor} m/s² and ${DETECTOR.noiseFactor}× the road’s usual shake. Jolts while the phone spins faster than ${DETECTOR.maxRotation}°/s (being handled) or below ${DETECTOR.minSpeedKmh} km/h are ignored, and jolts within ${DETECTOR.refractoryMs / 1000} s count once.`],
            ['Speed breaker or pothole', 'A pothole drops the wheel first, then hits the far edge. A speed breaker lifts it first, and riders usually slow down before one. Jolts within 15 m of a speed breaker on OpenStreetMap, or that lift first after you braked, are skipped.'],
            ['More riders, higher priority', 'One ride never files a report, since a dropped phone can fool it. A report is filed when 3 jolts from 2 different people land within 15 m. Every extra rider or person who confirms it raises its priority, and so does being near a hospital, school or bus stand.'],
            ['Your route stays private', 'Only the jolt points leave the phone, not the path you rode. Others never see your rides.'],
          ].map(([t, b]) => (
            <View key={t}>
              <Text className="font-semibold text-[14px] text-foreground">{t}</Text>
              <Text className="mt-0.5 text-[13px] leading-[19px] text-muted">{b}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <Text className="mx-5 mt-5 text-[13px] leading-[19px] text-muted">
        Keep the phone in a pocket, bag or mount. Ride as a passenger or with the phone mounted; never handle it while driving.
      </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
