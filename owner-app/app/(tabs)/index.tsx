import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { BookingRow } from '@/components/BookingRow';
import { Button } from '@/components/Button';
import { DayStrip, DayStripLegend } from '@/components/DayStrip';
import { Card, HeaderIcon, LiveDot, Screen, Section } from '@/components/Screen';
import { EmptyState, ErrorState, Skeleton } from '@/components/States';
import { colors } from '@/components/theme';
import { useAuth } from '@/context/AuthContext';
import { useLive } from '@/context/LiveContext';
import { useApi } from '@/hooks/useApi';
import type { Dashboard, SlotsResponse } from '@/types/api';
import { dayLabel, rupees, todayIST } from '@/utils/format';

export default function Home() {
  const { profile } = useAuth();
  const { unread } = useLive();
  const dash = useApi<Dashboard>('/dashboard', ['dashboard:updated']);
  const slots = useApi<SlotsResponse>(`/slots?date=${todayIST()}`, ['slot:updated']);
  const d = dash.data;
  const date = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <Screen
      title={profile?.tenant.name ?? 'Today'}
      subtitle={
        <View className="mt-1 flex-row items-center gap-3">
          <Text className="text-sm text-navy-soft">{date}</Text>
          <LiveDot />
        </View>
      }
      right={<HeaderIcon icon="bell" label="Notifications" badge={unread} onPress={() => router.push('/notifications')} />}
      refreshing={dash.refreshing}
      onRefresh={() => {
        void dash.refresh();
        void slots.reload();
      }}
    >
      {dash.error && !d ? <ErrorState error={dash.error} onRetry={dash.refresh} /> : null}
      {!d && !dash.error ? <Skeleton rows={4} height={72} /> : null}
      {d ? (
        <>
          {d.pendingPayments > 0 ? (
            <Pressable
              onPress={() => router.navigate('/payments')}
              accessibilityRole="button"
              className="mx-4 mt-4 flex-row items-center gap-3 rounded-card border border-amber/50 bg-amber-soft p-4 active:opacity-80"
            >
              <View className="h-10 w-10 items-center justify-center rounded-full bg-amber">
                <Feather name="credit-card" size={19} color={colors.navy} />
              </View>
              <View className="flex-1">
                <Text className="text-[15px] font-bold text-amber-ink">
                  {d.pendingPayments === 1 ? '1 payment to verify' : `${d.pendingPayments} payments to verify`}
                </Text>
                <Text className="mt-0.5 text-sm text-amber-ink">Check your UPI app, then confirm the booking.</Text>
              </View>
              <Feather name="chevron-right" size={20} color={colors.amberInk} />
            </Pressable>
          ) : null}

          <Card className="mx-4 mt-4">
            <View className="flex-row">
              <Stat label="Bookings today" value={String(d.todayBookings)} />
              <View className="w-px bg-line" />
              <Stat label="Collected today" value={rupees(d.todayCollections)} />
              <View className="w-px bg-line" />
              <Stat label="Free slots" value={String(d.availableSlots)} />
            </View>
            {slots.data?.slots.length ? (
              <View className="border-t border-line px-4 pb-4 pt-4">
                <DayStrip slots={slots.data.slots} isToday />
                <DayStripLegend />
              </View>
            ) : null}
          </Card>

          <View className="mx-4 mt-4 flex-row gap-3">
            <Button className="flex-1" icon="plus" title="New booking" onPress={() => router.push('/booking/new')} />
            <Button className="flex-1" variant="secondary" icon="slash" title="Block slots" onPress={() => router.navigate('/slots')} />
          </View>

          <Section title="Up next" action={<Text onPress={() => router.navigate('/bookings')} className="py-2 text-sm font-semibold text-blue-ink">All bookings</Text>}>
            {d.upcoming.length ? (
              <Card>
                {d.upcoming.map((b, i) => (
                  <BookingRow key={b.id} b={b} showDate={b.date !== d.date} last={i === d.upcoming.length - 1} />
                ))}
              </Card>
            ) : (
              <Card>
                <EmptyState icon="calendar" title="No upcoming bookings" body={`Bookings made on WhatsApp appear here instantly. ${dayLabel(d.date)} is open.`} />
              </Card>
            )}
          </Section>
        </>
      ) : null}
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 px-3 py-4">
      <Text className="text-xl font-bold text-ink" style={{ fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text className="mt-0.5 text-xs text-ink-3">{label}</Text>
    </View>
  );
}
