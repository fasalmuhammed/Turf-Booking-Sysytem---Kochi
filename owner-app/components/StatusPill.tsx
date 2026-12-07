import { Text, View } from 'react-native';
import type { BookingStatus, SlotState } from '@/types/api';

type Tone = 'grey' | 'amber' | 'green' | 'played' | 'red' | 'muted' | 'blocked';

const TONE: Record<Tone, { box: string; text: string; dot: string }> = {
  grey: { box: 'bg-grey-soft', text: 'text-ink-2', dot: 'bg-grey-fill' },
  amber: { box: 'bg-amber-soft', text: 'text-amber-ink', dot: 'bg-amber' },
  green: { box: 'bg-emerald-soft', text: 'text-emerald-ink', dot: 'bg-emerald' },
  played: { box: 'bg-grey-soft', text: 'text-ink-2', dot: 'bg-played' },
  red: { box: 'bg-red-soft', text: 'text-red-ink', dot: 'bg-red' },
  muted: { box: 'bg-grey-soft', text: 'text-ink-3', dot: 'bg-line-strong' },
  blocked: { box: 'bg-navy', text: 'text-white', dot: 'bg-navy-soft' },
};

/** Booking status → tone. Amber means the owner must act; grey means waiting on the customer. */
const BOOKING: Record<BookingStatus, [Tone, string]> = {
  held: ['grey', 'On hold'],
  pending_payment: ['grey', 'Awaiting payment'],
  pending_verification: ['amber', 'Verify payment'],
  confirmed: ['green', 'Confirmed'],
  completed: ['played', 'Played'],
  cancelled: ['red', 'Cancelled'],
  expired: ['muted', 'Expired'],
};

const SLOT: Record<SlotState, [Tone, string]> = {
  available: ['muted', 'Free'],
  held: ['grey', 'On hold'],
  pending_verification: ['amber', 'Verify payment'],
  confirmed: ['green', 'Booked'],
  completed: ['played', 'Played'],
  blocked: ['blocked', 'Blocked'],
  past: ['muted', 'Past'],
};

export function Pill({ tone, label }: { tone: Tone; label: string }) {
  const t = TONE[tone];
  return (
    <View className={`flex-row items-center gap-1.5 self-start rounded-full px-2.5 py-1 ${t.box}`}>
      <View className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />
      <Text className={`text-xs font-semibold ${t.text}`}>{label}</Text>
    </View>
  );
}

export const BookingPill = ({ status }: { status: BookingStatus }) => <Pill tone={BOOKING[status][0]} label={BOOKING[status][1]} />;
export const SlotPill = ({ state }: { state: SlotState }) => <Pill tone={SLOT[state][0]} label={SLOT[state][1]} />;
export const DemoPill = () => <Pill tone="amber" label="Demo payment · not real money" />;
