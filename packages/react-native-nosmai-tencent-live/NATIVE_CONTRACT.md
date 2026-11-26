# Native contract (Android + iOS)

The native module that the TypeScript layer (`src/`) talks to. It is a **legacy** native module and view
(`NativeModules`, `requireNativeComponent`), which run on both React Native architectures through RN 0.81's interop. No
codegen, no TurboModule spec. Tencent RTC (TRTC) is driven **natively** (this module owns the `TRTCCloud`); JavaScript is
the control plane and never sees video frames.

Nosmai initialization and effects, the camera preview (`NosmaiCameraView`), validation, state machines, timeouts and stats
parsing stay in JavaScript. Native only needs `NosmaiSDK` (Android: `com.nosmai.effect.api.NosmaiSDK`, from the Nosmai AAR,
`compileOnly`: the app packages it through `@nosmai/react-native-effects-sdk`) for the processed frames.

## Module `NosmaiTencentLive`
Android: `NosmaiTencentLiveModule` (`ReactContextBaseJavaModule`) in package `com.nosmai.tencent_live`, registered by
`NosmaiTencentLivePackage` (`BaseReactPackage`). All methods return a Promise.

| method | args | resolves with |
|---|---|---|
| `prepare()` | | `{ sharedContext: boolean }`. Android: do here whatever must exist before Nosmai initializes (e.g. a shared GL context Nosmai joins) |
| `requestPermissions(camera: boolean)` | | `{ camera: boolean, microphone: boolean }` (`PermissionAwareActivity`; CAMERA if requested, RECORD_AUDIO, BLUETOOTH_CONNECT on API 31+; one request at a time) |
| `join(args)` | see below | `{ sharedContext: boolean }`: resolves once the request is accepted; `joined` arrives later as an event |
| `leave(endSession: boolean)` | | `null`; `endSession` is unused for TRTC, kept for symmetry |
| `setMicMuted(muted)`, `setVideoMuted(muted)`, `setSpeakerMuted(muted)`, `setForeground(foreground)`, `setMaxFps(fps)` | | `null` |
| `stats()` | | `{ rtc: {...}, source: {...} or null, process: {...} }` |
| `version()` | | `{ rtc: string, sharedContext: boolean }` (TRTC SDK version) |
| `addListener(eventName)`, `removeListeners(count)` | | no-ops (RN `NativeEventEmitter` protocol) |

Errors reject with `promise.reject(code, message)`. Codes: `permission_denied`, `invalid_config`, `already_active`, `start_failed`,
`native_error`, `permission_request_in_progress`.

### `join(args)` (a plain map)
```
host: boolean
sdkAppId: number            userId: string            userSig: string
roomId?: number             // numeric room (1..4294967294), or:
strRoomId?: string          // named room; exactly one of the two is set
hostUserId?: string | null  // viewer: the broadcaster to watch; null: the first remote user with video
micMuted, videoMuted, speakerMuted: boolean
keepScreenOn: boolean
// broadcaster only:
publishAudio: boolean
maxLongSide: 640|960|1280|1920     // portrait long side = 360p/540p/720p/1080p
fps: 1..30
bitrateKbps: number          minBitrateKbps: number
adaptToThermalState: boolean (Android: no-op is fine)    adaptResolutionToNetwork: boolean
transport?: 'auto'|'texture'|'i420'   flipVertical?: boolean
```
Roles: broadcaster = `TRTCRoleAnchor` (custom video capture fed by Nosmai, `TRTC_APP_SCENE_LIVE`), viewer = `TRTCRoleAudience`.
Encoder: `TRTC_VIDEO_RESOLUTION_MODE_PORTRAIT`. Map `maxLongSide` 640/960/1280/1920 to the 360p/540p/720p/1080p constants.

## Events
One event name: **`NosmaiTencentLiveEvent`**, payload `{ type, ... }`, emitted on the main thread and only while the React
instance is active (`ctx.hasActiveReactInstance()`):

| type | fields | when |
|---|---|---|
| `joined` | | `onEnterRoom(result > 0)` |
| `left` | `reason` | `onExitRoom`: `BySelf` (0), `Kicked` (1, e.g. the same userId logged in elsewhere), `RoomDismissed` (2), else `Unknown` |
| `reconnecting` | | `onConnectionLost` |
| `reconnected` | | `onConnectionRecovery` |
| `error` | `code, message, fatal` | `onError` / failed `onEnterRoom` (`result < 0`, fatal) |
| `warning` | `message` | `onWarning` and non-fatal problems |
| `remoteVideo` | `userId, on` | viewer: the watched broadcaster's video starts/stops (first frame rendered = on) |
| `sending` | `on` | broadcaster: Nosmai frames are flowing into TRTC |
| `remoteLeft` | `userId` | viewer: the watched broadcaster left the room (`onRemoteUserLeaveRoom`). The JS layer treats it as "the live ended" |

## View `NosmaiTencentRemoteVideoView`
Legacy `SimpleViewManager<TXCloudVideoView>`. Fills whatever size React Native gives it. When it attaches and the viewer
session knows the broadcaster, `startRemoteView(userId, TRTC_VIDEO_STREAM_TYPE_BIG, view)`; on detach `stopRemoteView`. Either the view
or the module may be created first (a registry keeps them bound). Show the whole 9:16 frame (letterboxed), do not crop
(`setRemoteRenderParams` fill mode FIT).

## Stats (`stats()`)
`rtc`: `inRoom, participants (remote users), width, height, fps, videoBitrateKbps, audioBitrateKbps, rttMs, upLossPercent,
downLossPercent, network (e.g. Good/Normal/Bad/Unknown from onNetworkQuality)`. Broadcaster: the `local` stream; viewer: the watched user's
`remote` stream.
`source` (broadcaster only, else null): `framesIn, sent, dropped, inputFps, txFps, targetFps, convertMsAvg, transport ('texture'|'i420'), lastError`.
`process`: `cpuPercent, rssMb`.

## Lifecycle
- Module `invalidate()` (JS reload / teardown): leave the room, stop the Nosmai frame callbacks, never leave the camera stream running.
- Keep-screen-on: `FLAG_KEEP_SCREEN_ON` on `currentActivity.window` while joined (UI thread).
- Process singletons: `TRTCCloud.sharedInstance`, and Nosmai. One session at a time (`already_active`).
- A broadcaster and a viewer are different roles of one cloud instance; never run both.
