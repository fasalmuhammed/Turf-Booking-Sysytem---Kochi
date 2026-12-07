import { Pressable, Text, View } from 'react-native';
import type { Slot } from '@/types/api';
import { formatMinute } from '@/utils/format';

/** Grid of start times; only free slots can be chosen. Selection is blue. */
export function SlotPicker({ slots, value, span = 1, onChange }: { slots: Slot[]; value: number | null; span?: number; onChange: (start: number) => void }) {
  const free = new Set(slots.filter((s) => s.state === 'available').map((s) => s.start));
  const step = slots.length ? slots[0]!.end - slots[0]!.start : 60;
  const fits = (start: number) => Array.from({ length: span }, (_, i) => start + i * step).every((m) => free.has(m));
  const chosen = value === null ? [] : Array.from({ length: span }, (_, i) => value + i * step);
  if (!slots.some((s) => s.state === 'available')) return <Text className="text-sm text-ink-2">No free slots on this day.</Text>;
  return (
    <View className="flex-row flex-wrap gap-2">
      {slots
        .filter((s) => s.state !== 'past')
        .map((s) => {
          const ok = fits(s.start);
          const on = chosen.includes(s.start);
          return (
            <Pressable
              key={s.start}
              disabled={!ok}
              onPress={() => onChange(s.start)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !ok }}
              accessibilityLabel={`${formatMinute(s.start)}${ok ? '' : ', not available'}`}
              className={`min-h-[44px] min-w-[92px] items-center justify-center rounded-control border px-2 ${on ? 'border-blue bg-blue' : ok ? 'border-line-strong bg-white' : 'border-line bg-grey-soft'}`}
            >
              <Text className={`text-sm font-semibold ${on ? 'text-white' : ok ? 'text-ink' : 'text-ink-3 line-through'}`}>{formatMinute(s.start)}</Text>
            </Pressable>
          );
        })}
    </View>
  );
}
