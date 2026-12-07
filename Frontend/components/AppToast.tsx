import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react-native';
import { ToastConfig, ToastConfigParams } from 'react-native-toast-message';
import { useTheme } from '@/context/ThemeContext';

/**
 * The app's toast design, plugged into react-native-toast-message through its `config` prop (see `toastConfig`).
 * Call sites do not change: they keep using the helpers in `services/toast.ts`.
 *
 *  - Themed: card, border, text and the tinted icon circle all come from the theme, so it works in light and dark.
 *  - Title (bold) + message (at most 2 lines, so a long server message cannot cover the screen).
 *  - Tap anywhere on the toast to dismiss it; swipe up also works (library behaviour).
 *  - Slides in unless the OS "Reduce Motion" setting is on; announced to screen readers.
 */
export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

function AppToast({ variant, text1, text2, hide }: { variant: ToastVariant } & Pick<ToastConfigParams<unknown>, 'text1' | 'text2' | 'hide'>) {
  const { colors } = useTheme();
  const [enter] = useState(() => new Animated.Value(0));

  const tone = {
    success: { fg: colors.statusSuccessText, bg: colors.statusSuccessBg, Icon: CircleCheck },
    error: { fg: colors.statusDangerText, bg: colors.statusDangerBg, Icon: CircleAlert },
    warning: { fg: colors.statusWarningText, bg: colors.statusWarningBg, Icon: TriangleAlert },
    info: { fg: colors.primary, bg: colors.primaryLight, Icon: Info },
  }[variant];

  useEffect(() => {
    const spoken = [text1, text2].filter(Boolean).join('. ');
    if (spoken) AccessibilityInfo.announceForAccessibility(spoken);
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      if (reduce) enter.setValue(1);
      else Animated.timing(enter, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    });
    return () => {
      alive = false;
    };
  }, [enter, text1, text2]);

  return (
    <Animated.View
      style={{
        opacity: enter,
        transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) }],
        width: '100%',
        alignItems: 'center',
      }}
    >
      <Pressable
        onPress={() => hide()}
        accessibilityRole="alert"
        accessibilityLabel={[text1, text2].filter(Boolean).join('. ')}
        accessibilityHint="Double tap to dismiss"
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border, shadowColor: tone.fg },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: tone.bg }]}>
          <tone.Icon size={20} color={tone.fg} />
        </View>
        <View style={styles.texts}>
          {!!text1 && (
            <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
              {text1}
            </Text>
          )}
          {!!text2 && (
            <Text style={[styles.message, { color: colors.textSecondary }]} numberOfLines={2}>
              {text2}
            </Text>
          )}
        </View>
        <X size={16} color={colors.textMuted} />
      </Pressable>
    </Animated.View>
  );
}

/** Pass to `<Toast config={toastConfig} />`. The keys are the `type` values used by the helpers in services/toast.ts. */
export const toastConfig: ToastConfig = {
  success: (p) => <AppToast variant="success" text1={p.text1} text2={p.text2} hide={p.hide} />,
  error: (p) => <AppToast variant="error" text1={p.text1} text2={p.text2} hide={p.hide} />,
  info: (p) => <AppToast variant="info" text1={p.text1} text2={p.text2} hide={p.hide} />,
  warning: (p) => <AppToast variant="warning" text1={p.text1} text2={p.text2} hide={p.hide} />,
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '92%',
    maxWidth: 520, // tablets: do not stretch across the whole screen
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    ...Platform.select({
      ios: { shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
      default: { elevation: 6 },
    }),
  },
  iconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  message: { fontSize: 12.5, lineHeight: 17 },
});
