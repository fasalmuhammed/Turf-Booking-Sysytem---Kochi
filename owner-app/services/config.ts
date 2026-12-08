import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { getItem, removeItem, setItem } from './storage';

/**
 * Backend address.
 * - Built-in default: EXPO_PUBLIC_API_URL (owner-app/.env, or the `env` of the
 *   EAS build profile). When unset during development, the app guesses it from
 *   the Expo dev server's host, which is the same computer that runs the backend.
 * - The owner can change it on the sign-in screen (saved on the phone), so one
 *   installed APK keeps working when the computer's Wi-Fi IP changes, or when the
 *   backend moves to an ngrok URL or a server.
 */
function guessDevUrl(): string {
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:3000`;
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.protocol}//${window.location.hostname}:3000`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}

const strip = (u: string) => u.trim().replace(/\/+$/, '');

export const DEFAULT_API_URL = strip(process.env.EXPO_PUBLIC_API_URL || guessDevUrl());
const DEFAULT_SOCKET_URL = strip(process.env.EXPO_PUBLIC_SOCKET_URL || DEFAULT_API_URL);
export const TIME_ZONE = 'Asia/Kolkata';

const SERVER_KEY = 'claudex.server';
let apiUrl = DEFAULT_API_URL;
let socketUrl = DEFAULT_SOCKET_URL;

export const getApiUrl = () => apiUrl;
export const getSocketUrl = () => socketUrl;
export const isCustomServer = () => apiUrl !== DEFAULT_API_URL;

/**
 * Turns what the owner typed into a server URL: "192.168.1.20:3000" becomes
 * "http://192.168.1.20:3000". Returns null when it is not a usable address.
 */
export function normalizeServerUrl(input: string): string | null {
  let url = strip(input);
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/\S*)?$/i.test(url) ? url : null;
}

/** Applies the address saved on the phone, if any. Call once at launch. */
export async function loadServerUrl(): Promise<void> {
  const saved = await getItem(SERVER_KEY).catch(() => null);
  const url = saved ? normalizeServerUrl(saved) : null;
  if (url) apiUrl = socketUrl = url;
}

/** Saves a new server address, or returns to the built-in one when given null. */
export async function saveServerUrl(url: string | null): Promise<void> {
  if (url && url !== DEFAULT_API_URL) {
    await setItem(SERVER_KEY, url);
    apiUrl = socketUrl = url;
  } else {
    await removeItem(SERVER_KEY).catch(() => undefined);
    apiUrl = DEFAULT_API_URL;
    socketUrl = DEFAULT_SOCKET_URL;
  }
}
