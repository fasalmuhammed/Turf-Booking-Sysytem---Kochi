import { Feather } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { DateStrip } from '@/components/DateStrip';
import { Field } from '@/components/Field';
import { GroundPicker, useGrounds } from '@/components/GroundPicker';
import { Card, Screen, Section } from '@/components/Screen';
import { SlotPicker } from '@/components/SlotPicker';
import { ErrorState, Skeleton } from '@/components/States';
import { colors } from '@/components/theme';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/context/AuthContext';
import { useApi } from '@/hooks/useApi';
import { get, newIdempotencyKey, post } from '@/services/api';
import type { Booking, Quote, SlotsResponse } from '@/types/api';
import { formatMinute, rupees, todayIST } from '@/utils/format';

type Method = 'cash' | 'upi' | 'card' | 'other';

/** Manual booking for walk-ins and phone calls. Uses the same slot locks as WhatsApp, so double booking is impossible. */
export default function NewBooking() {
  const params = useLocalSearchParams<{ date?: string; start?: string; slots?: string; turf?: string }>();
  const { profile } = useAuth();
  const toast = useToast();
  const maxSlots = profile?.ops.maxSlots ?? 3;
  const grounds = useGrounds();
  const [turf, setTurf] = useState<number | null>(params.turf ? Number(params.turf) : (grounds[0]?.id ?? null));
  const ground = grounds.find((g) => g.id === turf);
  const [sport, setSport] = useState(ground && ground.sports.length > 1 ? ground.sports[0]! : '');
  const [date, setDate] = useState(params.date ?? todayIST());
  const [start, setStart] = useState<number | null>(params.start ? Number(params.start) : null);
  const [span, setSpan] = useState(params.slots ? Math.min(Number(params.slots), 6) : 1);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [notes, setNotes] = useState('');
  const [notify, setNotify] = useState(true);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());
  const slots = useApi<SlotsResponse>(`/slots?date=${date}${turf ? `&turf=${turf}` : ''}`, ['slot:updated']);

  useEffect(() => {
    if (start === null) return setQuote(null);
    let live = true;
    get<Quote>(`/quote?start=${start}&slots=${span}&date=${date}${turf ? `&turf=${turf}` : ''}`)
      .then((q) => live && setQuote(q))
      .catch(() => live && setQuote(null));
    return () => {
      live = false;
    };
  }, [start, span, date, turf]);

  // returning customers: fill in the name from their phone number
  useEffect(() => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || name) return;
    let live = true;
    get<{ name: string }>(`/customers/lookup?phone=${digits}`)
      .then((r) => live && r.name && setName(r.name))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [phone, name]);

  const submit = async () => {
    setError(null);
    if (start === null) return setError('Choose a start time.');
    if (!name.trim()) return setError('Enter the customer’s name.');
    if (phone.replace(/\D/g, '').length < 10) return setError('Enter a 10-digit mobile number.');
    setBusy(true);
    try {
      const r = await post<{ booking: Booking }>(
        '/bookings',
        { date, start, slots: span, turfId: turf ?? undefined, sport, name: name.trim(), phone, paid: Number(paid) || 0, method, notes: notes.trim(), sendWhatsApp: notify },
        { idempotencyKey: key.current },
      );
      toast(`${r.booking.code} booked for ${r.booking.name}`);
      router.replace(`/booking/${r.booking.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      if ((err as { status?: number }).status === 409) void slots.reload();
    }
  };

  return (
    <Screen
      back
      title="New booking"
      subtitle="Walk-in or phone booking"
      footer={
        <View className="gap-2">
          {error ? (
            <View className="flex-row items-start gap-2">
              <Feather name="alert-circle" size={16} color={colors.redInk} />
              <Text className="flex-1 text-sm text-red-ink">{error}</Text>
            </View>
          ) : null}
          <Button
            variant="confirm"
            icon="check"
            title={quote && start !== null ? `Book ${formatMinute(start)} · ${rupees(quote.total)}` : 'Book'}
            loading={busy}
            onPress={submit}
          />
        </View>
      }
    >
      {grounds.length > 1 ? (
        <View className="pt-3">
          <GroundPicker
            label="Ground"
            value={turf}
            onChange={(id) => {
              setTurf(id);
              setStart(null);
              const g = grounds.find((x) => x.id === id);
              setSport(g && g.sports.length > 1 ? g.sports[0]! : '');
            }}
          />
        </View>
      ) : null}
      {ground && ground.sports.length > 1 ? (
        <View className="gap-1.5 pt-3">
          <Text className="px-4 text-sm font-semibold text-ink">Sport</Text>
          <Chips options={ground.sports.map((s) => ({ value: s, label: s }))} value={sport} onChange={setSport} />
        </View>
      ) : null}
      <DateStrip
        value={date}
        onChange={(d) => {
          setDate(d);
          setStart(null);
        }}
      />
      <Section title="Duration" first>
        <View className="-mx-4">
          <Chips
            options={Array.from({ length: Math.max(1, maxSlots) }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '1 slot' : `${i + 1} slots` }))}
            value={String(span)}
            onChange={(v) => {
              setSpan(Number(v));
              setStart(null);
            }}
          />
        </View>
      </Section>
      <Section title="Start time">
        {slots.error && !slots.data ? <ErrorState error={slots.error} onRetry={slots.refresh} /> : null}
        {!slots.data && !slots.error ? <Skeleton rows={2} height={44} /> : null}
        {slots.data ? <SlotPicker slots={slots.data.slots} value={start} span={span} onChange={setStart} /> : null}
        {quote ? (
          <Text className="mt-3 text-sm text-ink-2">
            {rupees(quote.total)} total{quote.note ? ` · ${quote.note}` : ''}
          </Text>
        ) : null}
      </Section>
      <Section title="Customer">
        <Card className="gap-4 p-4">
          <Field label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={16} placeholder="98765 43210" autoComplete="tel" />
          <Field label="Name" value={name} onChangeText={setName} maxLength={60} autoCapitalize="words" />
          <Field label="Notes (optional)" value={notes} onChangeText={setNotes} maxLength={500} placeholder="Team name, sport, special request" />
        </Card>
      </Section>
      <Section title="Payment received now">
        <Card className="gap-4 p-4">
          <Field label="Amount" prefix="₹" value={paid} onChangeText={setPaid} keyboardType="number-pad" maxLength={6} placeholder="0" hint={quote ? `Leave empty if nothing was paid yet. Total ${rupees(quote.total)}.` : undefined} />
          <View className="-mx-4">
            <Chips
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'upi', label: 'UPI' },
                { value: 'card', label: 'Card' },
                { value: 'other', label: 'Other' },
              ]}
              value={method}
              onChange={(m) => setMethod(m as Method)}
            />
          </View>
          <View className="flex-row items-center justify-between">
            <Text className="flex-1 pr-3 text-[15px] text-ink">Send confirmation on WhatsApp</Text>
            <Switch value={notify} onValueChange={setNotify} accessibilityLabel="Send confirmation on WhatsApp" trackColor={{ true: colors.emeraldButton, false: colors.lineStrong }} thumbColor="#ffffff" />
          </View>
        </Card>
      </Section>
    </Screen>
  );
}
