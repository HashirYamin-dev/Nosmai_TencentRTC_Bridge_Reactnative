import { configFrom, credentialsHint, CredentialsError, resolveCredentials, roomFromText } from '../src/config';
import { statsLines } from '../src/StatsOverlay';
import { emptyStats } from 'react-native-nosmai-tencent-live';

// The library index pulls in Nosmai's native SDK; the pure parts are enough here.
jest.mock('react-native-nosmai-tencent-live', () => ({
  ...jest.requireActual('../packages/react-native-nosmai-tencent-live/src/credentials'),
  ...jest.requireActual('../packages/react-native-nosmai-tencent-live/src/types'),
}));

const raw = {
  TRTC_SDK_APP_ID: '1400000001',
  TRTC_HOST_USER_ID: 'host_a',
  TRTC_HOST_USER_SIG: 'hostsig',
  TRTC_VIEWER_USER_ID: 'viewer_a',
  TRTC_VIEWER_USER_SIG: 'viewersig',
};

test('maps config keys and falls back to the Android Nosmai key on iOS', () => {
  const config = configFrom({ NOSMAI_LICENSE_KEY: 'a', TRTC_ROOM_ID: '' });
  expect(config.nosmaiIosLicenseKey).toBe('a');
  expect(config.roomId).toBe('1001');
  expect(config.hostUserId).toBe('host_nosmai');
  expect(configFrom({ NOSMAI_LICENSE_KEY: 'a', NOSMAI_IOS_LICENSE_KEY: 'i' }).nosmaiIosLicenseKey).toBe('i');
  expect(configFrom({ TRTC_SDK_APP_ID: '1400000001' }).sdkAppId).toBe(1400000001);
  expect(configFrom({ AUTO_ROLE: 'host', AUTO_START: '1' })).toMatchObject({ autoRole: 'host', autoStart: true });
  expect(configFrom({ AUTO_ROLE: 'nope' }).autoRole).toBe('');
  expect(configFrom({ AUTO_STOP_AFTER: '20' }).autoStopAfter).toBe(20);
  expect(configFrom({ AUTO_STOP_AFTER: 'x' }).autoStopAfter).toBe(0);
});

test('digits mean a numeric room, anything else a named room', () => {
  expect(roomFromText(' 1001 ')).toBe(1001);
  expect(roomFromText('studio-7')).toBe('studio-7');
});

test('uses the configured UserSig only for the configured user id', async () => {
  const config = configFrom(raw);
  const host = await resolveCredentials({ config, host: true, userId: 'host_a' });
  expect(host).toMatchObject({ sdkAppId: 1400000001, userId: 'host_a', userSig: 'hostsig' });
  await expect(resolveCredentials({ config, host: true, userId: 'someone_else' })).rejects.toBeInstanceOf(CredentialsError);
  await expect(resolveCredentials({ config: configFrom({}), host: true, userId: 'host_a' })).rejects.toThrow('TRTC_SDK_APP_ID');
});

test('hints only when the config file cannot work', () => {
  const config = configFrom(raw);
  expect(credentialsHint(config, true, 'host_a')).toBeNull();
  expect(credentialsHint(config, true, 'other')).toContain('host_a');
  expect(credentialsHint(configFrom({ ...raw, TRTC_USERSIG_URL: 'http://x' }), true, 'other')).toBeNull();
  expect(credentialsHint(configFrom({ TRTC_SDK_APP_ID: '1' }), false, 'viewer_nosmai')).toContain('UserSig');
});

test('stats overlay lines for host and viewer', () => {
  const host = statsLines({ ...emptyStats, nosmaiFps: 30.1, sendFps: 29.7, transport: 'texture' }, true);
  expect(host.headline).toBe('preview 30.1 fps   send 29.7 fps');
  expect(host.lines.join('\n')).toContain('path texture');
  const viewer = statsLines({ ...emptyStats, fps: 24 }, false);
  expect(viewer.headline).toBe('fps 24');
});
