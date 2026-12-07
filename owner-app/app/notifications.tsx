import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Card, Screen } from '@/components/Screen';
import { EmptyState, ErrorState, Skeleton } from '@/components/States';
import { colors } from '@/components/theme';
import { useLive } from '@/context/LiveContext';
import { useApi } from '@/hooks/useApi';
import { post } from '@/services/api';
import type { AppNotification } from '@/types/api';
import { ago } from '@/utils/format';

const LOOK: Record<AppNotification['type'], [keyof typeof Feather.glyphMap, string, string]> = {
  new_booking: ['calendar', 'bg-grey-soft', colors.ink2],
  confirmed: ['check-circle', 'bg-emerald-soft', colors.emeraldInk],
  payment_submitted: ['credit-card', 'bg-amber-soft', colors.amberInk],
  cancelled: ['x-circle', 'bg-red-soft', colors.redInk],
  rescheduled: ['repeat', 'bg-grey-soft', colors.ink2],
  contact_request: ['phone', 'bg-amber-soft', colors.amberInk],
  refund_due: ['rotate-ccw', 'bg-red-soft', colors.redInk],
};

export default function Notifications() {
  const { refreshBadges } = useLive();
  const { data, error, refreshing, refresh } = useApi<{ notifications: AppNotification[]; unread: number }>('/notifications', ['notification:new']);

  // opening the list marks everything read
  useEffect(() => {
    if (data?.unread) void post('/notifications/read').then(refreshBadges, () => undefined);
  }, [data?.unread, refreshBadges]);

  return (
    <Screen back title="Notifications" refreshing={refreshing} onRefresh={refresh}>
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={6} /> : null}
      {data && !data.notifications.length ? <EmptyState icon="bell" title="No notifications yet" body="New bookings, payments and cancellations show up here." /> : null}
      {data?.notifications.length ? (
        <Card className="mx-4 mt-4">
          {data.notifications.map((n, i) => {
            const [icon, bg, fg] = LOOK[n.type] ?? ['bell', 'bg-grey-soft', colors.ink2];
            return (
              <Pressable
                key={n.id}
                disabled={!n.booking_id}
                onPress={() => n.booking_id && router.push(`/booking/${n.booking_id}`)}
                accessibilityRole={n.booking_id ? 'button' : 'text'}
                className={`flex-row items-start gap-3 px-4 py-3.5 active:bg-grey-soft ${i < data.notifications.length - 1 ? 'border-b border-line' : ''}`}
              >
                <View className={`h-9 w-9 items-center justify-center rounded-full ${bg}`}>
                  <Feather name={icon} size={17} color={fg} />
                </View>
                <View className="flex-1">
                  <Text className={`text-[15px] text-ink ${n.read_at ? 'font-medium' : 'font-bold'}`}>{n.title}</Text>
                  {n.body ? <Text className="mt-0.5 text-sm leading-5 text-ink-2">{n.body}</Text> : null}
                  <Text className="mt-1 text-xs text-ink-3">{ago(n.created_at)}</Text>
                </View>
                {!n.read_at ? <View accessibilityLabel="Unread" className="mt-2 h-2 w-2 rounded-full bg-navy" /> : null}
              </Pressable>
            );
          })}
        </Card>
      ) : null}
    </Screen>
  );
}
