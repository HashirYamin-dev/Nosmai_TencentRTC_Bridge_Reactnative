import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';

import { NosmaiLiveCredentials, NosmaiLiveRoom } from './credentials';
import { defaultBridge, type JoinArguments, type NativeBridge } from './nativeBridge';
import { Notifier } from './notifier';
import { emptyStats, isActiveState, NosmaiLiveException, type NosmaiLiveState, type NosmaiLiveStats } from './types';
import { RtcLiveSession } from './rtcLiveSession';

export interface LiveClientOptions {
  credentials: NosmaiLiveCredentials;
  room: NosmaiLiveRoom;
  /** Pause in the background and resume in the foreground. Default true. */
  handleAppLifecycle?: boolean;
  /** Keep the screen awake while live. Default true. */
  keepScreenOn?: boolean;
  /** @internal Tests only. */
  bridge?: NativeBridge;
  /** @internal Tests only. */
  statsIntervalMs?: number;
  /** @internal Tests only. */
  joinTimeoutMs?: number;
  /** @internal Tests only. */
  clock?: () => Date;
}

/**
 * What a broadcaster and a viewer share: validation, the session, the state machine, shutdown and the
 * app lifecycle. Subclasses add their own join arguments, preflight checks and state mapping.
 */
export abstract class LiveClient extends Notifier {
  readonly credentials: NosmaiLiveCredentials;
  readonly room: NosmaiLiveRoom;
  readonly handleAppLifecycle: boolean;
  readonly keepScreenOn: boolean;

  protected readonly bridge: NativeBridge;
  protected readonly statsIntervalMs: number;
  protected readonly joinTimeoutMs: number;
  protected readonly clock: () => Date;
  protected rtc: RtcLiveSession | null = null;
  protected stopPromise: Promise<void> | null = null;
  protected disposed = false;

  private _state: NosmaiLiveState = 'idle';
  private _error: string | null = null;
  private appStateSubscription: NativeEventSubscription | null = null;

  protected constructor(options: LiveClientOptions) {
    super();
    this.credentials = options.credentials;
    this.room = options.room;
    this.handleAppLifecycle = options.handleAppLifecycle ?? true;
    this.keepScreenOn = options.keepScreenOn ?? true;
    this.bridge = options.bridge ?? defaultBridge;
    this.statsIntervalMs = options.statsIntervalMs ?? 1_000;
    this.joinTimeoutMs = options.joinTimeoutMs ?? 25_000;
    this.clock = options.clock ?? (() => new Date());
  }

  protected abstract readonly broadcaster: boolean;
  /** Checks that must pass before contacting Tencent (initialization, permissions). Throws `NosmaiLiveException`. */
  protected abstract preflight(): Promise<void>;
  protected abstract joinArguments(): JoinArguments;
  protected abstract deriveState(rtc: RtcLiveSession): NosmaiLiveState;
  
  get state(): NosmaiLiveState {
    return this._state;
  }

  get stats(): NosmaiLiveStats {
    return this.rtc?.stats ?? emptyStats;
  }

  /** Why the session failed, when `state` is `failed`. */
  get error(): string | null {
    return this._error;
  }

  /** Whether a session is joined or being joined. */
  get isActive(): boolean {
    return isActiveState(this._state);
  }

  /** Joins the room. Resolves once joined; rejects with `NosmaiLiveException` on failure. */
  async start(): Promise<void> {
    if (this._state !== 'idle') {
      throw new Error(`A ${this.broadcaster ? 'broadcaster' : 'viewer'} can be started once; create a new one.`);
    }
    this.setState('connecting');
    try {
      const roomProblem = this.room.validate();
      if (roomProblem) throw new NosmaiLiveException('invalid_config', roomProblem);
      const credentialsProblem = this.credentials.validate();
      if (credentialsProblem) throw new NosmaiLiveException('invalid_credentials', credentialsProblem);
      await this.preflight();
      this.throwIfStopped();

      const rtc = new RtcLiveSession({
        bridge: this.bridge,
        isHost: this.broadcaster,
        statsIntervalMs: this.statsIntervalMs,
        joinTimeoutMs: this.joinTimeoutMs,
        joinArguments: this.joinArguments(),
      });
      this.rtc = rtc;
      rtc.addListener(this.onSessionChanged);
      if (this.handleAppLifecycle) {
        this.appStateSubscription = AppState.addEventListener('change', state => this.handleAppState(state));
      }
      await rtc.start();
      await rtc.entered;
      this.throwIfStopped();
      this.onSessionChanged();
    } catch (e) {
      const failure = this.rtc?.error ?? null;
      const code = e instanceof NosmaiLiveException ? e.code : (this.rtc?.failureCode ?? 'start_failed');
      const message = e instanceof NosmaiLiveException ? e.message : (failure ?? (e instanceof Error ? e.message : String(e)));
      await (this.stopPromise ??= this.shutdown(message));
      throw new NosmaiLiveException(code, message);
    }
  }

  /** Leaves the room. Safe to call at any time and more than once. */
  stop(): Promise<void> {
    return (this.stopPromise ??= this.shutdown());
  }

  /** Cancels the lifecycle subscription and leaves; call when the owner goes away. */
  dispose(): void {
    void this.stop();
    this.disposed = true;
  }

  /**
   * Called when the app moves between foreground and background (wired to `AppState` unless
   * `handleAppLifecycle` is false; public so tests and custom lifecycles can drive it).
   */
  handleAppState(next: AppStateStatus): void {
    const rtc = this.rtc;
    if (!rtc) return;
    if (next === 'active') rtc.setForeground(true);
    else if (next === 'background') rtc.setForeground(false);
  }

  protected throwIfStopped(): void {
    if (this.stopPromise || this.disposed) {
      throw new NosmaiLiveException('stopped', `The ${this.broadcaster ? 'broadcast' : 'viewer'} was stopped while starting.`);
    }
    const failure = this.rtc?.error;
    if (failure) throw new NosmaiLiveException(this.rtc?.failureCode ?? 'start_failed', failure);
  }

  protected readonly onSessionChanged = (): void => {
    const rtc = this.rtc;
    if (!rtc || this.stopPromise) return;
    if (rtc.error != null) {
      this._error = rtc.error;
      this.stopPromise ??= this.shutdown(rtc.error);
      return;
    }
    if (!this.broadcaster && rtc.endedByHost) {
      this.stopPromise ??= this.shutdown();
      return;
    }
    this.setState(this.deriveState(rtc));
  };

  protected setState(next: NosmaiLiveState): void {
    this._state = next;
    this.notifyChange();
  }

  protected notifyChange(): void {
    if (!this.disposed) this.notify();
  }

  private async shutdown(failure?: string): Promise<void> {
    if (failure != null) this._error = failure;
    if (this._state !== 'idle') this.setState('stopping');
    this.appStateSubscription?.remove();
    this.appStateSubscription = null;
    const rtc = this.rtc;
    if (rtc) {
      rtc.removeListener(this.onSessionChanged);
      try {
        await rtc.close();
      } catch {
        /* Best effort. */
      }
      this._error ??= rtc.error;
      rtc.dispose();
    }
    this.setState(this._error != null ? 'failed' : 'stopped');
  }
}
