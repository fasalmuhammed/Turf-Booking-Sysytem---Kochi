import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLive } from '@/context/LiveContext';
import { colors } from './theme';

/** Connection indicator: the owner can tell at a glance whether updates are live. */
export function LiveDot() {
  const { status } = useLive();
  const label = status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Offline · refreshing every 20 s';
  const dot = status === 'live' ? 'bg-emerald' : status === 'connecting' ? 'bg-amber' : 'bg-grey-fill';
  return (
    <View className="flex-row items-center gap-1.5" accessibilityLabel={`Updates: ${label}`}>
      <View className={`h-2 w-2 rounded-full ${dot}`} />
      <Text className="text-xs text-navy-soft">{label}</Text>
    </View>
  );
}

/**
 * Screen frame: navy header (title, optional back button and right-hand
 * action), then grey content that scrolls and supports pull-to-refresh.
 */
export function Screen({
  title,
  subtitle,
  back = false,
  right,
  children,
  refreshing,
  onRefresh,
  scroll = true,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: boolean;
  right?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  scroll?: boolean;
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-ground">
      <View className="bg-navy px-4 pb-4" style={{ paddingTop: insets.top + 10 }}>
        <View className="min-h-[44px] flex-row items-center gap-2">
          {back ? (
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              accessibilityRole="button"
              accessibilityLabel="Back"
              className="-ml-2 h-11 w-11 items-center justify-center rounded-control active:bg-navy-2"
            >
              <Feather name="arrow-left" size={22} color="#ffffff" />
            </Pressable>
          ) : null}
          <View className="flex-1">
            <Text accessibilityRole="header" numberOfLines={1} className="text-[22px] font-bold tracking-tight text-white">
              {title}
            </Text>
            {typeof subtitle === 'string' ? <Text className="mt-0.5 text-sm text-navy-soft">{subtitle}</Text> : subtitle}
          </View>
          {right}
        </View>
      </View>
      {scroll ? (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.navy} colors={[colors.navy]} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : (
        <View className="flex-1">{children}</View>
      )}
      {footer ? (
        <View className="border-t border-line bg-white px-4 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
          {footer}
        </View>
      ) : null}
    </View>
  );
}

export function HeaderIcon({ icon, label, onPress, badge }: { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; badge?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={badge ? `${label}, ${badge} unread` : label} className="h-11 w-11 items-center justify-center rounded-control active:bg-navy-2">
      <Feather name={icon} size={21} color="#ffffff" />
      {badge ? (
        <View className="absolute right-1 top-1 min-w-[18px] items-center rounded-full bg-amber px-1">
          <Text className="text-[11px] font-bold text-navy">{badge > 9 ? '9+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function Section({ title, action, children, first = false }: { title: string; action?: ReactNode; children: ReactNode; first?: boolean }) {
  return (
    <View className={`${first ? 'mt-1' : 'mt-6'} px-4`}>
      <View className="mb-2 flex-row items-center justify-between">
        <Text accessibilityRole="header" className="text-base font-bold text-ink">
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <View className={`overflow-hidden rounded-card border border-line bg-white ${className}`}>{children}</View>
);
