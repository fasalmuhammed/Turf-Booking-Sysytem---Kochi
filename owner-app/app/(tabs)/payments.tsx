import { Feather } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { BookingRow } from '@/components/BookingRow';
import { Button } from '@/components/Button';
import { useGrounds } from '@/components/GroundPicker';
import { Card, Screen, Section } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, Skeleton } from '@/components/States';
import { DemoPill, Pill } from '@/components/StatusPill';
import { colors } from '@/components/theme';
import { useToast } from '@/components/Toast';
import { useLive } from '@/context/LiveContext';
import { useApi } from '@/hooks/useApi';
import { getApiToken, post, proofUrl } from '@/services/api';
import type { PaymentsResponse, PendingPayment } from '@/types/api';
import { ago, dayLabel, rupees, timeRange } from '@/utils/format';

const REASONS = ['Payment not received', 'Amount does not match', 'Wrong UPI reference', 'Screenshot unclear'];

export default function Payments() {
  const toast = useToast();
  const { refreshBadges } = useLive();
  const grounds = useGrounds();
  const { data, error, refreshing, refresh, reload } = useApi<PaymentsResponse>('/payments', ['payment:submitted', 'payment:verified', 'booking:updated', 'dashboard:updated']);
  const [busy, setBusy] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<PendingPayment | null>(null);
  const [reason, setReason] = useState(REASONS[0]!);
  const [proof, setProof] = useState<PendingPayment | null>(null);

  const verify = async (p: PendingPayment) => {
    setBusy(p.id);
    try {
      const r = await post<{ duplicate: boolean; conflict?: boolean; booking: { code: string } }>(`/payments/${p.id}/verify`);
      toast(r.duplicate ? 'Already verified' : `${r.booking.code} confirmed. The customer has been told on WhatsApp.`);
      void reload();
      refreshBadges();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusy(rejecting.id);
    try {
      await post(`/payments/${rejecting.id}/reject`, { reason });
      toast('Payment rejected. The customer was asked to pay again.');
      setRejecting(null);
      void reload();
      refreshBadges();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const o = data?.overview;
  return (
    <Screen title="Payments" subtitle="UPI payments are checked by you before a booking is confirmed" refreshing={refreshing} onRefresh={refresh}>
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={4} height={96} /> : null}
      {data && o ? (
        <>
          <Card className="mx-4 mt-4">
            <View className="flex-row border-b border-line">
              <Money label="Collected today" value={o.todayCollections} />
              <View className="w-px bg-line" />
              <Money label={`Advances pending · ${o.pendingAdvances.count}`} value={o.pendingAdvances.amount} />
            </View>
            <View className="flex-row">
              <Money label={`Balances to collect · ${o.outstandingBalances.count}`} value={o.outstandingBalances.amount} />
              <View className="w-px bg-line" />
              <Money label={`Refunds due · ${o.refundsDue.count}`} value={o.refundsDue.amount} />
            </View>
          </Card>

          <Section title={data.pending.length ? `To verify · ${data.pending.length}` : 'To verify'}>
            {data.pending.length ? (
              <View className="gap-3">
                {data.pending.map((p) => (
                  <Card key={p.id}>
                    <View className="p-4">
                      <View className="flex-row items-start justify-between gap-3">
                        <View className="flex-1">
                          <Text className="text-2xl font-bold text-ink" style={{ fontVariant: ['tabular-nums'] }}>
                            {rupees(p.amount)}
                          </Text>
                          <Text className="mt-0.5 text-[15px] font-semibold text-ink">{p.contact_name}</Text>
                          <Text className="mt-0.5 text-sm text-ink-2">
                            {p.code} · {dayLabel(p.date)}, {timeRange(p.start_minute, p.end_minute)}
                            {p.ground && grounds.length > 1 ? ` · ${[p.ground, p.sport].filter(Boolean).join(' ')}` : ''}
                          </Text>
                        </View>
                        <Text className="text-xs text-ink-3">{ago(p.created_at)}</Text>
                      </View>
                      <View className="mt-3 flex-row flex-wrap items-center gap-2">
                        {p.simulated ? <DemoPill /> : <Pill tone="amber" label="Check your UPI app" />}
                        {p.reference ? (
                          <Text selectable className="text-sm text-ink-2" style={{ fontVariant: ['tabular-nums'] }}>
                            UPI ref {p.reference}
                          </Text>
                        ) : null}
                        {p.hasProof ? (
                          <Pressable onPress={() => setProof(p)} accessibilityRole="button" className="min-h-[36px] flex-row items-center gap-1 px-1">
                            <Feather name="image" size={15} color={colors.blueInk} />
                            <Text className="text-sm font-semibold text-blue-ink">View screenshot</Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <View className="mt-4 flex-row gap-3">
                        <Button className="flex-1" variant="danger" title="Reject" onPress={() => setRejecting(p)} disabled={busy === p.id} />
                        <Button className="flex-[2]" variant="confirm" icon="check" title="Verify & confirm" loading={busy === p.id} onPress={() => verify(p)} />
                      </View>
                    </View>
                  </Card>
                ))}
              </View>
            ) : (
              <Card>
                <EmptyState icon="check-circle" title="Nothing to verify" body="When a customer sends a UPI reference or screenshot on WhatsApp, it appears here." />
              </Card>
            )}
          </Section>

          {data.outstanding.length ? (
            <Section title="Balances to collect">
              <Card>
                {data.outstanding.map((b, i) => (
                  <BookingRow key={b.id} b={b} last={i === data.outstanding.length - 1} />
                ))}
              </Card>
            </Section>
          ) : null}

          {data.refunds.length ? (
            <Section title="Refunds due">
              <Card>
                {data.refunds.map((b, i) => (
                  <BookingRow key={b.id} b={b} last={i === data.refunds.length - 1} />
                ))}
              </Card>
            </Section>
          ) : null}

          <Section title="Recent payments">
            {data.history.length ? (
              <Card>
                {data.history.map((p, i) => (
                  <View key={p.id} className={`flex-row items-center gap-3 px-4 py-3 ${i < data.history.length - 1 ? 'border-b border-line' : ''}`}>
                    <View className={`h-8 w-8 items-center justify-center rounded-full ${p.status === 'rejected' ? 'bg-red-soft' : p.kind === 'refund' ? 'bg-grey-soft' : 'bg-emerald-soft'}`}>
                      <Feather
                        name={p.status === 'rejected' ? 'x' : p.kind === 'refund' ? 'rotate-ccw' : 'check'}
                        size={15}
                        color={p.status === 'rejected' ? colors.redInk : p.kind === 'refund' ? colors.ink2 : colors.emeraldInk}
                      />
                    </View>
                    <View className="flex-1">
                      <Text numberOfLines={1} className="text-[15px] font-semibold text-ink">
                        {p.contact_name} · {p.code}
                      </Text>
                      <Text className="text-xs text-ink-3">
                        {p.status === 'rejected' ? 'Rejected' : p.kind === 'refund' ? 'Refund' : p.method.toUpperCase()} · {ago(p.verified_at ?? p.created_at)}
                        {p.simulated ? ' · demo' : ''}
                      </Text>
                    </View>
                    <Text className={`text-[15px] font-semibold ${p.status === 'rejected' ? 'text-ink-3 line-through' : 'text-ink'}`} style={{ fontVariant: ['tabular-nums'] }}>
                      {p.kind === 'refund' ? '−' : ''}
                      {rupees(p.amount)}
                    </Text>
                  </View>
                ))}
              </Card>
            ) : (
              <Card>
                <EmptyState icon="credit-card" title="No payments yet" />
              </Card>
            )}
          </Section>
        </>
      ) : null}

      <Sheet visible={Boolean(rejecting)} title="Reject this payment?" onClose={() => setRejecting(null)}>
        <Text className="text-[15px] leading-6 text-ink-2">The customer gets a WhatsApp message with the reason and can pay again. The slot stays held for them.</Text>
        <View className="gap-2">
          {REASONS.map((r) => (
            <Pressable
              key={r}
              onPress={() => setReason(r)}
              accessibilityRole="radio"
              accessibilityState={{ checked: reason === r }}
              className={`min-h-[48px] flex-row items-center gap-3 rounded-control border px-3 ${reason === r ? 'border-blue bg-blue-soft' : 'border-line-strong'}`}
            >
              <View className={`h-5 w-5 items-center justify-center rounded-full border-2 ${reason === r ? 'border-blue' : 'border-line-strong'}`}>
                {reason === r ? <View className="h-2.5 w-2.5 rounded-full bg-blue" /> : null}
              </View>
              <Text className="text-[15px] text-ink">{r}</Text>
            </Pressable>
          ))}
        </View>
        <Button variant="danger" title="Reject payment" loading={busy === rejecting?.id} onPress={reject} />
      </Sheet>

      <Sheet visible={Boolean(proof)} title="Payment screenshot" onClose={() => setProof(null)}>
        {proof ? (
          Platform.OS === 'web' ? (
            <Text className="text-sm text-ink-2">Open the app on your phone to view screenshots.</Text>
          ) : (
            <Image
              source={{ uri: proofUrl(proof.id), headers: { Authorization: `Bearer ${getApiToken() ?? ''}` } }}
              accessibilityLabel={`Payment screenshot from ${proof.contact_name}`}
              resizeMode="contain"
              className="h-[460px] w-full rounded-control bg-grey-soft"
            />
          )
        ) : null}
      </Sheet>
    </Screen>
  );
}

function Money({ label, value }: { label: string; value: number }) {
  return (
    <View className="flex-1 px-4 py-3.5">
      <Text className="text-lg font-bold text-ink" style={{ fontVariant: ['tabular-nums'] }}>
        {rupees(value)}
      </Text>
      <Text className="mt-0.5 text-xs text-ink-3">{label}</Text>
    </View>
  );
}
