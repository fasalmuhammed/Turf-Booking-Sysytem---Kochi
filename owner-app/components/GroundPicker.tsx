import { Text, View } from 'react-native';
import { useAuth } from '@/context/AuthContext';
import type { Ground } from '@/types/api';
import { Chips } from './Chips';

/** The business's grounds (empty list from an older server). */
export function useGrounds(): Ground[] {
  return useAuth().profile?.grounds ?? [];
}

/** Short ground label for chips and rows: "7s", or the full name. */
export const groundLabel = (g: Pick<Ground, 'shortName' | 'name'>) => g.shortName || g.name;

/** Ground switcher, shown only when the business has more than one ground. */
export function GroundPicker({ value, onChange, label }: { value: number | null; onChange: (id: number) => void; label?: string }) {
  const grounds = useGrounds();
  if (grounds.length < 2) return null;
  const current = grounds.find((g) => g.id === value) ?? grounds[0]!;
  return (
    <View className="gap-1.5">
      {label ? <Text className="px-4 text-sm font-semibold text-ink">{label}</Text> : null}
      <Chips options={grounds.map((g) => ({ value: String(g.id), label: groundLabel(g) }))} value={String(current.id)} onChange={(v) => onChange(Number(v))} />
      <Text numberOfLines={1} className="px-4 text-xs text-ink-3">
        {current.name} · {current.sports.join(', ')}
      </Text>
    </View>
  );
}
