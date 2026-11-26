import { Platform } from 'react-native';
import type { NosmaiCameraApi } from '@nosmai/react-native-effects-sdk';

import { defaultBridge, type NativeBridge } from './nativeBridge';
import { NosmaiLiveException, type NosmaiLivePermissions } from './types';

/** Nosmai's license check runs asynchronously after `initialize`; wait this long for its verdict. */
const LICENSE_VERDICT_TIMEOUT_MS = 10_000;

/** The Nosmai effects SDK, loaded on first use so this library never fails at import time. */
function nosmaiSdk(): { NosmaiCameraSdk: NosmaiCameraApi } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@nosmai/react-native-effects-sdk');
}

/**
 * Entry point: initializes Nosmai for livestreaming through Tencent RTC.
 *
 * ```ts
 * await NosmaiTencentLive.initialize({ androidLicenseKey: 'NOSMAI_ANDROID_KEY', iosLicenseKey: '...' });
 * ```
 *
 * After this, every Nosmai feature is available through `NosmaiTencentLive.effects` (the same object as
 * `NosmaiCameraSdk` from `@nosmai/react-native-effects-sdk`).
 */
class NosmaiTencentLiveApi {
  private bridge: NativeBridge = defaultBridge;
  private initializing: Promise<void> | null = null;
  private ready = false;

  /**
   * Nosmai's effects API: beauty, makeup, filters, AR effects, backgrounds, cloud filters, camera
   * switching and capture.
   */
  get effects(): NosmaiCameraApi {
    return nosmaiSdk().NosmaiCameraSdk;
  }

  /** Whether `initialize` has completed successfully. */
  get isInitialized(): boolean {
    return this.ready;
  }

  /**
   * Initializes Nosmai with the license key for the current platform. Call once, before showing
   * `NosmaiCameraView`. Do not call `NosmaiCameraSdk.initialize` yourself: on Android this method must run
   * first so Nosmai shares GPU textures with the stream (otherwise frames fall back to a slower CPU copy).
   *
   * Nosmai keys are bound to the app: Android to the applicationId, iOS to the bundle identifier.
   * Rejects with `NosmaiLiveException` if the key is missing or rejected.
   */
  initialize(keys: { androidLicenseKey?: string; iosLicenseKey?: string }): Promise<void> {
    if (this.ready) return Promise.resolve();
    this.initializing ??= this.doInitialize(keys).finally(() => {
      this.initializing = null;
    });
    return this.initializing;
  }

  private async doInitialize(keys: { androidLicenseKey?: string; iosLicenseKey?: string }): Promise<void> {
    const ios = Platform.OS === 'ios';
    if (!ios && Platform.OS !== 'android') {
      throw new NosmaiLiveException(
        'unsupported_platform',
        'react-native-nosmai-tencent-live runs on Android and iOS devices only.',
      );
    }
    const key = (ios ? keys.iosLicenseKey : keys.androidLicenseKey)?.trim() ?? '';
    if (key.length === 0) {
      throw new NosmaiLiveException('missing_license_key', `Pass the Nosmai ${ios ? 'iOS' : 'Android'} license key.`);
    }
    // Must precede Nosmai's own initialize (see the method documentation).
    await this.bridge.prepare();

    const sdk = this.effects;
    let verdict: ((status: string) => void) | null = null;
    const licenseVerdict = new Promise<string>(resolve => {
      verdict = resolve;
    });
    const subscription = sdk.addLicenseStatusChangedListener(status => {
      if (status === 'valid' || status === 'invalid' || status === 'expired') verdict?.(status);
    });
    const timer = setTimeout(() => verdict?.('timeout'), LICENSE_VERDICT_TIMEOUT_MS);
    try {
      let accepted = false;
      try {
        accepted = await sdk.initialize(key);
      } catch (e) {
        throw new NosmaiLiveException('license_rejected', e instanceof Error ? e.message : String(e));
      }
      if (!accepted) throw new NosmaiLiveException('license_rejected', licenseMessage('rejected'));
      const status = await licenseVerdict;
      if (status === 'invalid' || status === 'expired') {
        throw new NosmaiLiveException('license_rejected', licenseMessage(status));
      }
      // 'timeout': offline or still verifying. Nosmai may run from a cached license, so go on.
    } finally {
      clearTimeout(timer);
      subscription.remove();
    }
    this.ready = true;
  }

  /** Asks for camera and microphone access if not already decided. */
  async requestPermissions(): Promise<NosmaiLivePermissions> {
    const result = await this.bridge.requestPermissions();
    return { camera: result.camera, microphone: result.microphone, allGranted: result.camera && result.microphone };
  }

  /** The bundled Tencent RTC SDK version, for logs and support requests. */
  rtcSdkVersion(): Promise<string> {
    return this.bridge.rtcVersion();
  }

  /** @internal Tests only. */
  setBridgeForTesting(bridge: NativeBridge): void {
    this.bridge = bridge;
  }

  /** @internal Tests only. */
  resetForTesting(): void {
    this.bridge = defaultBridge;
    this.initializing = null;
    this.ready = false;
  }
}

function licenseMessage(status: string): string {
  return (
    `Nosmai ${status === 'expired' ? 'reports the license as expired' : 'rejected the license key'}. ` +
    'Check that it was issued for this platform and this applicationId (Android) or bundle identifier (iOS).'
  );
}

export const NosmaiTencentLive = new NosmaiTencentLiveApi();
