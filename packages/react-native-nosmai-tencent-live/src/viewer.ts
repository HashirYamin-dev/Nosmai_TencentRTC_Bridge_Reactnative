import { LiveClient, type LiveClientOptions } from './liveClient';
import { type JoinArguments } from './nativeBridge';
import { type NosmaiLiveState } from './types';
import type { RtcLiveSession } from './rtcLiveSession';

export interface ViewerOptions extends LiveClientOptions {
  /** The broadcaster to watch, by user ID. When omitted: the first user in the room whose video starts. */
  hostUserId?: string;
}

/**
 * Watches a broadcaster in a Tencent RTC room. Viewers do not need Nosmai or a Nosmai license: effects are already
 * part of the received video.
 *
 * ```tsx
 * const viewer = new NosmaiLiveViewer({
 *   credentials: new NosmaiLiveCredentials({ sdkAppId, userId: 'viewer_7', userSig }),
 *   room: new NosmaiLiveRoom(1001),
 * });
 * await viewer.start();
 * // render: <NosmaiLiveViewerView viewer={viewer} />
 * ```
 */
export class NosmaiLiveViewer extends LiveClient {
  readonly hostUserId?: string;
  protected readonly broadcaster = false;
  private _speakerMuted = false;

  constructor(options: ViewerOptions) {
    super(options);
    this.hostUserId = options.hostUserId;
  }

  get warning(): string | null {
    return this.rtc?.warning ?? null;
  }

  get speakerMuted(): boolean {
    return this._speakerMuted;
  }

  /** True while the broadcaster's video is on screen. */
  get hasVideo(): boolean {
    return this.rtc?.remoteVideo ?? false;
  }

  /** The broadcaster being watched (user ID), once one is found. */
  get watchingUserId(): string | null {
    return this.rtc?.remoteUserId ?? null;
  }

  /** True when the live ended because the broadcaster left the room. */
  get endedByHost(): boolean {
    return this.rtc?.endedByHost ?? false;
  }

  setSpeakerMuted(muted: boolean): void {
    this._speakerMuted = muted;
    this.rtc?.setSpeakerMuted(muted);
    this.notifyChange();
  }

  protected async preflight(): Promise<void> {
    // Viewers only play: no camera or microphone permission is needed.
  }

  protected joinArguments(): JoinArguments {
    return {
      host: false,
      sdkAppId: this.credentials.sdkAppId,
      userId: this.credentials.userId,
      userSig: this.credentials.userSig,
      ...(this.room.numericId != null ? { roomId: this.room.numericId } : { strRoomId: this.room.name }),
      speakerMuted: this._speakerMuted,
      hostUserId: this.hostUserId ?? null,
      keepScreenOn: this.keepScreenOn,
    };
  }

  protected deriveState(rtc: RtcLiveSession): NosmaiLiveState {
    if (!rtc.joined) return 'connecting';
    if (!rtc.foreground) return 'paused';
    if (rtc.reconnecting) return 'reconnecting';
    return rtc.remoteVideo ? 'live' : 'waitingForHost';
  }
}
