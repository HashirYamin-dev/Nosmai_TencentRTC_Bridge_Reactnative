# react-native-nosmai-tencent-live

Livestream Nosmai beauty filters, AR effects and backgrounds through Tencent RTC (TRTC) from React Native.

A broadcaster's camera is processed by Nosmai and published to a TRTC room; viewers join the same room and render the
processed video. Android and iOS. React Native 0.81+. See the [repository README](../../README.md) for the
pipeline, an example app and troubleshooting.

> Video frames stay native. This library only controls the room from JavaScript.

## Install

```bash
npm install react-native-nosmai-tencent-live @nosmai/react-native-effects-sdk
```

### Android

1. Put the Nosmai SDK AAR in your app (`android/app/libs/nosmai-sdk-3.0.7.aar`), add
   `implementation files('libs/nosmai-sdk-3.0.7.aar')` to `android/app/build.gradle`, and make
   `libs/nosmai-release.aar` an alias of the same file (`@nosmai/react-native-effects-sdk` compiles against that name).
2. `minSdkVersion` 24 or higher.

The Tencent SDK (`com.tencent.liteav:LiteAVSDK_Professional`) comes from Maven Central through this library; the
permissions (`CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, Bluetooth, network) are merged from its manifest.

### iOS

`cd ios && pod install`. The pod depends on `NosmaiCameraSDK` (the same pod and version as
`@nosmai/react-native-effects-sdk`) and `TXLiteAVSDK_Professional`. Add `NSCameraUsageDescription` and
`NSMicrophoneUsageDescription` to `Info.plist`, and use a bundle identifier your Nosmai iOS key was issued for.

### Keys

- **Nosmai license key**, bound to your Android application id and iOS bundle identifier.
- **Tencent RTC**: your SDKAppID, and a **UserSig** per user, signed with the SDKSecretKey **on your server** for exactly
  that user ID. Never put the secret key in the app.

## Usage

```tsx
import {
  NosmaiTencentLive, NosmaiCameraView, NosmaiLiveBroadcaster, NosmaiLiveViewer, NosmaiLiveViewerView,
  NosmaiLiveCredentials, NosmaiLiveRoom, NosmaiLiveVideo, useNosmaiLive,
} from 'react-native-nosmai-tencent-live';

// 1. Once, before showing the preview. On Android this also lets Nosmai share GPU textures with the stream.
await NosmaiTencentLive.initialize({ androidLicenseKey: '…', iosLicenseKey: '…' });
```

### Broadcaster

```tsx
// Show the Nosmai preview in a 9:16 box, then start processing once it is mounted.
<View style={{ width: '100%', aspectRatio: 9 / 16 }}>
  <NosmaiCameraView style={StyleSheet.absoluteFill} cameraPosition="front" mirror onReady={...} />
</View>
await NosmaiTencentLive.effects.startProcessing();

const live = new NosmaiLiveBroadcaster({
  credentials: new NosmaiLiveCredentials({ sdkAppId: 1400000001, userId: 'host_42', userSig }),
  room: new NosmaiLiveRoom(1001),            // or NosmaiLiveRoom.named('studio-7')
  video: NosmaiLiveVideo.hd,                 // 720p30; or { resolution: 'p540', fps: 24, bitrateKbps: 1500 }
});
await live.start();                          // rejects with NosmaiLiveException(code, message)
// apply effects at any time: NosmaiTencentLive.effects.applyEffect(path), clearAll(), switchCamera(), ...
await live.stop();
```

### Viewer

Viewers need no Nosmai license and no camera or microphone permission.

```tsx
const viewer = new NosmaiLiveViewer({
  credentials: new NosmaiLiveCredentials({ sdkAppId: 1400000001, userId: 'viewer_7', userSig }),
  room: new NosmaiLiveRoom(1001),
  hostUserId: 'host_42',                     // optional: otherwise the first user whose video starts
});
await viewer.start();

<NosmaiLiveViewerView viewer={viewer} placeholder={<Text>Waiting for the host…</Text>} style={{ flex: 1 }} />
```

### React

`useNosmaiLive(client)` re-renders the component on every change and returns the client (`null` is accepted before it
exists):

```tsx
const live = useNosmaiLive(broadcaster);
live?.state; live?.stats.sendFps; live?.warning;
```

## API

### `NosmaiTencentLive`

| Member | |
|---|---|
| `initialize({ androidLicenseKey?, iosLicenseKey? })` | Prepares the native side, then initializes Nosmai and waits for its license verdict (up to 10 s; no verdict continues with Nosmai's cached license). Rejects with `missing_license_key`, `license_rejected` or `unsupported_platform`. Idempotent. |
| `isInitialized` | Whether `initialize` succeeded |
| `effects` | Nosmai's own API (`NosmaiCameraSdk`): filters, beauty, makeup, AR effects, backgrounds, cloud filters, camera switching, capture |
| `requestPermissions()` | `{ camera, microphone, allGranted }` |
| `rtcSdkVersion()` | Bundled Tencent RTC SDK version |

Do not call `NosmaiCameraSdk.initialize` yourself: on Android `NosmaiTencentLive.initialize` must run first.

### `NosmaiLiveCredentials` and `NosmaiLiveRoom`

`new NosmaiLiveCredentials({ sdkAppId, userId, userSig })`: `userId` is 1-32 letters, digits, `_` or `-`. `validate()` returns
a human-readable problem or null. `toString()` never includes the UserSig.

`new NosmaiLiveRoom(1001)` (numeric, 1 to 4294967294) or `NosmaiLiveRoom.named('studio-7')` (up to 64 characters). A numeric
room and a named room with the same digits are different rooms: every participant must use the same kind.

### `NosmaiLiveBroadcaster`

Options: `credentials`, `room`, `video?`, `publishAudio?` (true), `handleAppLifecycle?` (true: pauses in the background),
`keepScreenOn?` (true).

`start()`, `stop()` (safe any time, more than once), `setMicMuted(bool)`, `setVideoMuted(bool)`, `switchCamera()`,
`setMaxFps(1..30)`, `dispose()`; getters `state`, `stats`, `error`, `warning`, `isLive`, `isActive`, `micMuted`, `videoMuted`.

### `NosmaiLiveViewer`

Options: `credentials`, `room`, `hostUserId?`, `handleAppLifecycle?`, `keepScreenOn?`.

`start()`, `stop()`, `setSpeakerMuted(bool)`, `dispose()`; getters `state`, `stats`, `error`, `warning`, `hasVideo`,
`watchingUserId`, `endedByHost` (the broadcaster left the room), `speakerMuted`.

### State

`idle → connecting → (waitingForHost →) live ⇄ reconnecting / paused → stopping → stopped | failed`

`waitingForHost` is for viewers: in the room, no broadcaster video yet. `paused` is the app in the background. `failed`
sets `error`. `isActiveState(state)` tells whether a room is joined or being joined.

### Video

`NosmaiLiveVideo.low` (360p, 15 fps), `.standard` (540p, 24 fps, default), `.hd` (720p, 30 fps), or a custom
`{ resolution: 'p360' | 'p540' | 'p720' | 'p1080', fps: 1..30, bitrateKbps?, minBitrateKbps?, adaptToThermalState, adaptResolutionToNetwork }`.
Bitrates default to Tencent's recommendation per resolution (`defaultBitrates`). `adaptToThermalState` (default true)
lowers the frame rate on a hot phone; `adaptResolutionToNetwork` lets Tencent lower the resolution when bandwidth is short.

### Stats

`stats` refreshes about once per second: Tencent's `width`, `height`, `fps`, `videoBitrateKbps`, `audioBitrateKbps`,
`rttMs`, `upLossPercent`, `downLossPercent`, `network`, `participants`, and (broadcaster) the frame pipeline's
`framesFromNosmai`, `framesSent`, `framesDropped`, `nosmaiFps`, `sendFps`, `convertMs`, `transport` (`texture` or
`i420`), `pipelineNote`, plus the app's `cpuPercent` and `memoryMb`.

### Errors

`start()` rejects with `NosmaiLiveException` (`code`, `message`): `invalid_config` (bad room), `invalid_credentials`,
`not_initialized`, `permission_denied`, `already_active` (another session is active in this process), `start_failed`,
`stopped` (stopped while starting), `native_error`. Fatal Tencent errors during a session move the state to `failed`
with `error` (for example an invalid or expired UserSig); non-fatal ones appear in `warning`. Being kicked (the same user ID
logged in elsewhere) ends the session with `error` set.

## Notes

- **Preview mirroring.** `mirror` on `NosmaiCameraView` makes the host's preview look like what viewers receive; with
  Nosmai's default the preview is flipped left-right against the stream. It changes the preview only, never the stream.
- **Show the whole frame.** Wrap the preview in a 9:16 box. A taller preview crops the sides and looks zoomed in.
- **Keep the preview mounted while live.** Nosmai produces frames only while it renders.
- **iOS shares Nosmai's single live-frame callback** with `@nosmai/react-native-effects-sdk`. The Tencent tap chains to it and
  restores it on stop; see `ios/NosmaiTencentFrameTap.m`.
- **One room at a time** per process. TRTC and Nosmai are process singletons.
- The native module and view are legacy (`NativeModules`, `requireNativeComponent`): they run on the old and new
  architectures through React Native's interop layer. No codegen is needed. See `NATIVE_CONTRACT.md`.

## License

The glue code in this package is proprietary to its owner unless a license file says otherwise. The Nosmai Effects SDK
and the Tencent RTC SDK are third-party products under their own licenses and are not included.
