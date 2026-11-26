import { asNativeError, type JoinArguments, type NativeBridge, type NativeRtcEvent } from './nativeBridge';
import { Notifier } from './notifier';
import { emptyStats, statsFromNative, type NosmaiLiveStats } from './types';

export interface RtcLiveSessionOptions {
  bridge: NativeBridge;
  isHost: boolean;
  joinArguments: JoinArguments;
  joinTimeoutMs?: number;
  leaveTimeoutMs?: number;
  firstFrameTimeoutMs?: number;
  statsIntervalMs?: number;
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  settled: boolean;
}

function deferred(): Deferred {
  const d = { settled: false } as Deferred;
  d.promise = new Promise<void>((resolve, reject) => {
    d.resolve = () => {
      d.settled = true;
      resolve();
    };
    d.reject = (error: Error) => {
      d.settled = true;
      reject(error);
    };
  });
  return d;
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * One Tencent RTC room session for a broadcaster or a viewer. TRTC runs natively; its outcomes arrive as events
 * from the native module, and this class turns them into flags the broadcaster and viewer map to states.
 */
export class RtcLiveSession extends Notifier {
  readonly bridge: NativeBridge;
  readonly isHost: boolean;
  private readonly joinArguments: JoinArguments;
  private readonly joinTimeoutMs: number;
  private readonly leaveTimeoutMs: number;
  private readonly firstFrameTimeoutMs: number;
  private readonly statsIntervalMs: number;

  private unsubscribe: (() => void) | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private frameTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private leftSignal: Deferred | null = null;
  private closePromise: Promise<void> | null = null;
  private nativeActive = false;
  private started = false;
  private disposed = false;
  private _foreground = true;
  private readonly enteredSignal = deferred();

  joined = false;
  reconnecting = false;
  closing = false;
  closed = false;
  /** Broadcaster: Nosmai frames are flowing into Tencent RTC. */
  sending = false;
  /** Viewer: the watched broadcaster's video is on screen. */
  remoteVideo = false;
  /** Viewer: the broadcaster being watched. */
  remoteUserId: string | null = null;
  /** Viewer: the broadcaster left the room, which ends the live. */
  endedByHost = false;
  error: string | null = null;
  warning: string | null = null;
  stats: NosmaiLiveStats = emptyStats;
  /** The native error code for `error`, when it came from native code. */
  failureCode: string | null = null;

  constructor(options: RtcLiveSessionOptions) {
    super();
    this.bridge = options.bridge;
    this.isHost = options.isHost;
    this.joinArguments = options.joinArguments;
    this.joinTimeoutMs = options.joinTimeoutMs ?? 25_000;
    this.leaveTimeoutMs = options.leaveTimeoutMs ?? 5_000;
    this.firstFrameTimeoutMs = options.firstFrameTimeoutMs ?? 15_000;
    this.statsIntervalMs = options.statsIntervalMs ?? 1_000;
    // Callers that never await `entered` must not see an unhandled rejection.
    this.enteredSignal.promise.catch(() => {});
  }

  get foreground(): boolean {
    return this._foreground;
  }

  /** Resolves when the room is joined, or rejects with an error if it fails first. */
  get entered(): Promise<void> {
    return this.enteredSignal.promise;
  }

  async start(): Promise<void> {
    if (this.started || this.closing || this.disposed) return;
    this.started = true;
    this.unsubscribe = this.bridge.subscribe(event => this.onEvent(event));
    this.joinTimer = setTimeout(() => {
      this.fail(
        'Joining the Tencent RTC room timed out. Check the network, the SDKAppID, and that the UserSig was signed ' +
          'for this userId with your SDKSecretKey and has not expired.',
      );
    }, this.joinTimeoutMs);
    try {
      await this.bridge.join(this.joinArguments);
      if (this.closing) return;
      this.nativeActive = true;
    } catch (e) {
      const error = asNativeError(e);
      this.fail(error.message, error.code);
    }
  }

  private onEvent(event: NativeRtcEvent): void {
    if (this.disposed || this.closed) return;
    switch (event.type) {
      case 'joined':
        if (this.closing) return;
        this.clearTimer(this.joinTimer);
        this.joinTimer = null;
        this.joined = true;
        this.reconnecting = false;
        if (!this.enteredSignal.settled) this.enteredSignal.resolve();
        this.statsTimer ??= setInterval(() => {
          void this.refreshStats();
        }, this.statsIntervalMs);
        if (this.isHost) this.watchFirstFrame();
        break;
      case 'left': {
        this.nativeActive = false;
        this.joined = false;
        this.sending = false;
        this.remoteVideo = false;
        if (this.leftSignal && !this.leftSignal.settled) this.leftSignal.resolve();
        if (this.closing) break;
        const reason = event.reason == null ? 'Unknown' : String(event.reason);
        this.fail(
          reason === 'Kicked'
            ? 'Removed from the room. Another device may have logged in with the same userId.'
            : reason === 'RoomDismissed'
              ? 'The room was dismissed.'
              : `Left the Tencent RTC room (${reason}).`,
        );
        break;
      }
      case 'reconnecting':
        if (this.closing) return;
        this.reconnecting = true;
        break;
      case 'reconnected':
        this.reconnecting = false;
        break;
      case 'error':
        if (event.fatal === true) {
          this.fail(event.message == null ? `Tencent RTC error ${String(event.code)}.` : String(event.message));
          return;
        }
        this.warning = event.message == null ? null : String(event.message);
        break;
      case 'warning':
        this.warning = event.message == null ? null : String(event.message);
        break;
      case 'remoteVideo':
        this.remoteUserId = event.userId == null ? null : String(event.userId);
        this.remoteVideo = event.on === true;
        if (this.remoteVideo) this.warning = null;
        break;
      case 'remoteLeft':
        // The broadcaster left the room: the live is over for this viewer.
        if (this.isHost || this.closing) return;
        this.endedByHost = true;
        void this.close();
        break;
      case 'sending':
        this.sending = event.on === true;
        break;
      default:
        return;
    }
    this.notify();
  }

  private async refreshStats(): Promise<void> {
    if (this.closing || this.disposed) return;
    try {
      const next = statsFromNative(await this.bridge.stats());
      if (this.closing || this.disposed) return;
      this.stats = next;
      // Media flowing again after a drop is recovery, even if the native side missed the event.
      const flowing = this.isHost ? next.framesSent > 0 && next.sendFps > 0 : next.fps > 0;
      if (this.reconnecting && flowing) this.reconnecting = false;
      if (this.isHost && next.framesSent > 0) this.clearTimer(this.frameTimer);
      this.notify();
    } catch {
      /* Stats must never break the session. */
    }
  }

  private watchFirstFrame(): void {
    this.clearTimer(this.frameTimer);
    this.frameTimer = setTimeout(() => {
      if (this.closing || !this._foreground || this.stats.framesSent > 0) return;
      this.warning = 'No video sent yet. Keep the Nosmai camera preview on screen.';
      this.notify();
    }, this.firstFrameTimeoutMs);
  }

  setMicMuted(muted: boolean): void {
    this.send(() => this.bridge.setMicMuted(muted));
  }

  setVideoMuted(muted: boolean): void {
    this.send(() => this.bridge.setVideoMuted(muted));
  }

  setSpeakerMuted(muted: boolean): void {
    this.send(() => this.bridge.setSpeakerMuted(muted));
  }

  setForeground(foreground: boolean): void {
    if (this.closing || this._foreground === foreground) return;
    this._foreground = foreground;
    this.send(() => this.bridge.setForeground(foreground));
    this.notify();
  }

  private send(call: () => Promise<void>): void {
    if (this.closing || this.disposed) return;
    call().catch(e => {
      this.warning = asNativeError(e).message;
      this.notify();
    });
  }

  private fail(message: string, code?: string): void {
    if (this.closing || this.disposed) return;
    this.error = message;
    this.failureCode = code ?? null;
    if (!this.enteredSignal.settled) this.enteredSignal.reject(new Error(message));
    this.notify();
    void this.close();
  }

  close(): Promise<void> {
    this.closePromise ??= this.doClose();
    return this.closePromise;
  }

  private async doClose(): Promise<void> {
    this.closing = true;
    this.clearTimer(this.joinTimer);
    this.clearTimer(this.frameTimer);
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = null;
    if (!this.enteredSignal.settled) {
      this.enteredSignal.reject(new Error(this.error ?? 'The session was closed.'));
    }
    this.notify();
    if (this.nativeActive || (this.started && !this.joined && this.error == null)) {
      const signal = (this.leftSignal = deferred());
      try {
        await this.bridge.leave({ endSession: false });
        if (this.nativeActive) await withTimeout(signal.promise, this.leaveTimeoutMs);
      } catch {
        this.warning = 'Tencent RTC did not confirm leaving the room.';
      }
    }
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.nativeActive = false;
    this.joined = false;
    this.sending = false;
    this.remoteVideo = false;
    this.closed = true;
    this.notify();
  }

  protected override notify(): void {
    if (!this.disposed) super.notify();
  }

  dispose(): void {
    void this.close();
    this.disposed = true;
  }

  private clearTimer(timer: ReturnType<typeof setTimeout> | null): void {
    if (timer) clearTimeout(timer);
  }
}
