import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CloudOff, RefreshCw } from 'lucide-react-native';
import { useTheme } from '@/context/ThemeContext';

/**
 * Shown when a screen could not load its data. Without it a failed request leaves a blank or empty-looking screen
 * that is indistinguishable from "there is nothing here". Always offers a retry.
 */
export function ErrorState({
  onRetry,
  title = 'Could not load this',
  message = 'Check your connection and try again.',
  retrying = false,
}: {
  onRetry: () => void;
  title?: string;
  message?: string;
  retrying?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap} accessibilityRole="alert">
      <View style={[styles.iconWrap, { backgroundColor: colors.primaryLight }]}>
        <CloudOff size={26} color={colors.primary} />
      </View>
      <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.message, { color: colors.textSecondary }]}>{message}</Text>
      <TouchableOpacity
        style={[styles.button, { backgroundColor: colors.primary, opacity: retrying ? 0.6 : 1 }]}
        onPress={onRetry}
        disabled={retrying}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Retry"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <RefreshCw size={16} color="#FFFFFF" />
        <Text style={styles.buttonText}>{retrying ? 'Retrying…' : 'Try again'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  iconWrap: { width: 60, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 16, fontWeight: '700', marginBottom: 6, textAlign: 'center' },
  message: { fontSize: 13, textAlign: 'center', marginBottom: 20, lineHeight: 19 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, height: 44, borderRadius: 14 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
