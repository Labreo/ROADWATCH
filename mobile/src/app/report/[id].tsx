import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Spinner } from 'heroui-native';
import * as Speech from 'expo-speech';
import { Camera, Eye, Radio, Volume2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PostUpdate } from '@/components/PostUpdate';
import { PotholeModel } from '@/components/PotholeModel';
import { PriorityWhy } from '@/components/PriorityWhy';
import { ProgressCard } from '@/components/ProgressCard';
import { RepairTrack, latestStage } from '@/components/RepairTrack';
import { Responsible } from '@/components/Responsible';
import { RoadMap } from '@/components/RoadMap';
import { Notice, SectionLabel, StatusChip } from '@/components/ui';
import { mapillaryPage, rpc, streetPhotoUrl } from '@/lib/api';
import { COST_SOURCE, FOOD_ORDER_RUPEES, RUPEES_PER_POTHOLE } from '@/lib/cost';
import { STAGES, ago, rupees } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { isOpen, useHistory, useReport, useRoadCard, useStaffMe, useWorkUpdates } from '@/lib/queries';
import type { VoteResult } from '@/lib/types';
import { useUser } from '@/lib/useUser';

export default function ReportDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const reportId = Number(id);
  const queryClient = useQueryClient();
  const report = useReport(reportId);
  const history = useHistory(reportId);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<'confirm' | 'flag' | 'rti' | null>(null);
  const [openedAt] = useState(Date.now);
  const r = report.data;
  const road = useRoadCard(r?.road_id ?? null);
  const work = useWorkUpdates(reportId);
  const user = useUser();
  const staff = useStaffMe(user && !user.anonymous ? user.id : null);
  const { t, label, speech } = useT();
  const [speaking, setSpeaking] = useState(false);
  const stage = latestStage(work.data);

  function listen() {
    if (!r) return;
    if (speaking) {
      Speech.stop();
      setSpeaking(false);
      return;
    }
    const people = Math.max(r.riders ?? 0, 1) + r.confirmations;
    const reached = stage ? STAGES.indexOf(stage) : -1;
    const next = STAGES[reached + 1];
    const text = [
      t('speak.status', { id: r.id, cat: label('cat', r.category), status: label('status', r.status) }),
      t('speak.priority', { p: r.priority }),
      people > 1 ? t('speak.people', { n: people }) : '',
      stage ? t('speak.stage', { stage: label('stage', stage) }) : '',
      next && isOpen(r) ? t('speak.next', { stage: label('stage', next) }) : '',
    ].filter(Boolean).join(' ');
    setSpeaking(true);
    Speech.speak(text, { language: speech, rate: 0.9, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }

  async function vote(kind: 'confirm_hazard' | 'flag_fake_closure') {
    setBusy(kind === 'confirm_hazard' ? 'confirm' : 'flag');
    try {
      const res = await rpc<VoteResult>('confirm_report', {
        p_report_id: reportId, p_kind: kind,
        p_comment: kind === 'confirm_hazard' ? 'Confirmed from the app.' : 'Marked fixed, but still broken on site.',
      });
      setMessage(res.message);
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function rti() {
    setBusy('rti');
    try {
      const text = await rpc<string>('rti_request', { p_report_id: reportId });
      await Share.share({ title: `RTI request for report #${reportId}`, message: text });
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const point = r ? { latitude: r.coordinates[1], longitude: r.coordinates[0] } : null;
  const overdue = r && isOpen(r) && openedAt - new Date(r.created_at).getTime() > r.target_hours * 3_600_000;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }} className="flex-1 bg-background">
      <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
        <Text className="font-bold text-[20px] text-foreground">{t('report.title', { id: reportId })}</Text>
        <Pressable accessibilityLabel="Close" onPress={() => router.back()} className="h-9 w-9 items-center justify-center rounded-full bg-surface">
          <X size={18} color="#8C93A3" />
        </Pressable>
      </View>
      {report.isLoading ? <View className="py-16"><Spinner /></View> : report.error ? (
        <Notice title="Can’t load this report" body={(report.error as Error).message} />
      ) : !r ? (
        <Notice title="Report not found" body="It may have been withdrawn." />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          {r.image_url ? (
            <View className="mx-4 mb-3 overflow-hidden rounded-2xl">
              <Image source={{ uri: r.image_url }} style={{ width: '100%', aspectRatio: 4 / 3 }} contentFit="cover" transition={150} />
            </View>
          ) : r.ai?.mapillary_image_id ? (
            <View className="mx-4 mb-3">
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="Open the street photo on Mapillary"
                onPress={() => Linking.openURL(mapillaryPage(r.ai!.mapillary_image_id!))}
                className="overflow-hidden rounded-2xl"
              >
                <Image source={{ uri: streetPhotoUrl(r.ai.mapillary_image_id) }} style={{ width: '100%', aspectRatio: 4 / 3 }} contentFit="cover" transition={150} />
              </Pressable>
              <Text className="mx-1 mt-1.5 text-[12px] text-muted">
                Street photo by @{r.ai.mapillary_creator ?? 'unknown'} on Mapillary · CC BY-SA 4.0
                {r.ai.photo_taken ? ` · taken ${new Date(r.ai.photo_taken).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
              </Text>
            </View>
          ) : null}
          {point && (
            <View className="mx-4 h-44 overflow-hidden rounded-2xl">
              <RoadMap center={point} zoom={16} pins={[{ id: 'r', ...point, icon: 'warning' }]} />
            </View>
          )}
          {point ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Look around this spot in Google Street View"
              onPress={() => Linking.openURL(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${point.latitude},${point.longitude}`)}
              className="mx-4 mt-2 flex-row items-center justify-center gap-2 rounded-xl bg-surface py-2.5 active:opacity-80"
            >
              <Eye size={16} color="#F08A3C" />
              <Text className="font-medium text-[14px] text-foreground">Look around in Street View</Text>
            </Pressable>
          ) : null}
          <View className="gap-2 px-5 pt-4">
            <View className="flex-row flex-wrap items-center gap-2">
              <StatusChip status={r.status} />
              <Text className="text-[13px] text-muted">{label('cat', r.category)} · {ago(r.created_at)}</Text>
              {r.detected_by === 'bump_radar' ? (
                <View className="flex-row items-center gap-1"><Radio size={13} color="#8C93A3" /><Text className="text-[13px] text-muted">Found by riders’ phones</Text></View>
              ) : r.detected_by === 'street_photo' ? (
                <View className="flex-row items-center gap-1"><Camera size={13} color="#8C93A3" /><Text className="text-[13px] text-muted">Found in a street photo, confirmed on site</Text></View>
              ) : null}
            </View>
            <Text className="font-bold text-[22px] leading-[28px] text-foreground">{r.title}</Text>
            <Text className="text-[15px] text-muted">
              {[r.road_name, r.authority_name].filter(Boolean).join(' · ') || 'Location outside the mapped roads'}
            </Text>
            {r.description ? <Text className="text-[15px] leading-[22px] text-foreground">{r.description}</Text> : null}
            {r.ai?.spokenWords ? (
              <Text className="text-[15px] leading-[22px] text-foreground">🎙 “{r.ai.spokenWords}”{r.ai.spokenLanguage ? ` (${r.ai.spokenLanguage})` : ''}</Text>
            ) : null}
            <Text className={`text-[14px] ${overdue ? 'font-semibold text-hazard' : 'text-muted'}`}>
              {overdue ? t('report.overdue', { h: r.target_hours }) : t('report.target', { h: r.target_hours })}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={listen}
              className="mt-1 flex-row items-center gap-2 self-start rounded-full bg-accent/15 px-4 py-2.5 active:opacity-80"
            >
              <Volume2 size={20} color="#F08A3C" />
              <Text className="font-semibold text-[15px] text-accent">{speaking ? '■' : t('report.listen')}</Text>
            </Pressable>
          </View>

          <View className="mt-4"><PriorityWhy report={r} /></View>

          {r.category === 'pothole' && r.status !== 'resolved' ? (
            <View className="mx-4 mt-3 rounded-2xl bg-surface px-4 py-3">
              <Text className="font-semibold text-[15px] text-foreground">
                {road.data?.project?.under_warranty
                  ? t('report.warranty', { r: rupees(RUPEES_PER_POTHOLE) })
                  : t('report.cost', { r: rupees(RUPEES_PER_POTHOLE) })}
              </Text>
              <Text className="mt-0.5 text-[13px] text-muted">
                {t('report.costEq', { n: Math.round(RUPEES_PER_POTHOLE / FOOD_ORDER_RUPEES) })} · {COST_SOURCE}
              </Text>
            </View>
          ) : null}

          <View className="mt-5 gap-2 px-4">
            {isOpen(r) ? (
              <Button onPress={() => vote('confirm_hazard')} isDisabled={busy !== null}>
                <Button.Label>{busy === 'confirm' ? 'Adding…' : t('report.metoo')}</Button.Label>
              </Button>
            ) : r.status === 'resolved' ? (
              <Button variant="danger-soft" onPress={() => vote('flag_fake_closure')} isDisabled={busy !== null}>
                <Button.Label>{busy === 'flag' ? 'Sending…' : t('report.fake')}</Button.Label>
              </Button>
            ) : null}
            <Button variant="secondary" onPress={rti} isDisabled={busy !== null}>
              <Button.Label>{busy === 'rti' ? 'Drafting…' : t('report.rti')}</Button.Label>
            </Button>
            {message ? <Text role="status" className="px-1 text-[14px] leading-[20px] text-foreground">{message}</Text> : null}
          </View>

          <SectionLabel>{t('report.progress')}</SectionLabel>
          <Card className="mx-4">
            <Card.Body>
              {work.isLoading ? <Spinner size="sm" /> : <RepairTrack updates={work.data ?? []} />}
            </Card.Body>
          </Card>
          {staff.data && isOpen(r) && staff.data.authority === r.authority_name ? (
            <View className="mt-3"><PostUpdate reportId={r.id} updates={work.data ?? []} /></View>
          ) : null}

          {r.category === 'pothole' || r.category === 'paving_defect' ? (
            <>
              <SectionLabel>In 3D</SectionLabel>
              <PotholeModel report={r} stage={stage} />
            </>
          ) : null}

          <SectionLabel>{t('report.share')}</SectionLabel>
          <ProgressCard report={r} updates={work.data ?? []} />

          {road.data ? (
            <>
              <SectionLabel>Who’s responsible</SectionLabel>
              <Responsible road={road.data} />
            </>
          ) : null}

          <SectionLabel>History</SectionLabel>
          <Card className="mx-4">
            <Card.Body className="gap-3">
              {(history.data ?? []).map(h => (
                <View key={h.id} className="flex-row items-center gap-3">
                  <View className="h-2.5 w-2.5 rounded-full bg-accent" />
                  <Text className="flex-1 text-[15px] text-foreground">{label('status', h.status)}</Text>
                  <Text className="text-[13px] text-muted">{ago(h.at)}</Text>
                </View>
              ))}
              {history.isLoading ? <Spinner size="sm" /> : null}
              {history.data?.length === 0 ? <Text className="text-[14px] text-muted">No updates yet.</Text> : null}
            </Card.Body>
          </Card>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
