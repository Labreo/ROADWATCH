import { Pressable, Text, View } from 'react-native';

import type { RoadMapProps } from './RoadMap';

/**
 * Web stand-in for the native map (expo-maps has no web version), used only to
 * preview screens in a browser: lists the nearest pins so they can be tapped.
 */
export function RoadMap({ pins, onPin, style }: RoadMapProps) {
  return (
    <View style={[{ flex: 1 }, style]} className="justify-center gap-1.5 bg-surface px-4 pt-24">
      <Text className="text-[13px] text-muted">Map (shows on the phone) · {pins.length} {pins.length === 1 ? 'place' : 'places'}</Text>
      {[...pins].sort((a, b) => Number(b.icon === 'camera') - Number(a.icon === 'camera')).slice(0, 6).map(p => (
        <Pressable key={p.id} onPress={() => onPin?.(p.id)} className="rounded-lg bg-background px-3 py-2">
          <Text numberOfLines={1} className="text-[13px] text-foreground" style={p.tint ? { color: p.tint } : undefined}>
            {p.icon === 'camera' ? '📷 ' : '⚠︎ '}{p.title ?? p.id}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
