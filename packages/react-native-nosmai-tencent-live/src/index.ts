/**
 * Livestream Nosmai effects through Tencent RTC (TRTC) from React Native.
 *
 * 1. `NosmaiTencentLive.initialize(...)` with your Nosmai license key.
 * 2. Show `NosmaiCameraView` and apply effects with `NosmaiTencentLive.effects`
 *    (all of Nosmai's React Native API is re-exported here).
 * 3. Broadcast with `NosmaiLiveBroadcaster`; watch with `NosmaiLiveViewer` and `NosmaiLiveViewerView`.
 */
export { NosmaiTencentLive } from './nosmaiTencentLive';
export { NosmaiLiveBroadcaster, type BroadcasterOptions } from './broadcaster';
export { NosmaiLiveViewer, type ViewerOptions } from './viewer';
export { NosmaiLiveViewerView, type NosmaiLiveViewerViewProps } from './NosmaiLiveViewerView';
export { NosmaiLiveCredentials, NosmaiLiveRoom } from './credentials';
export { useNosmaiLive } from './hooks';
export {
  NosmaiLiveVideo,
  defaultBitrates,
  resolutionLongSide,
  resolveVideoConfig,
  type NosmaiLiveResolution,
  type NosmaiLiveVideoConfig,
} from './videoConfig';
export {
  emptyStats,
  isActiveState,
  NosmaiLiveException,
  statsFromNative,
  type NosmaiLivePermissions,
  type NosmaiLiveState,
  type NosmaiLiveStats,
} from './types';
export type { NativeBridge, JoinArguments, NativeRtcEvent } from './nativeBridge';

// Nosmai's own API, so apps import everything from one place.
export { NosmaiCameraSdk, NosmaiCameraView } from '@nosmai/react-native-effects-sdk';
export type * from '@nosmai/react-native-effects-sdk';
