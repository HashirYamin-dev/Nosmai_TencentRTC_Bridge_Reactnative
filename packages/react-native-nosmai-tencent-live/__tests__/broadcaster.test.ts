import { NosmaiLiveBroadcaster } from '../src/broadcaster';
import { NosmaiLiveCredentials, NosmaiLiveRoom } from '../src/credentials';
import { NosmaiLiveException, type NosmaiLiveState } from '../src/types';
import { NosmaiLiveVideo } from '../src/videoConfig';
import { FakeBridge, flush, goodCredentials, NativeFailure, room } from './fakes';

function broadcaster(
  bridge: FakeBridge,
  options: { credentials?: NosmaiLiveCredentials; ready?: boolean; publishAudio?: boolean; room?: NosmaiLiveRoom } = {},
) {
  return new NosmaiLiveBroadcaster({
    credentials: options.credentials ?? goodCredentials(),
    room: options.room ?? room,
    video: NosmaiLiveVideo.hd,
    publishAudio: options.publishAudio,
    bridge,
    nosmaiReady: () => options.ready ?? true,
    statsIntervalMs: 86_400_000,
    handleAppLifecycle: false,
  });
}

const rejectsWithCode = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toMatchObject({ name: 'NosmaiLiveException', code });

test('joins, goes live once frames flow into TRTC, and leaves on stop', async () => {
  const bridge = new FakeBridge();
  const live = broadcaster(bridge);
  const states: NosmaiLiveState[] = [];
  live.addListener(() => states.push(live.state));

  await live.start();
  expect(live.state).toBe('connecting');
  expect(bridge.joinArguments).toMatchObject({
    host: true, sdkAppId: 1400000001, userId: 'host_1', userSig: 'sig', roomId: 1001,
    maxLongSide: 1280, fps: 30, bitrateKbps: 1800, minBitrateKbps: 600, micMuted: false,
    adaptResolutionToNetwork: true, publishAudio: true,
  });
  expect(bridge.joinArguments).not.toHaveProperty('strRoomId');

  bridge.emit({ type: 'sending', on: true });
  expect(live.state).toBe('live');
  expect(live.isLive).toBe(true);

  await live.stop();
  expect(bridge.calls).toContain('leave:false');
  expect(live.state).toBe('stopped');
  expect(live.error).toBeNull();
  expect(states.indexOf('connecting')).toBeLessThan(states.indexOf('live'));
  expect(states.indexOf('live')).toBeLessThan(states.indexOf('stopped'));
  expect(bridge.listenerCount).toBe(0);
});

test('a named room is passed as strRoomId', async () => {
  const bridge = new FakeBridge();
  const live = broadcaster(bridge, { room: NosmaiLiveRoom.named('studio-7') });
  await live.start();
  expect(bridge.joinArguments).toMatchObject({ strRoomId: 'studio-7' });
  expect(bridge.joinArguments).not.toHaveProperty('roomId');
  await live.stop();
});

test('rejects bad credentials or room before contacting Tencent', async () => {
  const bridge = new FakeBridge();
  const bad = new NosmaiLiveCredentials({ sdkAppId: 1, userId: 'has space', userSig: 's' });
  await rejectsWithCode(broadcaster(bridge, { credentials: bad }).start(), 'invalid_credentials');
  await rejectsWithCode(broadcaster(bridge, { room: new NosmaiLiveRoom(0) }).start(), 'invalid_config');
  expect(bridge.calls).not.toContain('join');
});

test('requires NosmaiTencentLive.initialize', async () => {
  await rejectsWithCode(broadcaster(new FakeBridge(), { ready: false }).start(), 'not_initialized');
});

test('needs the microphone only when publishing audio', async () => {
  await rejectsWithCode(broadcaster(new FakeBridge({ microphone: false })).start(), 'permission_denied');
  await rejectsWithCode(broadcaster(new FakeBridge({ camera: false })).start(), 'permission_denied');
  const bridge = new FakeBridge({ microphone: false });
  const live = broadcaster(bridge, { publishAudio: false });
  await live.start();
  expect(bridge.joinArguments?.micMuted).toBe(true);
  expect(live.micMuted).toBe(true);
  await live.stop();
});

test('surfaces native join errors with their code', async () => {
  const bridge = new FakeBridge({ joinError: new NativeFailure('already_active', 'Another room is active') });
  const live = broadcaster(bridge);
  await expect(live.start()).rejects.toMatchObject({ code: 'already_active', message: expect.stringContaining('Another room') });
  expect(live.state).toBe('failed');
  expect(bridge.calls).not.toContain('leave:false');
});

test('fails when TRTC reports a fatal error while joining (for example a bad UserSig)', async () => {
  const bridge = new FakeBridge({ autoJoin: false });
  const live = broadcaster(bridge);
  const starting = live.start();
  await flush();
  bridge.emit({ type: 'error', code: -3320, message: 'Enter room failed: invalid UserSig', fatal: true });
  await expect(starting).rejects.toMatchObject({ message: 'Enter room failed: invalid UserSig' });
  expect(live.state).toBe('failed');
});

test('times out when the room is never confirmed', async () => {
  const bridge = new FakeBridge({ autoJoin: false });
  const live = new NosmaiLiveBroadcaster({
    credentials: goodCredentials(), room, bridge, nosmaiReady: () => true, joinTimeoutMs: 10, handleAppLifecycle: false,
  });
  await expect(live.start()).rejects.toThrow('timed out');
  expect(bridge.calls).toContain('leave:false');
});

test('fails with a clear reason when kicked (same userId logged in elsewhere)', async () => {
  const bridge = new FakeBridge();
  const live = broadcaster(bridge);
  await live.start();
  bridge.emit({ type: 'sending', on: true });
  bridge.emit({ type: 'left', reason: 'Kicked' });
  await flush();
  expect(live.state).toBe('failed');
  expect(live.error).toContain('same userId');
});

test('mutes, pauses in the background and recovers from a network drop', async () => {
  const bridge = new FakeBridge();
  const live = broadcaster(bridge);
  await live.start();
  bridge.emit({ type: 'sending', on: true });

  live.setMicMuted(true);
  live.setVideoMuted(true);
  await flush();
  expect(bridge.calls).toEqual(expect.arrayContaining(['mic:true', 'video:true']));

  live.handleAppState('background');
  expect(live.state).toBe('paused');
  live.handleAppState('active');
  await flush();
  expect(live.state).toBe('live');

  bridge.emit({ type: 'reconnecting' });
  expect(live.state).toBe('reconnecting');
  bridge.emit({ type: 'reconnected' });
  expect(live.state).toBe('live');
  await live.stop();
});

test('shows native pipeline notes and clamps setMaxFps', async () => {
  const bridge = new FakeBridge();
  const live = new NosmaiLiveBroadcaster({
    credentials: goodCredentials(), room, bridge, nosmaiReady: () => true, statsIntervalMs: 5,
    switchCamera: async () => true, handleAppLifecycle: false,
  });
  await live.start();
  bridge.statsSample = { source: { lastError: 'Texture failed; using CPU frames', sent: 0 } };
  await new Promise<void>(resolve => setTimeout(resolve, 30));
  expect(live.warning).toBe('Texture failed; using CPU frames');
  await live.setMaxFps(99);
  await live.setMaxFps(0);
  expect(bridge.calls.filter(c => c.startsWith('fps'))).toEqual(['fps:30', 'fps:1']);
  await expect(live.switchCamera()).resolves.toBe(true);
  await live.stop();
});

test('a broadcaster starts once, and a failed start leaves no listener behind', async () => {
  const live = broadcaster(new FakeBridge());
  await live.start();
  await expect(live.start()).rejects.toThrow('can be started once');
  await live.stop();
  const bridge = new FakeBridge({ joinError: new NativeFailure('start_failed', 'nope') });
  await expect(broadcaster(bridge).start()).rejects.toBeInstanceOf(NosmaiLiveException);
  expect(bridge.listenerCount).toBe(0);
});
