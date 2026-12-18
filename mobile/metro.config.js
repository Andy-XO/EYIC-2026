// Default Expo Metro config, plus `.wasm` as an asset so expo-sqlite's web
// build (wa-sqlite) resolves. No effect on the native bundle.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

module.exports = config;
