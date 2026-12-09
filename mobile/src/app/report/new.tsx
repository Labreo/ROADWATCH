import { useQueryClient } from '@tanstack/react-query';
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Button, Card, Spinner } from 'heroui-native';
import {
  Camera, CircleDot, Construction, Droplets, Mic, ShieldAlert, Signpost, Square, Trash2, TreePine, Waves, X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice, SectionLabel } from '@/components/ui';
import { checkPhoto, rpc, uploadAudio, uploadPhoto } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useNearby } from '@/lib/queries';
import type { PhotoAnalysis, VoteResult } from '@/lib/types';
import { useLocation } from '@/lib/useLocation';
import { DEMO_ROUTE } from '@/lib/demoRide';

/** Picture tiles, so the choice works without reading. */
const CATEGORIES = [
  { id: 'pothole', icon: CircleDot },
  { id: 'paving_defect', icon: Construction },
  { id: 'waterlogging', icon: Waves },
  { id: 'manhole_cover', icon: CircleDot },
  { id: 'blocked_drain', icon: Droplets },
  { id: 'fallen_tree', icon: TreePine },
  { id: 'missing_signage', icon: Signpost },
  { id: 'debris', icon: Trash2 },
] as const;
type Category = (typeof CATEGORIES)[number]['id'];
const IDS = CATEGORIES.map(c => c.id) as readonly string[];

const MAX_VOICE_S = 30;
// Mono AAC in .m4a on both platforms (Gemini reads it; ~240 KB for 30 s).
const VOICE = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000 };

const isFake = (a: PhotoAnalysis | null) => !!a && (!!a.looksAiGenerated || !!a.isPhotoOfScreen);

/**
 * Camera photo (and, if they like, a spoken description) → AI check → duplicate check → file.
 * Camera only: a photo taken here and now is harder to fake than one from the gallery.
 */
export default function NewReport() {
  const queryClient = useQueryClient();
  const { t, label } = useT();
  const { position, denied } = useLocation();
  const nearby = useNearby(position?.latitude ?? null, position?.longitude ?? null);
  const recorder = useAudioRecorder(VOICE);
  const rec = useAudioRecorderState(recorder, 250);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [voicePath, setVoicePath] = useState<string | null>(null);
  const [voiceSecs, setVoiceSecs] = useState(0);
  const [analysis, setAnalysis] = useState<PhotoAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [category, setCategory] = useState<Category>('pothole');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    id: number; confirmed?: boolean; message?: string; authority?: string | null; hours?: number; nearPlace?: string | null;
  } | null>(null);

  const secs = Math.floor((rec.durationMillis ?? 0) / 1000);
  useEffect(() => {
    if (rec.isRecording && secs >= MAX_VOICE_S) stopVoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.isRecording, secs]);

  async function analyse(path: string | null, audio: string | null) {
    if (!path) return;
    setAnalyzing(true);
    try {
      const a = await checkPhoto(path, audio);
      setAnalysis(a);
      if (a.isRoadDefect && IDS.includes(a.defectType)) setCategory(a.defectType as Category);
    } catch (e) {
      setError(`${(e as Error).message} You can still file the report.`);
    } finally {
      setAnalyzing(false);
    }
  }

  async function takePhoto() {
    setError(null);
    // Demo builds run in the Simulator, which has no camera: pick the photo instead.
    if (!DEMO_ROUTE) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setError('Camera access is off. Turn it on in Settings.');
        return;
      }
    }
    const res = await (DEMO_ROUTE ? ImagePicker.launchImageLibraryAsync : ImagePicker.launchCameraAsync)({ mediaTypes: ['images'], quality: 0.6 });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    setPhoto(asset.uri);
    setPhotoPath(null);
    setAnalysis(null);
    setAnalyzing(true);
    try {
      const path = await uploadPhoto(asset.uri, asset.mimeType ?? 'image/jpeg');
      setPhotoPath(path);
      await analyse(path, voicePath);
    } catch (e) {
      setError(`${(e as Error).message} You can still file the report.`);
      setAnalyzing(false);
    }
  }

  async function startVoice() {
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone access is off. Turn it on in Settings, or type instead.');
      return;
    }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  }

  async function stopVoice() {
    const length = Math.max(1, secs);
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    const uri = recorder.uri;
    if (!uri) return;
    try {
      const path = await uploadAudio(uri);
      setVoicePath(path);
      setVoiceSecs(length);
      // Re-check with the voice note, so the AI hears what they said.
      if (photoPath) await analyse(photoPath, path);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function confirmExisting(id: number, distance: number) {
    setBusy(true);
    setError(null);
    try {
      const res = await rpc<VoteResult>('confirm_report', {
        p_report_id: id, p_kind: 'confirm_hazard', p_distance_m: Math.min(500, distance),
        p_comment: 'Confirmed from the app instead of filing a duplicate.',
      });
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      setDone({ id, confirmed: true, message: res.message });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function file() {
    if (!position) return;
    setBusy(true);
    setError(null);
    // A fake-looking photo is still filed, with its flags, so file_report gives it no AI priority.
    const useAi = analysis && (analysis.isRoadDefect || isFake(analysis))
      ? { ...analysis, ...(voicePath ? { voice_path: voicePath } : {}) }
      : voicePath ? { voice_path: voicePath } : null;
    const description = [
      note.trim(),
      analysis?.spokenSummary ? `Said by the reporter: ${analysis.spokenSummary}` : '',
      analysis?.isRoadDefect && !isFake(analysis)
        ? `AI estimate: ${label('sev', analysis.severity)} severity, about ${analysis.estimatedWidthM} m wide and ${analysis.estimatedDepthCm} cm deep. ${analysis.recommendedAction}`
        : '',
    ].filter(Boolean).join('\n\n');
    try {
      const res = await rpc<{ id: number; authority_name: string | null; target_hours: number; near_place?: string | null }>('file_report', {
        p_category: category,
        p_lat: position.latitude,
        p_lon: position.longitude,
        p_description: description,
        p_photo_path: photoPath,
        p_ai: useAi,
      });
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      setDone({ id: res.id, authority: res.authority_name, hours: res.target_hours, nearPlace: res.near_place });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      // SafeAreaView ignores className on native, so layout goes in style.
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }} className="bg-background">
        <Text className="text-center font-bold text-[26px] text-foreground">{done.confirmed ? t('new.confirmed') : t('new.filed')}</Text>
        <Text className="mt-2 text-center text-[16px] leading-[22px] text-muted">
          {done.confirmed
            ? done.message ?? `Your confirmation was added to report #${done.id}.`
            : t('new.filedBody', { id: done.id, who: done.authority ?? 'the authority for this area', h: done.hours ?? 72 })}
        </Text>
        {done.nearPlace ? (
          <Text className="mt-3 text-center text-[15px] font-medium leading-[21px] text-hazard">{t('new.nearPlace', { place: done.nearPlace })}</Text>
        ) : null}
        <View className="mt-6 w-full gap-2">
          <Button onPress={() => router.replace(`/report/${done.id}`)}><Button.Label>{t('new.view')}</Button.Label></Button>
          <Button variant="ghost" onPress={() => router.back()}><Button.Label>{t('new.done')}</Button.Label></Button>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }} className="flex-1 bg-background">
      <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
        <Text className="font-bold text-[24px] text-foreground">{t('new.title')}</Text>
        <Pressable accessibilityLabel="Close" onPress={() => router.back()} className="h-9 w-9 items-center justify-center rounded-full bg-surface">
          <X size={18} color="#8C93A3" />
        </Pressable>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View className="mx-4 flex-row gap-3">
            {photo ? (
              <Pressable onPress={takePhoto} accessibilityLabel={t('new.photo')} className="flex-1 overflow-hidden rounded-2xl">
                <Image source={{ uri: photo }} style={{ width: '100%', aspectRatio: 1 }} contentFit="cover" />
              </Pressable>
            ) : (
              <Pressable
                onPress={takePhoto}
                accessibilityRole="button"
                className="flex-1 items-center justify-center gap-2 rounded-2xl bg-accent py-10 active:opacity-80"
              >
                <Camera size={44} color="#1B1208" strokeWidth={2.2} />
                <Text className="font-bold text-[17px] text-accent-foreground">{t('new.photo')}</Text>
              </Pressable>
            )}
            <Pressable
              onPress={rec.isRecording ? stopVoice : startVoice}
              accessibilityRole="button"
              accessibilityLabel={rec.isRecording ? t('new.stop') : t('new.speak')}
              className={`flex-1 items-center justify-center gap-2 rounded-2xl py-10 active:opacity-80 ${rec.isRecording ? 'bg-hazard' : 'bg-surface'}`}
            >
              {rec.isRecording ? <Square size={40} color="#FFFFFF" fill="#FFFFFF" /> : <Mic size={44} color="#F08A3C" strokeWidth={2.2} />}
              <Text className={`font-bold text-[17px] ${rec.isRecording ? 'text-white' : 'text-foreground'}`}>
                {rec.isRecording ? t('new.recording', { s: secs }) : voicePath ? t('new.voiceSaved', { s: voiceSecs }) : t('new.speak')}
              </Text>
            </Pressable>
          </View>
          <Text className="mx-5 mt-2 text-[13px] leading-[18px] text-muted">{t('new.photoHint')} · {t('new.speakHint')}</Text>

          {analyzing && (
            <View className="mx-4 mt-3 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3">
              <Spinner size="sm" />
              <Text className="text-[15px] text-foreground">{t('new.checking')}</Text>
            </View>
          )}
          {isFake(analysis) && (
            <View className="mx-4 mt-3 flex-row gap-3 rounded-2xl border border-hazard bg-hazard/15 px-4 py-3">
              <ShieldAlert size={24} color="#E5484D" />
              <View className="flex-1 gap-1">
                <Text className="font-bold text-[16px] text-hazard">{t('new.fakeTitle')}</Text>
                <Text className="text-[14px] leading-[20px] text-foreground">{t('new.fakeBody')}</Text>
                {analysis?.authenticityNote ? <Text className="text-[13px] leading-[18px] text-muted">AI: {analysis.authenticityNote}</Text> : null}
              </View>
            </View>
          )}
          {analysis && !analysis.isRoadDefect && !isFake(analysis) && (
            <Notice title="This doesn’t look like a road problem" body={`${analysis.summary} You can still file it if it is.`} />
          )}
          {analysis?.isRoadDefect && !isFake(analysis) && (
            <Card className="mx-4 mt-3">
              <Card.Body className="gap-1.5">
                <Text className="font-semibold text-[13px] uppercase tracking-wider text-accent">{t('new.aiCheck')}</Text>
                <Text className="font-semibold text-[18px] text-foreground">
                  {label('cat', analysis.defectType)} · {t('new.severity', { s: label('sev', analysis.severity) })}
                </Text>
                <Text className="text-[14px] text-muted">{t('new.size', { w: analysis.estimatedWidthM, d: analysis.estimatedDepthCm })}</Text>
                <Text className="text-[14px] leading-[20px] text-foreground">{analysis.recommendedAction}</Text>
                {analysis.hasTraffic ? <Text className="text-[13px] font-medium text-hazard">On a busy road: flagged for faster repair.</Text> : null}
              </Card.Body>
            </Card>
          )}
          {analysis?.spokenWords ? (
            <Card className="mx-4 mt-3">
              <Card.Body className="gap-1">
                <Text className="font-semibold text-[13px] uppercase tracking-wider text-accent">{t('new.heard')}{analysis.spokenLanguage ? ` · ${analysis.spokenLanguage}` : ''}</Text>
                <Text className="text-[16px] leading-[23px] text-foreground">“{analysis.spokenWords}”</Text>
                {analysis.spokenSummary ? <Text className="text-[13px] leading-[18px] text-muted">{analysis.spokenSummary}</Text> : null}
              </Card.Body>
            </Card>
          ) : null}

          {nearby.data && nearby.data.length > 0 && (
            <Card className="mx-4 mt-3 border border-accent/40">
              <Card.Body className="gap-2">
                <Text className="font-semibold text-[16px] text-foreground">{t('new.already')}</Text>
                <Text className="text-[14px] text-muted">{t('new.alreadyBody', { n: nearby.data.length })}</Text>
                {nearby.data.map(r => (
                  <View key={r.id} className="flex-row items-center gap-2 rounded-xl bg-background px-3 py-2.5">
                    <View className="flex-1">
                      <Text numberOfLines={1} className="font-semibold text-[14px] text-foreground">#{r.id} · {r.title}</Text>
                      <Text className="text-[12px] text-muted">{Math.round(r.distance_m)} m · {r.confirmations} +1</Text>
                    </View>
                    <Button size="sm" isDisabled={busy} onPress={() => confirmExisting(r.id, r.distance_m)}><Button.Label>{t('new.same')}</Button.Label></Button>
                  </View>
                ))}
              </Card.Body>
            </Card>
          )}

          <SectionLabel>{t('new.what')}</SectionLabel>
          <View className="flex-row flex-wrap gap-2 px-4">
            {CATEGORIES.map(({ id, icon: Icon }) => {
              const on = category === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => setCategory(id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={{ width: '23.3%' }}
                  className={`items-center gap-1.5 rounded-2xl py-3 ${on ? 'bg-accent' : 'bg-surface'}`}
                >
                  <Icon size={28} color={on ? '#1B1208' : '#F08A3C'} strokeWidth={id === 'manhole_cover' ? 3 : 2} />
                  <Text numberOfLines={2} className={`px-1 text-center text-[11px] leading-[14px] ${on ? 'font-semibold text-accent-foreground' : 'font-medium text-foreground'}`}>
                    {label('cat', id)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <SectionLabel>{t('new.add')}</SectionLabel>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="e.g. Deep pothole in the left lane, near the bus stop"
            placeholderTextColor="#8C93A3"
            multiline
            className="mx-4 min-h-[72px] rounded-2xl bg-surface px-4 py-3 text-[16px] text-foreground"
            style={{ textAlignVertical: 'top' }}
          />

          {denied && <Notice title="Location is off" body="ROADWATCH needs your location to send the report to the ward that owns this road. Turn it on in Settings." />}
          {error && <Text role="alert" className="mx-5 mt-4 text-[14px] leading-[20px] text-hazard">{error}</Text>}
        </ScrollView>
        <View className="border-t border-separator px-4 pt-3">
          <Button isDisabled={!position || busy || analyzing || rec.isRecording} onPress={file}>
            <Button.Label>{busy ? t('new.filing') : position ? t('new.file') : t('new.locating')}</Button.Label>
          </Button>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
