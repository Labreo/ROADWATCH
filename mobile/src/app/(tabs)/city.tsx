import { router } from 'expo-router';
import { Card, Spinner } from 'heroui-native';
import { ChevronRight, CloudRain, Construction, HardHat, ShieldAlert } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice, ScreenTitle, SectionLabel, Stat } from '@/components/ui';
import { rupees } from '@/lib/format';
import { LANGS, setLanguage, useT } from '@/lib/i18n';
import { isOpen, useOverview, useRain, useRegions, useReports, useScorecards, useStretches } from '@/lib/queries';
import type { Measures, Region } from '@/lib/types';
import { useLocation } from '@/lib/useLocation';

// Forecast spot until the phone's location is known: Ponda, where the pilot ran.
const FALLBACK = { latitude: 15.4027, longitude: 74.0078 };
const REGION_NAME: Record<Region, string> = { goa: 'Goa', mumbai: 'Mumbai' };
// India Meteorological Department bands for rain in 24 hours.
const HEAVY_MM = 64.5;
const MODERATE_MM = 15.6;

export default function CityScreen() {
  const [region, setRegion] = useState<Region>('goa');
  const regions = useRegions();
  const sample = regions.data?.find(r => r.region === region)?.sample ?? region === 'mumbai';
  const overview = useOverview(region);
  const stretches = useStretches(region);
  const scorecards = useScorecards(region);
  const reports = useReports();
  const { position } = useLocation();
  const here = position ?? FALLBACK;
  const rain = useRain(here.latitude, here.longitude);
  const waterlogged = useMemo(() => (reports.data ?? []).filter(r => isOpen(r) && r.category === 'waterlogging').length, [reports.data]);
  const k = overview.data?.kpi;
  const mm = rain.data?.next24hMm ?? 0;
  const { t, lang } = useT();

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }} className="flex-1 bg-background">
      <ScrollView
        contentContainerStyle={{ paddingBottom: 130 }}
        refreshControl={<RefreshControl refreshing={overview.isRefetching} onRefresh={() => { overview.refetch(); stretches.refetch(); scorecards.refetch(); rain.refetch(); }} />}
      >
        <ScreenTitle title={t('tab.city')} subtitle="How fast roads get fixed, and who owns each road" />
        <View className="mx-4 mb-3 flex-row gap-2">
          {(regions.data?.map(r => r.region) ?? (['goa', 'mumbai'] as Region[])).map(id => {
            const on = id === region;
            const isSample = regions.data?.find(r => r.region === id)?.sample ?? id === 'mumbai';
            return (
              <Pressable
                key={id}
                onPress={() => setRegion(id)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                className={`flex-1 items-center rounded-xl py-2.5 ${on ? 'bg-accent' : 'bg-surface'}`}
              >
                <Text className={`text-[15px] ${on ? 'font-semibold text-accent-foreground' : 'font-medium text-foreground'}`}>
                  {REGION_NAME[id] ?? id}{isSample ? ' · sample' : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {sample ? (
          <Text className="mx-5 mb-3 text-[13px] leading-[18px] text-muted">
            Sample data: the {REGION_NAME[region]} reports, contractors and budgets are invented to show how the screen works.
          </Text>
        ) : null}
        <View className="mx-4 mb-3 gap-2">
          <Text className="px-1 font-semibold text-[13px] uppercase tracking-wider text-muted">{t('city.language')}</Text>
          <View className="flex-row gap-2">
            {LANGS.map(l => (
              <Pressable
                key={l.id}
                onPress={() => setLanguage(l.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: lang === l.id }}
                className={`flex-1 items-center rounded-xl py-2.5 ${lang === l.id ? 'bg-accent' : 'bg-surface'}`}
              >
                <Text className={`text-[15px] ${lang === l.id ? 'font-semibold text-accent-foreground' : 'font-medium text-foreground'}`}>{l.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {rain.data ? (
          <View className={`mx-4 mb-3 flex-row items-center gap-3 rounded-2xl px-4 py-3 ${mm >= MODERATE_MM ? 'bg-hazard/15' : 'bg-surface'}`}>
            <CloudRain size={22} color={mm >= MODERATE_MM ? '#E5484D' : '#8C93A3'} />
            <View className="flex-1">
              <Text className="font-semibold text-[15px] text-foreground">
                {mm >= HEAVY_MM ? `Heavy rain coming: ${mm} mm in 24 h` : mm >= MODERATE_MM ? `Rain coming: ${mm} mm in 24 h` : mm > 0 ? `Light rain: ${mm} mm in 24 h` : 'No rain in the next 24 hours'}
              </Text>
              <Text className="text-[13px] leading-[18px] text-muted">
                {mm >= MODERATE_MM
                  ? `Potholes fill with water and grow fast in rain. ${waterlogged} waterlogging report${waterlogged === 1 ? ' is' : 's are'} still open; report new ones before they hide under water.`
                  : 'Forecast for your area from Open-Meteo.'}
              </Text>
            </View>
          </View>
        ) : null}
        {overview.isLoading ? (
          <View className="py-16"><Spinner /></View>
        ) : overview.error || !k ? (
          <Notice title="Can’t load the city overview" body={(overview.error as Error | null)?.message} />
        ) : (
          <>
            <View className="flex-row gap-3 px-4">
              <Stat value={String(k.open_reports)} label="open reports" tone="hazard" />
              <Stat value={k.sla_compliance == null ? '–' : `${Math.round(k.sla_compliance)}%`} label="fixed within deadline" tone="fixed" />
            </View>
            <View className="mt-3 flex-row gap-3 px-4">
              {k.allocated > 0 ? (
                <Stat value={rupees(k.spent)} label={`spent of ${rupees(k.allocated)} sanctioned`} tone={k.spent > k.allocated ? 'hazard' : 'accent'} />
              ) : (
                <Stat value="–" label="road budgets not loaded yet" />
              )}
              <Stat value={String(k.roads)} label={`roads across ${k.authorities} authorities`} />
            </View>

            <SectionLabel>We measure</SectionLabel>
            <MeasureCards m={overview.data!.measures} />

            <SectionLabel>Stretches to resurface</SectionLabel>
            {stretches.data?.length ? stretches.data.map(s => (
              <Card key={`${s.road_id}-${s.start_m}`} className="mx-4 mb-2.5">
                <Card.Body className="flex-row items-center gap-3">
                  <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent/15">
                    <Construction size={20} color="#F08A3C" />
                  </View>
                  <View className="flex-1">
                    <Text className="font-semibold text-[16px] text-foreground">{s.road}</Text>
                    <Text className="text-[13px] text-muted">
                      {Math.round(s.start_m)}–{Math.round(s.end_m)} m · {s.potholes} potholes · {s.authority}
                    </Text>
                  </View>
                </Card.Body>
              </Card>
            )) : (
              <Text className="px-5 text-[14px] text-muted">
                No stretch has 4 or more potholes in 100 m right now.
              </Text>
            )}

            <SectionLabel>Contractors</SectionLabel>
            {(scorecards.data ?? []).filter(s => s.roads > 0 || s.projects > 0).slice(0, 6).map(s => (
              <View key={s.id} className="mx-4 mb-2.5 rounded-2xl bg-surface px-4 py-3">
                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-1 flex-row items-center gap-1.5">
                    {s.blacklisted ? <ShieldAlert size={15} color="#E5484D" /> : null}
                    <Text numberOfLines={1} className="flex-1 font-semibold text-[16px] text-foreground">{s.name}</Text>
                  </View>
                  <Text className={`font-semibold text-[15px] ${s.open_reports ? 'text-hazard' : 'text-muted'}`}>{s.open_reports} open</Text>
                </View>
                <Text className="mt-0.5 text-[13px] leading-[18px] text-muted">
                  {s.roads} road{s.roads === 1 ? '' : 's'} · {s.projects} works{s.delayed_projects ? `, ${s.delayed_projects} late` : ''}
                  {s.projects ? ` · ${rupees(s.spent)} spent of ${rupees(s.allocated)}` : ''}
                </Text>
                {s.open_under_warranty ? (
                  <Text className="mt-1 text-[13px] font-medium text-fixed">
                    {s.open_under_warranty} open defect{s.open_under_warranty === 1 ? '' : 's'} under warranty: theirs to fix for free
                  </Text>
                ) : null}
                {s.blacklisted ? <Text className="mt-1 text-[13px] text-hazard">Blacklisted{s.blacklisted_reason ? `: ${s.blacklisted_reason}` : ''}</Text> : null}
              </View>
            ))}
            {scorecards.data && !scorecards.data.some(s => s.roads > 0 || s.projects > 0) ? (
              <Text className="px-5 text-[14px] leading-[20px] text-muted">
                No contractor records for {REGION_NAME[region]} roads yet. Every report still goes to the road's owner.
              </Text>
            ) : null}
            {scorecards.data?.some(s => s.source === 'sample') ? (
              <Text className="px-5 pb-1 text-[12px] text-muted">Contractor names and figures are demo data until official records are loaded.</Text>
            ) : null}

            <Pressable
              onPress={() => router.push('/staff')}
              accessibilityRole="button"
              className="mx-4 mt-6 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3.5 active:opacity-80"
            >
              <HardHat size={20} color="#F08A3C" />
              <Text className="flex-1 font-semibold text-[15px] text-foreground">{t('city.staff')}</Text>
              <ChevronRight size={18} color="#8C93A3" />
            </Pressable>

            <SectionLabel>Corridors that need attention</SectionLabel>
            {overview.data!.corridors.map(c => (
              <View key={c.id} className="mx-4 mb-2.5 rounded-2xl bg-surface px-4 py-3">
                <View className="flex-row items-center justify-between gap-3">
                  <Text numberOfLines={1} className="flex-1 font-semibold text-[16px] text-foreground">{c.name}</Text>
                  <Text className={`font-semibold text-[15px] ${c.open_reports ? 'text-hazard' : 'text-muted'}`}>{c.open_reports} open</Text>
                </View>
                <Text className="mt-0.5 text-[13px] text-muted">
                  {c.authority ?? 'Authority not known'}{c.contractor ? ` · built by ${c.contractor}` : ''}{c.contractor_blacklisted ? ' (blacklisted)' : ''}
                </Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** The three numbers the pitch promises, live from the reports. */
function MeasureCards({ m }: { m: Measures }) {
  const rows = [
    {
      value: m.days_to_repair == null ? '–' : `${m.days_to_repair} d`,
      title: 'Days to repair',
      body: m.repairs_counted
        ? `Median from report to fix, over ${m.repairs_counted} repair${m.repairs_counted === 1 ? '' : 's'} in the last year.`
        : 'Starts counting with the first repair.',
    },
    {
      value: m.monsoon_fixes ? `${Math.round((100 * m.monsoon_held) / m.monsoon_fixes)}%` : '–',
      title: 'Repairs that last the monsoon',
      body: m.monsoon_fixes
        ? `${m.monsoon_held} of ${m.monsoon_fixes} fixed before June ${m.monsoon_year} had no new pothole within 25 m by October.`
        : `Counts fixes made before June that still hold after the rains.`,
    },
    {
      value: String(m.fake_closures),
      title: 'Fake closures reopened',
      body: 'Marked fixed, then someone on the spot said it is still broken.',
    },
  ];
  return (
    <View className="mx-4 gap-2.5">
      {rows.map(r => (
        <View key={r.title} className="flex-row items-center gap-4 rounded-2xl bg-surface px-4 py-3">
          <Text className="w-[72px] font-bold text-[24px] tracking-tight text-accent" style={{ fontVariant: ['tabular-nums'] }}>{r.value}</Text>
          <View className="flex-1">
            <Text className="font-semibold text-[15px] text-foreground">{r.title}</Text>
            <Text className="text-[13px] leading-[18px] text-muted">{r.body}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}
