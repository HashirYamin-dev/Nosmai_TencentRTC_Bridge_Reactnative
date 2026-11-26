import type { JoinArguments, NativeBridge, NativeRtcEvent } from '../src/nativeBridge';
import { NosmaiLiveCredentials, NosmaiLiveRoom } from '../src/credentials';

export const flush = () => new Promise<void>(resolve => setImmediate(resolve));

export const goodCredentials = (userId = 'host_1') =>
  new NosmaiLiveCredentials({ sdkAppId: 1400000001, userId, userSig: 'sig' });
export const room = new NosmaiLiveRoom(1001);

export class NativeFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Records calls and plays the native side: `joined` after join, `left` after leave. */
export class FakeBridge implements NativeBridge {
  calls: string[] = [];
  joinArguments: JoinArguments | null = null;
  statsSample: unknown = null;
  private listeners = new Set<(event: NativeRtcEvent) => void>();

  constructor(
    public options: { camera?: boolean; microphone?: boolean; autoJoin?: boolean; joinError?: Error } = {},
  ) {}

  emit(event: NativeRtcEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  subscribe(listener: (event: NativeRtcEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  async prepare(): Promise<boolean> {
    this.calls.push('prepare');
    return true;
  }

  async requestPermissions() {
    this.calls.push('permissions');
    return { camera: this.options.camera !== false, microphone: this.options.microphone !== false };
  }

  async join(args: JoinArguments): Promise<void> {
    this.calls.push('join');
    this.joinArguments = args;
    if (this.options.joinError) throw this.options.joinError;
    if (this.options.autoJoin !== false) queueMicrotask(() => this.emit({ type: 'joined' }));
  }

  async leave(options: { endSession: boolean }): Promise<void> {
    this.calls.push(`leave:${options.endSession}`);
    queueMicrotask(() => this.emit({ type: 'left', reason: 'BySelf' }));
  }

  async setMicMuted(muted: boolean) {
    this.calls.push(`mic:${muted}`);
  }
  async setVideoMuted(muted: boolean) {
    this.calls.push(`video:${muted}`);
  }
  async setSpeakerMuted(muted: boolean) {
    this.calls.push(`speaker:${muted}`);
  }
  async setForeground(foreground: boolean) {
    this.calls.push(`foreground:${foreground}`);
  }
  async setMaxFps(fps: number) {
    this.calls.push(`fps:${fps}`);
  }
  async stats() {
    return this.statsSample;
  }
  async rtcVersion() {
    return '0.0.0-test';
  }
}
