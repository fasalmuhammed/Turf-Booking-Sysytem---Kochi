import { Feather } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Field, type TextInputRef } from '@/components/Field';
import { colors } from '@/components/theme';
import { useAuth } from '@/context/AuthContext';
import { checkHealth } from '@/services/api';
import { DEFAULT_API_URL, getApiUrl, isCustomServer, normalizeServerUrl, saveServerUrl } from '@/services/config';

export default function Login() {
  const insets = useSafeAreaInsets();
  const { signIn, sessionNote } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(sessionNote);
  const [server, setServer] = useState<'checking' | 'ok' | 'down'>('checking');
  const [serverUrl, setServerUrl] = useState(getApiUrl());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pw = useRef<TextInputRef>(null);

  const check = () => {
    setServer('checking');
    void checkHealth().then((h) => setServer(h.ok ? 'ok' : 'down'));
  };
  useEffect(check, []);

  const openEditor = () => {
    setDraft(serverUrl.replace(/^http:\/\//, ''));
    setDraftError(null);
    setEditing(true);
  };

  const applyServer = async (url: string | null) => {
    setSaving(true);
    await saveServerUrl(url);
    setServerUrl(getApiUrl());
    setSaving(false);
    setEditing(false);
    setError(null);
    check();
  };

  const saveDraft = async () => {
    const url = normalizeServerUrl(draft);
    if (!url) {
      setDraftError('Enter an address like 192.168.1.20:3000 or https://your-server.com');
      return;
    }
    setSaving(true);
    setDraftError(null);
    const h = await checkHealth(url);
    setSaving(false);
    if (!h.ok) {
      setDraftError(`No ClaudeX server answered at ${url}. Check the address, that the backend is running, and that the phone is on the same Wi-Fi.`);
      return;
    }
    await applyServer(url);
  };

  const submit = async () => {
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(username.trim(), password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-ground">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <View className="bg-navy px-6 pb-16" style={{ paddingTop: insets.top + 40 }}>
          <View className="flex-row items-center gap-2.5">
            <Image source={require('@/assets/favicon.png')} accessibilityIgnoresInvertColors style={{ width: 40, height: 40 }} />
            <View>
              <Text className="text-base font-bold tracking-tight text-white">Turf Booking System</Text>
              <Text className="text-xs text-navy-soft">by ClaudeX</Text>
            </View>
          </View>
          <Text className="mt-10 text-[30px] font-bold leading-9 tracking-tight text-white">Your turf,{'\n'}from your phone.</Text>
          <Text className="mt-3 max-w-[320px] text-[15px] leading-6 text-navy-soft">Customers book on WhatsApp. Check payments, slots and today’s games here.</Text>
        </View>
        <View className="-mt-8 mx-4 gap-4 rounded-sheet border border-line bg-white p-5 shadow-sm">
          <Field
            label="Username"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => pw.current?.focus()}
          />
          <View>
            <Field
              inputRef={pw}
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!show}
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
            <Pressable
              onPress={() => setShow((s) => !s)}
              accessibilityRole="button"
              accessibilityLabel={show ? 'Hide password' : 'Show password'}
              className="absolute bottom-0 right-1 h-12 w-11 items-center justify-center"
            >
              <Feather name={show ? 'eye-off' : 'eye'} size={19} color={colors.ink3} />
            </Pressable>
          </View>
          {error ? (
            <View accessibilityLiveRegion="polite" className="flex-row items-start gap-2 rounded-control bg-red-soft p-3">
              <Feather name="alert-circle" size={17} color={colors.redInk} />
              <Text className="flex-1 text-sm leading-5 text-red-ink">{error}</Text>
            </View>
          ) : null}
          <Button title="Sign in" onPress={submit} loading={busy} />
          <Text className="text-center text-xs leading-5 text-ink-3">Forgot your password? Ask your ClaudeX administrator to reset it.</Text>
        </View>
        <View className="mx-4 mb-8 mt-auto pt-8">
          {editing ? (
            <View className="gap-3 rounded-card border border-line bg-white p-4">
              <Field
                label="Server address"
                value={draft}
                onChangeText={setDraft}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="192.168.1.20:3000"
                returnKeyType="done"
                onSubmitEditing={saveDraft}
                error={draftError}
                hint="The computer or server running the ClaudeX backend. On the same Wi-Fi, use the computer's IP and port 3000."
              />
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button small title="Connect" onPress={saveDraft} loading={saving} />
                </View>
                <View className="flex-1">
                  <Button small variant="secondary" title="Cancel" onPress={() => setEditing(false)} />
                </View>
              </View>
              {isCustomServer() ? (
                <Pressable onPress={() => applyServer(null)} accessibilityRole="button" className="items-center py-1">
                  <Text className="text-xs text-ink-3">Use the built-in address ({DEFAULT_API_URL.replace(/^https?:\/\//, '')})</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <View className="flex-row flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <Pressable onPress={check} accessibilityRole="button" accessibilityLabel="Check server connection" className="flex-row items-center gap-2 py-2">
                <View className={`h-2 w-2 rounded-full ${server === 'ok' ? 'bg-emerald' : server === 'down' ? 'bg-red' : 'bg-amber'}`} />
                <Text className="text-xs text-ink-3">
                  {server === 'ok' ? 'Connected to ' : server === 'down' ? 'Cannot reach ' : 'Checking '}
                  {serverUrl.replace(/^https?:\/\//, '')}
                  {server === 'down' ? ' · tap to retry' : ''}
                </Text>
              </Pressable>
              <Pressable onPress={openEditor} accessibilityRole="button" accessibilityLabel="Change server address" className="py-2">
                <Text className="text-xs font-semibold text-blue-ink">Change</Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
