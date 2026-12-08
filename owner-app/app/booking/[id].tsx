import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Switch, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { DateStrip } from '@/components/DateStrip';
import { Field } from '@/components/Field';
import { Card, Screen, Section } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { SlotPicker } from '@/components/SlotPicker';
import { ErrorState, Skeleton } from '@/components/States';
import { BookingPill, DemoPill, Pill } from '@/components/StatusPill';
import { colors } from '@/components/theme';
import { useToast } from '@/components/Toast';
import { useLive } from '@/context/LiveContext';
import { useApi } from '@/hooks/useApi';
import { newIdempotencyKey, post } from '@/services/api';
import type { BookingDetail, Payment, SlotsResponse } from '@/types/api';
import { ago, clockTime, dayLabel, minutesLeft, phoneDisplay, rupees, timeRange, todayIST } from '@/utils/format';

type Action = 'pay' | 'cancel' | 'reschedule' | 'refund' | null;

const ACTION_TEXT: Record<string, string> = {
  held: 'Slot held',
  created: 'Booking created',
  payment_requested: 'Payment link sent',
  payment_submitted: 'Payment submitted',
  payment_proof_added: 'Screenshot received',
  payment_verified: 'Payment verified',
  payment_rejected: 'Payment rejected',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  rescheduled: 'Rescheduled',
  completed: 'Marked as played',
  hold_expired: 'Hold expired',
  released: 'Slot released',
  refunded: 'Refunded',
  revived: 'Booking revived',
};

export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { refreshBadges } = useLive();
  const { data, error, refreshing, refresh, reload } = useApi<BookingDetail>(`/bookings/${id}`, ['booking:updated', 'payment:submitted', 'payment:verified']);
  const [action, setAction] = useState<Action>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (label: string, path: string, body: unknown, done: string, idempotencyKey?: string) => {
    setBusy(label);
    try {
      await post(path, body, idempotencyKey ? { idempotencyKey } : undefined);
      toast(done);
      setAction(null);
      void reload();
      refreshBadges();
      return true;
    } catch (err) {
      toast((err as Error).message, 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const b = data?.booking;
  const holdLeft = b && (b.status === 'held' || b.status === 'pending_payment') ? minutesLeft(b.holdExpiresAt) : null;

  return (
    <Screen back title={b ? b.code : 'Booking'} subtitle={b ? `${dayLabel(b.date)} · ${timeRange(b.start, b.end)}` : undefined} refreshing={refreshing} onRefresh={refresh}>
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={4} height={90} /> : null}
      {data && b ? (
        <>
          <Card className="mx-4 mt-4 p-4">
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1">
                <Text className="text-xl font-bold text-ink">{b.name}</Text>
                <Text selectable className="mt-0.5 text-[15px] text-ink-2">
                  {phoneDisplay(b.phone)}
                </Text>
              </View>
              <BookingPill status={b.status} />
            </View>
            {holdLeft !== null ? (
              <Text className="mt-3 text-sm text-ink-2">
                Waiting for the customer to pay · slot held for {holdLeft} more {holdLeft === 1 ? 'minute' : 'minutes'}
              </Text>
            ) : null}
            {b.cancelReason ? <Text className="mt-3 text-sm text-ink-2">Reason: {b.cancelReason}</Text> : null}
            <View className="mt-4 flex-row gap-3">
              <Button className="flex-1" small variant="secondary" icon="phone" title="Call" onPress={() => Linking.openURL(`tel:+${b.phone}`)} />
              <Button className="flex-1" small variant="secondary" icon="message-circle" title="WhatsApp" onPress={() => Linking.openURL(`https://wa.me/${b.phone}`)} />
            </View>
          </Card>

          <Section title="Money">
            <Card>
              <Line label="Total" value={rupees(b.total)} note={b.priceNote || undefined} />
              {b.discount > 0 ? <Line label="Discount" value={`− ${rupees(b.discount)}`} /> : null}
              <Line label="Advance asked" value={rupees(b.advance)} />
              <Line label="Paid" value={rupees(b.paid)} />
              <Line label={b.refundDue > 0 ? 'Refund due' : 'Balance at the turf'} value={rupees(b.refundDue > 0 ? b.refundDue : b.balance)} strong last />
            </Card>
          </Section>

          {data.payments.length ? (
            <Section title="Payments">
              <Card>
                {data.payments.map((p, i) => (
                  <PaymentLine
                    key={p.id}
                    p={p}
                    last={i === data.payments.length - 1}
                    busy={busy}
                    onVerify={() => run(`verify-${p.id}`, `/payments/${p.id}/verify`, {}, 'Payment verified. Booking confirmed.')}
                    onReject={() => run(`reject-${p.id}`, `/payments/${p.id}/reject`, { reason: 'Payment not received' }, 'Payment rejected')}
                  />
                ))}
              </Card>
            </Section>
          ) : null}

          <Section title="Details">
            <Card>
              {b.groundName && (b.ground !== b.groundName || b.sport) ? <Line label="Ground" value={[b.groundName, b.sport].filter(Boolean).join(' · ')} /> : null}
              <Line label="Booked via" value={b.source === 'whatsapp' ? 'WhatsApp' : b.source === 'owner' ? 'Owner app' : b.source} />
              <Line label="Created" value={`${dayLabel(todayIST(new Date(b.createdAt)))}, ${clockTime(b.createdAt)}`} />
              {b.rescheduleCount ? <Line label="Rescheduled" value={`${b.rescheduleCount} time${b.rescheduleCount > 1 ? 's' : ''}`} /> : null}
              <Line label="Notes" value={b.notes || '—'} last />
            </Card>
          </Section>

          {data.activity.length ? (
            <Section title="History">
              <Card className="px-4 py-2">
                {data.activity.map((a) => (
                  <View key={a.id} className="flex-row gap-3 py-2">
                    <View className="mt-1.5 h-2 w-2 rounded-full bg-line-strong" />
                    <View className="flex-1">
                      <Text className="text-sm text-ink">
                        {ACTION_TEXT[a.action] ?? a.action.replace(/_/g, ' ')}
                        <Text className="text-ink-3"> · {a.actor === 'owner' ? 'you' : a.actor}</Text>
                      </Text>
                      {a.details && !a.details.startsWith('ip=') ? <Text className="text-xs text-ink-3">{a.details}</Text> : null}
                    </View>
                    <Text className="text-xs text-ink-3">{ago(a.created_at)}</Text>
                  </View>
                ))}
              </Card>
            </Section>
          ) : null}

          <View className="mt-6 gap-3 px-4">
            {data.can.recordPayment ? <Button variant="confirm" icon="plus-circle" title={`Record payment · ${rupees(b.balance)} due`} onPress={() => setAction('pay')} /> : null}
            {data.can.complete ? <Button variant="secondary" icon="flag" title="Mark as played" loading={busy === 'complete'} onPress={() => run('complete', `/bookings/${b.id}/complete`, {}, 'Marked as played')} /> : null}
            {data.can.reschedule ? <Button variant="secondary" icon="repeat" title="Reschedule" onPress={() => setAction('reschedule')} /> : null}
            {data.can.refund ? <Button variant="secondary" icon="rotate-ccw" title="Record refund" onPress={() => setAction('refund')} /> : null}
            {data.can.cancel ? <Button variant="danger" icon="x-circle" title="Cancel booking" onPress={() => setAction('cancel')} /> : null}
          </View>

          {action === 'pay' ? (
            <PaySheet due={b.balance} busy={busy === 'pay'} onClose={() => setAction(null)} onSubmit={(v, key) => run('pay', `/bookings/${b.id}/payments`, v, 'Payment recorded', key)} />
          ) : null}
          {action === 'cancel' ? (
            <CancelSheet paid={b.paid} busy={busy === 'cancel'} onClose={() => setAction(null)} onSubmit={(v) => run('cancel', `/bookings/${b.id}/cancel`, v, 'Booking cancelled')} />
          ) : null}
          {action === 'refund' ? (
            <RefundSheet due={b.refundDue || b.paid} busy={busy === 'refund'} onClose={() => setAction(null)} onSubmit={(v) => run('refund', `/bookings/${b.id}/refund`, v, 'Refund recorded')} />
          ) : null}
          {action === 'reschedule' ? (
            <RescheduleSheet
              date={b.date}
              turfId={b.turfId}
              bookingMinutes={b.end - b.start}
              busy={busy === 'reschedule'}
              onClose={() => setAction(null)}
              onSubmit={(v) => run('reschedule', `/bookings/${b.id}/reschedule`, v, 'Booking moved. The customer has been told.')}
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function Line({ label, value, note, strong = false, last = false }: { label: string; value: string; note?: string; strong?: boolean; last?: boolean }) {
  return (
    <View className={`flex-row items-start justify-between gap-3 px-4 py-3 ${last ? '' : 'border-b border-line'}`}>
      <View className="flex-1">
        <Text className={`text-[15px] ${strong ? 'font-semibold text-ink' : 'text-ink-2'}`}>{label}</Text>
        {note ? <Text className="text-xs text-ink-3">{note}</Text> : null}
      </View>
      <Text className={`text-[15px] ${strong ? 'font-bold text-ink' : 'text-ink'}`} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
}

function PaymentLine({ p, last, busy, onVerify, onReject }: { p: Payment; last: boolean; busy: string | null; onVerify: () => void; onReject: () => void }) {
  const label = p.kind === 'refund' ? 'Refund' : p.kind === 'balance' ? 'Balance' : 'Advance';
  const tone = p.status === 'verified' ? 'green' : p.status === 'rejected' ? 'red' : 'amber';
  return (
    <View className={`px-4 py-3 ${last ? '' : 'border-b border-line'}`}>
      <View className="flex-row items-center justify-between">
        <Text className="text-[15px] font-semibold text-ink">
          {label} · {rupees(p.amount)}
        </Text>
        <Pill tone={tone} label={p.status === 'pending' ? 'To verify' : p.status === 'verified' ? 'Verified' : 'Rejected'} />
      </View>
      <Text className="mt-1 text-xs text-ink-3">
        {p.method.toUpperCase()}
        {p.reference ? ` · ref ${p.reference}` : ''} · {ago(p.created_at)}
        {p.reject_reason ? ` · ${p.reject_reason}` : ''}
      </Text>
      {p.simulated ? (
        <View className="mt-2">
          <DemoPill />
        </View>
      ) : null}
      {p.status === 'pending' ? (
        <View className="mt-3 flex-row gap-3">
          <Button className="flex-1" small variant="danger" title="Reject" loading={busy === `reject-${p.id}`} onPress={onReject} />
          <Button className="flex-[2]" small variant="confirm" icon="check" title="Verify" loading={busy === `verify-${p.id}`} onPress={onVerify} />
        </View>
      ) : null}
    </View>
  );
}

function PaySheet({ due, busy, onClose, onSubmit }: { due: number; busy: boolean; onClose: () => void; onSubmit: (v: Record<string, unknown>, key: string) => void }) {
  const [amount, setAmount] = useState(String(due));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const key = useRef(newIdempotencyKey());
  return (
    <Sheet visible title="Record payment" onClose={onClose}>
      <Field label="Amount received" prefix="₹" value={amount} onChangeText={setAmount} keyboardType="number-pad" maxLength={6} hint={`${rupees(due)} is still due.`} />
      <View className="-mx-4">
        <Chips
          options={[
            { value: 'cash', label: 'Cash' },
            { value: 'upi', label: 'UPI' },
            { value: 'card', label: 'Card' },
            { value: 'other', label: 'Other' },
          ]}
          value={method}
          onChange={setMethod}
        />
      </View>
      {method !== 'cash' ? <Field label="Reference (optional)" value={reference} onChangeText={setReference} maxLength={64} autoCapitalize="characters" /> : null}
      <Button variant="confirm" title="Save payment" loading={busy} onPress={() => onSubmit({ amount: Number(amount), method, reference }, key.current)} />
    </Sheet>
  );
}

function CancelSheet({ paid, busy, onClose, onSubmit }: { paid: number; busy: boolean; onClose: () => void; onSubmit: (v: Record<string, unknown>) => void }) {
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(true);
  return (
    <Sheet visible title="Cancel this booking?" onClose={onClose}>
      <Text className="text-[15px] leading-6 text-ink-2">The slot opens up for booking again.{paid > 0 ? ` ${rupees(paid)} was paid; it will be listed under refunds due.` : ''}</Text>
      <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={200} placeholder="Rain, maintenance, customer request…" />
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-3 text-[15px] text-ink">Tell the customer on WhatsApp</Text>
        <Switch value={notify} onValueChange={setNotify} accessibilityLabel="Tell the customer on WhatsApp" trackColor={{ true: colors.emeraldButton, false: colors.lineStrong }} thumbColor="#ffffff" />
      </View>
      <Button variant="danger" title="Cancel booking" loading={busy} onPress={() => onSubmit({ reason, notifyCustomer: notify })} />
    </Sheet>
  );
}

function RefundSheet({ due, busy, onClose, onSubmit }: { due: number; busy: boolean; onClose: () => void; onSubmit: (v: Record<string, unknown>) => void }) {
  const [amount, setAmount] = useState(String(due));
  const [reference, setReference] = useState('');
  return (
    <Sheet visible title="Record refund" onClose={onClose}>
      <Text className="text-[15px] leading-6 text-ink-2">Send the money from your UPI app first, then record it here.</Text>
      <Field label="Amount refunded" prefix="₹" value={amount} onChangeText={setAmount} keyboardType="number-pad" maxLength={6} />
      <Field label="UPI reference (optional)" value={reference} onChangeText={setReference} maxLength={64} />
      <Button title="Save refund" loading={busy} onPress={() => onSubmit({ amount: Number(amount), reference })} />
    </Sheet>
  );
}

function RescheduleSheet({
  date,
  turfId,
  bookingMinutes,
  busy,
  onClose,
  onSubmit,
}: {
  date: string;
  turfId?: number;
  bookingMinutes: number;
  busy: boolean;
  onClose: () => void;
  onSubmit: (v: Record<string, unknown>) => void;
}) {
  const [day, setDay] = useState(date);
  const [start, setStart] = useState<number | null>(null);
  const slots = useApi<SlotsResponse>(`/slots?date=${day}${turfId ? `&turf=${turfId}` : ''}`, ['slot:updated']);
  const step = slots.data?.slots[0] ? slots.data.slots[0].end - slots.data.slots[0].start : 60;
  const span = Math.max(1, Math.round(bookingMinutes / step));
  return (
    <Sheet visible title="Move booking" onClose={onClose}>
      <View className="-mx-4">
        <DateStrip
          value={day}
          onChange={(d) => {
            setDay(d);
            setStart(null);
          }}
        />
      </View>
      {slots.data ? <SlotPicker slots={slots.data.slots} value={start} span={span} onChange={setStart} /> : <Skeleton rows={2} height={44} />}
      <View className="flex-row items-center gap-2">
        <Feather name="info" size={15} color={colors.ink3} />
        <Text className="flex-1 text-xs text-ink-3">Same length and price rules apply. The customer gets a WhatsApp message with the new time.</Text>
      </View>
      <Button variant="confirm" title="Move booking" disabled={start === null} loading={busy} onPress={() => onSubmit({ date: day, start })} />
    </Sheet>
  );
}
