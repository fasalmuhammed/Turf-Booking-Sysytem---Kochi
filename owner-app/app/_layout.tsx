import '../global.css';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '@/components/theme';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LiveProvider } from '@/context/LiveContext';
import { configureNotificationHandler } from '@/services/notifications';

configureNotificationHandler();

function RootNavigator() {
  const { booting, token } = useAuth();

  // tapping a push notification opens the booking it is about
  useEffect(() => {
    if (Platform.OS === 'web' || !token) return;
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const id = (r.notification.request.content.data as { bookingId?: number | null })?.bookingId;
      router.push(id ? `/booking/${id}` : '/notifications');
    });
    return () => sub.remove();
  }, [token]);

  if (booting) {
    return (
      <View className="flex-1 items-center justify-center bg-navy">
        <ActivityIndicator color="#ffffff" />
      </View>
    );
  }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ground } }}>
      <Stack.Protected guard={Boolean(token)}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="booking/[id]" />
        <Stack.Screen name="booking/new" />
        <Stack.Screen name="notifications" />
      </Stack.Protected>
      <Stack.Protected guard={!token}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <LiveProvider>
          <ToastProvider>
            <StatusBar style="light" />
            <RootNavigator />
          </ToastProvider>
        </LiveProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
