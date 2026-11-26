import React, { type ComponentType, type ReactNode } from 'react';
import { requireNativeComponent, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { useNosmaiLive } from './hooks';
import type { NosmaiLiveViewer } from './viewer';

interface NativeProps extends ViewProps {
  debugTag?: string;
}

/**
 * Resolved on first render, so importing the library never needs the native view. React Native refuses a
 * second registration of the same view name (it happens on remounts and Fast Refresh), so the component is
 * cached on `globalThis`.
 */
function nativeVideo(): ComponentType<NativeProps> {
  const cache = globalThis as { __nosmaiTencentRemoteVideo?: ComponentType<NativeProps> };
  return (cache.__nosmaiTencentRemoteVideo ??= requireNativeComponent<NativeProps>('NosmaiTencentRemoteVideoView'));
}

export interface NosmaiLiveViewerViewProps {
  viewer: NosmaiLiveViewer;
  /** Shown until the broadcaster's video is on screen. */
  placeholder?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders the video a `NosmaiLiveViewer` receives, through Tencent's own renderer. It fills the space it
 * is given (the whole 9:16 frame is shown, letterboxed if the box has another shape).
 */
export function NosmaiLiveViewerView({ viewer, placeholder, style }: NosmaiLiveViewerViewProps) {
  useNosmaiLive(viewer);
  const NativeVideo = nativeVideo();
  return (
    <View style={[styles.fill, style]}>
      <NativeVideo style={StyleSheet.absoluteFill} />
      {viewer.hasVideo || placeholder == null ? null : (
        <View style={styles.placeholder} pointerEvents="none">
          {placeholder}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  placeholder: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
});
