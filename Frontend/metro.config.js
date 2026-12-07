const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativewind } = require("nativewind/metro");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

const nativewindConfig = withNativewind(config);

// react-native-css (NativeWind v5) redirects every `import 'react-native'` to its own
// `react-native-css/components` wrapper. As of react-native-css 3.1.0-rc.1 that wrapper does not
// re-export React Native 0.88's `AssetRegistry`, which expo-asset imports from 'react-native', so
// every icon font fails to load ("Cannot read property 'getAssetByID' of undefined").
// Keep expo-asset on the real react-native. Remove this once react-native-css re-exports it.
const upstreamResolveRequest = nativewindConfig.resolver.resolveRequest;
nativewindConfig.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    moduleName === "react-native" &&
    context.originModulePath.includes(`${path.sep}expo-asset${path.sep}`)
  ) {
    // `context.resolveRequest` is Metro's default resolver, bypassing the react-native-css redirect.
    return context.resolveRequest(context, moduleName, platform);
  }
  return upstreamResolveRequest
    ? upstreamResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = nativewindConfig;
