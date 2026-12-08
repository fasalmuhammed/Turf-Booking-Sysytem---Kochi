import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { DateStrip } from '@/components/DateStrip';
import { DayStrip } from '@/components/DayStrip';
import { Field } from '@/components/Field';
import { GroundPicker, useGrounds } from '@/components/GroundPicker';
import { Card, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { ErrorState, Skeleton } from '@/components/States';
import { SlotPill } from '@/components/StatusPill';
import { colors } from '@/components/theme';
import { useToast } from '@/components/Toast';
import { useApi } from '@/hooks/useApi';
import { del, post } from '@/services/api';
import type { Slot, SlotsResponse } from '@/types/api';
import { formatMinute, rupees, todayIST } from '@/utils/format';

export default function Slots() {
  const toast = useToast();
  const [date, setDate] = useState(todayIST());
  const [selected, setSelected] = useState<number[]>([]);
  const [blockOpen, setBlockOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [unblock, setUnblock] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const grounds = useGrounds();
  const [turf, setTurf] = useState<number | null>(grounds[0]?.id ?? null);
  const { data, error, refreshing, refresh, reload } = useApi<SlotsResponse>(`/slots?date=${date}${turf ? `&turf=${turf}` : ''}`, ['slot:updated', 'settings:updated']);

  const pick = (d: string) => {
    setDate(d);
    setSelected([]);
    setShowPast(false);
  };
  const pastCount = data?.slots.filter((s) => s.state === 'past').length ?? 0;
  const visible = (data?.slots ?? []).filter((s) => showPast || s.state !== 'past');
  const toggle = (s: Slot) => setSelected((cur) => (cur.includes(s.start) ? cur.filter((x) => x !== s.start) : [...cur, s.start].sort((a, b) => a - b)));

  const onSlot = (s: Slot) => {
    if (s.state === 'available') return toggle(s);
    if (s.state === 'blocked') return setUnblock(s);
    if (s.bookingId) router.push(`/booking/${s.bookingId}`);
  };

  const doBlock = async () => {
    setBusy(true);
    try {
      await post('/slots/block', { date, starts: selected, reason: reason.trim(), turfId: data?.turfId });
      toast(selected.length === 1 ? 'Slot blocked' : `${selected.length} slots blocked`);
      setSelected([]);
      setReason('');
      setBlockOpen(false);
      void reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const doUnblock = async () => {
    if (!unblock?.blockId) return;
    setBusy(true);
    try {
      await del(`/slots/block/${unblock.blockId}`);
      toast('Slot is open for booking again');
      setUnblock(null);
      void reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  // consecutive selection can be booked directly
  const consecutive = selected.length > 0 && data ? selected.every((s, i) => i === 0 || s - selected[i - 1]! === data.slots[0]!.end - data.slots[0]!.start) : false;

  return (
    <Screen
      title="Slots"
      subtitle="Tap free slots to block them or book them"
      refreshing={refreshing}
      onRefresh={refresh}
      footer={
        selected.length ? (
          <View className="gap-2">
            <Text className="text-sm text-ink-2">
              {selected.length} selected · {formatMinute(selected[0]!)} onwards
            </Text>
            <View className="flex-row gap-3">
              <Button className="flex-1" variant="secondary" title="Clear" onPress={() => setSelected([])} />
              {consecutive ? (
                <Button
                  className="flex-1"
                  variant="secondary"
                  icon="plus"
                  title="Book"
                  onPress={() =>
                    router.push({ pathname: '/booking/new', params: { date, start: String(selected[0]), slots: String(selected.length), ...(data?.turfId ? { turf: String(data.turfId) } : {}) } })
                  }
                />
              ) : null}
              <Button className="flex-1" icon="slash" title="Block" onPress={() => setBlockOpen(true)} />
            </View>
          </View>
        ) : undefined
      }
    >
      {grounds.length > 1 ? (
        <View className="pt-3">
          <GroundPicker
            value={turf}
            onChange={(id) => {
              setTurf(id);
              setSelected([]);
            }}
          />
        </View>
      ) : null}
      <DateStrip value={date} onChange={pick} />
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={8} height={56} /> : null}
      {data ? (
        <>
          <View className="mx-4 rounded-card border border-line bg-white p-4">
            <DayStrip slots={data.slots} isToday={date === todayIST()} />
            <View className="mt-3 flex-row gap-4">
              <Count n={data.counts.available} label="free" />
              <Count n={data.counts.booked} label="booked" />
              <Count n={data.counts.blocked} label="blocked" />
            </View>
          </View>
          {pastCount ? (
            <Pressable onPress={() => setShowPast((v) => !v)} accessibilityRole="button" className="mx-4 mt-3 min-h-[44px] flex-row items-center justify-center gap-1.5">
              <Feather name={showPast ? 'chevron-up' : 'chevron-down'} size={16} color={colors.ink2} />
              <Text className="text-sm font-semibold text-ink-2">{showPast ? 'Hide earlier slots' : `Show ${pastCount} earlier ${pastCount === 1 ? 'slot' : 'slots'}`}</Text>
            </Pressable>
          ) : null}
          <Card className={`mx-4 ${pastCount ? 'mt-1' : 'mt-4'}`}>
            {visible.map((s, i) => {
              const on = selected.includes(s.start);
              const label = `${formatMinute(s.start)} to ${formatMinute(s.end)}, ${s.state}${s.customerName ? `, ${s.customerName}` : ''}`;
              return (
                <Pressable
                  key={s.start}
                  onPress={() => onSlot(s)}
                  disabled={s.state === 'past'}
                  accessibilityRole={s.state === 'available' ? 'checkbox' : 'button'}
                  accessibilityState={s.state === 'available' ? { checked: on } : { disabled: s.state === 'past' }}
                  accessibilityLabel={label}
                  className={`min-h-[60px] flex-row items-center gap-3 px-4 py-2.5 ${i < visible.length - 1 ? 'border-b border-line' : ''} ${on ? 'bg-blue-soft' : 'active:bg-grey-soft'}`}
                >
                  <View className="w-[82px]">
                    <Text className={`text-[15px] font-semibold ${s.state === 'past' ? 'text-ink-3' : 'text-ink'}`} style={{ fontVariant: ['tabular-nums'] }}>
                      {formatMinute(s.start)}
                    </Text>
                    <Text className="text-xs text-ink-3">{rupees(s.price)}</Text>
                  </View>
                  <View className="flex-1 gap-1">
                    <SlotPill state={s.state} />
                    {s.customerName || s.blockReason ? (
                      <Text numberOfLines={1} className="text-sm text-ink-2">
                        {s.customerName ? `${s.customerName} · ${s.bookingCode}` : s.blockReason}
                      </Text>
                    ) : null}
                  </View>
                  {s.state === 'available' ? (
                    <View className={`h-6 w-6 items-center justify-center rounded-md border-2 ${on ? 'border-blue bg-blue' : 'border-line-strong bg-white'}`}>
                      {on ? <Feather name="check" size={15} color="#ffffff" /> : null}
                    </View>
                  ) : s.state !== 'past' ? (
                    <Feather name="chevron-right" size={18} color={colors.ink3} />
                  ) : null}
                </Pressable>
              );
            })}
          </Card>
        </>
      ) : null}

      <Sheet visible={blockOpen} title={selected.length === 1 ? 'Block this slot?' : `Block ${selected.length} slots?`} onClose={() => setBlockOpen(false)}>
        <Text className="text-[15px] leading-6 text-ink-2">Blocked slots are not offered on WhatsApp. Existing bookings are not affected.</Text>
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="Maintenance, tournament, private event…" maxLength={100} />
        <Button title={selected.length === 1 ? 'Block slot' : `Block ${selected.length} slots`} icon="slash" loading={busy} onPress={doBlock} />
      </Sheet>

      <Sheet visible={Boolean(unblock)} title="Open this slot again?" onClose={() => setUnblock(null)}>
        {unblock ? (
          <Text className="text-[15px] leading-6 text-ink-2">
            {formatMinute(unblock.start)} – {formatMinute(unblock.end)} is blocked{unblock.blockReason ? ` (${unblock.blockReason})` : ''}. Unblocking makes it bookable on WhatsApp right away.
          </Text>
        ) : null}
        <Button title="Unblock slot" variant="confirm" icon="unlock" loading={busy} onPress={doUnblock} />
      </Sheet>
    </Screen>
  );
}

const Count = ({ n, label }: { n: number; label: string }) => (
  <Text className="text-sm text-ink-2">
    <Text className="font-bold text-ink">{n}</Text> {label}
  </Text>
);
