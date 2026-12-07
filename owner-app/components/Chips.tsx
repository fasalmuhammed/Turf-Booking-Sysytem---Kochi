import { Pressable, ScrollView, Text } from 'react-native';

/** Filter chips; the selected one is blue (selection), the rest neutral. */
export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            className={`min-h-[40px] justify-center rounded-full border px-4 ${on ? 'border-blue bg-blue-soft' : 'border-line-strong bg-white'}`}
          >
            <Text className={`text-sm font-semibold ${on ? 'text-blue-ink' : 'text-ink-2'}`}>
              {o.label}
              {o.count ? ` · ${o.count}` : ''}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
