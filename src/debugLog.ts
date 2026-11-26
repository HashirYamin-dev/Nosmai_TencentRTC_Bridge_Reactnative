import { NativeModules } from 'react-native';

/** Logs to the JS console and, where the native module supports it (iOS), to the native log for `devicectl --console`. */
export function debugLog(message: string): void {
  const line = `[NosmaiTencentExample] ${message}`;
  console.log(line);
  const native = NativeModules.NosmaiTencentLive as { debugLog?: (m: string) => void } | undefined;
  native?.debugLog?.(message);
}
