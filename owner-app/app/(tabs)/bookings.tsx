import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { BookingRow } from '@/components/BookingRow';
import { Chips } from '@/components/Chips';
import { Card, HeaderIcon, Screen } from '@/components/Screen';
import { EmptyState, ErrorState, Skeleton } from '@/components/States';
import { colors } from '@/components/theme';
import { useApi } from '@/hooks/useApi';
import type { Booking } from '@/types/api';
import { dayLabel, todayIST } from '@/utils/format';

type Filter = 'all' | 'pending' | 'confirmed' | 'completed' | 'cancelled';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Played' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function Bookings() {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  const { data, error, refreshing, refresh } = useApi<{ bookings: Booking[] }>(`/bookings?status=${filter}&q=${encodeURIComponent(q)}`, ['booking:updated', 'dashboard:updated']);

  // today first, then upcoming soonest first, then the past newest first
  const today = todayIST();
  const list = [...(data?.bookings ?? [])].sort((a, b) => {
    const ka = a.date >= today ? 0 : 1;
    const kb = b.date >= today ? 0 : 1;
    if (ka !== kb) return ka - kb;
    const cmp = a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1;
    return ka === 0 ? cmp : -cmp;
  });
  const groups: { date: string; items: Booking[] }[] = [];
  for (const b of list) {
    const g = groups[groups.length - 1];
    if (g && g.date === b.date) g.items.push(b);
    else groups.push({ date: b.date, items: [b] });
  }

  return (
    <Screen title="Bookings" right={<HeaderIcon icon="plus" label="New booking" onPress={() => router.push('/booking/new')} />} refreshing={refreshing} onRefresh={refresh}>
      <View className="mx-4 mt-4 min-h-[48px] flex-row items-center gap-2 rounded-control border border-line-strong bg-white px-3">
        <Feather name="search" size={18} color={colors.ink3} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search name, phone or booking ID"
          placeholderTextColor={colors.ink3}
          selectionColor={colors.blue}
          accessibilityLabel="Search bookings"
          autoCorrect={false}
          className="flex-1 py-2.5 text-base text-ink"
        />
        {query ? <Feather name="x" size={18} color={colors.ink3} onPress={() => setQuery('')} accessibilityLabel="Clear search" /> : null}
      </View>
      <View className="mt-3">
        <Chips options={FILTERS} value={filter} onChange={setFilter} />
      </View>
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={6} /> : null}
      {data && !list.length ? (
        <EmptyState
          icon="calendar"
          title={q ? 'No bookings match your search' : 'No bookings here yet'}
          body={q ? 'Try a phone number or booking ID like PZ1024.' : 'WhatsApp bookings and the ones you add appear here.'}
          action={q ? undefined : { title: 'Add a booking', onPress: () => router.push('/booking/new') }}
        />
      ) : null}
      {groups.map((g) => (
        <View key={g.date} className="mt-5 px-4">
          <Day date={g.date} count={g.items.length} />
          <Card>
            {g.items.map((b, i) => (
              <BookingRow key={b.id} b={b} showDate={false} last={i === g.items.length - 1} />
            ))}
          </Card>
        </View>
      ))}
    </Screen>
  );
}

function Day({ date, count }: { date: string; count: number }) {
  return (
    <Text accessibilityRole="header" className="mb-2 text-sm font-bold text-ink-2">
      {dayLabel(date)} · {count} {count === 1 ? 'booking' : 'bookings'}
    </Text>
  );
}
