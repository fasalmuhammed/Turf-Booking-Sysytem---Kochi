import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Backend address. Set EXPO_PUBLIC_API_URL in owner-app/.env to your computer's
 * LAN IP (e.g. http://192.168.1.20:3000) so a phone on the same Wi-Fi can reach
 * it. When unset during development, the app guesses it from the Expo dev
 * server's host, which is the same computer that runs the backend.
 */
function guessDevUrl(): string {
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:3000`;
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.protocol}//${window.location.hostname}:3000`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}

const strip = (u: string) => u.trim().replace(/\/+$/, '');

export const API_URL = strip(process.env.EXPO_PUBLIC_API_URL || guessDevUrl());
export const SOCKET_URL = strip(process.env.EXPO_PUBLIC_SOCKET_URL || API_URL);
export const TIME_ZONE = 'Asia/Kolkata';
