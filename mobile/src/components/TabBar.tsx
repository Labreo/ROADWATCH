import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Activity, Landmark, Map, Plus, Radio } from 'lucide-react-native';
import { Pressable, Text, View, useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useT } from '@/lib/i18n';

const ICONS = { index: Map, ride: Radio, reports: Activity, city: Landmark } as const;
const ACCENT = '#F08A3C';

/** Floating glass tab bar with a raised "Report" action in the middle. */
export function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const tabLabel = (name: string) => t(`tab.${name}` as 'tab.index');
  const dark = useColorScheme() !== 'light';
  const tabs = state.routes.filter(r => r.name in ICONS);
  const half = Math.ceil(tabs.length / 2);

  const renderTab = (route: (typeof tabs)[number]) => {
    const focused = state.routes[state.index]?.key === route.key;
    const Icon = ICONS[route.name as keyof typeof ICONS];
    const color = focused ? ACCENT : dark ? '#8C93A3' : '#6B7280';
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={tabLabel(route.name)}
        onPress={() => {
          Haptics.selectionAsync();
          if (!focused) navigateToTab(route.key);
        }}
        className="flex-1 items-center justify-center gap-1 py-2"
      >
        <Icon size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
        <Text style={{ color, fontFamily: focused ? 'Inter_600SemiBold' : 'Inter_500Medium', fontSize: 11 }}>
          {tabLabel(route.name)}
        </Text>
      </Pressable>
    );
  };

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: Math.max(insets.bottom, 12) }}>
      <View className="overflow-hidden rounded-[28px] border border-separator" style={{ shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
        <BlurView intensity={dark ? 45 : 70} tint={dark ? 'dark' : 'light'} className="flex-row items-center px-2">
          {tabs.slice(0, half).map(renderTab)}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('tab.report')}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              router.push('/report/new');
            }}
            className="mx-1 h-14 w-14 items-center justify-center rounded-full bg-accent"
          >
            <Plus size={28} color="#1B1208" strokeWidth={2.6} />
          </Pressable>
          {tabs.slice(half).map(renderTab)}
        </BlurView>
      </View>
    </View>
  );
}
