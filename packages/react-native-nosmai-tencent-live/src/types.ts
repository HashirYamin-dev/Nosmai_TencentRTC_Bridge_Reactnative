/** Where a broadcaster or viewer is in its lifecycle. */
export type NosmaiLiveState =
  /** Created, `start` not called yet. */
  | 'idle'
  /** Joining the room. */
  | 'connecting'
  /** Viewer only: in the room, no broadcaster video yet. */
  | 'waitingForHost'
  /** Broadcaster: video is being sent. Viewer: the broadcaster's video is playing. */
  | 'live'
  /** The network dropped; Tencent RTC is reconnecting automatically. */
  | 'reconnecting'
  /** Paused because the app is in the background. */
  | 'paused'
  /** Leaving the session. */
  | 'stopping'
  /** Left the room normally (or, for a viewer, the broadcaster left). */
  | 'stopped'
  /** Stopped because of an error; see `error`. */
  | 'failed';

/** True while a room is joined or being joined. */
export function isActiveState(state: NosmaiLiveState): boolean {
  return (
    state === 'connecting' ||
    state === 'waitingForHost' ||
    state === 'live' ||
    state === 'reconnecting' ||
    state === 'paused'
  );
}

/** Camera and microphone permission state. */
export interface NosmaiLivePermissions {
  camera: boolean;
  microphone: boolean;
  allGranted: boolean;
}

/** Thrown for configuration and setup problems the app can fix. */
export class NosmaiLiveException extends Error {
  /** Stable identifier, e.g. `invalid_token` or `permission_denied`. */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'NosmaiLiveException';
    this.code = code;
  }

  toString(): string {
    return `NosmaiLiveException(${this.code}): ${this.message}`;
  }
}

/**
 * Live quality numbers, refreshed about once per second while active. Every value is measured, either by Tencent
 * RTC or by the library's frame pipeline.
 */
export interface NosmaiLiveStats {
  /** Encoded (broadcaster) or decoded (viewer) video size. */
  width: number;
  height: number;
  /** Frame rate Tencent RTC sends (broadcaster) or receives (viewer). */
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  /** Round trip to Tencent. */
  rttMs: number;
  /** Packet loss sending to / receiving from Tencent, in percent. */
  upLossPercent: number;
  downLossPercent: number;
  /** Tencent's network quality: `Excellent`, `Good`, `Poor`, `Bad`, `VeryBad`, `Down` or `Unknown`. */
  network: string;
  /** Other users in the room. */
  participants: number;
  /** Broadcaster only: processed frames Nosmai delivered. */
  framesFromNosmai: number;
  /** Broadcaster only: frames handed to Tencent. */
  framesSent: number;
  /** Broadcaster only: frames skipped because the pipeline was busy. */
  framesDropped: number;
  /** Broadcaster only: frames per second Nosmai rendered (the preview's frame rate). */
  nosmaiFps: number;
  /** Broadcaster only: frames per second handed to Tencent. */
  sendFps: number;
  /** Broadcaster only: average time to prepare a Nosmai frame for Tencent (0 on the zero-copy GPU path). */
  convertMs: number;
  /** Broadcaster only: `texture` (GPU, zero copy) or `i420` (Nosmai CPU frames). */
  transport: string;
  /** Broadcaster only: why the pipeline fell back or dropped frames, if it did. */
  pipelineNote: string;
  /** This app's CPU use, as a percent of one core. */
  cpuPercent: number;
  /** This app's resident memory. */
  memoryMb: number;
}

export const emptyStats: NosmaiLiveStats = Object.freeze({
  width: 0,
  height: 0,
  fps: 0,
  videoBitrateKbps: 0,
  audioBitrateKbps: 0,
  rttMs: 0,
  upLossPercent: 0,
  downLossPercent: 0,
  network: '',
  participants: 0,
  framesFromNosmai: 0,
  framesSent: 0,
  framesDropped: 0,
  nosmaiFps: 0,
  sendFps: 0,
  convertMs: 0,
  transport: '',
  pipelineNote: '',
  cpuPercent: 0,
  memoryMb: 0,
});

type RawMap = Record<string, unknown>;

/** Parses the native stats sample (`{rtc, source, process}`). */
export function statsFromNative(raw: unknown): NosmaiLiveStats {
  const root: RawMap = raw && typeof raw === 'object' ? (raw as RawMap) : {};
  const part = (key: string): RawMap => {
    const value = root[key];
    return value && typeof value === 'object' ? (value as RawMap) : {};
  };
  const rtc = part('rtc');
  const source = part('source');
  const processInfo = part('process');
  const num = (m: RawMap, k: string): number => {
    const v = m[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const int = (m: RawMap, k: string): number => Math.round(num(m, k));
  const text = (m: RawMap, k: string): string => (m[k] == null ? '' : String(m[k]));
  return {
    width: int(rtc, 'width'),
    height: int(rtc, 'height'),
    fps: int(rtc, 'fps'),
    videoBitrateKbps: int(rtc, 'videoBitrateKbps'),
    audioBitrateKbps: int(rtc, 'audioBitrateKbps'),
    rttMs: int(rtc, 'rttMs'),
    upLossPercent: num(rtc, 'upLossPercent'),
    downLossPercent: num(rtc, 'downLossPercent'),
    network: text(rtc, 'network'),
    participants: int(rtc, 'participants'),
    framesFromNosmai: int(source, 'framesIn'),
    framesSent: int(source, 'sent'),
    framesDropped: int(source, 'dropped'),
    nosmaiFps: num(source, 'inputFps'),
    sendFps: num(source, 'txFps'),
    convertMs: num(source, 'convertMsAvg'),
    transport: text(source, 'transport'),
    pipelineNote: text(source, 'lastError'),
    cpuPercent: num(processInfo, 'cpuPercent'),
    memoryMb: num(processInfo, 'rssMb'),
  };
}
