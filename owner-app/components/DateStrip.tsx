import { Pressable, ScrollView, Text } from 'react-native';
import { addDays, dayOfMonth, todayIST, weekday } from '@/utils/format';

/** Horizontal day picker: today and the next days. Selection is blue (blue = selection, never status). */
export function DateStrip({ value, onChange, days = 14, startOffset = 0 }: { value: string; onChange: (d: string) => void; days?: number; startOffset?: number }) {
  const today = todayIST();
  const list = Array.from({ length: days }, (_, i) => addDays(today, i + startOffset));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingVertical: 12 }}>
      {list.map((d) => {
        const on = d === value;
        return (
          <Pressable
            key={d}
            onPress={() => onChange(d)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={d === today ? 'Today' : `${weekday(d)} ${dayOfMonth(d)}`}
            className={`h-[60px] w-[52px] items-center justify-center rounded-control border ${on ? 'border-blue bg-blue' : 'border-line bg-white'}`}
          >
            <Text className={`text-xs ${on ? 'text-white' : 'text-ink-3'}`}>{d === today ? 'Today' : weekday(d)}</Text>
            <Text className={`text-lg font-bold ${on ? 'text-white' : 'text-ink'}`}>{dayOfMonth(d)}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
