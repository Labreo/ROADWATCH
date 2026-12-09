import * as Sharing from 'expo-sharing';
import { Image } from 'expo-image';
import { Button } from 'heroui-native';
import createQr from 'qrcode-generator';
import { type ComponentRef, useMemo, useRef, useState } from 'react';
import { Share, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';

import { StageIcons, latestStage } from '@/components/RepairTrack';
import { photoUrl } from '@/lib/api';
import { useT } from '@/lib/i18n';
import type { Report, WorkUpdate } from '@/lib/types';

function Qr({ text, size = 92 }: { text: string; size?: number }) {
  const cells = useMemo(() => {
    const qr = createQr(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const on: [number, number][] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) on.push([r, c]);
    return { n, on };
  }, [text]);
  const unit = size / (cells.n + 2);
  return (
    <Svg width={size} height={size}>
      <Rect x={0} y={0} width={size} height={size} fill="#FFFFFF" />
      {cells.on.map(([r, c]) => <Rect key={`${r}-${c}`} x={(c + 1) * unit} y={(r + 1) * unit} width={unit + 0.2} height={unit + 0.2} fill="#111111" />)}
    </Svg>
  );
}

/**
 * A picture of the report's progress: before photo, latest repair photo, the five stage
 * icons and a QR code to the spot. Readable without reading, and shared as an image so it
 * travels on WhatsApp like any photo.
 */
export function ProgressCard({ report, updates }: { report: Report; updates: WorkUpdate[] }) {
  const { t, label } = useT();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const stage = latestStage(updates);
  const latest = [...updates].reverse().find(u => u.photo_path);
  const before = report.image_url;
  const after = latest ? photoUrl(latest.photo_path) : null;
  const [lon, lat] = report.coordinates;
  const mapLink = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;

  async function share() {
    setBusy(true);
    try {
      const uri = await captureRef(ref as Parameters<typeof captureRef>[0], { format: 'png', quality: 0.95, result: 'tmpfile' });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: t('report.share'), UTI: 'public.png' });
      } else {
        await Share.share({ url: uri, message: `${report.title}: ${label('status', report.status)}` });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="mx-4 gap-3">
      <View ref={ref} collapsable={false} className="gap-3 rounded-2xl bg-surface p-4">
        <View className="flex-row items-center justify-between">
          <Text className="font-bold text-[18px] text-foreground">ROADWATCH #{report.id}</Text>
          <Text className="font-semibold text-[14px] text-accent">{label('status', report.status)}</Text>
        </View>
        <View className="flex-row gap-2">
          {[before, after].map((u, i) => (
            <View key={i} className="flex-1 overflow-hidden rounded-xl bg-default" style={{ aspectRatio: 1 }}>
              {u ? <Image source={{ uri: u }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : null}
              <View className="absolute bottom-1.5 left-1.5 rounded-md bg-black/60 px-1.5 py-0.5">
                <Text className="text-[11px] font-semibold text-white">{i === 0 ? label('status', 'pending') : stage ? label('stage', stage) : '…'}</Text>
              </View>
            </View>
          ))}
        </View>
        <StageIcons stage={stage} size={20} />
        <View className="flex-row items-center gap-3">
          <Qr text={mapLink} />
          <View className="flex-1 gap-1">
            <Text numberOfLines={2} className="font-semibold text-[14px] text-foreground">{report.title}</Text>
            <Text numberOfLines={2} className="text-[12px] text-muted">{[report.road_name, report.authority_name].filter(Boolean).join(' · ')}</Text>
            <Text className="text-[12px] text-muted">{t('speak.priority', { p: report.priority })}</Text>
          </View>
        </View>
      </View>
      <Button onPress={share} isDisabled={busy}>
        <Button.Label>{t('report.share')}</Button.Label>
      </Button>
    </View>
  );
}
