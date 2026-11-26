import { type JoinArguments } from './nativeBridge';
import { NosmaiTencentLive } from './nosmaiTencentLive';
import { LiveClient, type LiveClientOptions } from './liveClient';
import { NosmaiLiveException, type NosmaiLiveState } from './types';
import { resolutionLongSide, resolveVideoConfig, type NosmaiLiveVideoConfig } from './videoConfig';
import { defaultBitrates } from './videoConfig';
import type { RtcLiveSession } from './rtcLiveSession';

export interface BroadcasterOptions extends LiveClientOptions {
  /** Defaults to `NosmaiLiveVideo.standard` (540p, 24 FPS). */
  video?: Partial<NosmaiLiveVideoConfig>;
  /** Publish the microphone along with the video. Default true. */
  publishAudio?: boolean;
  /** @internal Tests only. */
  nosmaiReady?: () => boolean;
  /** @internal Tests only. */
  switchCamera?: () => Promise<boolean>;
}

/**
 * Publishes the Nosmai camera, with every applied effect, to a Tencent RTC room.
 *
 * Show a `NosmaiCameraView` on the same screen; Nosmai owns the camera and whatever the preview shows is what
 * viewers receive.
 *
 * ```ts
 * const live = new NosmaiLiveBroadcaster({
 *   credentials: new NosmaiLiveCredentials({ sdkAppId, userId: 'host_1', userSig }),
 *   room: new NosmaiLiveRoom(1001),
 * });
 * await live.start();
 * // ... apply effects with NosmaiTencentLive.effects ...
 * await live.stop();
 * ```
 */
export class NosmaiLiveBroadcaster extends LiveClient {
  readonly video: NosmaiLiveVideoConfig;
  readonly publishAudio: boolean;
  protected readonly broadcaster = true;

  private readonly nosmaiReady: () => boolean;
  private readonly switchCameraImpl: () => Promise<boolean>;
  private _micMuted = false;
  private _videoMuted = false;

  constructor(options: BroadcasterOptions) {
    super(options);
    this.video = resolveVideoConfig(options.video);
    this.publishAudio = options.publishAudio ?? true;
    this.nosmaiReady = options.nosmaiReady ?? (() => NosmaiTencentLive.isInitialized);
    this.switchCameraImpl = options.switchCamera ?? (() => NosmaiTencentLive.effects.switchCamera());
  }

  get isLive(): boolean {
    return this.state === 'live';
  }

  get micMuted(): boolean {
    return this._micMuted || !this.publishAudio;
  }

  get videoMuted(): boolean {
    return this._videoMuted;
  }

  /** A non-fatal problem worth showing, such as a slow first frame. */
  get warning(): string | null {
    const rtc = this.rtc;
    if (!rtc) return null;
    if (rtc.warning != null) return rtc.warning;
    return rtc.stats.pipelineNote.length === 0 ? null : rtc.stats.pipelineNote;
  }

  setMicMuted(muted: boolean): void {
    if (!this.publishAudio) return;
    this._micMuted = muted;
    this.rtc?.setMicMuted(muted);
    this.notifyChange();
  }

  /** Stops sending video while muted; audio and the room stay. */
  setVideoMuted(muted: boolean): void {
    this._videoMuted = muted;
    this.rtc?.setVideoMuted(muted);
    this.notifyChange();
  }

  /** Switches between front and back cameras. The stream continues. */
  switchCamera(): Promise<boolean> {
    return this.switchCameraImpl();
  }

  /** Changes the published frame rate (1-30) without restarting. */
  setMaxFps(fps: number): Promise<void> {
    return this.bridge.setMaxFps(Math.min(30, Math.max(1, Math.round(fps))));
  }

  protected async preflight(): Promise<void> {
    if (!this.nosmaiReady()) {
      throw new NosmaiLiveException('not_initialized', 'Call NosmaiTencentLive.initialize before starting a broadcast.');
    }
    const permissions = await this.bridge.requestPermissions();
    if (!permissions.camera) {
      throw new NosmaiLiveException('permission_denied', 'Camera access is required to broadcast.');
    }
    if (this.publishAudio && !permissions.microphone) {
      throw new NosmaiLiveException(
        'permission_denied',
        'Microphone access is required to broadcast with audio. Pass publishAudio: false to broadcast video only.',
      );
    }
  }

  protected joinArguments(): JoinArguments {
    const [defaultBitrate, defaultMin] = defaultBitrates[this.video.resolution];
    return {
      host: true,
      sdkAppId: this.credentials.sdkAppId,
      userId: this.credentials.userId,
      userSig: this.credentials.userSig,
      ...(this.room.numericId != null ? { roomId: this.room.numericId } : { strRoomId: this.room.name }),
      micMuted: this.micMuted,
      videoMuted: this._videoMuted,
      keepScreenOn: this.keepScreenOn,
      publishAudio: this.publishAudio,
      fps: this.video.fps,
      maxLongSide: resolutionLongSide[this.video.resolution],
      bitrateKbps: this.video.bitrateKbps ?? defaultBitrate,
      minBitrateKbps: this.video.minBitrateKbps ?? defaultMin,
      adaptToThermalState: this.video.adaptToThermalState,
      adaptResolutionToNetwork: this.video.adaptResolutionToNetwork,
    };
  }

  protected deriveState(rtc: RtcLiveSession): NosmaiLiveState {
    if (!rtc.joined) return 'connecting';
    if (!rtc.foreground) return 'paused';
    if (rtc.reconnecting) return 'reconnecting';
    if (rtc.sending || this._videoMuted) return 'live';
    return 'connecting';
  }
}
