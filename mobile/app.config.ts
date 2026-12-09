import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json plus values that must stay out of git. GOOGLE_MAPS_ANDROID_KEY lives
 * in .env.local (git-ignored); the Android map needs it, iOS uses Apple Maps.
 * The key is restricted in Google Cloud to package in.roadwatch.app and the
 * Maps SDK for Android only, so it is safe inside the built app.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const key = process.env.GOOGLE_MAPS_ANDROID_KEY;
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      ...(key ? { config: { ...config.android?.config, googleMaps: { apiKey: key } } } : {}),
    },
  };
};
