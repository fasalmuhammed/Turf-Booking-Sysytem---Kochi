import { Feather } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Field, type TextInputRef } from '@/components/Field';
import { colors } from '@/components/theme';
import { useAuth } from '@/context/AuthContext';
import { checkHealth } from '@/services/api';
import { API_URL } from '@/services/config';

export default function Login() {
  const insets = useSafeAreaInsets();
  const { signIn, sessionNote } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(sessionNote);
  const [server, setServer] = useState<'checking' | 'ok' | 'down'>('checking');
  const pw = useRef<TextInputRef>(null);

  const check = () => {
    setServer('checking');
    void checkHealth().then((h) => setServer(h.ok ? 'ok' : 'down'));
  };
  useEffect(check, []);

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
            <View className="h-9 w-9 items-center justify-center rounded-control bg-emerald-button">
              <Feather name="calendar" size={18} color="#ffffff" />
            </View>
            <Text className="text-lg font-bold tracking-tight text-white">ClaudeX</Text>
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
        <Pressable onPress={check} accessibilityRole="button" accessibilityLabel="Check server connection" className="mx-4 mb-8 mt-auto flex-row items-center justify-center gap-2 pt-8">
          <View className={`h-2 w-2 rounded-full ${server === 'ok' ? 'bg-emerald' : server === 'down' ? 'bg-red' : 'bg-amber'}`} />
          <Text className="text-xs text-ink-3">
            {server === 'ok' ? 'Connected to ' : server === 'down' ? 'Cannot reach ' : 'Checking '}
            {API_URL.replace(/^https?:\/\//, '')}
            {server === 'down' ? ' · tap to retry' : ''}
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
