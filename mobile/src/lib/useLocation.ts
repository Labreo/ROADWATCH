import * as Location from 'expo-location';
import { useEffect, useState } from 'react';

export type LatLon = { latitude: number; longitude: number };

/**
 * Current position (asks for "while using" permission). Null until known or if
 * refused. With `follow`, keeps updating as you move (every ~10 m), for screens
 * where you walk to a spot.
 */
export function useLocation({ follow = false }: { follow?: boolean } = {}) {
  const [position, setPosition] = useState<LatLon | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let live = true;
    let watch: Location.LocationSubscription | null = null;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        if (live) setDenied(true);
        return;
      }
      const last = await Location.getLastKnownPositionAsync();
      if (last && live) setPosition({ latitude: last.coords.latitude, longitude: last.coords.longitude });
      if (follow) {
        const sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, distanceInterval: 10 },
          loc => live && setPosition({ latitude: loc.coords.latitude, longitude: loc.coords.longitude }),
        );
        if (live) watch = sub;
        else sub.remove();
        return;
      }
      const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (live) setPosition({ latitude: now.coords.latitude, longitude: now.coords.longitude });
    })().catch(() => live && setDenied(true));
    return () => {
      live = false;
      watch?.remove();
    };
  }, [follow]);

  return { position, denied };
}

/** Great-circle distance in metres. */
export function distanceM(a: LatLon, b: LatLon) {
  const r = 6371000, rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

export const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m away` : `${(m / 1000).toFixed(1)} km away`);
