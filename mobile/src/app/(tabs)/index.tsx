import { router } from 'expo-router';
import { Button, Card, Chip, Spinner } from 'heroui-native';
import { Camera, ListChecks, MapPin, Navigation } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RoadMap } from '@/components/RoadMap';
import { StatusChip } from '@/components/ui';
import { CATEGORY } from '@/lib/format';
import { isOpen, useReports, useStreetCandidates, useStretches } from '@/lib/queries';
import type { Report, StreetCandidate } from '@/lib/types';
import { distanceM, formatDistance, useLocation } from '@/lib/useLocation';

// Ponda, where the pilot ran; used until the phone's location is known.
const FALLBACK = { latitude: 15.4027, longitude: 74.0078 };
const MAX_MARKERS = 300;
const MAX_STREET = 100;
const STREET_TINT = '#6E8BFF';

type Pick = { kind: 'report'; r: Report; d: number } | { kind: 'street'; c: StreetCandidate; d: number };

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { data: reports, isLoading, error, refetch } = useReports();
  const { data: street } = useStreetCandidates();
  const { data: stretches } = useStretches();
  const { position } = useLocation();
  // "r:<report id>" or "s:<street photo id>"; null shows the nearest report.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const open = useMemo(() => (reports ?? []).filter(isOpen), [reports]);
  const here = position ?? FALLBACK;
  // Nearest first, so the markers that matter to you are the ones drawn.
  const shown = useMemo(() => [...open]
    .map(r => ({ r, d: distanceM(here, { latitude: r.coordinates[1], longitude: r.coordinates[0] }) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_MARKERS), [open, here]);
  const streetShown = useMemo(() => (street ?? [])
    .map(c => ({ c, d: distanceM(here, { latitude: c.lat, longitude: c.lon }) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_STREET), [street, here]);

  const selected = ((): Pick | undefined => {
    if (selectedKey?.startsWith('s:')) {
      const hit = streetShown.find(s => s.c.image_id === selectedKey.slice(2));
      return hit && { kind: 'street', ...hit };
    }
    const hit = selectedKey ? shown.find(s => `r:${s.r.id}` === selectedKey) : shown[0];
    return hit && { kind: 'report', ...hit };
  })();

  const first = shown[0]?.r.coordinates ?? (streetShown[0] ? [streetShown[0].c.lon, streetShown[0].c.lat] : null);
  const center = position ?? (first ? { latitude: first[1], longitude: first[0] } : FALLBACK);

  const map = (
    <RoadMap
      center={center}
      zoom={14}
      showMe={position != null}
      myLocationButton
      onPin={setSelectedKey}
      pins={[
        ...shown.map(({ r }) => ({
          id: `r:${r.id}`, latitude: r.coordinates[1], longitude: r.coordinates[0], title: r.title,
          snippet: CATEGORY[r.category] ?? r.category, icon: 'warning' as const,
          tint: (r.priority ?? 0) >= 4 ? '#E5484D' : '#F08A3C',
        })),
        ...streetShown.map(({ c }) => ({
          id: `s:${c.image_id}`, latitude: c.lat, longitude: c.lon,
          title: `Possible ${(CATEGORY[c.defect_type] ?? 'damage').toLowerCase()} (street photo)`,
          snippet: 'Not confirmed yet', icon: 'camera' as const, tint: STREET_TINT,
        })),
      ]}
    />
  );

  const counts = [
    `${open.length} open reports`,
    streetShown.length ? `${street?.length} to check` : null,
    stretches?.length ? `${stretches.length} stretch${stretches.length > 1 ? 'es' : ''} to resurface` : null,
  ].filter(Boolean).join(' · ');

  return (
    <View className="flex-1 bg-background">
      {map}

      <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, left: 16, right: 16 }}>
        <View className="flex-row items-center justify-between rounded-2xl bg-surface/95 px-4 py-3">
          <View className="flex-1">
            <Text className="font-bold text-[18px] tracking-tight text-foreground">ROADWATCH</Text>
            <Text className="text-[13px] text-muted">{isLoading ? 'Loading reports…' : counts}</Text>
          </View>
          {isLoading ? <Spinner size="sm" /> : <MapPin size={22} color="#F08A3C" />}
        </View>
        {/* Citizen first: report and follow up; Bump Radar is the helper. */}
        <View className="mt-2 flex-row gap-2">
          <Pressable
            onPress={() => router.push('/report/new')}
            accessibilityRole="button"
            className="flex-1 flex-row items-center justify-center gap-2 rounded-2xl bg-accent py-3 active:opacity-80"
          >
            <Camera size={18} color="#fff" />
            <Text className="font-semibold text-[15px] text-white">Report a problem</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push({ pathname: '/reports', params: { filter: 'mine' } })}
            accessibilityRole="button"
            className="flex-1 flex-row items-center justify-center gap-2 rounded-2xl bg-surface/95 py-3 active:opacity-80"
          >
            <ListChecks size={18} color="#F08A3C" />
            <Text className="font-semibold text-[15px] text-foreground">Your reports</Text>
          </Pressable>
        </View>
        <Pressable
          onPress={() => router.push('/ride')}
          accessibilityRole="button"
          className="mt-2 flex-row items-center gap-2 self-start rounded-full bg-surface/95 px-3 py-1.5 active:opacity-80"
        >
          <Navigation size={14} color="#8C93A3" />
          <Text className="text-[13px] text-muted">Riding? Bump Radar spots potholes for you</Text>
        </Pressable>
      </View>

      <View pointerEvents="box-none" style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + 96 }}>
        {error ? (
          <Card>
            <Card.Body className="gap-2">
              <Text className="font-semibold text-[16px] text-foreground">Can’t load reports</Text>
              <Text className="text-[14px] text-muted">{(error as Error).message}</Text>
              <Button size="sm" variant="secondary" onPress={() => refetch()}><Button.Label>Try again</Button.Label></Button>
            </Card.Body>
          </Card>
        ) : selected?.kind === 'street' ? (
          <Card>
            <Card.Body className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-[13px] font-medium text-muted">Spotted in a street photo</Text>
                <Chip size="sm" variant="soft" color="warning"><Chip.Label>Not confirmed yet</Chip.Label></Chip>
              </View>
              <Text numberOfLines={2} className="font-semibold text-[17px] text-foreground">
                Possible {(CATEGORY[selected.c.defect_type] ?? 'damage').toLowerCase()}{selected.c.road_name ? ` on ${selected.c.road_name}` : ''}
              </Text>
              <Text className="text-[14px] text-muted">{formatDistance(selected.d)} · needs someone on site</Text>
              <Button size="sm" onPress={() => router.push(`/street/${selected.c.image_id}`)}><Button.Label>Check it</Button.Label></Button>
            </Card.Body>
          </Card>
        ) : selected ? (
          <Card>
            <Card.Body className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-[13px] font-medium text-muted">{selectedKey == null ? 'Nearest open report' : 'Selected report'}</Text>
                <StatusChip status={selected.r.status} />
              </View>
              <Text numberOfLines={2} className="font-semibold text-[17px] text-foreground">{selected.r.title}</Text>
              <Text className="text-[14px] text-muted">
                {CATEGORY[selected.r.category] ?? selected.r.category}{selected.r.road_name ? ` · ${selected.r.road_name}` : ''} · {formatDistance(selected.d)}
              </Text>
              <Button size="sm" onPress={() => router.push(`/report/${selected.r.id}`)}><Button.Label>View report</Button.Label></Button>
            </Card.Body>
          </Card>
        ) : null}
      </View>
    </View>
  );
}
