import { Feather } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { Field } from '@/components/Field';
import { Card, LiveDot, Screen, Section } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { ErrorState, Skeleton } from '@/components/States';
import { colors } from '@/components/theme';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/context/AuthContext';
import { useApi } from '@/hooks/useApi';
import { checkHealth, post, put } from '@/services/api';
import { getApiUrl } from '@/services/config';
import { registerForPush, unregisterPush, type PushStatus } from '@/services/notifications';
import type { Settings, SettingsResponse } from '@/types/api';
import { formatMinute, phoneDisplay, rupees } from '@/utils/format';

type Editing = 'business' | 'payment' | 'hours' | 'password' | null;

export default function SettingsScreen() {
  const toast = useToast();
  const { profile, signOut, refreshProfile } = useAuth();
  const { data, error, refreshing, refresh, setData } = useApi<SettingsResponse>('/settings', ['settings:updated']);
  const [editing, setEditing] = useState<Editing>(null);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [health, setHealth] = useState<string | null>(null);
  const s = data?.settings;

  useEffect(() => {
    void registerForPush().then(setPush);
  }, []);

  const save = async (values: Record<string, unknown>, message = 'Saved') => {
    const r = await put<{ settings: Settings }>('/settings', values);
    setData((d) => (d ? { ...d, settings: r.settings } : d));
    toast(message);
    void refreshProfile();
  };

  const toggle = (key: string) => async (on: boolean) => {
    try {
      await save({ [key]: on }, on ? 'Alerts on' : 'Alerts off');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return (
    <Screen title="Settings" subtitle={profile?.tenant.name} refreshing={refreshing} onRefresh={refresh}>
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {!data && !error ? <Skeleton rows={5} height={88} /> : null}
      {s && data ? (
        <>
          <Section title="Business" action={<EditLink onPress={() => setEditing('business')} />}>
            <Card>
              <Row label="Turf name" value={s.turf_name} />
              <Row label="Owner" value={s.owner_name || 'Not set'} />
              <Row label="WhatsApp contact for customers" value={s.business_phone ? phoneDisplay(s.business_phone) : 'Not set'} />
              <Row label="Location" value={s.turf_location || 'Not set'} last />
            </Card>
          </Section>

          <Section title="Payments" action={<EditLink onPress={() => setEditing('payment')} />}>
            <Card>
              <Row label="UPI ID" value={s.upi_id || 'Not set. Customers cannot pay online until you add it.'} warn={!s.upi_id} />
              <Row label="Advance to confirm a booking" value={rupees(Number(s.advance_amount))} />
              <Row label="Slot held while customer pays" value={`${s.hold_minutes} minutes`} last />
            </Card>
          </Section>

          <Section title="Hours and price" action={<EditLink onPress={() => setEditing('hours')} />}>
            <Card>
              <Row label="Open" value={`${formatMinute(Number(s.open_time))} – ${formatMinute(Number(s.close_time))}`} />
              <Row label="Slot length" value={`${s.slot_minutes} minutes`} />
              <Row label="Price per hour" value={rupees(Number(s.base_price))} last />
            </Card>
          </Section>

          <Section title="Alerts">
            <Card>
              <SwitchRow label="New bookings" value={s.notify_new_booking === 'true'} onChange={toggle('notify_new_booking')} />
              <SwitchRow label="Payments to verify" value={s.notify_payment === 'true'} onChange={toggle('notify_payment')} />
              <SwitchRow label="Cancellations and reschedules" value={s.notify_cancellation === 'true'} onChange={toggle('notify_cancellation')} />
              <View className="flex-row items-start gap-3 px-4 py-3.5">
                <Feather name={push?.enabled ? 'bell' : 'bell-off'} size={18} color={push?.enabled ? colors.emeraldInk : colors.ink3} />
                <Text className="flex-1 text-sm leading-5 text-ink-2">{push ? push.reason : 'Checking push notifications…'}</Text>
              </View>
            </Card>
          </Section>

          <Section title="WhatsApp">
            <Card>
              <Row label="Mode" value={data.whatsapp.mode === 'simulator' ? 'Simulator (test mode, no real messages)' : 'WhatsApp Cloud API'} />
              <Row
                label="Business number"
                value={data.whatsapp.mode === 'simulator' ? 'Open the simulator at /simulator on the server' : data.whatsapp.connected ? `Connected · ${data.whatsapp.phoneNumberId || 'number from server settings'}` : 'Not connected'}
                warn={data.whatsapp.mode === 'cloud' && !data.whatsapp.connected}
                last
              />
            </Card>
          </Section>

          <Section title="Server">
            <Card>
              <View className="flex-row items-center justify-between border-b border-line px-4 py-3.5">
                <View className="flex-1">
                  <Text className="text-xs text-ink-3">Address</Text>
                  <Text selectable className="mt-0.5 text-[15px] text-ink">
                    {getApiUrl()}
                  </Text>
                  <Text className="mt-1 text-xs text-ink-3">To change it, sign out and tap Change on the sign-in screen.</Text>
                </View>
                <View className="rounded-full bg-navy px-2.5 py-1">
                  <LiveDot />
                </View>
              </View>
              <View className="px-4 py-3">
                <Button
                  small
                  variant="secondary"
                  icon="activity"
                  title="Test connection"
                  onPress={async () => {
                    setHealth('Checking…');
                    const h = await checkHealth();
                    setHealth(h.ok ? `Server is healthy · WhatsApp ${h.whatsappMode}` : (h.error ?? 'Server not reachable'));
                  }}
                />
                {health ? <Text className="mt-2 text-sm text-ink-2">{health}</Text> : null}
              </View>
            </Card>
          </Section>

          <Section title="Account">
            <Card>
              <Row label="Signed in as" value={profile?.owner.username ?? ''} />
              <Pressable onPress={() => setEditing('password')} accessibilityRole="button" className="min-h-[52px] flex-row items-center justify-between border-b border-line px-4 active:bg-grey-soft">
                <Text className="text-[15px] font-semibold text-ink">Change password</Text>
                <Feather name="chevron-right" size={18} color={colors.ink3} />
              </Pressable>
              <Pressable
                onPress={async () => {
                  await unregisterPush();
                  await signOut();
                }}
                accessibilityRole="button"
                className="min-h-[52px] flex-row items-center gap-2 px-4 active:bg-grey-soft"
              >
                <Feather name="log-out" size={18} color={colors.redInk} />
                <Text className="text-[15px] font-semibold text-red-ink">Sign out</Text>
              </Pressable>
            </Card>
            <Text className="mt-4 text-center text-xs text-ink-3">ClaudeX Owner · v1.0.0</Text>
          </Section>

          {editing === 'business' ? <BusinessSheet s={s} onClose={() => setEditing(null)} save={save} /> : null}
          {editing === 'payment' ? <PaymentSheet s={s} onClose={() => setEditing(null)} save={save} /> : null}
          {editing === 'hours' ? <HoursSheet s={s} onClose={() => setEditing(null)} save={save} /> : null}
          {editing === 'password' ? <PasswordSheet onClose={() => setEditing(null)} /> : null}
        </>
      ) : null}
    </Screen>
  );
}

const EditLink = ({ onPress }: { onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" className="min-h-[40px] justify-center px-1">
    <Text className="text-sm font-semibold text-blue-ink">Edit</Text>
  </Pressable>
);

function Row({ label, value, last = false, warn = false }: { label: string; value: string; last?: boolean; warn?: boolean }) {
  return (
    <View className={`px-4 py-3 ${last ? '' : 'border-b border-line'}`}>
      <Text className="text-xs text-ink-3">{label}</Text>
      <Text className={`mt-0.5 text-[15px] ${warn ? 'text-amber-ink' : 'text-ink'}`}>{value}</Text>
    </View>
  );
}

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View className="min-h-[52px] flex-row items-center justify-between border-b border-line px-4">
      <Text className="flex-1 text-[15px] text-ink">{label}</Text>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.emeraldButton, false: colors.lineStrong }} thumbColor="#ffffff" />
    </View>
  );
}

/** Shared sheet wrapper: holds the error and saving state of a settings form. */
function EditSheet({ title, onClose, onSave, children }: { title: string; onClose: () => void; onSave: () => Promise<void>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet visible title={title} onClose={onClose}>
      {children}
      {error ? <Text className="text-sm text-red-ink">{error}</Text> : null}
      <Button
        title="Save"
        variant="confirm"
        loading={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            await onSave();
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      />
    </Sheet>
  );
}

type SaveFn = (v: Record<string, unknown>, message?: string) => Promise<void>;

function BusinessSheet({ s, onClose, save }: { s: Settings; onClose: () => void; save: SaveFn }) {
  const [v, setV] = useState({ turf_name: s.turf_name, owner_name: s.owner_name, business_phone: s.business_phone, turf_location: s.turf_location, maps_link: s.maps_link });
  const set = (k: keyof typeof v) => (t: string) => setV((x) => ({ ...x, [k]: t }));
  return (
    <EditSheet title="Business details" onClose={onClose} onSave={() => save(v, 'Business details saved')}>
      <Field label="Turf name" value={v.turf_name} onChangeText={set('turf_name')} maxLength={60} hint="Shown to customers on WhatsApp." />
      <Field label="Owner name" value={v.owner_name} onChangeText={set('owner_name')} maxLength={60} />
      <Field label="Contact number for customers" value={v.business_phone} onChangeText={set('business_phone')} keyboardType="phone-pad" maxLength={16} />
      <Field label="Location" value={v.turf_location} onChangeText={set('turf_location')} maxLength={200} />
      <Field label="Google Maps link" value={v.maps_link} onChangeText={set('maps_link')} autoCapitalize="none" keyboardType="url" placeholder="https://maps.google.com/…" />
    </EditSheet>
  );
}

function PaymentSheet({ s, onClose, save }: { s: Settings; onClose: () => void; save: SaveFn }) {
  const [v, setV] = useState({ upi_id: s.upi_id, upi_name: s.upi_name, advance_amount: s.advance_amount, hold_minutes: s.hold_minutes });
  const set = (k: keyof typeof v) => (t: string) => setV((x) => ({ ...x, [k]: t }));
  return (
    <EditSheet
      title="Payment settings"
      onClose={onClose}
      onSave={() => save({ ...v, advance_amount: Number(v.advance_amount), hold_minutes: Number(v.hold_minutes) }, 'Payment settings saved')}
    >
      <Field label="UPI ID" value={v.upi_id} onChangeText={set('upi_id')} autoCapitalize="none" autoCorrect={false} placeholder="yourname@okaxis" hint="Customers pay this UPI ID. You confirm each payment in the app." />
      <Field label="Account holder name" value={v.upi_name} onChangeText={set('upi_name')} maxLength={60} />
      <Field label="Advance amount" prefix="₹" value={v.advance_amount} onChangeText={set('advance_amount')} keyboardType="number-pad" maxLength={6} hint="Paid on WhatsApp to confirm. The rest is collected at the turf." />
      <Field label="Hold time (minutes)" value={v.hold_minutes} onChangeText={set('hold_minutes')} keyboardType="number-pad" maxLength={2} hint="How long a slot is kept for a customer who is paying (2–60)." />
    </EditSheet>
  );
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const step = (d: number) => onChange((((value + d) % 1440) + 1440) % 1440);
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <View className="min-h-[48px] flex-row items-center justify-between rounded-control border border-line-strong">
        <Pressable onPress={() => step(-30)} accessibilityRole="button" accessibilityLabel={`${label} 30 minutes earlier`} className="h-12 w-12 items-center justify-center">
          <Feather name="minus" size={18} color={colors.ink} />
        </Pressable>
        <Text className="text-base font-semibold text-ink" accessibilityLiveRegion="polite">
          {formatMinute(value)}
        </Text>
        <Pressable onPress={() => step(30)} accessibilityRole="button" accessibilityLabel={`${label} 30 minutes later`} className="h-12 w-12 items-center justify-center">
          <Feather name="plus" size={18} color={colors.ink} />
        </Pressable>
      </View>
    </View>
  );
}

function HoursSheet({ s, onClose, save }: { s: Settings; onClose: () => void; save: SaveFn }) {
  const [open, setOpen] = useState(Number(s.open_time) % 1440);
  const [close, setClose] = useState(Number(s.close_time) % 1440);
  const [slot, setSlot] = useState(s.slot_minutes);
  const [price, setPrice] = useState(s.base_price);
  return (
    <EditSheet title="Hours and price" onClose={onClose} onSave={() => save({ open_time: open, close_time: close, slot_minutes: Number(slot), base_price: Number(price) }, 'Hours and price saved')}>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Stepper label="Opens" value={open} onChange={setOpen} />
        </View>
        <View className="flex-1">
          <Stepper label="Closes" value={close} onChange={setClose} />
        </View>
      </View>
      {close <= open ? <Text className="-mt-2 text-xs text-ink-3">Closes after midnight.</Text> : null}
      <View className="gap-1.5">
        <Text className="text-sm font-semibold text-ink">Slot length</Text>
        <View className="-mx-4">
          <Chips
            options={['30', '60', '90', '120'].map((m) => ({ value: m, label: `${m} min` }))}
            value={slot}
            onChange={setSlot}
          />
        </View>
      </View>
      <Field label="Price per hour" prefix="₹" value={price} onChangeText={setPrice} keyboardType="number-pad" maxLength={6} />
    </EditSheet>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet visible title="Change password" onClose={onClose}>
      <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" />
      <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" hint="At least 8 characters, with letters and numbers. Other phones will be signed out." />
      {error ? <Text className="text-sm text-red-ink">{error}</Text> : null}
      <Button
        title="Change password"
        loading={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          try {
            await post('/auth/password', { current, next });
            toast('Password changed');
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      />
    </Sheet>
  );
}
