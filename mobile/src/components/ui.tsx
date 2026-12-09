import { router } from 'expo-router';
import { Card, Chip } from 'heroui-native';
import { Camera, ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CATEGORY, STATUS, ago } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { Report, StreetCandidate } from '@/lib/types';

/** Large iOS-style screen title with an optional line under it. */
export function ScreenTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View className="flex-row items-end justify-between px-5 pb-3 pt-2">
      <View className="flex-1">
        <Text className="font-bold text-[32px] tracking-tight text-foreground">{title}</Text>
        {subtitle ? <Text className="mt-0.5 text-[15px] text-muted">{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <Text className="px-5 pb-2 pt-6 font-semibold text-[13px] uppercase tracking-wider text-muted">{children}</Text>;
}

export function StatusChip({ status }: { status: string }) {
  const { label } = useT();
  const s = STATUS[status] ?? { label: status, tone: 'default' as const };
  return (
    <Chip size="sm" variant="soft" color={s.tone}>
      <Chip.Label>{label('status', status)}</Chip.Label>
    </Chip>
  );
}

/** One number with a label, for KPI rows. */
export function Stat({ value, label, tone }: { value: string; label: string; tone?: 'hazard' | 'fixed' | 'accent' }) {
  const color = tone === 'hazard' ? 'text-hazard' : tone === 'fixed' ? 'text-fixed' : tone === 'accent' ? 'text-accent' : 'text-foreground';
  return (
    <Card className="flex-1">
      <Card.Body className="gap-1">
        <Text className={`font-bold text-[26px] tracking-tight ${color}`} style={{ fontVariant: ['tabular-nums'] }}>{value}</Text>
        <Text className="text-[13px] leading-[17px] text-muted">{label}</Text>
      </Card.Body>
    </Card>
  );
}

export function ReportRow({ report, distance }: { report: Report; distance?: string }) {
  const { label } = useT();
  return (
    <Pressable
      onPress={() => router.push(`/report/${report.id}`)}
      className="mx-4 mb-2.5 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3.5 active:opacity-80"
    >
      <View className={`h-2.5 w-2.5 rounded-full ${report.status === 'resolved' ? 'bg-fixed' : (report.priority ?? 0) >= 4 ? 'bg-hazard' : 'bg-accent'}`} />
      <View className="flex-1 gap-1">
        <Text numberOfLines={1} className="font-semibold text-[16px] text-foreground">{report.title}</Text>
        <Text numberOfLines={1} className="text-[13px] text-muted">
          {label('cat', report.category)}{report.road_name ? ` · ${report.road_name}` : ''} · {distance ?? ago(report.created_at)}
        </Text>
      </View>
      <StatusChip status={report.status} />
      <ChevronRight size={18} color="#8C93A3" />
    </Pressable>
  );
}

/** A spot flagged in a street photo, waiting for someone on site. */
export function StreetRow({ spot, distance }: { spot: StreetCandidate; distance?: string }) {
  return (
    <Pressable
      onPress={() => router.push(`/street/${spot.image_id}`)}
      className="mx-4 mb-2.5 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3.5 active:opacity-80"
    >
      <Camera size={16} color="#6E8BFF" />
      <View className="flex-1 gap-1">
        <Text numberOfLines={1} className="font-semibold text-[16px] text-foreground">
          Possible {(CATEGORY[spot.defect_type] ?? 'damage').toLowerCase()}{spot.road_name ? ` on ${spot.road_name}` : ''}
        </Text>
        <Text numberOfLines={1} className="text-[13px] text-muted">
          {[
            `Street photo${spot.captured_at ? ` from ${new Date(spot.captured_at).getFullYear()}` : ''}`,
            distance,
            spot.where_in_photo,
          ].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <ChevronRight size={18} color="#8C93A3" />
    </Pressable>
  );
}

/** Centered message for loading, empty and error states. */
export function Notice({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <View className="items-center gap-2 px-8 py-16">
      <Text className="text-center font-semibold text-[17px] text-foreground">{title}</Text>
      {body ? <Text className="text-center text-[15px] leading-[21px] text-muted">{body}</Text> : null}
      {action}
    </View>
  );
}
