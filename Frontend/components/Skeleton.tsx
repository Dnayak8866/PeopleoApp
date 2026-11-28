import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, DimensionValue, Easing, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTheme } from '@/context/ThemeContext';

/**
 * Loading placeholders ("skeletons") shown instead of a spinner while a screen fetches its data.
 *
 * Why this exists
 *  - A skeleton keeps the layout stable, so the screen does not jump when the data arrives, and it never shows
 *    misleading values (such as "0 present") for data that simply has not loaded yet.
 *  - ONE shared pulse animation drives every block on screen (started when the first block mounts, stopped when the
 *    last unmounts) instead of one animation loop per block.
 *  - It respects the OS "Reduce Motion" setting (blocks stay static) and takes its colour from the theme.
 *
 * Usage
 *   {loading ? <SkeletonList count={4} /> : <RealList />}
 * Wrap a whole loading layout in <SkeletonGroup> so screen readers announce "Loading" once instead of reading
 * every block.
 */

// ---------- shared pulse ----------
const pulse = new Animated.Value(0);
let activeBlocks = 0;
let loop: Animated.CompositeAnimation | null = null;

function acquirePulse() {
  activeBlocks += 1;
  if (activeBlocks === 1) {
    loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
  }
}

function releasePulse() {
  activeBlocks = Math.max(0, activeBlocks - 1);
  if (activeBlocks === 0) {
    loop?.stop();
    loop = null;
    pulse.setValue(0);
  }
}

const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] });

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => mounted && setReduce(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

// ---------- primitives ----------
interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

/** One placeholder block. Use width/height/radius to mimic the content it stands in for. */
export function Skeleton({ width = '100%', height = 14, radius = 6, style }: SkeletonProps) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (reduceMotion) return;
    acquirePulse();
    return releasePulse;
  }, [reduceMotion]);

  return (
    <Animated.View
      style={[{ width, height, borderRadius: radius, backgroundColor: colors.skeleton, opacity: reduceMotion ? 0.8 : opacity }, style]}
    />
  );
}

/** Marks a whole loading layout as busy and announces it once to screen readers. */
export function SkeletonGroup({
  children,
  label = 'Loading',
  style,
}: {
  children: React.ReactNode;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={style}
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      importantForAccessibility="yes"
    >
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {children}
      </View>
    </View>
  );
}

// ---------- presets (match the app's card look) ----------
function useCardStyle(): ViewStyle {
  const { colors } = useTheme();
  return { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 18 };
}

/** Avatar + two text lines, optionally with a trailing badge. For people / notification / log rows. */
export function SkeletonRow({ trailing = false, avatar = true }: { trailing?: boolean; avatar?: boolean }) {
  const card = useCardStyle();
  return (
    <View style={[styles.row, card]}>
      {avatar ? <Skeleton width={44} height={44} radius={14} /> : null}
      <View style={styles.rowText}>
        <Skeleton width="62%" height={14} />
        <Skeleton width="40%" height={12} style={styles.gapTop} />
      </View>
      {trailing ? <Skeleton width={64} height={22} radius={11} /> : null}
    </View>
  );
}

/** A card with a heading line and N body lines. For application / leave / detail cards. */
export function SkeletonCard({ lines = 3, badge = false }: { lines?: number; badge?: boolean }) {
  const card = useCardStyle();
  return (
    <View style={[styles.cardBox, card]}>
      <View style={styles.cardHead}>
        <Skeleton width="45%" height={16} />
        {badge ? <Skeleton width={70} height={22} radius={11} /> : null}
      </View>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? '55%' : '92%'} height={12} style={styles.gapTop} />
      ))}
    </View>
  );
}

/** Grid of stat tiles (icon, big number, caption). For KPI / report screens. `columns` tiles per row. */
export function SkeletonStatGrid({ tiles = 6, columns = 2 }: { tiles?: number; columns?: number }) {
  const card = useCardStyle();
  return (
    <View style={styles.grid}>
      {Array.from({ length: tiles }).map((_, i) => (
        <View key={i} style={[styles.tile, card, { width: `${100 / columns - 2}%` }]}>
          <Skeleton width={36} height={36} radius={12} />
          <Skeleton width="55%" height={24} style={styles.gapTop} />
          <Skeleton width="75%" height={12} style={styles.gapTop} />
        </View>
      ))}
    </View>
  );
}

/** A chart-shaped block (donut or bars) with a legend. For dashboards. */
export function SkeletonChart({ height = 180, round = false }: { height?: number; round?: boolean }) {
  const card = useCardStyle();
  return (
    <View style={[styles.chartBox, card]}>
      {round ? (
        <View style={styles.donutWrap}>
          <Skeleton width={150} height={150} radius={75} />
          <View style={styles.legend}>
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} width="100%" height={14} style={i ? styles.gapTop : undefined} />
            ))}
          </View>
        </View>
      ) : (
        <Skeleton width="100%" height={height} radius={12} />
      )}
    </View>
  );
}

/** `count` stacked rows or cards inside one accessible group. The common case for list screens. */
export function SkeletonList({
  count = 4,
  variant = 'row',
  trailing = false,
  gap = 12,
}: {
  count?: number;
  variant?: 'row' | 'card';
  trailing?: boolean;
  gap?: number;
}) {
  return (
    <SkeletonGroup>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={i ? { marginTop: gap } : undefined}>
          {variant === 'card' ? <SkeletonCard badge={trailing} /> : <SkeletonRow trailing={trailing} />}
        </View>
      ))}
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  rowText: { flex: 1 },
  gapTop: { marginTop: 8 },
  cardBox: { padding: 16 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  tile: { padding: 16 },
  chartBox: { padding: 16 },
  donutWrap: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  legend: { flex: 1 },
});
