import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

/** A session event from native code: `joined`, `left {reason}`, `reconnecting`, `error`, `remoteVideo`, ... */
export interface NativeRtcEvent {
  type: string;
  [key: string]: unknown;
}

/** Arguments of `join` (see NATIVE_CONTRACT.md). */
export interface JoinArguments {
  host: boolean;
  sdkAppId: number;
  userId: string;
  userSig: string;
  /** Numeric room; exactly one of `roomId` and `strRoomId` is set. */
  roomId?: number;
  strRoomId?: string;
  micMuted?: boolean;
  videoMuted?: boolean;
  speakerMuted?: boolean;
  /** Viewer: the broadcaster to watch; null: the first remote user with video. */
  hostUserId?: string | null;
  keepScreenOn: boolean;
  // Broadcaster only.
  publishAudio?: boolean;
  fps?: number;
  maxLongSide?: number;
  bitrateKbps?: number;
  minBitrateKbps?: number;
  adaptToThermalState?: boolean;
  adaptResolutionToNetwork?: boolean;
  transport?: string;
  flipVertical?: boolean;
}

/** Error shape of a rejected native promise. */
export interface NativeError {
  code: string;
  message: string;
}

export function asNativeError(error: unknown): NativeError {
  if (error && typeof error === 'object') {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return {
      code: typeof code === 'string' && code ? code : 'native_error',
      message: typeof message === 'string' && message ? message : String(error),
    };
  }
  return { code: 'native_error', message: String(error) };
}

/** Thin wrapper over the native module; replaceable in tests. */
export interface NativeBridge {
  /** Subscribes to session events; returns the unsubscribe function. */
  subscribe(listener: (event: NativeRtcEvent) => void): () => void;
  /** Android: registers the shared GL context Nosmai must join. Call before Nosmai initializes. */
  prepare(): Promise<boolean>;
  requestPermissions(options?: { camera?: boolean }): Promise<{ camera: boolean; microphone: boolean }>;
  /** Starts joining. Resolves when the request was accepted; `joined` follows. */
  join(args: JoinArguments): Promise<void>;
  /** Leaves the room; `left` follows if a session was active. */
  leave(options: { endSession: boolean }): Promise<void>;
  setMicMuted(muted: boolean): Promise<void>;
  setVideoMuted(muted: boolean): Promise<void>;
  setSpeakerMuted(muted: boolean): Promise<void>;
  setForeground(foreground: boolean): Promise<void>;
  setMaxFps(fps: number): Promise<void>;
  stats(): Promise<unknown>;
  rtcVersion(): Promise<string>;
}

/** The native module's surface (see NATIVE_CONTRACT.md). */
interface NativeModuleShape {
  prepare(): Promise<{ sharedContext?: boolean } | null>;
  requestPermissions(camera: boolean): Promise<{ camera?: boolean; microphone?: boolean } | null>;
  join(args: JoinArguments): Promise<unknown>;
  leave(endSession: boolean): Promise<unknown>;
  setMicMuted(muted: boolean): Promise<unknown>;
  setVideoMuted(muted: boolean): Promise<unknown>;
  setSpeakerMuted(muted: boolean): Promise<unknown>;
  setForeground(foreground: boolean): Promise<unknown>;
  setMaxFps(fps: number): Promise<unknown>;
  stats(): Promise<unknown>;
  version(): Promise<{ rtc?: string } | null>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export const EVENT_NAME = 'NosmaiTencentLiveEvent';

function nativeModule(): NativeModuleShape {
  const module = NativeModules.NosmaiTencentLive as NativeModuleShape | undefined;
  if (!module) {
    throw new Error(
      `react-native-nosmai-tencent-live is not linked on ${Platform.OS}. Rebuild the native app ` +
        '(it cannot run in Expo Go) and check that autolinking found the library.',
    );
  }
  return module;
}

class DefaultNativeBridge implements NativeBridge {
  private emitter: NativeEventEmitter | null = null;

  subscribe(listener: (event: NativeRtcEvent) => void): () => void {
    this.emitter ??= new NativeEventEmitter(nativeModule());
    const subscription = this.emitter.addListener(EVENT_NAME, (raw: unknown) => {
      if (raw && typeof raw === 'object') listener(raw as NativeRtcEvent);
    });
    return () => subscription.remove();
  }

  async prepare(): Promise<boolean> {
    const result = await nativeModule().prepare();
    return result?.sharedContext === true;
  }

  async requestPermissions(options: { camera?: boolean } = {}) {
    const result = await nativeModule().requestPermissions(options.camera !== false);
    return { camera: result?.camera === true, microphone: result?.microphone === true };
  }

  async join(args: JoinArguments): Promise<void> {
    await nativeModule().join(args);
  }

  async leave(options: { endSession: boolean }): Promise<void> {
    await nativeModule().leave(options.endSession);
  }

  async setMicMuted(muted: boolean): Promise<void> {
    await nativeModule().setMicMuted(muted);
  }

  async setVideoMuted(muted: boolean): Promise<void> {
    await nativeModule().setVideoMuted(muted);
  }

  async setSpeakerMuted(muted: boolean): Promise<void> {
    await nativeModule().setSpeakerMuted(muted);
  }

  async setForeground(foreground: boolean): Promise<void> {
    await nativeModule().setForeground(foreground);
  }

  async setMaxFps(fps: number): Promise<void> {
    await nativeModule().setMaxFps(fps);
  }

  stats(): Promise<unknown> {
    return nativeModule().stats();
  }

  async rtcVersion(): Promise<string> {
    const result = await nativeModule().version();
    return result?.rtc ?? '';
  }
}

export const defaultBridge: NativeBridge = new DefaultNativeBridge();
