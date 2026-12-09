/**
 * Web only, for previewing screens in a browser: heroui-native reads
 * Platform.constants.reactNativeVersion, which react-native-web leaves undefined.
 * Must be imported before any heroui-native module.
 */
import { Platform } from 'react-native';

const p = Platform as unknown as { constants?: Record<string, unknown> };
if (!(p.constants as { reactNativeVersion?: unknown } | undefined)?.reactNativeVersion) {
  try {
    Object.defineProperty(Platform, 'constants', {
      configurable: true,
      value: { ...(p.constants ?? {}), reactNativeVersion: { major: 0, minor: 88, patch: 1 } },
    });
  } catch {
    /* read-only in this build: screens that need it will show the error */
  }
}
export {};
