import type { ComponentRef, Ref } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors } from './theme';

export type TextInputRef = ComponentRef<typeof TextInput>;

export function Field({
  label,
  hint,
  error,
  prefix,
  inputRef,
  ...props
}: TextInputProps & { label: string; hint?: string; error?: string | null; prefix?: string; inputRef?: Ref<TextInputRef> }) {
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <View className={`min-h-[48px] flex-row items-center rounded-control border bg-white px-3 ${error ? 'border-red' : 'border-line-strong'}`}>
        {prefix ? <Text className="mr-1 text-base text-ink-2">{prefix}</Text> : null}
        <TextInput
          ref={inputRef}
          placeholderTextColor={colors.ink3}
          selectionColor={colors.blue}
          accessibilityLabel={label}
          className="flex-1 py-2.5 text-base text-ink"
          {...props}
        />
      </View>
      {error ? <Text className="text-sm text-red-ink">{error}</Text> : hint ? <Text className="text-xs leading-4 text-ink-3">{hint}</Text> : null}
    </View>
  );
}
