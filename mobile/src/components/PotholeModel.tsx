import { Card } from 'heroui-native';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Pothole3D } from '@/components/Pothole3D';
import { heightField, quantities, sizeFrom } from '@/lib/pothole3d';
import type { Report } from '@/lib/types';

const FILL = [0, 25, 50, 100] as const;

/** The report's pothole in 3D, with what it holds in rain and what it takes to fill. */
export function PotholeModel({ report, stage = null }: { report: Report; stage?: string | null }) {
  const size = useMemo(() => sizeFrom(report.ai), [report.ai]);
  const field = useMemo(() => heightField(report.id), [report.id]);
  const [fill, setFill] = useState<(typeof FILL)[number]>(0);
  const q = useMemo(() => quantities(field, size, fill), [field, size, fill]);

  return (
    <Card className="mx-4">
      <Card.Body className="gap-3">
        <Pothole3D field={field} size={size} waterPct={fill} stage={stage} />
        <Text className="text-[12px] text-muted">
          {size.measured
            ? `About ${size.widthM} m wide and ${size.depthCm} cm deep, from the photo check. The shape is illustrative.`
            : 'No photo measurement yet, so this shows a typical pothole (0.6 m wide, 6 cm deep).'}
          {' '}Drag to turn, pinch to zoom.
        </Text>

        <View>
          <Text className="mb-1.5 text-[13px] font-medium text-foreground">After rain</Text>
          <View className="flex-row gap-2">
            {FILL.map(f => (
              <Pressable
                key={f}
                onPress={() => setFill(f)}
                accessibilityRole="button"
                accessibilityState={{ selected: fill === f }}
                className={`flex-1 items-center rounded-lg py-2 ${fill === f ? 'bg-accent' : 'bg-background'}`}
              >
                <Text className={`text-[13px] ${fill === f ? 'font-semibold text-accent-foreground' : 'text-foreground'}`}>{f === 0 ? 'Dry' : `${f}% full`}</Text>
              </Pressable>
            ))}
          </View>
          {fill > 0 ? (
            <Text className="mt-1.5 text-[13px] leading-[18px] text-muted">
              Holds about {q.waterLitres} L of water. Standing water hides the edge from riders and softens the layers below, so it grows faster.
            </Text>
          ) : null}
        </View>

        <View className="flex-row gap-3">
          <View className="flex-1 rounded-xl bg-background px-3 py-2.5">
            <Text className="font-bold text-[18px] text-foreground">{q.litres} L</Text>
            <Text className="text-[12px] text-muted">hole volume</Text>
          </View>
          <View className="flex-1 rounded-xl bg-background px-3 py-2.5">
            <Text className="font-bold text-[18px] text-foreground">{q.asphaltKg} kg</Text>
            <Text className="text-[12px] text-muted">hot-mix asphalt to fill</Text>
          </View>
        </View>
        <Text className="text-[12px] leading-[17px] text-muted">
          Likely broken into: {q.layer.name.toLowerCase()}. Estimates from the size above; a deeper hole means the base, not just the surface, needs repair.
        </Text>
      </Card.Body>
    </Card>
  );
}
