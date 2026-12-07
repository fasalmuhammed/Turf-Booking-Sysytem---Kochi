import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Session token storage: the device keystore via SecureStore on Android/iOS.
 * SecureStore does not exist on web (used only for the browser preview), where
 * localStorage stands in.
 */
const web = Platform.OS === 'web';

export async function getItem(key: string): Promise<string | null> {
  if (web) return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

export async function setItem(key: string, value: string): Promise<void> {
  if (web) return void localStorage.setItem(key, value);
  await SecureStore.setItemAsync(key, value);
}

export async function removeItem(key: string): Promise<void> {
  if (web) return void localStorage.removeItem(key);
  await SecureStore.deleteItemAsync(key);
}
