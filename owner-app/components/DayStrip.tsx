import { Text, View } from 'react-native';
import type { Slot, SlotState } from '@/types/api';
import { formatMinute, nowMinuteIST } from '@/utils/format';

const FILL: Record<SlotState, string> = {
  available: 'bg-white border border-line-strong',
  held: 'bg-grey-fill',
  pending_verification: 'bg-amber',
  confirmed: 'bg-emerald',
  completed: 'bg-played',
  blocked: 'bg-navy',
  past: 'bg-line',
};

/**
 * The day at a glance: one cell per slot from opening to closing, coloured by
 * state, with a blue marker at the current time. Signature element of the app.
 */
export function DayStrip({ slots, isToday }: { slots: Slot[]; isToday: boolean }) {
  if (!slots.length) return null;
  const first = slots[0]!.start;
  const last = slots[slots.length - 1]!.end;
  const now = nowMinuteIST();
  const nowPct = isToday && now >= first && now <= last ? ((now - first) / (last - first)) * 100 : null;
  const booked = slots.filter((s) => ['confirmed', 'completed', 'pending_verification', 'held'].includes(s.state)).length;
  return (
    <View accessibilityLabel={`${booked} of ${slots.length} slots taken`}>
      <View className="relative h-9 flex-row gap-[3px]">
        {slots.map((s) => (
          <View key={s.start} className={`flex-1 rounded-[4px] ${FILL[s.state]}`} />
        ))}
        {nowPct !== null ? <View className="absolute -bottom-1 -top-1 w-[3px] rounded-full bg-blue" style={{ left: `${nowPct}%` }} /> : null}
      </View>
      <View className="mt-1.5 flex-row justify-between">
        <Text className="text-xs text-ink-3">{formatMinute(first)}</Text>
        <Text className="text-xs text-ink-3">{formatMinute(last)}</Text>
      </View>
    </View>
  );
}

export function DayStripLegend() {
  const items: [string, string][] = [
    ['bg-emerald', 'Booked'],
    ['bg-amber', 'Verify'],
    ['bg-grey-fill', 'On hold'],
    ['bg-navy', 'Blocked'],
    ['bg-white border border-line-strong', 'Free'],
  ];
  return (
    <View className="mt-3 flex-row flex-wrap gap-x-4 gap-y-1.5">
      {items.map(([c, l]) => (
        <View key={l} className="flex-row items-center gap-1.5">
          <View className={`h-2.5 w-2.5 rounded-[3px] ${c}`} />
          <Text className="text-xs text-ink-2">{l}</Text>
        </View>
      ))}
    </View>
  );
}
