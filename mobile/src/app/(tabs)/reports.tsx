import { useLocalSearchParams } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { Spinner } from 'heroui-native';
import { useMemo, useState, useEffect } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice, ReportRow, ScreenTitle, StreetRow } from '@/components/ui';
import { isOpen, useMyReports, useReports, useStreetCandidates } from '@/lib/queries';
import type { Report, StreetCandidate } from '@/lib/types';
import { distanceM, formatDistance, useLocation } from '@/lib/useLocation';

const FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'near', label: 'Near me' },
  { key: 'check', label: 'To check' },
  { key: 'mine', label: 'Mine' },
  { key: 'fixed', label: 'Fixed' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];
type Row = { kind: 'report'; r: Report; d: number | null } | { kind: 'street'; c: StreetCandidate; d: number | null };

export default function ReportsScreen() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const { data, isLoading, isRefetching, refetch, error } = useReports();
  const street = useStreetCandidates();
  const { position } = useLocation();
  const [filter, setFilter] = useState<Filter>(FILTERS.some(f => f.key === params.filter) ? (params.filter as Filter) : 'open');
  useEffect(() => { if (FILTERS.some(f => f.key === params.filter)) setFilter(params.filter as Filter); }, [params.filter]);
  const mine = useMyReports(filter === 'mine');

  const rows = useMemo((): Row[] => {
    if (filter === 'check') {
      return (street.data ?? [])
        .map(c => ({ kind: 'street' as const, c, d: position ? distanceM(position, { latitude: c.lat, longitude: c.lon }) : null }))
        .sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    }
    const all = filter === 'mine' ? mine.data ?? [] : data ?? [];
    const withDistance = all.map(r => ({
      kind: 'report' as const,
      r,
      d: position ? distanceM(position, { latitude: r.coordinates[1], longitude: r.coordinates[0] }) : null,
    }));
    if (filter === 'mine') return withDistance;
    if (filter === 'fixed') return withDistance.filter(x => x.r.status === 'resolved');
    if (filter === 'near') return withDistance.filter(x => isOpen(x.r) && x.d != null && x.d < 5000).sort((a, b) => a.d! - b.d!);
    return withDistance.filter(x => isOpen(x.r));
  }, [data, mine.data, street.data, filter, position]);

  const loading = isLoading || (filter === 'mine' && mine.isLoading) || (filter === 'check' && street.isLoading);
  const failed = filter === 'check' ? street.error : error;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }} className="flex-1 bg-background">
      <ScreenTitle title="Reports" subtitle={data ? `${data.filter(isOpen).length} open across the city` : undefined} />
      <View className="mx-4 mb-3 flex-row rounded-xl bg-surface p-1">
        {FILTERS.map(f => (
          <Pressable
            key={f.key}
            onPress={() => setFilter(f.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === f.key }}
            className={`flex-1 items-center rounded-lg py-2 ${filter === f.key ? 'bg-background' : ''}`}
          >
            <Text numberOfLines={1} className={`text-[13px] ${filter === f.key ? 'font-semibold text-foreground' : 'font-medium text-muted'}`}>{f.label}</Text>
          </Pressable>
        ))}
      </View>
      {filter === 'check' && rows.length ? (
        <Text className="mx-5 mb-2 text-[13px] leading-[18px] text-muted">
          The AI spotted these in public street photos. Each needs one person at the spot to say it’s still there.
        </Text>
      ) : null}
      {loading ? (
        <View className="flex-1 items-center justify-center"><Spinner /></View>
      ) : failed ? (
        <Notice title={filter === 'check' ? 'Can’t load street photos' : 'Can’t load reports'} body={(failed as Error).message} />
      ) : (
        <FlashList
          data={rows}
          keyExtractor={x => (x.kind === 'street' ? `s${x.c.image_id}` : String(x.r.id))}
          getItemType={x => x.kind}
          renderItem={({ item }) => item.kind === 'street'
            ? <StreetRow spot={item.c} distance={item.d != null ? formatDistance(item.d) : undefined} />
            : <ReportRow report={item.r} distance={item.d != null && filter === 'near' ? formatDistance(item.d) : undefined} />}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching || mine.isRefetching || street.isRefetching}
              onRefresh={() => { refetch(); if (filter === 'mine') mine.refetch(); if (filter === 'check') street.refetch(); }}
            />
          }
          contentContainerStyle={{ paddingBottom: 130 }}
          ListEmptyComponent={
            <Notice
              title={filter === 'near' ? (position ? 'No open reports within 5 km' : 'Location is off') : filter === 'fixed' ? 'Nothing fixed yet' : filter === 'mine' ? 'You haven’t reported anything yet' : filter === 'check' ? 'Nothing to check' : 'No open reports'}
              body={filter === 'near' && !position ? 'Allow location to see reports near you.' : filter === 'mine' ? 'Tap + to report a pothole. Your reports and their progress show here.' : filter === 'check' ? 'Spots the AI finds in street photos show here until someone checks them.' : undefined}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}
