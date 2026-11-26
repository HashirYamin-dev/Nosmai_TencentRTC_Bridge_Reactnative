import { NosmaiLiveCredentials } from 'react-native-nosmai-tencent-live';

import localConfig from '../config/local.json';

/**
 * Build-time configuration of this example (config/local.json, git-ignored).
 *
 * Only UserSigs or a UserSig-server URL reach the app. The Tencent SDKSecretKey never does: UserSigs are signed by
 * tools/trtc_usersig.py or your own backend.
 */
export interface AppConfig {
  /** Nosmai key for Android (bound to the application id). */
  nosmaiLicenseKey: string;
  /** Nosmai key for iOS (bound to the bundle identifier). Empty: the Android key is used. */
  nosmaiIosLicenseKey: string;
  /** Your Tencent RTC application's SDKAppID. */
  sdkAppId: number;
  /** A number (numeric room) or a name (named room). */
  roomId: string;
  hostUserId: string;
  hostUserSig: string;
  viewerUserId: string;
  viewerUserSig: string;
  /** Optional UserSig endpoint: POST {userId, expireSeconds} -> `{"userSig": "<sig>"}`; any user ID works with it. */
  userSigUrl: string;
  /** Test automation: open the `host` or `viewer` screen at launch. Empty: show the home screen. */
  autoRole: '' | 'host' | 'viewer';
  /** Test automation: host goes live as soon as the preview is ready. */
  autoStart: boolean;
  /** Test automation: the host stops itself this many seconds after going live (0: never). */
  autoStopAfter: number;
}

type Raw = Record<string, string | undefined>;

export function configFrom(raw: Raw): AppConfig {
  return {
    nosmaiLicenseKey: raw.NOSMAI_LICENSE_KEY ?? '',
    nosmaiIosLicenseKey: raw.NOSMAI_IOS_LICENSE_KEY || raw.NOSMAI_LICENSE_KEY || '',
    sdkAppId: Number(raw.TRTC_SDK_APP_ID) || 0,
    roomId: raw.TRTC_ROOM_ID || '1001',
    hostUserId: raw.TRTC_HOST_USER_ID || 'host_nosmai',
    hostUserSig: raw.TRTC_HOST_USER_SIG ?? '',
    viewerUserId: raw.TRTC_VIEWER_USER_ID || 'viewer_nosmai',
    viewerUserSig: raw.TRTC_VIEWER_USER_SIG ?? '',
    userSigUrl: raw.TRTC_USERSIG_URL ?? '',
    autoRole: raw.AUTO_ROLE === 'host' || raw.AUTO_ROLE === 'viewer' ? raw.AUTO_ROLE : '',
    autoStart: raw.AUTO_START === '1',
    autoStopAfter: Number(raw.AUTO_STOP_AFTER) > 0 ? Number(raw.AUTO_STOP_AFTER) : 0,
  };
}

export const appConfig: AppConfig = configFrom(localConfig as Raw);

/** A room from the text field: all digits means a numeric room. */
export function roomFromText(text: string): number | string {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

export class CredentialsError extends Error {}

/** UserSig for `userId`: from the UserSig server when configured, else the one in the config file. */
export async function resolveCredentials(options: {
  config: AppConfig;
  host: boolean;
  userId: string;
}): Promise<NosmaiLiveCredentials> {
  const { config, host, userId } = options;
  if (config.sdkAppId <= 0) throw new CredentialsError('Set TRTC_SDK_APP_ID in config/local.json.');
  let userSig: string;
  if (config.userSigUrl) {
    userSig = await fetchUserSig(config.userSigUrl, userId);
  } else {
    const configured = host
      ? { id: config.hostUserId, sig: config.hostUserSig }
      : { id: config.viewerUserId, sig: config.viewerUserSig };
    if (userId !== configured.id) {
      throw new CredentialsError(
        `The config file has a UserSig only for "${configured.id}". Use that user ID, or set TRTC_USERSIG_URL ` +
          'to sign any user ID (tools/trtc_usersig.py --serve).',
      );
    }
    userSig = configured.sig;
  }
  const credentials = new NosmaiLiveCredentials({ sdkAppId: config.sdkAppId, userId, userSig });
  const problem = credentials.validate();
  if (problem) throw new CredentialsError(problem);
  return credentials;
}

async function fetchUserSig(url: string, userId: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, expireSeconds: 86400 }),
      signal: controller.signal,
    });
    if (!response.ok) throw new CredentialsError(`UserSig server returned HTTP ${response.status}.`);
    const data = (await response.json()) as { userSig?: string };
    if (!data.userSig) throw new CredentialsError('UserSig server response has no "userSig".');
    return data.userSig;
  } catch (e) {
    if (e instanceof CredentialsError) throw e;
    throw new CredentialsError(`UserSig server unreachable: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    clearTimeout(timer);
  }
}

/** A hint when the config file cannot provide a UserSig for this user and role, else null. */
export function credentialsHint(config: AppConfig, host: boolean, userId: string): string | null {
  if (config.sdkAppId <= 0) return 'TRTC_SDK_APP_ID is not set.';
  if (config.userSigUrl) return null;
  const configured = host ? config.hostUserId : config.viewerUserId;
  const sig = host ? config.hostUserSig : config.viewerUserSig;
  if (!sig) return `No UserSig in config/local.json: run tools/trtc_usersig.py.`;
  return userId === configured ? null : `Only "${configured}" has a UserSig (set TRTC_USERSIG_URL for other IDs).`;
}
