import { Platform } from 'react-native';

import { FakeBridge } from './fakes';

type LicenseListener = (status: string) => void;

// The Nosmai SDK is native; stand in for it.
const mockSdk = {
  initialize: jest.fn<Promise<boolean>, [string]>(),
  addLicenseStatusChangedListener: jest.fn<{ remove: () => void }, [LicenseListener]>(),
};
jest.mock('@nosmai/react-native-effects-sdk', () => ({ NosmaiCameraSdk: mockSdk }));

import { NosmaiTencentLive } from '../src/nosmaiTencentLive';

let license: LicenseListener = () => {};
let removed = 0;
let bridge: FakeBridge;
let order: string[];

beforeEach(() => {
  jest.useFakeTimers();
  NosmaiTencentLive.resetForTesting();
  bridge = new FakeBridge();
  order = [];
  NosmaiTencentLive.setBridgeForTesting(bridge);
  removed = 0;
  mockSdk.initialize.mockReset().mockImplementation(async () => {
    order.push('nosmai.initialize');
    return true;
  });
  mockSdk.addLicenseStatusChangedListener.mockReset().mockImplementation(listener => {
    license = listener;
    return { remove: () => void (removed += 1) };
  });
  jest.spyOn(bridge, 'prepare').mockImplementation(async () => {
    order.push('prepare');
    return true;
  });
  jest.replaceProperty(Platform, 'OS', 'android');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

test('prepares the GL context before Nosmai initializes, then accepts a valid license', async () => {
  const init = NosmaiTencentLive.initialize({ androidLicenseKey: ' ANDROID ', iosLicenseKey: 'IOS' });
  await settle();
  license('valid');
  await init;
  expect(order).toEqual(['prepare', 'nosmai.initialize']);
  expect(mockSdk.initialize).toHaveBeenCalledWith('ANDROID');
  expect(NosmaiTencentLive.isInitialized).toBe(true);
  expect(removed).toBe(1);
  // Initialized once: further calls do nothing.
  await NosmaiTencentLive.initialize({ androidLicenseKey: 'x' });
  expect(mockSdk.initialize).toHaveBeenCalledTimes(1);
});

test('uses the iOS key on iOS', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const init = NosmaiTencentLive.initialize({ androidLicenseKey: 'ANDROID', iosLicenseKey: 'IOS' });
  await settle();
  license('valid');
  await init;
  expect(mockSdk.initialize).toHaveBeenCalledWith('IOS');
});

test('requires a key for the platform', async () => {
  await expect(NosmaiTencentLive.initialize({ iosLicenseKey: 'IOS' })).rejects.toMatchObject({
    code: 'missing_license_key',
    message: expect.stringContaining('Android'),
  });
  expect(mockSdk.initialize).not.toHaveBeenCalled();
});

test('rejects an invalid or expired license and stays uninitialized', async () => {
  for (const status of ['invalid', 'expired']) {
    const init = NosmaiTencentLive.initialize({ androidLicenseKey: 'K' });
    const assertion = expect(init).rejects.toMatchObject({ code: 'license_rejected' });
    await settle();
    license(status);
    await assertion;
    expect(NosmaiTencentLive.isInitialized).toBe(false);
  }
});

test('reports a native initialization failure', async () => {
  mockSdk.initialize.mockRejectedValueOnce(new Error('Android license package mismatch'));
  await expect(NosmaiTencentLive.initialize({ androidLicenseKey: 'K' })).rejects.toMatchObject({
    code: 'license_rejected',
    message: 'Android license package mismatch',
  });
});

test('goes on when Nosmai gives no verdict in time (offline, cached license)', async () => {
  const init = NosmaiTencentLive.initialize({ androidLicenseKey: 'K' });
  await settle();
  jest.advanceTimersByTime(10_001);
  await init;
  expect(NosmaiTencentLive.isInitialized).toBe(true);
});

test('shares one initialization between concurrent callers', async () => {
  const a = NosmaiTencentLive.initialize({ androidLicenseKey: 'K' });
  const b = NosmaiTencentLive.initialize({ androidLicenseKey: 'K' });
  await settle();
  license('valid');
  await Promise.all([a, b]);
  expect(mockSdk.initialize).toHaveBeenCalledTimes(1);
});

test('refuses unsupported platforms', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  await expect(NosmaiTencentLive.initialize({ androidLicenseKey: 'K' })).rejects.toMatchObject({
    code: 'unsupported_platform',
  });
});
