import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { colors } from './theme';

type Variant = 'primary' | 'confirm' | 'secondary' | 'danger' | 'ghost';

const STYLE: Record<Variant, { box: string; text: string; icon: string }> = {
  primary: { box: 'bg-navy', text: 'text-white', icon: '#ffffff' },
  confirm: { box: 'bg-emerald-button', text: 'text-white', icon: '#ffffff' },
  secondary: { box: 'bg-white border border-line-strong', text: 'text-ink', icon: colors.ink },
  danger: { box: 'bg-white border border-red/40', text: 'text-red-ink', icon: colors.redInk },
  ghost: { box: 'bg-transparent', text: 'text-blue-ink', icon: colors.blueInk },
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  small = false,
  className = '',
  accessibilityHint,
}: {
  title: string;
  onPress: () => void;
  variant?: Variant;
  icon?: keyof typeof Feather.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  className?: string;
  accessibilityHint?: string;
}) {
  const s = STYLE[variant];
  const off = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: loading }}
      accessibilityHint={accessibilityHint}
      className={`${s.box} ${small ? 'min-h-[40px] px-3' : 'min-h-[48px] px-4'} flex-row items-center justify-center rounded-control ${off ? 'opacity-50' : ''} active:opacity-80 ${className}`}
    >
      {loading ? (
        <ActivityIndicator color={s.icon} size="small" />
      ) : (
        <View className="flex-row items-center gap-2">
          {icon ? <Feather name={icon} size={small ? 16 : 18} color={s.icon} /> : null}
          <Text className={`${s.text} ${small ? 'text-sm' : 'text-[15px]'} font-semibold`}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}
