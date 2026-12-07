import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLive } from '@/context/LiveContext';
import { colors } from './theme';

type Kind = 'ok' | 'error';
const Ctx = createContext<(message: string, kind?: Kind) => void>(() => undefined);
export const useToast = () => useContext(Ctx);

/**
 * Short confirmations at the bottom ("Payment verified"), and the in-app
 * banner at the top when a new booking or payment arrives over the live
 * connection while the app is open.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ message: string; kind: Kind; id: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((message: string, kind: Kind = 'ok') => {
    clearTimeout(timer.current);
    setToast({ message, kind, id: Date.now() });
    timer.current = setTimeout(() => setToast(null), 3200);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      <LiveBanner top={insets.top} />
      {toast ? (
        <View pointerEvents="none" className="absolute left-4 right-4 items-center" style={{ bottom: insets.bottom + 84 }}>
          <View accessibilityLiveRegion="polite" className={`flex-row items-center gap-2 rounded-control px-4 py-3 shadow-lg ${toast.kind === 'error' ? 'bg-red-ink' : 'bg-navy'}`}>
            <Feather name={toast.kind === 'error' ? 'alert-circle' : 'check-circle'} size={18} color="#ffffff" />
            <Text className="shrink text-sm font-medium text-white">{toast.message}</Text>
          </View>
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

const ICON: Record<string, keyof typeof Feather.glyphMap> = {
  new_booking: 'calendar',
  payment_submitted: 'credit-card',
  confirmed: 'check-circle',
  cancelled: 'x-circle',
  rescheduled: 'repeat',
  contact_request: 'phone',
  refund_due: 'rotate-ccw',
};

function LiveBanner({ top }: { top: number }) {
  const { banner, dismissBanner } = useLive();
  const y = useRef(new Animated.Value(-160)).current;
  useEffect(() => {
    if (!banner) return;
    Animated.spring(y, { toValue: 0, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
    const t = setTimeout(() => Animated.timing(y, { toValue: -160, duration: 220, useNativeDriver: true }).start(() => dismissBanner()), 5000);
    return () => clearTimeout(t);
  }, [banner, y, dismissBanner]);
  if (!banner) return null;
  const amber = banner.type === 'payment_submitted' || banner.type === 'contact_request' || banner.type === 'refund_due';
  return (
    <Animated.View style={{ transform: [{ translateY: y }], top: top + 8 }} className="absolute left-3 right-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${banner.title}. ${banner.body}. Open`}
        onPress={() => {
          dismissBanner();
          if (banner.booking_id) router.push(`/booking/${banner.booking_id}`);
          else router.push('/notifications');
        }}
        className="flex-row items-start gap-3 rounded-card border border-line bg-white p-3 shadow-lg"
      >
        <View className={`h-9 w-9 items-center justify-center rounded-full ${amber ? 'bg-amber-soft' : 'bg-emerald-soft'}`}>
          <Feather name={ICON[banner.type] ?? 'bell'} size={18} color={amber ? colors.amberInk : colors.emeraldInk} />
        </View>
        <View className="flex-1">
          <Text className="font-semibold text-ink">{banner.title}</Text>
          {banner.body ? (
            <Text numberOfLines={2} className="mt-0.5 text-sm leading-5 text-ink-2">
              {banner.body}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}
