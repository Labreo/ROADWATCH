import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Spinner } from 'heroui-native';
import { Camera, Navigation, X } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RoadMap } from '@/components/RoadMap';
import { Notice, SectionLabel } from '@/components/ui';
import { mapillaryPage, rpc, streetPhotoUrl } from '@/lib/api';
import { CATEGORY } from '@/lib/format';
import { useStreetCandidates } from '@/lib/queries';
import type { StreetVoteResult } from '@/lib/types';
import { distanceM, formatDistance, useLocation } from '@/lib/useLocation';

/** How close you must be to answer (the server checks the same 60 m). */
const NEAR_M = 60;

const SEVERITY: Record<string, string> = { emergency: 'Dangerous now', high: 'Serious', medium: 'Noticeable', low: 'Minor' };

function photoDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
}

export default function StreetCandidateScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const list = useStreetCandidates();
  // The link may name any photo of the spot, not only the one shown first.
  const c = list.data?.find(x => x.image_id === id || x.other_images.includes(id)) ?? null;
  const { position, denied } = useLocation({ follow: true });
  const [busy, setBusy] = useState<'there' | 'gone' | null>(null);
  const [result, setResult] = useState<StreetVoteResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openedAt] = useState(Date.now);
  const [shown, setShown] = useState<string | null>(null);

  const spot = c ? { latitude: c.lat, longitude: c.lon } : null;
  const away = spot && position ? distanceM(position, spot) : null;
  const near = away != null && away <= NEAR_M;
  const ageYears = c?.captured_at ? (openedAt - new Date(c.captured_at).getTime()) / (365.25 * 86_400_000) : null;
  const photo = shown ?? c?.image_id ?? '';
  // Credit for the photo on screen, which may not be the first one.
  const credit = c ? (c.other_photos.find(p => p.image_id === photo) ?? { creator: c.creator, captured_at: c.captured_at }) : null;

  async function answer(verdict: 'there' | 'gone') {
    setBusy(verdict);
    setError(null);
    try {
      // A fresh, accurate fix: the server checks you are within 60 m of the spot.
      const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const res = await rpc<StreetVoteResult>('vote_street_candidate', {
        p_image_id: c?.image_id ?? id, p_verdict: verdict, p_lat: now.coords.latitude, p_lon: now.coords.longitude,
      });
      setResult(res);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['street'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }} className="flex-1 bg-background">
      <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
        <Text className="font-bold text-[20px] text-foreground">Possible road damage</Text>
        <Pressable accessibilityLabel="Close" onPress={() => router.back()} className="h-9 w-9 items-center justify-center rounded-full bg-surface">
          <X size={18} color="#8C93A3" />
        </Pressable>
      </View>

      {list.isLoading ? <View className="py-16"><Spinner /></View> : list.error ? (
        <Notice title="Can’t load this spot" body={(list.error as Error).message} />
      ) : !c && result ? (
        <Notice
          title="Thanks"
          body={result.message}
          action={result.report_id ? (
            <Button onPress={() => router.replace(`/report/${result.report_id}`)}><Button.Label>View the report</Button.Label></Button>
          ) : undefined}
        />
      ) : !c ? (
        <Notice title="Already answered" body="Someone on site has confirmed this spot or said it’s gone." />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Open this photo on Mapillary"
            onPress={() => Linking.openURL(mapillaryPage(photo))}
            className="mx-4 overflow-hidden rounded-2xl bg-surface"
          >
            <Image source={{ uri: streetPhotoUrl(photo) }} style={{ width: '100%', aspectRatio: 4 / 3 }} contentFit="cover" transition={150} />
          </Pressable>
          <Text className="mx-5 mt-1.5 text-[12px] text-muted">
            Photo by @{credit?.creator ?? 'unknown'} on Mapillary · CC BY-SA 4.0{photoDate(credit?.captured_at ?? null) ? ` · taken ${photoDate(credit?.captured_at ?? null)}` : ''}
          </Text>

          {c.other_images.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 10 }}>
              {[c.image_id, ...c.other_images].slice(0, 6).map(img => (
                <Pressable key={img} accessibilityLabel="Show this photo" onPress={() => setShown(img)}
                  className={`overflow-hidden rounded-lg ${img === photo ? 'border-2 border-accent' : ''}`}>
                  <Image source={{ uri: streetPhotoUrl(img) }} style={{ width: 72, height: 54 }} contentFit="cover" />
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <View className="gap-2 px-5 pt-4">
            <View className="flex-row flex-wrap items-center gap-2">
              <Chip size="sm" variant="soft" color="warning"><Chip.Label>Not confirmed yet</Chip.Label></Chip>
              {SEVERITY[c.severity] ? <Text className="text-[13px] text-muted">{SEVERITY[c.severity]}</Text> : null}
              <View className="flex-row items-center gap-1"><Camera size={13} color="#8C93A3" /><Text className="text-[13px] text-muted">Found in {c.photos} street {c.photos === 1 ? 'photo' : 'photos'}</Text></View>
            </View>
            <Text className="font-bold text-[22px] leading-[28px] text-foreground">
              {CATEGORY[c.defect_type] ?? 'Road damage'}{c.road_name ? ` on ${c.road_name}` : ''}
            </Text>
            <Text className="text-[15px] leading-[22px] text-foreground">{c.summary}</Text>
            {c.where_in_photo ? <Text className="text-[14px] text-muted">Where to look: {c.where_in_photo}</Text> : null}
            {ageYears != null && ageYears >= 1 ? (
              <Text className="text-[14px] leading-[20px] text-muted">
                This photo is {ageYears < 2 ? 'over a year' : `about ${Math.floor(ageYears)} years`} old, so it may have been fixed since.
                That’s why it needs someone at the spot.
              </Text>
            ) : null}
          </View>

          <View className="mt-5 gap-2 px-4">
            {result ? (
              <Card>
                <Card.Body className="gap-2">
                  <Text role="status" className="text-[15px] leading-[21px] text-foreground">{result.message}</Text>
                  {result.report_id ? (
                    <Button onPress={() => router.replace(`/report/${result.report_id}`)}><Button.Label>View the report</Button.Label></Button>
                  ) : null}
                </Card.Body>
              </Card>
            ) : (
              <>
                <Text className="px-1 text-[14px] text-muted">
                  {away == null ? (denied ? 'Allow location in Settings to answer: only someone at the spot can.' : 'Finding where you are…') : near ? 'You’re at the spot. Is it still there?' : `You’re ${formatDistance(away)}. Answer when you’re within ${NEAR_M} m.`}
                </Text>
                <Button onPress={() => answer('there')} isDisabled={!near || busy !== null}>
                  <Button.Label>{busy === 'there' ? 'Sending…' : 'It’s still there: report it'}</Button.Label>
                </Button>
                <Button variant="secondary" onPress={() => answer('gone')} isDisabled={!near || busy !== null}>
                  <Button.Label>{busy === 'gone' ? 'Sending…' : 'It’s gone or fixed'}</Button.Label>
                </Button>
                {!near && spot ? (
                  <Button variant="ghost" onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${spot.latitude},${spot.longitude}`)}>
                    <Navigation size={16} color="#F08A3C" />
                    <Button.Label>Directions</Button.Label>
                  </Button>
                ) : null}
                {error ? <Text role="alert" className="px-1 text-[14px] leading-[20px] text-hazard">{error}</Text> : null}
              </>
            )}
          </View>

          {spot ? (
            <View className="mx-4 mt-4 h-44 overflow-hidden rounded-2xl">
              <RoadMap center={spot} zoom={17} showMe={position != null} pins={[{ id: 's', ...spot, icon: 'camera', tint: '#6E8BFF' }]} />
            </View>
          ) : null}

          <SectionLabel>How this works</SectionLabel>
          <Text className="mx-5 text-[14px] leading-[21px] text-muted">
            ROADWATCH’s AI looked through Mapillary, a free collection of street photos taken by volunteers, and this one looked
            like damage. The AI can be wrong and the photo can be old, so nothing is sent to the road’s owner until someone
            standing here says it’s still there. Two people saying it’s gone takes it off the map.
          </Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
