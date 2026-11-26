import { NosmaiLiveCredentials } from '../src/credentials';
import { NosmaiLiveViewer } from '../src/viewer';
import { FakeBridge, flush, goodCredentials, room } from './fakes';

function viewer(bridge: FakeBridge, options: { credentials?: NosmaiLiveCredentials; hostUserId?: string } = {}) {
  return new NosmaiLiveViewer({
    credentials: options.credentials ?? goodCredentials('viewer_1'),
    room,
    hostUserId: options.hostUserId,
    bridge,
    statsIntervalMs: 86_400_000,
    handleAppLifecycle: false,
  });
}

test('waits for the broadcaster, then plays its video', async () => {
  const bridge = new FakeBridge();
  const watch = viewer(bridge, { hostUserId: 'host_1' });
  await watch.start();
  expect(bridge.joinArguments).toMatchObject({ host: false, hostUserId: 'host_1', roomId: 1001, userId: 'viewer_1' });
  expect(bridge.calls).not.toContain('permissions'); // Viewers only play.
  expect(watch.state).toBe('waitingForHost');
  expect(watch.hasVideo).toBe(false);

  bridge.emit({ type: 'remoteVideo', userId: 'host_1', on: true });
  expect(watch.state).toBe('live');
  expect(watch.hasVideo).toBe(true);
  expect(watch.watchingUserId).toBe('host_1');

  bridge.emit({ type: 'remoteVideo', userId: 'host_1', on: false });
  expect(watch.state).toBe('waitingForHost');

  watch.setSpeakerMuted(true);
  await flush();
  expect(bridge.calls).toContain('speaker:true');

  await watch.stop();
  expect(bridge.calls).toContain('leave:false');
  expect(watch.state).toBe('stopped');
});

test('without a hostUserId the native side picks the first broadcaster', async () => {
  const bridge = new FakeBridge();
  const watch = viewer(bridge);
  await watch.start();
  expect(bridge.joinArguments?.hostUserId).toBeNull();
  await watch.stop();
});

test('the live ends when the broadcaster leaves the room', async () => {
  const bridge = new FakeBridge();
  const watch = viewer(bridge);
  await watch.start();
  bridge.emit({ type: 'remoteVideo', userId: 'host_1', on: true });
  bridge.emit({ type: 'remoteLeft', userId: 'host_1' });
  await flush();
  expect(watch.state).toBe('stopped');
  expect(watch.endedByHost).toBe(true);
  expect(watch.error).toBeNull();
});

test('rejects bad credentials', async () => {
  const bridge = new FakeBridge();
  const bad = new NosmaiLiveCredentials({ sdkAppId: 1400000001, userId: 'viewer_1', userSig: '' });
  await expect(viewer(bridge, { credentials: bad }).start()).rejects.toMatchObject({ code: 'invalid_credentials' });
  expect(bridge.calls).not.toContain('join');
});

test('non-fatal errors become warnings', async () => {
  const bridge = new FakeBridge();
  const watch = viewer(bridge);
  await watch.start();
  bridge.emit({ type: 'error', code: 1, message: 'Decode hiccup', fatal: false });
  expect(watch.warning).toBe('Decode hiccup');
  expect(watch.state).toBe('waitingForHost');
  await watch.stop();
});

test('a network drop is reported and recovers when media flows again', async () => {
  const bridge = new FakeBridge();
  const watch = new NosmaiLiveViewer({
    credentials: goodCredentials('viewer_1'), room, bridge, statsIntervalMs: 5, handleAppLifecycle: false,
  });
  await watch.start();
  bridge.emit({ type: 'remoteVideo', userId: 'host_1', on: true });
  bridge.emit({ type: 'reconnecting' });
  expect(watch.state).toBe('reconnecting');
  bridge.statsSample = { rtc: { fps: 24, width: 720, height: 1280 } };
  await new Promise<void>(resolve => setTimeout(resolve, 30));
  expect(watch.state).toBe('live');
  expect(watch.stats.fps).toBe(24);
  await watch.stop();
});
