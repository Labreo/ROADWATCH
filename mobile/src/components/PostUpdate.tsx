import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Button, Card, Spinner } from 'heroui-native';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { STAGE_ICON, latestStage } from '@/components/RepairTrack';
import { invoke, uploadPhoto } from '@/lib/api';
import { DEMO_ROUTE } from '@/lib/demoRide';
import { STAGES } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { WorkUpdate } from '@/lib/types';

/**
 * Staff only: post the next repair stage with a fresh camera photo taken on site.
 * The work-update Edge Function checks the place (within 50 m) and has Gemini compare
 * the photo with the one before; it refuses a fake photo, and refuses "Done" unless
 * the photo shows a finished repair at the same spot.
 */
export function PostUpdate({ reportId, updates }: { reportId: number; updates: WorkUpdate[] }) {
  const { t, label } = useT();
  const queryClient = useQueryClient();
  const reached = latestStage(updates);
  const next = STAGES.slice(reached ? STAGES.indexOf(reached) + 1 : 0);
  const [picked, setStage] = useState<string | null>(next[0] ?? null);
  // After a post the picked stage is no longer in `next`; move on to the next one.
  const stage = picked && (next as readonly string[]).includes(picked) ? picked : next[0] ?? null;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (!next.length) return null;

  async function post() {
    if (!stage) return;
    setMessage(null);
    // Dev-only demo build (simulator, no camera): pick the photo from the library.
    if (!DEMO_ROUTE) {
      const cam = await ImagePicker.requestCameraPermissionsAsync();
      if (!cam.granted) {
        setMessage({ ok: false, text: 'Camera access is off. Turn it on in Settings.' });
        return;
      }
    }
    const shot = DEMO_ROUTE
      ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 })
      : await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.6 });
    if (shot.canceled || !shot.assets[0]) return;
    setBusy(true);
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const path = await uploadPhoto(shot.assets[0].uri, shot.assets[0].mimeType ?? 'image/jpeg');
      const res = await invoke<{ stage: string; check: { note?: string } | null }>('work-update', {
        report_id: reportId, stage, photo_path: path, note: note.trim() || null,
        lat: pos.coords.latitude, lon: pos.coords.longitude,
      });
      setMessage({ ok: true, text: `${label('stage', res.stage)} posted.${res.check?.note ? ` AI: ${res.check.note}` : ''}` });
      setNote('');
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-4 border border-accent/40">
      <Card.Body className="gap-3">
        <Text className="font-semibold text-[16px] text-foreground">{t('report.post')}</Text>
        <View className="flex-row flex-wrap gap-2">
          {next.map(s => {
            const Icon = STAGE_ICON[s];
            const on = stage === s;
            return (
              <Pressable
                key={s}
                onPress={() => setStage(s)}
                accessibilityState={{ selected: on }}
                className={`flex-row items-center gap-1.5 rounded-full px-3 py-2 ${on ? 'bg-accent' : 'bg-background'}`}
              >
                <Icon size={15} color={on ? '#1B1208' : '#8C93A3'} />
                <Text className={`text-[13px] ${on ? 'font-semibold text-accent-foreground' : 'text-foreground'}`}>{label('stage', s)}</Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Note for the public (optional)"
          placeholderTextColor="#8C93A3"
          className="rounded-xl bg-background px-3 py-2.5 text-[15px] text-foreground"
        />
        <Button onPress={post} isDisabled={busy || !stage}>
          {busy ? <Spinner size="sm" /> : null}
          <Button.Label>{busy ? t('report.posting') : `${label('stage', stage ?? '')}: take photo and post`}</Button.Label>
        </Button>
        {message ? <Text className={`text-[14px] leading-[20px] ${message.ok ? 'text-fixed' : 'text-hazard'}`}>{message.text}</Text> : null}
      </Card.Body>
    </Card>
  );
}
