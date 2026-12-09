import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api, post } from './api';

/**
 * Push notifications.
 * - In-app: always on. New bookings and payments arrive over Socket.IO and
 *   show as a banner inside the app (works in Expo Go).
 * - Remote push (app closed): needs a development build or an APK, plus an
 *   EAS project id. Expo Go on Android cannot receive remote pushes since SDK 53,
 *   so registration is skipped there and the reason is reported to the UI.
 */
export type PushStatus = { enabled: boolean; reason: string; token?: string };

let registeredToken: string | null = null;

export function configureNotificationHandler() {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export async function registerForPush(): Promise<PushStatus> {
  if (Platform.OS === 'web') return { enabled: false, reason: 'Push notifications are available in the Android app.' };
  if (!Device.isDevice) return { enabled: false, reason: 'Push needs a physical phone (not an emulator).' };
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return { enabled: false, reason: 'Expo Go cannot receive push notifications. You still get live alerts while the app is open. Install a development build or APK for push.' };
  }
  if (Platform.OS === 'android') {
    // the channel must exist before asking for permission on Android 13+
    await Notifications.setNotificationChannelAsync('bookings', {
      name: 'Bookings and payments',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: '#0b7a55',
    });
  }
  const current = await Notifications.getPermissionsAsync();
  let granted = current.granted;
  if (!granted) granted = (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return { enabled: false, reason: 'Notifications are turned off for ClaudeX in your phone settings.' };
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return { enabled: false, reason: 'Push is not set up for this build yet (run "eas init" to add a project id).' };
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await post('/push-tokens', { token, platform: Platform.OS });
    registeredToken = token;
    return { enabled: true, reason: 'Push notifications are on for this phone.', token };
  } catch (err) {
    return { enabled: false, reason: `Could not register for push: ${(err as Error).message}` };
  }
}

/** Called on sign-out so a shared phone stops receiving this business's alerts. */
export async function unregisterPush() {
  if (registeredToken) await api('DELETE', '/push-tokens', { token: registeredToken }, { timeoutMs: 3000 }).catch(() => undefined);
  registeredToken = null;
}
