import { Feather } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Text, View } from 'react-native';
import { Button } from './Button';
import { colors } from './theme';

export function EmptyState({ icon, title, body, action }: { icon: keyof typeof Feather.glyphMap; title: string; body?: string; action?: { title: string; onPress: () => void } }) {
  return (
    <View className="items-center px-6 py-10">
      <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-grey-soft">
        <Feather name={icon} size={22} color={colors.ink3} />
      </View>
      <Text className="text-center text-base font-semibold text-ink">{title}</Text>
      {body ? <Text className="mt-1 max-w-[300px] text-center text-sm leading-5 text-ink-2">{body}</Text> : null}
      {action ? <Button className="mt-4" small variant="secondary" title={action.title} onPress={action.onPress} /> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <View className="m-4 rounded-card border border-red/30 bg-red-soft p-4">
      <View className="flex-row items-start gap-3">
        <Feather name="wifi-off" size={20} color={colors.redInk} />
        <View className="flex-1">
          <Text className="font-semibold text-red-ink">Couldn't load this</Text>
          <Text className="mt-1 text-sm leading-5 text-ink-2">{error.message}</Text>
        </View>
      </View>
      <Button className="mt-3" small variant="secondary" icon="refresh-cw" title="Try again" onPress={onRetry} />
    </View>
  );
}

/** Placeholder rows while the first load is in flight. */
export function Skeleton({ rows = 4, height = 64 }: { rows?: number; height?: number }) {
  const pulse = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.55, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View style={{ opacity: pulse }} className="gap-2 px-4 py-3" accessibilityLabel="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ height }} className="rounded-card bg-line" />
      ))}
    </Animated.View>
  );
}
