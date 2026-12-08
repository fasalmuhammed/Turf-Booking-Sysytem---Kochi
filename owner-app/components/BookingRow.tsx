import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { Booking } from '@/types/api';
import { dayLabel, rupees, timeRange } from '@/utils/format';
import { BookingPill } from './StatusPill';
import { colors } from './theme';

/** One booking in a list: time first (what owners scan for), then who, then status and money. */
export function BookingRow({ b, showDate = true, last = false }: { b: Booking; showDate?: boolean; last?: boolean }) {
  return (
    <Pressable
      onPress={() => router.push(`/booking/${b.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${b.name}, ${dayLabel(b.date)} ${timeRange(b.start, b.end)}, ${b.statusText}`}
      className={`flex-row items-center gap-3 bg-white px-4 py-3.5 active:bg-grey-soft ${last ? '' : 'border-b border-line'}`}
    >
      <View className="w-[76px]">
        <Text className="text-[15px] font-bold text-ink" style={{ fontVariant: ['tabular-nums'] }}>
          {timeRange(b.start, b.end).split(' – ')[0]}
        </Text>
        <Text className="text-xs text-ink-3">{showDate ? dayLabel(b.date) : `till ${timeRange(b.start, b.end).split(' – ')[1]}`}</Text>
      </View>
      <View className="flex-1 items-start gap-1">
        <View className="flex-row items-baseline gap-2">
          <Text numberOfLines={1} className="shrink text-[15px] font-semibold text-ink">
            {b.name}
          </Text>
          <Text className="text-xs text-ink-3">{b.code}</Text>
        </View>
        <View className="flex-row items-center gap-2">
          <BookingPill status={b.status} />
          {b.ground && b.ground !== b.groundName ? (
            <Text numberOfLines={1} className="shrink text-xs text-ink-2">
              {[b.ground, b.sport].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
      </View>
      <View className="items-end">
        <Text className="text-sm font-semibold text-ink" style={{ fontVariant: ['tabular-nums'] }}>
          {rupees(b.total)}
        </Text>
        {b.balance > 0 && b.status !== 'cancelled' && b.status !== 'expired' ? <Text className="text-xs text-ink-3">{rupees(b.balance)} due</Text> : null}
      </View>
      <Feather name="chevron-right" size={18} color={colors.ink3} />
    </Pressable>
  );
}
