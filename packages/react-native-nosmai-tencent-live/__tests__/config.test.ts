import { NosmaiLiveCredentials, NosmaiLiveRoom } from '../src/credentials';
import { emptyStats, isActiveState, statsFromNative } from '../src/types';
import { defaultBitrates, NosmaiLiveVideo, resolveVideoConfig, resolutionLongSide } from '../src/videoConfig';

test('validates credentials', () => {
  const ok = { sdkAppId: 1400000001, userId: 'host_42', userSig: 'sig' };
  expect(new NosmaiLiveCredentials(ok).validate()).toBeNull();
  expect(new NosmaiLiveCredentials({ ...ok, sdkAppId: 0 }).validate()).toContain('SDKAppID');
  expect(new NosmaiLiveCredentials({ ...ok, sdkAppId: 4294967296 }).validate()).toContain('SDKAppID');
  expect(new NosmaiLiveCredentials({ ...ok, sdkAppId: 1.5 }).validate()).toContain('SDKAppID');
  for (const userId of ['', 'a b', 'x'.repeat(33), 'é']) {
    expect(new NosmaiLiveCredentials({ ...ok, userId }).validate()).toContain('userId');
  }
  expect(new NosmaiLiveCredentials({ ...ok, userSig: '  ' }).validate()).toContain('userSig');
  expect(String(new NosmaiLiveCredentials({ ...ok, userSig: 'SECRETSIG' }))).not.toContain('SECRETSIG');
});

test('validates rooms', () => {
  expect(new NosmaiLiveRoom(1001).validate()).toBeNull();
  expect(NosmaiLiveRoom.numeric(4294967294).validate()).toBeNull();
  expect(new NosmaiLiveRoom(0).validate()).toContain('between');
  expect(new NosmaiLiveRoom(4294967295).validate()).toContain('between');
  expect(NosmaiLiveRoom.named('studio-7').validate()).toBeNull();
  expect(NosmaiLiveRoom.named('').validate()).toContain('Room name');
  expect(NosmaiLiveRoom.named('x'.repeat(65)).validate()).toContain('Room name');
  expect(NosmaiLiveRoom.named('bad/name').validate()).toContain('Room name');
  expect(NosmaiLiveRoom.named('x').numericId).toBeUndefined();
  expect(new NosmaiLiveRoom(7).name).toBeUndefined();
});

test('presets map to frame sizes and bitrates', () => {
  expect(resolutionLongSide[NosmaiLiveVideo.low.resolution]).toBe(640);
  expect(resolutionLongSide[NosmaiLiveVideo.standard.resolution]).toBe(960);
  expect(NosmaiLiveVideo.standard.fps).toBe(24);
  expect(resolutionLongSide[NosmaiLiveVideo.hd.resolution]).toBe(1280);
  expect(NosmaiLiveVideo.hd.fps).toBe(30);
  expect(defaultBitrates.p720).toEqual([1800, 600]);
  expect(resolveVideoConfig({ fps: 15 }).resolution).toBe('p540');
  expect(() => resolveVideoConfig({ fps: 31 })).toThrow(RangeError);
  expect(() => resolveVideoConfig({ fps: 0 })).toThrow(RangeError);
  expect(() => resolveVideoConfig({ bitrateKbps: 50 })).toThrow(RangeError);
  expect(() => resolveVideoConfig({ minBitrateKbps: 9000 })).toThrow(RangeError);
  expect(resolveVideoConfig({ bitrateKbps: 2500 }).bitrateKbps).toBe(2500);
});

test('parses native stats', () => {
  const stats = statsFromNative({
    rtc: {
      fps: 29, width: 720, height: 1280, videoBitrateKbps: 1500, audioBitrateKbps: 40, rttMs: 35,
      upLossPercent: 1, downLossPercent: 2, network: 'Good', participants: 3,
    },
    source: { framesIn: 300, sent: 290, dropped: 2, inputFps: 30.1, txFps: 29.7, convertMsAvg: 0, transport: 'texture', lastError: '' },
    process: { cpuPercent: 41.5, rssMb: 310.2 },
  });
  expect(stats).toMatchObject({
    width: 720, fps: 29, videoBitrateKbps: 1500, rttMs: 35, upLossPercent: 1, downLossPercent: 2, participants: 3,
    framesFromNosmai: 300, framesSent: 290, nosmaiFps: 30.1, sendFps: 29.7, transport: 'texture',
    cpuPercent: 41.5, memoryMb: 310.2,
  });
  expect(statsFromNative(null)).toEqual(emptyStats);
  expect(statsFromNative({ rtc: { fps: 'x' } }).fps).toBe(0);
});

test('active states', () => {
  expect(isActiveState('live')).toBe(true);
  expect(isActiveState('waitingForHost')).toBe(true);
  expect(isActiveState('stopped')).toBe(false);
  expect(isActiveState('failed')).toBe(false);
});
