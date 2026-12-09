import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Button, Spinner } from 'heroui-native';
import { Bus, Hospital, Users, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice } from '@/components/ui';
import { ago } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useStaffMe, useStaffQueue } from '@/lib/queries';
import { ensureSession, supabase } from '@/lib/supabase';
import { useUser } from '@/lib/useUser';

/** The engineer's queue: open reports for their authority, most urgent first. */
export default function StaffHome() {
  const queryClient = useQueryClient();
  const { label } = useT();
  const user = useUser();
  const me = useStaffMe(user && !user.anonymous ? user.id : null);
  const queue = useStaffQueue(!!me.data);
  const [now] = useState(Date.now);

  async function signOut() {
    await supabase.auth.signOut();
    await ensureSession().catch(() => undefined);
    await queryClient.invalidateQueries();
    router.back();
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }} className="flex-1 bg-background">
      <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
        <View className="flex-1">
          <Text className="font-bold text-[24px] text-foreground">Repair queue</Text>
          {me.data ? <Text className="text-[14px] text-muted">{me.data.display_name} · {me.data.authority}</Text> : null}
        </View>
        <Pressable accessibilityLabel="Close" onPress={() => router.back()} className="h-9 w-9 items-center justify-center rounded-full bg-surface">
          <X size={18} color="#8C93A3" />
        </Pressable>
      </View>
      {me.isLoading || !user ? <View className="py-16"><Spinner /></View> : !me.data ? (
        <Notice
          title="Not signed in as staff"
          body="Sign in with the account your administrator gave you."
          action={<Button onPress={() => router.replace('/staff/sign-in')}><Button.Label>Sign in</Button.Label></Button>}
        />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={queue.isRefetching} onRefresh={() => { queue.refetch(); }} />}
        >
          {queue.isLoading ? <View className="py-16"><Spinner /></View> : null}
          {queue.data?.length === 0 ? <Text className="px-5 py-6 text-[15px] text-muted">No open reports in your area.</Text> : null}
          {(queue.data ?? []).map(r => {
            const people = Math.max(r.riders ?? 0, 1) + r.confirmations;
            const overdue = now - new Date(r.created_at).getTime() > r.target_hours * 3_600_000;
            return (
              <Pressable
                key={r.id}
                onPress={() => router.push(`/report/${r.id}`)}
                className="mx-4 mb-2.5 gap-1.5 rounded-2xl bg-surface px-4 py-3.5 active:opacity-80"
              >
                <View className="flex-row items-center gap-2">
                  <View className={`rounded-md px-2 py-0.5 ${r.priority >= 4 ? 'bg-hazard' : 'bg-accent'}`}>
                    <Text className="font-bold text-[13px] text-white">P{r.priority}</Text>
                  </View>
                  <Text numberOfLines={1} className="flex-1 font-semibold text-[16px] text-foreground">{r.title}</Text>
                </View>
                <Text numberOfLines={1} className="text-[13px] text-muted">
                  {label('cat', r.category)} · {label('status', r.status)}{r.road_name ? ` · ${r.road_name}` : ''} · {ago(r.created_at)}
                </Text>
                <View className="flex-row flex-wrap items-center gap-3">
                  <View className="flex-row items-center gap-1"><Users size={13} color="#8C93A3" /><Text className="text-[12px] text-muted">{people}</Text></View>
                  {r.near_place ? (
                    <View className="flex-row items-center gap-1">
                      {r.near_place_kind === 'bus_station' ? <Bus size={13} color="#E5484D" /> : <Hospital size={13} color="#E5484D" />}
                      <Text numberOfLines={1} className="text-[12px] text-hazard">{r.near_place}</Text>
                    </View>
                  ) : null}
                  <Text className={`text-[12px] ${overdue ? 'font-semibold text-hazard' : 'text-muted'}`}>
                    {overdue ? `Overdue (${r.target_hours} h target)` : `${r.target_hours} h target`}
                  </Text>
                </View>
              </Pressable>
            );
          })}
          <View className="mx-4 mt-4">
            <Button variant="ghost" onPress={signOut}><Button.Label>Sign out</Button.Label></Button>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
