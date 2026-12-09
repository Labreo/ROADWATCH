import { AppleMaps, GoogleMaps } from 'expo-maps';
import { Platform, type StyleProp, type ViewStyle, useColorScheme } from 'react-native';

export interface Pin {
  id: string;
  latitude: number;
  longitude: number;
  title?: string;
  snippet?: string;
  /** iOS pin colour. */
  tint?: string;
  icon?: 'warning' | 'camera';
}

export interface RoadMapProps {
  center: { latitude: number; longitude: number };
  zoom: number;
  pins: Pin[];
  /** Show the blue dot (only once location permission is granted). */
  showMe?: boolean;
  myLocationButton?: boolean;
  onPin?: (id: string) => void;
  style?: StyleProp<ViewStyle>;
}

const SYMBOL = { warning: 'exclamationmark.triangle.fill', camera: 'camera.fill' } as const;

/** Native map: Apple Maps on iOS, Google Maps on Android. (RoadMap.web.tsx stands in on web.) */
export function RoadMap({ center, zoom, pins, showMe, myLocationButton, onPin, style }: RoadMapProps) {
  const dark = useColorScheme() !== 'light';
  const camera = { coordinates: center, zoom };
  const onMarkerClick = (e: { id?: string }) => e.id && onPin?.(e.id);

  if (Platform.OS === 'ios') {
    return (
      <AppleMaps.View
        style={style ?? { flex: 1 }}
        cameraPosition={camera}
        colorScheme={dark ? AppleMaps.MapColorScheme?.DARK : undefined}
        markers={pins.map(p => ({
          id: p.id,
          coordinates: { latitude: p.latitude, longitude: p.longitude },
          title: p.title,
          systemImage: SYMBOL[p.icon ?? 'warning'],
          tintColor: p.tint ?? '#F08A3C',
        }))}
        uiSettings={{ myLocationButtonEnabled: !!myLocationButton, scaleBarEnabled: false }}
        properties={{ isMyLocationEnabled: !!showMe }}
        onMarkerClick={onMarkerClick}
      />
    );
  }
  return (
    <GoogleMaps.View
      style={style ?? { flex: 1 }}
      cameraPosition={camera}
      markers={pins.map(p => ({
        id: p.id,
        coordinates: { latitude: p.latitude, longitude: p.longitude },
        title: p.title,
        snippet: p.snippet,
      }))}
      properties={{ isMyLocationEnabled: !!showMe }}
      onMarkerClick={onMarkerClick}
    />
  );
}
