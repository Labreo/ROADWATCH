import { Bus, Hospital, School, ShieldAlert, Users } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { useT } from '@/lib/i18n';
import type { Report } from '@/lib/types';

const PLACE_ICON: Record<string, typeof Hospital> = { hospital: Hospital, school: School, college: School, university: School, bus_station: Bus };

/** Five dots, filled up to the priority. */
function Dots({ p }: { p: number }) {
  return (
    <View className="flex-row gap-1">
      {[1, 2, 3, 4, 5].map(i => (
        <View key={i} className={`h-2.5 w-5 rounded-full ${i <= p ? (p >= 4 ? 'bg-hazard' : 'bg-accent') : 'bg-default'}`} />
      ))}
    </View>
  );
}

/**
 * Why the report sits where it does: how bad it looked, how many people reported,
 * rode over or confirmed it, and whether it is near a hospital, school or bus stand.
 * Same rule as refresh_priority() in the database.
 */
export function PriorityWhy({ report }: { report: Report }) {
  const { t, lang } = useT();
  const people = Math.max(report.riders ?? 0, 1) + report.confirmations;
  const base = report.base_priority ?? report.priority;
  const peopleBoost = (people >= 2 ? 1 : 0) + (people >= 4 ? 1 : 0);
  const PlaceIcon = report.near_place_kind ? PLACE_ICON[report.near_place_kind] ?? Hospital : Hospital;

  return (
    <View className="mx-4 gap-3 rounded-2xl bg-surface px-4 py-3.5">
      <View className="flex-row items-center justify-between">
        <Text className="font-semibold text-[16px] text-foreground">{t('report.why', { p: report.priority })}</Text>
        <Dots p={report.priority} />
      </View>
      <Text className="text-[13px] text-muted">{t('report.base', { p: base })}</Text>
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-accent/15"><Users size={18} color="#F08A3C" /></View>
        <View className="flex-1">
          <Text className="text-[14px] text-foreground">{people === 1 && lang === 'en' ? t('report.person') : t('report.people', { n: people })}</Text>
          <Text className="text-[12px] text-muted">{t('report.morePeople')}</Text>
        </View>
        <Text className={`font-bold text-[16px] ${peopleBoost ? 'text-accent' : 'text-muted'}`}>+{peopleBoost}</Text>
      </View>
      {report.near_place ? (
        <View className="flex-row items-center gap-3">
          <View className="h-9 w-9 items-center justify-center rounded-full bg-hazard/15"><PlaceIcon size={18} color="#E5484D" /></View>
          <Text className="flex-1 text-[14px] text-foreground">{t('report.near', { place: report.near_place, m: Math.round(report.near_place_m ?? 0) })}</Text>
          <Text className="font-bold text-[16px] text-hazard">+1</Text>
        </View>
      ) : null}
      {report.ai?.looksAiGenerated || report.ai?.isPhotoOfScreen ? (
        <View className="flex-row items-center gap-3">
          <ShieldAlert size={18} color="#E5484D" />
          <Text className="flex-1 text-[13px] text-hazard">{t('new.fakeTitle')}</Text>
        </View>
      ) : null}
    </View>
  );
}
