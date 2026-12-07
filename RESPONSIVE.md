# RESPONSIVE.md — Responsive & cross-platform rules

Applies to everything in `Frontend/`. Read [AGENT.md](AGENT.md) first.

**Targets**

| Platform | Form factor | Orientation |
|---|---|---|
| iOS | iPhone | **Portrait only** |
| iOS | iPad | **Portrait and landscape** (also windowed / Split View / Stage Manager widths) |
| Android | Phone | **Portrait only** |
| Android | Tablet / foldable | **Portrait and landscape** (also split-screen / freeform) |
| Web | Any browser window | Any size; cannot be locked (see §3) |

> **Status.** This document is the *standard*. The current code does **not** meet it yet — see §2 for exactly where it falls short. Apply these rules to every new or changed screen, and migrate old screens when you touch them.

---

## 1. Principles

1. **Design for the window, not the device.** Width and height come from `useWindowDimensions()` (it updates on rotation, split-screen, iPad windowing and browser resize). Never use `Dimensions.get('screen')`, and never cache `Dimensions.get('window')` at module scope.
2. **Content width is capped.** On large windows content stays readable in a centered column; it does not stretch edge to edge.
3. **Adapt the layout, not just the sizes.** More space means more columns or a second pane, not bigger everything.
4. **One codebase, platform-aware details.** Use `Platform.select` / `.ios.tsx` / `.web.tsx` files for real differences only (blur, symbols, hover, shadows).
5. **State survives rotation and resize.** Derive layout from hooks during render; don't compute it once in `useEffect`/module scope.
6. **Light and dark mode and larger text must hold at every size class.**

---

## 2. Where the code stands today (known gaps)

| # | Gap | Evidence | Required fix |
|---|---|---|---|
| G1 | `Dimensions.get('window')` is read **once at module load** in 15 files, so layouts ignore rotation, iPad windowing and browser resizing | `app/(owner)/{home,attendance,reports}.tsx`, `app/(employee)/{home,reports}.tsx`, `app/(auth)/login.tsx`, `screens/{Loader,Splash,Notification,EmployeeDetails,AttendanceHistory,Leave,AddEmployee,EditEmployee,ApplyLeaveFrom}Screen.tsx` | Replace with `useResponsive()` (§4) |
| G2 | `app.json` → `"orientation": "portrait"` applies to **all** devices, so tablets cannot rotate | `Frontend/app.json` | Orientation policy (§3) |
| G3 | Floating tab bar is `position: 'absolute'; left: 16; right: 16; height: 66`, so it stretches across a tablet or desktop window | `app/(owner)/_layout.tsx`, `app/(employee)/_layout.tsx` | Tab bar rules (§6.1) |
| G4 | Bottom padding is hard-coded (`100`/`110`) to clear the tab bar instead of using insets + bar height | `employees.tsx`, `home.tsx`, `reports.tsx`, `LeaveScreen.tsx` | Safe-area rule (§5.1) |
| G5 | No breakpoints, no multi-column layouts, no max content width anywhere | whole app | §4, §6 |
| G6 | Charts size themselves from the screen width, not their container | `app/(owner)/reports.tsx` (`screenWidth`), `RadialCharts.tsx` | Container-measured charts (§6.5) |
| G7 | `ThemeContext` uses `SecureStore` directly, which has no web implementation | `context/ThemeContext.tsx` | Use `services/secureStorage.ts` |

---

## 3. Orientation policy

| Device class | Allowed orientations | How |
|---|---|---|
| Phone (shortest side < 600 dp) | **Portrait only** (`PORTRAIT_UP`) | runtime lock |
| Tablet / foldable (shortest side ≥ 600 dp) | **Portrait + landscape** | unlocked |
| Web | Not lockable | design the compact layout so it is **usable in any shape**; do not show a "rotate your device" wall |

**Implementation (not done yet — ask before changing `app.json`):**

1. `npx expo install expo-screen-orientation` (SDK 58 → `~58.0.4`).
2. In `app.json` set `"orientation": "default"` (allows rotation natively), then `npx expo prebuild --clean`.
3. Lock phones at runtime in `app/_layout.tsx`:

```tsx
import * as ScreenOrientation from 'expo-screen-orientation';
import { Dimensions, Platform } from 'react-native';

useEffect(() => {
  if (Platform.OS === 'web') return;
  const { width, height } = Dimensions.get('window'); // one-time device-class check is OK here
  const isPhone = Math.min(width, height) < 600;
  ScreenOrientation.lockAsync(
    isPhone ? ScreenOrientation.OrientationLock.PORTRAIT_UP : ScreenOrientation.OrientationLock.ALL,
  ).catch(() => {});
}, []);
```

**Caveats to design around (from Expo's SDK 58 notes and Android's large-screen rules; re-check against your target OS versions):**
- iOS 27 "resizable iPhone apps": `requireFullScreen` no longer opts out, and `lockAsync` **may have no effect** while the app is resizable. So a phone layout must never *break* if it ends up wider than tall.
- Android 16 (API 36) ignores orientation and resizability restrictions on displays ≥ 600 dp for apps that target it, so tablets will rotate and resize regardless. Phones are unaffected.
- iPad `supportsTablet: true` without `requireFullScreen` means iPad multitasking is on: the window can be any width, which is another reason to use `useWindowDimensions()`.

---

## 4. Breakpoints and the `useResponsive()` hook

Use **window-width size classes** (Material "window size classes", which map well to iOS too):

| Class | Window width (dp / pt) | Typical devices |
|---|---|---|
| `compact` | **< 600** | all phones (portrait), small split-screen windows, narrow browser windows |
| `medium` | **600 – 839** | iPad mini / iPad / iPad Air 11" in portrait, small tablets, foldables unfolded, narrow desktop windows |
| `expanded` | **≥ 840** | iPad Pro in portrait (13") and all tablets in landscape, desktop browsers |

Create **`Frontend/hooks/useResponsive.ts`** (does not exist yet) and use it everywhere instead of ad-hoc `Dimensions` math:

```ts
import { useWindowDimensions } from 'react-native';

export type SizeClass = 'compact' | 'medium' | 'expanded';

export function useResponsive() {
  const { width, height, fontScale } = useWindowDimensions();
  const sizeClass: SizeClass = width < 600 ? 'compact' : width < 840 ? 'medium' : 'expanded';
  const isLandscape = width > height;

  const gutter = sizeClass === 'compact' ? 16 : sizeClass === 'medium' ? 24 : 32;
  const contentMaxWidth = sizeClass === 'compact' ? width : sizeClass === 'medium' ? 720 : 1120;
  const contentWidth = Math.min(width, contentMaxWidth) - gutter * 2; // usable width inside the column
  const columns = sizeClass === 'compact' ? 1 : sizeClass === 'medium' ? 2 : 3; // card lists
  const kpiColumns = sizeClass === 'compact' ? 2 : sizeClass === 'medium' ? 3 : 4; // stat tiles

  return {
    width, height, fontScale, sizeClass, isLandscape,
    isCompact: sizeClass === 'compact',
    isMedium: sizeClass === 'medium',
    isExpanded: sizeClass === 'expanded',
    gutter, contentMaxWidth, contentWidth, columns, kpiColumns,
  };
}
```

Pair it with a small `ScreenContainer` (also to be created) so no screen re-implements width capping:

```tsx
// Centers content and caps its width; full width on compact.
export function ScreenContainer({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { contentMaxWidth, gutter } = useResponsive();
  return (
    <View style={[{ width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', paddingHorizontal: gutter }, style]}>
      {children}
    </View>
  );
}
```

Rules for the hook
- Call it **inside components**. Styles that depend on it are built in render (`useMemo`) or passed inline; do not put it in module-level `StyleSheet.create` constants.
- Don't branch on platform to decide layout; branch on `sizeClass`. Use `Platform` only for platform behavior.

---

## 5. Cross-cutting rules

### 5.1 Safe areas and system bars
- Use `useSafeAreaInsets()` / `SafeAreaView` from **`react-native-safe-area-context`** (already installed). Never hard-code status-bar heights, notch sizes or home-indicator gaps.
- **Bottom clearance for the floating tab bar** = `insets.bottom + tabBarHeight (66) + 16`. Compute it once (a `useTabBarClearance()` helper) instead of `paddingBottom: 100/110`. (Fixes G4.)
- Android is **edge-to-edge** in SDK 58: content draws under the status and navigation bars, so apply insets at the top and bottom of every scrolling screen.
- Floating buttons (FAB) are positioned with insets: `bottom: insets.bottom + tabBarHeight + 16`.

### 5.2 Sizing and spacing
- Spacing scale: **4, 8, 12, 16, 20, 24, 32** (matches `global.css` `--spacing-*`). Gutters come from `useResponsive().gutter`.
- Prefer `flex`, `%`, `maxWidth`, `aspectRatio` and `gap` over fixed pixel widths. Fixed `width`/`height` are only for icons, avatars and touch targets.
- **Touch targets ≥ 44 pt (iOS) / 48 dp (Android and web touch).** Use `hitSlop` for small icons.
- Do not set fixed heights on containers that hold text; use `minHeight`.
- Images and SVG illustrations: give them `maxWidth` + `aspectRatio` (SVGs use a `viewBox`); cap illustration size on `expanded` (≈ 320 dp) rather than scaling to the window.

### 5.3 Text
- Respect OS font scaling; test at **200%** (iOS Larger Text, Android font size, browser zoom). Text must wrap or truncate with `numberOfLines`, never overflow or overlap.
- Don't set `allowFontScaling={false}` except on decorative numerals/badges, and say why in a comment.
- Minimum body size 14, captions 12. Scale headings modestly on `expanded` (+2–4 pt), not proportionally to width.

### 5.4 Keyboard and forms
- Wrap forms in `KeyboardAvoidingView` (`behavior="padding"` on iOS, `"height"` or none with edge-to-edge handling on Android) plus a `ScrollView` with `keyboardShouldPersistTaps="handled"`.
- Phone portrait: single column. `medium` and up: two columns for form fields, max form width **640 dp**, centered.
- The keyboard can cover the primary button; on small screens scroll the focused field into view and keep the submit button reachable.
- Numeric inputs use the right `keyboardType`; remember a number pad has **no Return key**, so provide a visible "Done"/dismiss path.

### 5.5 Theming
Every layout rule applies in **light and dark** (`useTheme().colors`). Check contrast on cards, borders and illustrations in both.

---

## 6. Layout patterns by size class

### 6.1 Navigation
| Class | Pattern |
|---|---|
| `compact` | Existing floating bottom tab bar (16 dp side margins, 66 dp high, `insets.bottom` aware). |
| `medium` | Bottom tab bar, but **centered with `maxWidth: 560`** (not full width). |
| `expanded` | **Side navigation rail**: set `tabBarPosition: 'left'` on `Tabs` (supported by the installed expo-router: `'bottom' \| 'left' \| 'right' \| 'top'`), icon + label, no floating blur pill. |

The tab bar must never stretch beyond 560 dp horizontally in bottom position. (Fixes G3.)

### 6.2 Lists and cards
| Content | compact | medium | expanded |
|---|---|---|---|
| Employee cards, leave cards, attendance log cards | 1 column | 2 columns | 3 columns (or list + detail, §6.3) |
| KPI / stat tiles (Reports, Home) | 2 columns | 3 columns | 4 columns |
| Hero banner (illustration + text) | stacked/overlapping as today | side by side, illustration ≤ 240 | side by side, illustration ≤ 320 |

Use `FlatList` with `numColumns={columns}` and a `key` that includes `columns` (React Native requires a new key when `numColumns` changes), or `flexWrap` + `gap` for short lists.

### 6.3 Master–detail (tablet landscape and web)
On **`expanded`** (this is the tablet-landscape layout), use two panes for flows that are "pick an item, then see it":
- Employees → employee details / edit
- Leave approvals → request detail and approve/reject
- Attendance daily logs → employee history

The list pane is ~ 360–420 dp; the detail pane fills the rest. On `compact`/`medium` these remain separate stack screens. State (selection, scroll position, form drafts) must survive rotation.

### 6.4 Modals, sheets and sidebars
- `ProfileSidebar` width: `Math.min(width * 0.86, 360)`. It must not exceed 360 dp on tablets.
- Dialogs/pickers (month picker, date picker, leave apply calendar): **max width 420–480 dp, centered**, never full-bleed on `medium`/`expanded`.
- Toasts: max width 480 dp, centered/top, not stretched across a tablet.

### 6.5 Charts and illustrations
- Measure the **container** with `onLayout` (or `ScreenContainer`'s `contentWidth`) and pass that to charts (`react-native-gifted-charts`, `RadialCharts`). Never use `Dimensions.get('window').width` for chart size. (Fixes G6.)
- Re-measure on rotation/resize; keep a sensible min (≈ 240) and max (≈ 520) chart width.

### 6.6 Login and auth screens
- Phone: as today (illustration on top, card below).
- `medium`/`expanded`: center a card of **max 440 dp**; illustration beside or above, capped; keep the background ornaments non-interactive.

---

## 7. Platform specifics

| Topic | iOS | Android | Web |
|---|---|---|---|
| Status/system bars | `expo-status-bar`; Dynamic Island / notch via safe-area insets | Edge-to-edge; draw under bars, pad with insets | n/a |
| Tab bar blur | `expo-blur` `BlurView` (iOS only; already used) | Solid `colors.tabBar` (no blur) | Solid color; no blur needed |
| Shadows | `shadow*` props | `elevation` | Prefer **`boxShadow`** style (RN 0.88 + react-native-web) over deprecated `shadow*` to avoid web warnings |
| Icons | `IconSymbol.ios.tsx` (SF Symbols); fallbacks elsewhere | Material/Lucide fallback | Lucide/Material fallback |
| Back navigation | Swipe-back gesture; no hardware back | Hardware/gesture back: every screen must handle back sensibly | Browser back/forward and deep links must work (`scheme: peopleo`, expo-router URLs) |
| Storage | SecureStore (Keychain) | SecureStore (Keystore) | `localStorage` via `services/secureStorage.ts` |
| Pointer & keyboard | Touch (iPad: trackpad/keyboard too) | Touch | **Hover, focus rings, cursor pointer, tab order, Enter/Space activation, Esc to close modals** |
| Windowing | iPad Split View / Stage Manager | Split-screen, freeform, foldables | Free resize, zoom 50–200 % |
| Haptics | allowed (`expo-haptics` installed, unused) | allowed | skip (`Platform.OS !== 'web'`) |
| Dev server URL | `localhost` works | emulator: `10.0.2.2`; device: LAN IP | `localhost` |

Web rules
- All interactive elements are focusable and reachable by keyboard; use `accessibilityRole`, `accessibilityLabel`, and avoid `onPress` on plain `View`s.
- Add hover/pressed states via `Pressable`'s `({ hovered, pressed })` style callback.
- Don't use `Dimensions` for layout, and never rely on the device orientation event: `window` size is the source of truth.
- `web.output` is `"static"`: no code at module scope may touch `window`/`localStorage` (it runs at build time); put such access in effects or behind `Platform.OS === 'web' && typeof window !== 'undefined'`.

---

## 8. Per-screen guidance

| Screen | compact (phone, portrait) | medium (tablet portrait) | expanded (tablet landscape / desktop) |
|---|---|---|---|
| Login | as today | centered card ≤ 440 | centered card ≤ 440, illustration beside |
| Admin Home | hero + donut + stacked quick-action cards | donut + stats side by side; quick actions 2 columns | rail nav; hero, donut and quick actions in a 2–3 column grid |
| Employees | 1-column cards, FAB | 2-column grid | list pane + details pane |
| Add / Edit employee | single column | 2-column fields, max 640 | centered form ≤ 640 or right-hand pane |
| Attendance (admin) | date strip + cards | 2-column cards | list + selected employee history |
| Reports | 2×3 KPI grid, charts full width | 3-column KPIs, charts in 2 columns | 4-column KPIs, charts side by side |
| Leave approvals | stacked cards | 2 columns | request list + detail pane |
| Employee Home | punch card, stats, salary countdown stacked | two columns | two–three columns, punch card prominent |
| Leave / Apply leave | stacked; calendar full width | calendar ≤ 480 beside balances | form left, calendar right |
| Notifications, Settings, Reset password | single column | centered ≤ 640 | centered ≤ 640 |
| Splash / Loader | centered illustration, cap ≈ 320 | same | same |

---

## 9. Test matrix (run before calling a UI change done)

Test each changed screen at these windows, in **light and dark**, with **text at 100 % and 200 %**:

| Platform | Phone (portrait) | Tablet portrait | Tablet landscape |
|---|---|---|---|
| iOS Simulator | iPhone SE 3 (375 × 667), iPhone 17 Pro (402 × 874), iPhone 17 Pro Max (440 × 956) | iPad mini (744 × 1133), iPad Air 11" (820 × 1180), iPad Pro 13" (1032 × 1376) | iPad mini (1133 × 744), iPad Pro 13" (1376 × 1032) + a Split View / half-width window |
| Android Emulator | small 360 × 640 dp, Pixel-class ≈ 412 × 915 dp | 10" tablet AVD (≥ 800 dp short side) | same AVD rotated; also a foldable AVD (folded/unfolded) and split-screen |
| Web (browser) | 360 × 780, 390 × 844 | 768 × 1024 | 1024 × 768, 1280 × 800, 1440 × 900; drag-resize across 600 and 840 |

Also check: rotate while a form is half-filled (no data loss), open the keyboard on every form, background/foreground the app, and verify **phones cannot rotate** while tablets can.

Useful commands

```bash
xcrun simctl list devices available          # find iPad/iPhone simulators
npx expo run:ios --device "iPad Pro 13-inch (M5)"
npx expo start --web                         # then resize the browser / use device toolbar
```

---

## 10. Review checklist (copy into PRs)

- [ ] No `Dimensions.get('window'|'screen')` at module scope in changed files; layout uses `useResponsive()` / `useWindowDimensions()`.
- [ ] Content is capped (`ScreenContainer`) and centered on `medium`/`expanded`.
- [ ] Lists/grids use `columns` / `kpiColumns`; `FlatList` re-keys on column change.
- [ ] Safe-area insets applied (top and bottom); no hard-coded tab-bar clearance.
- [ ] Tab bar not stretched on tablet/web (§6.1).
- [ ] Charts measure their container.
- [ ] Touch targets ≥ 44/48; web has hover, focus and keyboard support.
- [ ] Works at 200 % text and in dark mode.
- [ ] Phone stays portrait; tablet rotates without losing state; web resizes smoothly.
- [ ] Verified on: iOS phone, iPad (both orientations), Android phone, Android tablet, web (3 widths) — or the PR states which were not run.

## 11. Suggested migration order

1. Add `useResponsive()` + `ScreenContainer` + `useTabBarClearance()`.
2. Fix G2 (orientation policy) and G3 (tab bar), after confirming with the owner of the repo.
3. Migrate screens by traffic: Login → Employee Home → Admin Home → Employees → Reports → Attendance → forms → the rest. Remove the module-level `Dimensions` constant in each file as you go (grep: `grep -rn "Dimensions.get" Frontend/app Frontend/screens Frontend/components`).
4. Add master–detail for Employees, Leave approvals and Attendance on `expanded`.
5. Re-run the test matrix in §9 and update the "Where the code stands today" table in §2.
