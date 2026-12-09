import { Image } from 'expo-image';
import { CircleCheck, Construction, HardHat, Layers, PaintRoller } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { photoUrl } from '@/lib/api';
import { STAGES } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { WorkUpdate } from '@/lib/types';

export const STAGE_ICON = {
  inspected: HardHat, work_started: Construction, base_layer: Layers, surface_layer: PaintRoller, completed: CircleCheck,
} as const;

/** The furthest stage reached, or null before the engineer has posted anything. */
export function latestStage(updates: WorkUpdate[] | undefined) {
  let best = -1;
  for (const u of updates ?? []) best = Math.max(best, STAGES.indexOf(u.stage as (typeof STAGES)[number]));
  return best >= 0 ? STAGES[best] : null;
}

/** Five big icons a person can read without reading: lit up to the stage reached. */
export function StageIcons({ stage, size = 26 }: { stage: string | null; size?: number }) {
  const { label } = useT();
  const reached = stage ? STAGES.indexOf(stage as (typeof STAGES)[number]) : -1;
  return (
    <View className="flex-row items-start justify-between">
      {STAGES.map((s, i) => {
        const Icon = STAGE_ICON[s];
        const on = i <= reached;
        const done = s === 'completed' && on;
        return (
          <View key={s} className="flex-1 items-center gap-1.5" accessibilityLabel={`${label('stage', s)}${on ? ', done' : ''}`}>
            <View
              className={`items-center justify-center rounded-full ${done ? 'bg-fixed' : on ? 'bg-accent' : 'bg-default'}`}
              style={{ width: size * 1.8, height: size * 1.8 }}
            >
              <Icon size={size} color={on ? '#FFFFFF' : '#8C93A3'} strokeWidth={2.2} />
            </View>
            <Text numberOfLines={2} className={`text-center text-[11px] leading-[14px] ${on ? 'font-semibold text-foreground' : 'text-muted'}`}>
              {label('stage', s)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** The track plus each stage photo the engineer posted, with the AI's note on it. */
export function RepairTrack({ updates }: { updates: WorkUpdate[] }) {
  const { t, label } = useT();
  return (
    <View className="gap-4">
      <StageIcons stage={latestStage(updates)} />
      {updates.length === 0 ? <Text className="text-[14px] text-muted">{t('report.noUpdates')}</Text> : null}
      {updates.map(u => {
        const Icon = STAGE_ICON[u.stage as keyof typeof STAGE_ICON] ?? HardHat;
        const url = photoUrl(u.photo_path);
        return (
          <View key={u.id} className="flex-row gap-3">
            {url ? <Image source={{ uri: url }} style={{ width: 84, height: 84, borderRadius: 12 }} contentFit="cover" /> : null}
            <View className="flex-1 gap-0.5">
              <View className="flex-row items-center gap-1.5">
                <Icon size={15} color="#F08A3C" />
                <Text className="font-semibold text-[15px] text-foreground">{label('stage', u.stage)}</Text>
              </View>
              <Text className="text-[12px] text-muted">
                {new Date(u.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                {u.distance_m != null ? ` · photo taken ${Math.round(u.distance_m)} m from the spot` : ''}
              </Text>
              {u.check?.note ? <Text className="text-[13px] leading-[18px] text-foreground">AI: {u.check.note}</Text> : null}
              {u.note ? <Text className="text-[13px] leading-[18px] text-muted">“{u.note}”</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
