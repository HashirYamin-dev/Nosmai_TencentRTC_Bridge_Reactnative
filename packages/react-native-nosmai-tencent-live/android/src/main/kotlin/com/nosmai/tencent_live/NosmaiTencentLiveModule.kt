package com.nosmai.tencent_live

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import com.nosmai.effect.api.NosmaiSDK
import com.nosmai.tencent_live.TencentLiveRuntime.LOCK
import com.nosmai.tencent_live.TencentLiveRuntime.TAG
import com.nosmai.tencent_live.TencentLiveRuntime.commands

/**
 * React Native side of the Tencent RTC bridge: commands as promises, session events as the
 * `NosmaiTencentLiveEvent` device event. TRTC runs natively; JavaScript only controls it.
 *
 * Threads: TRTC calls run on the main thread; Nosmai/GL setup and teardown run on one command
 * thread so they neither block the UI nor reorder.
 */
class NosmaiTencentLiveModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx), LifecycleEventListener, PermissionListener {

    override fun getName() = NAME

    private val main = Handler(Looper.getMainLooper())
    private var pendingPermissions: Promise? = null
    private var screenOn = false
    private val diagnostics = ProcessDiagnostics()
    private val emitter: (Map<String, Any?>) -> Unit = { event -> main.post { onSessionEvent(event) } }
    private val stopSource: (JoinRequest) -> Unit = { request ->
        if (request.host) {
            // Stopping drains the GL thread: never on the main thread.
            TencentLiveRuntime.currentForwarder()?.let { source -> commands.execute { source.stop() } }
        }
    }

    init {
        TencentLiveRuntime.session(ctx).also {
            it.emit = emitter
            it.onLeft = stopSource
        }
        ctx.addLifecycleEventListener(this)
    }

    private fun session() = TencentLiveRuntime.session(ctx)

    /** JS reload or app teardown: never leave a room or the camera stream running. */
    override fun invalidate() {
        ctx.removeLifecycleEventListener(this)
        val owner = session()
        main.post {
            // A newer module instance (reload) may already own the session; leave it alone then.
            if (owner.emit !== emitter) return@post
            owner.emit = {}
            runCatching { owner.leave() }
            setScreenOn(false)
        }
        TencentLiveRuntime.currentForwarder()?.let { source -> commands.execute { source.stop() } }
        pendingPermissions?.resolve(Arguments.makeNativeMap(permissionState()))
        pendingPermissions = null
        super.invalidate()
    }

    // ---- Events ----

    private fun onSessionEvent(event: Map<String, Any?>) {
        when (event["type"]) {
            "joined" -> if (session().request?.keepScreenOn == true) setScreenOn(true)
            "left" -> setScreenOn(false)
        }
        if (!ctx.hasActiveReactInstance()) return
        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(EVENT, Arguments.makeNativeMap(event))
    }

    @ReactMethod
    fun addListener(eventName: String) { /* NativeEventEmitter protocol; nothing to track. */ }

    @ReactMethod
    fun removeListeners(count: Double) { /* NativeEventEmitter protocol. */ }

    // ---- Commands ----

    /**
     * Must run before Nosmai initializes: Nosmai only joins a share group that is registered before
     * its render context exists. Without it, frames flow as Nosmai I420.
     */
    @ReactMethod
    fun prepare(promise: Promise) = background(promise) { prepareSharedContext() }

    @ReactMethod
    fun requestPermissions(camera: Boolean, promise: Promise) {
        val wanted = buildList {
            if (camera) add(Manifest.permission.CAMERA)
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        val needed = wanted.filterNot(::granted)
        val host = ctx.currentActivity as? PermissionAwareActivity
        if (needed.isEmpty() || host == null) {
            promise.resolve(Arguments.makeNativeMap(permissionState()))
            return
        }
        if (pendingPermissions != null) {
            promise.reject("permission_request_in_progress", "A permission request is already showing.")
            return
        }
        pendingPermissions = promise
        host.requestPermissions(needed.toTypedArray(), PERMISSION_REQUEST_CODE, this)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray,
    ): Boolean {
        if (requestCode != PERMISSION_REQUEST_CODE) return false
        pendingPermissions?.resolve(Arguments.makeNativeMap(permissionState()))
        pendingPermissions = null
        return true
    }

    @ReactMethod
    fun join(args: ReadableMap, promise: Promise) {
        val request = try {
            parseRequest(args)
        } catch (error: BridgeException) {
            promise.reject(error.code, error.message)
            return
        }
        if (!request.host) {
            onMain(promise) {
                session().join(request, null)
                mapOf("sharedContext" to false)
            }
            return
        }
        if (!granted(Manifest.permission.CAMERA)) {
            promise.reject("permission_denied", "Camera access is required to broadcast.")
            return
        }
        // Behind any earlier frame-source stop on the command thread, so a quick restart never has
        // the old session's teardown stop the new session's frames.
        commands.execute {
            main.post {
                deliver(promise, "main") {
                    val source = TencentLiveRuntime.forwarderOrCreate(ctx)
                    session().join(request, source)
                    mapOf("sharedContext" to (TencentLiveRuntime.sharedGl != null))
                }
            }
        }
    }

    @ReactMethod
    fun leave(endSession: Boolean, promise: Promise) = onMain(promise) {
        session().leave()
        null
    }

    @ReactMethod
    fun setMicMuted(muted: Boolean, promise: Promise) = onMain(promise) { session().setMicMuted(muted); null }

    @ReactMethod
    fun setVideoMuted(muted: Boolean, promise: Promise) = onMain(promise) { session().setVideoMuted(muted); null }

    @ReactMethod
    fun setSpeakerMuted(muted: Boolean, promise: Promise) = onMain(promise) { session().setSpeakerMuted(muted); null }

    @ReactMethod
    fun setForeground(foreground: Boolean, promise: Promise) = onMain(promise) { session().setForeground(foreground); null }

    @ReactMethod
    fun setMaxFps(fps: Double, promise: Promise) = onMain(promise) {
        session().setMaxFps(fps.toInt())
        null
    }

    @ReactMethod
    fun stats(promise: Promise) = onMain(promise) {
        val owner = session()
        val host = owner.request?.host == true
        mapOf(
            "rtc" to owner.stats(),
            "source" to if (host) TencentLiveRuntime.currentForwarder()?.stats() else null,
            "process" to diagnostics.sample(),
        )
    }

    @ReactMethod
    fun version(promise: Promise) = onMain(promise) {
        mapOf("rtc" to session().sdkVersion(), "sharedContext" to (TencentLiveRuntime.sharedGl != null))
    }

    private fun parseRequest(args: ReadableMap): JoinRequest {
        val host = args.flag("host")
        val sdkAppId = args.number("sdkAppId")?.toLong() ?: 0L
        if (sdkAppId <= 0L || sdkAppId > Int.MAX_VALUE) {
            throw BridgeException("invalid_config", "sdkAppId must be your Tencent RTC SDKAppID.")
        }
        val userId = args.text("userId")
        val roomNumber = args.number("roomId")?.toLong()
        val roomName = args.string("strRoomId")?.takeIf { it.isNotBlank() }
        if ((roomNumber == null) == (roomName == null)) {
            throw BridgeException("invalid_config", "Pass either roomId or strRoomId.")
        }
        if (roomNumber != null && (roomNumber < 1 || roomNumber > Int.MAX_VALUE)) {
            throw BridgeException("invalid_config", "A numeric roomId must be between 1 and 2147483647.")
        }
        val hostUserId = args.string("hostUserId")?.takeIf { it.isNotBlank() }
        if (!host && hostUserId == userId) {
            throw BridgeException("invalid_config", "A viewer's userId must differ from the broadcaster's.")
        }
        return JoinRequest(
            host = host,
            sdkAppId = sdkAppId.toInt(),
            userId = userId,
            userSig = args.text("userSig"),
            roomId = roomNumber?.toInt() ?: 0,
            strRoomId = roomName,
            hostUserId = hostUserId,
            micMuted = args.flag("micMuted"),
            videoMuted = args.flag("videoMuted"),
            speakerMuted = args.flag("speakerMuted"),
            keepScreenOn = args.optFlag("keepScreenOn", true),
            publishAudio = args.optFlag("publishAudio", true),
            maxLongSide = args.int("maxLongSide", 960),
            fps = args.int("fps", 24).coerceIn(1, 30),
            bitrateKbps = args.int("bitrateKbps", 1200).coerceIn(100, 8000),
            minBitrateKbps = args.int("minBitrateKbps", 400).coerceIn(0, 8000),
            adaptResolutionToNetwork = args.optFlag("adaptResolutionToNetwork", true),
            adaptToThermalState = args.optFlag("adaptToThermalState", true),
        )
    }

    private fun prepareSharedContext(): Map<String, Any?> {
        val alreadyInitialized = runCatching { NosmaiSDK.isInitialized() }.getOrDefault(false)
        synchronized(LOCK) {
            if (TencentLiveRuntime.sharedGl == null && !alreadyInitialized) {
                try {
                    val context = SharedGlContext.create()
                    runCatching { System.loadLibrary("nosmai") } // NosmaiSDK usually loads it itself.
                    NosmaiSDK.setAgoraShareContext(context.nativeHandle())
                    TencentLiveRuntime.sharedGl = context
                } catch (t: Throwable) {
                    Log.w(TAG, "Shared GL context unavailable; Nosmai I420 frames will be used", t)
                }
            }
            if (TencentLiveRuntime.forwarder == null) {
                TencentLiveRuntime.forwarder = FrameForwarder(ctx.applicationContext, TencentLiveRuntime.sharedGl)
            }
        }
        return mapOf(
            "sharedContext" to (TencentLiveRuntime.sharedGl != null),
            "nosmaiAlreadyInitialized" to alreadyInitialized,
        )
    }

    // ---- Screen on ----

    private fun setScreenOn(on: Boolean) {
        if (screenOn == on) return
        val activity = ctx.currentActivity ?: return
        activity.runOnUiThread {
            if (on) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        screenOn = on
    }

    override fun onHostResume() {
        if (screenOn) {
            screenOn = false
            setScreenOn(true)
        }
    }

    override fun onHostPause() {}

    override fun onHostDestroy() {
        pendingPermissions?.resolve(Arguments.makeNativeMap(permissionState()))
        pendingPermissions = null
    }

    // ---- Helpers ----

    private fun permissionState() = mapOf(
        "camera" to granted(Manifest.permission.CAMERA),
        "microphone" to granted(Manifest.permission.RECORD_AUDIO),
    )

    private fun granted(permission: String) =
        ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun onMain(promise: Promise, block: () -> Any?) {
        main.post { deliver(promise, "main", block) }
    }

    private fun background(promise: Promise, block: () -> Any?) {
        commands.execute { deliver(promise, "command", block) }
    }

    private fun deliver(promise: Promise, thread: String, block: () -> Any?) {
        try {
            resolveValue(promise, block())
        } catch (error: BridgeException) {
            promise.reject(error.code, error.message)
        } catch (error: Throwable) {
            Log.e(TAG, "Call failed on $thread thread", error)
            promise.reject("native_error", error.message ?: error.javaClass.simpleName, error)
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun resolveValue(promise: Promise, value: Any?) {
        when (value) {
            null -> promise.resolve(null)
            is Map<*, *> -> promise.resolve(Arguments.makeNativeMap(value as Map<String, Any?>))
            else -> promise.resolve(value)
        }
    }

    private fun ReadableMap.has(key: String) = hasKey(key) && !isNull(key)
    private fun ReadableMap.string(key: String): String? =
        if (has(key) && getType(key) == com.facebook.react.bridge.ReadableType.String) getString(key) else null
    private fun ReadableMap.number(key: String): Double? =
        if (has(key) && getType(key) == com.facebook.react.bridge.ReadableType.Number) getDouble(key) else null
    private fun ReadableMap.flag(key: String): Boolean = has(key) && getBoolean(key)
    private fun ReadableMap.optFlag(key: String, default: Boolean): Boolean = if (has(key)) getBoolean(key) else default
    private fun ReadableMap.int(key: String, default: Int): Int = number(key)?.toInt() ?: default
    private fun ReadableMap.text(key: String): String =
        string(key)?.takeIf { it.isNotBlank() } ?: throw BridgeException("invalid_config", "Missing $key.")

    companion object {
        const val NAME = "NosmaiTencentLive"
        const val EVENT = "NosmaiTencentLiveEvent"
        private const val PERMISSION_REQUEST_CODE = 0x4E54 // "NT"
    }
}
