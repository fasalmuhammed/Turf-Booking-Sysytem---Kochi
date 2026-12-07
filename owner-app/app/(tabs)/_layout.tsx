import { Feather } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/components/theme';
import { useLive } from '@/context/LiveContext';

const icon = (name: keyof typeof Feather.glyphMap) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Feather name={name} size={22} color={color as string} />;
  };

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { pendingPayments } = useLive();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.navy,
        tabBarInactiveTintColor: colors.ink3,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarStyle: { backgroundColor: '#ffffff', borderTopColor: colors.line, minHeight: 58 + insets.bottom },
        tabBarItemStyle: { paddingVertical: 4 },
        tabBarBadgeStyle: { backgroundColor: colors.amber, color: colors.navy, fontSize: 11, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="bookings" options={{ title: 'Bookings', tabBarIcon: icon('list') }} />
      <Tabs.Screen name="slots" options={{ title: 'Slots', tabBarIcon: icon('grid') }} />
      <Tabs.Screen
        name="payments"
        options={{ title: 'Payments', tabBarIcon: icon('credit-card'), tabBarBadge: pendingPayments > 0 ? pendingPayments : undefined, tabBarAccessibilityLabel: pendingPayments ? `Payments, ${pendingPayments} to verify` : 'Payments' }}
      />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('settings') }} />
    </Tabs>
  );
}
