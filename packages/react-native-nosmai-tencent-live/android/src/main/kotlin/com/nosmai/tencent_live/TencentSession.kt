package com.nosmai.tencent_live

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.tencent.rtmp.ui.TXCloudVideoView
import com.tencent.trtc.TRTCCloud
import com.tencent.trtc.TRTCCloudDef
import com.tencent.trtc.TRTCCloudListener
import com.tencent.trtc.TRTCStatistics

internal class BridgeException(val code: String, message: String) : Exception(message)

internal data class JoinRequest(
    val host: Boolean,
    val sdkAppId: Int,
    val userId: String,
    val userSig: String,
    val roomId: Int,
    val strRoomId: String?,
    val hostUserId: String?,
    val micMuted: Boolean,
    val videoMuted: Boolean,
    val speakerMuted: Boolean,
    val keepScreenOn: Boolean,
    val publishAudio: Boolean,
    val maxLongSide: Int,
    val fps: Int,
    val bitrateKbps: Int,
    val minBitrateKbps: Int,
    val adaptResolutionToNetwork: Boolean,
    val adaptToThermalState: Boolean,
)

/**
 * One TRTC room session for a broadcaster or a viewer. Everything runs on the main thread (TRTC
 * delivers its callbacks there too); outcomes leave as events through [emit].
 */
internal class TencentSession(private val appContext: Context) {
    /** Receives session events (already on the main thread). */
    var emit: (Map<String, Any?>) -> Unit = {}

    /** Told after a session ended, with the request that was active (the module stops the frame source). */
    var onLeft: (JoinRequest) -> Unit = {}

    var request: JoinRequest? = null
        private set

    private val main = Handler(Looper.getMainLooper())
    private var cloud: TRTCCloud? = null
    private var source: FrameForwarder? = null
    private var loggedIn = false
    private var leaving = false
    private var leaveFallback: Runnable? = null

    private var micMuted = false
    private var videoMuted = false
    private var speakerMuted = false
    private var foreground = true
    private var encoder: TRTCCloudDef.TRTCVideoEncParam? = null

    // Viewer state.
    private val remoteUsers = LinkedHashSet<String>()
    private val videoUsers = LinkedHashSet<String>()
    private var remoteView: TXCloudVideoView? = null
    private var subscribedUser: String? = null
    private var subscribedView: TXCloudVideoView? = null
    private var firstFrameUser: String? = null
    private var retried = false
    private var reportedOn: Boolean? = null
    private var reportedUser: String? = null
    private val retrySubscription = Runnable {
        val user = subscribedUser
        if (user != null && firstFrameUser != user && !retried) {
            retried = true
            warn("No first frame after 8 s; subscribing again once")
            unsubscribe()
            refreshSubscriptions()
        }
    }

    @Volatile private var lastStats: TRTCStatistics? = null
    @Volatile private var lastQuality = TRTCCloudDef.TRTC_QUALITY_UNKNOWN

    val active: Boolean get() = request != null

    fun sdkVersion(): String = runCatching { TRTCCloud.getSDKVersion() }.getOrDefault("")

    // ---- TRTC callbacks ----

    private val listener = object : TRTCCloudListener() {
        override fun onEnterRoom(result: Long) = guard("onEnterRoom") {
            val join = request ?: return@guard
            if (result > 0) {
                loggedIn = true
                emit(mapOf("type" to "joined"))
                if (join.host) source?.publish()
            } else {
                Log.w(TAG, "enterRoom failed: $result")
                val message = describeEnterError(result)
                cleanUp(exitRoom = false)
                onLeft(join)
                emit(mapOf("type" to "error", "code" to result.toInt(), "message" to message, "fatal" to true))
            }
        }

        override fun onExitRoom(reason: Int) = guard("onExitRoom") {
            if (request == null) return@guard
            finishLeave(
                when (reason) {
                    0 -> "BySelf"
                    1 -> "Kicked"
                    2 -> "RoomDismissed"
                    else -> "Unknown"
                },
            )
        }

        override fun onError(errCode: Int, errMsg: String?, extraInfo: Bundle?) = guard("onError") {
            if (request == null) return@guard
            val message = "TRTC $errCode: ${errMsg.orEmpty()}"
            // Camera/microphone device errors (-1300..-1399) do not end the room session.
            val fatal = errCode !in -1399..-1300
            emit(mapOf("type" to "error", "code" to errCode, "message" to message, "fatal" to fatal))
        }

        override fun onWarning(warningCode: Int, warningMsg: String?, extraInfo: Bundle?) = guard("onWarning") {
            if (request == null) return@guard
            Log.w(TAG, "TRTC warning $warningCode: $warningMsg")
        }

        override fun onConnectionLost() = guard("onConnectionLost") {
            if (request != null && loggedIn) emit(mapOf("type" to "reconnecting"))
        }

        override fun onConnectionRecovery() = guard("onConnectionRecovery") {
            if (request != null && loggedIn) emit(mapOf("type" to "reconnected"))
        }

        override fun onRemoteUserEnterRoom(userId: String?) = guard("onRemoteUserEnterRoom") {
            if (userId == null || request == null) return@guard
            remoteUsers.add(userId)
            refreshSubscriptions()
        }

        override fun onRemoteUserLeaveRoom(userId: String?, reason: Int) = guard("onRemoteUserLeaveRoom") {
            val join = request ?: return@guard
            if (userId == null) return@guard
            val wasWatched = userId == subscribedUser || userId == join.hostUserId || userId == reportedUser
            remoteUsers.remove(userId)
            videoUsers.remove(userId)
            if (!join.host && wasWatched) emit(mapOf("type" to "remoteLeft", "userId" to userId))
            if (userId == subscribedUser) unsubscribe()
            refreshSubscriptions()
        }

        override fun onUserVideoAvailable(userId: String?, available: Boolean) = guard("onUserVideoAvailable") {
            if (userId == null || request == null) return@guard
            if (available) {
                remoteUsers.add(userId)
                videoUsers.add(userId)
            } else {
                videoUsers.remove(userId)
                if (userId == subscribedUser) unsubscribe()
            }
            refreshSubscriptions()
        }

        override fun onFirstVideoFrame(userId: String?, streamType: Int, width: Int, height: Int) = guard("onFirstVideoFrame") {
            if (userId != null && userId == subscribedUser) {
                firstFrameUser = userId
                main.removeCallbacks(retrySubscription)
                reportRemote()
            }
        }

        override fun onNetworkQuality(local: TRTCCloudDef.TRTCQuality?, remote: java.util.ArrayList<TRTCCloudDef.TRTCQuality>?) {
            local?.let { lastQuality = it.quality }
        }

        override fun onStatistics(statistics: TRTCStatistics?) {
            lastStats = statistics
        }
    }

    // ---- Join / leave ----

    /** Joins the room. A broadcaster passes [frames] so Nosmai's processed frames are published. */
    fun join(join: JoinRequest, frames: FrameForwarder?) {
        if (request != null) {
            throw BridgeException("already_active", "Another TRTC session is active. Leave it first.")
        }
        val trtc = TRTCCloud.sharedInstance(appContext)
        resetState()
        request = join
        cloud = trtc
        source = if (join.host) frames else null
        micMuted = join.micMuted
        videoMuted = join.videoMuted
        speakerMuted = join.speakerMuted
        try {
            trtc.addListener(listener)
            if (join.host) {
                configureBroadcaster(trtc, join, frames ?: throw BridgeException("start_failed", "No frame source."))
            } else {
                trtc.muteAllRemoteAudio(join.speakerMuted)
            }
            val params = TRTCCloudDef.TRTCParams().apply {
                sdkAppId = join.sdkAppId
                userId = join.userId
                userSig = join.userSig
                if (join.strRoomId != null) strRoomId = join.strRoomId else roomId = join.roomId
                role = if (join.host) TRTCCloudDef.TRTCRoleAnchor else TRTCCloudDef.TRTCRoleAudience
            }
            trtc.enterRoom(params, TRTCCloudDef.TRTC_APP_SCENE_LIVE)
        } catch (t: Throwable) {
            cleanUp(exitRoom = false)
            onLeft(join)
            if (t is BridgeException) throw t
            Log.e(TAG, "join failed", t)
            throw BridgeException("start_failed", t.message ?: t.javaClass.simpleName)
        }
    }

    private fun configureBroadcaster(trtc: TRTCCloud, join: JoinRequest, frames: FrameForwarder) {
        val enc = TRTCCloudDef.TRTCVideoEncParam().apply {
            videoResolution = when {
                join.maxLongSide >= 1920 -> TRTCCloudDef.TRTC_VIDEO_RESOLUTION_1920_1080
                join.maxLongSide >= 1280 -> TRTCCloudDef.TRTC_VIDEO_RESOLUTION_1280_720
                join.maxLongSide >= 960 -> TRTCCloudDef.TRTC_VIDEO_RESOLUTION_960_540
                else -> TRTCCloudDef.TRTC_VIDEO_RESOLUTION_640_360
            }
            videoResolutionMode = TRTCCloudDef.TRTC_VIDEO_RESOLUTION_MODE_PORTRAIT
            videoFps = join.fps
            videoBitrate = join.bitrateKbps
            minVideoBitrate = join.minBitrateKbps
            enableAdjustRes = join.adaptResolutionToNetwork
        }
        encoder = enc
        trtc.setVideoEncoderParam(enc)
        frames.setSendingListener { on -> main.post { guard("sending") { if (request?.host == true) emit(mapOf("type" to "sending", "on" to on)) } } }
        frames.arm(join.fps, join.adaptToThermalState) // Enables custom video capture; must precede enterRoom.
        if (join.publishAudio) trtc.startLocalAudio(TRTCCloudDef.TRTC_AUDIO_QUALITY_DEFAULT)
        trtc.muteLocalAudio(join.micMuted || !join.publishAudio)
        trtc.muteLocalVideo(TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, join.videoMuted)
    }

    /**
     * Leaves the room; `left` follows. A session that never got into the room ends at once.
     */
    fun leave() {
        val current = request
        if (current == null) {
            // Already over (or never started): confirm at once so JavaScript never waits.
            emit(mapOf("type" to "left", "reason" to "BySelf"))
            return
        }
        if (leaving) return
        if (!loggedIn) {
            // Still entering: cancel the request, then end at once.
            runCatching { cloud?.exitRoom() }
            finishLeave("BySelf")
            return
        }
        leaving = true
        runCatching { cloud?.exitRoom() }.onFailure { Log.w(TAG, "exitRoom failed", it) }
        // onExitRoom confirms; never wait for it for long.
        val fallback = Runnable { finishLeave("BySelf") }
        leaveFallback = fallback
        main.postDelayed(fallback, LEAVE_WAIT_MS)
    }

    private fun finishLeave(reason: String) {
        val current = request ?: return
        cleanUp(exitRoom = false)
        emit(mapOf("type" to "left", "reason" to reason))
        onLeft(current)
    }

    /** Releases everything this session set up (the frame source is stopped by [onLeft]). */
    private fun cleanUp(exitRoom: Boolean) {
        leaveFallback?.let(main::removeCallbacks)
        leaveFallback = null
        main.removeCallbacks(retrySubscription)
        val current = request
        val trtc = cloud
        if (trtc != null) {
            runCatching {
                if (exitRoom && loggedIn) trtc.exitRoom()
                unsubscribe()
                if (current?.host == true) {
                    trtc.stopLocalAudio()
                    trtc.muteLocalAudio(false)
                    trtc.muteLocalVideo(TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, false)
                } else {
                    trtc.muteAllRemoteAudio(false)
                }
                trtc.removeListener(listener)
            }.onFailure { Log.w(TAG, "Leaving the TRTC room failed", it) }
        }
        source?.setSendingListener(null)
        // A host's frame source stops on the command thread, off the main thread (it drains the GL thread).
        resetState()
    }

    // ---- Mute / foreground ----

    fun setMicMuted(muted: Boolean) {
        micMuted = muted
        applyMedia()
    }

    fun setVideoMuted(muted: Boolean) {
        videoMuted = muted
        applyMedia()
    }

    fun setSpeakerMuted(muted: Boolean) {
        speakerMuted = muted
        applyMedia()
    }

    fun setForeground(value: Boolean) {
        if (foreground == value) return
        foreground = value
        applyMedia()
        if (request?.host == false) refreshSubscriptions()
    }

    fun setMaxFps(fps: Int) {
        val value = fps.coerceIn(1, 30)
        source?.setMaxFps(value)
        encoder?.let { enc ->
            enc.videoFps = value
            runCatching { cloud?.setVideoEncoderParam(enc) }
        }
    }

    private fun applyMedia() {
        val current = request ?: return
        val trtc = cloud ?: return
        if (current.host) {
            trtc.muteLocalAudio(micMuted || !current.publishAudio)
            // Nothing is sent from the background (the camera belongs to the foreground app).
            trtc.muteLocalVideo(TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, videoMuted || !foreground)
        } else {
            trtc.muteAllRemoteAudio(speakerMuted)
        }
    }

    // ---- Remote video (viewer) ----

    fun attachRemoteView(view: TXCloudVideoView) {
        if (remoteView !== view) {
            if (subscribedView != null) unsubscribe()
            remoteView = view
        }
        refreshSubscriptions()
    }

    fun detachRemoteView(view: TXCloudVideoView) {
        if (remoteView !== view) return
        unsubscribe()
        remoteView = null
        reportRemote()
    }

    /** Shows the broadcaster in the attached view, and reports what is shown. */
    private fun refreshSubscriptions() {
        val current = request ?: return
        if (current.host || !loggedIn || leaving) return
        val target = if (foreground) pickBroadcaster(current) else null
        val view = remoteView
        if (subscribedUser != null && (subscribedUser != target || subscribedView !== view)) unsubscribe()
        if (target != null && view != null && subscribedUser == null) subscribe(target, view)
        reportRemote()
    }

    /** The named broadcaster, else the one already watched, else the first remote user with video. */
    private fun pickBroadcaster(current: JoinRequest): String? {
        current.hostUserId?.let { return if (it in videoUsers && it in remoteUsers) it else null }
        subscribedUser?.takeIf { it in videoUsers && it in remoteUsers }?.let { return it }
        return videoUsers.firstOrNull { it in remoteUsers }
    }

    private fun subscribe(user: String, view: TXCloudVideoView) {
        val trtc = cloud ?: return
        try {
            trtc.startRemoteView(user, TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG, view)
            // The whole portrait frame, upright and unmirrored, letterboxed instead of cropped.
            trtc.setRemoteRenderParams(
                user,
                TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG,
                TRTCCloudDef.TRTCRenderParams().apply {
                    fillMode = TRTCCloudDef.TRTC_VIDEO_RENDER_MODE_FIT
                    rotation = TRTCCloudDef.TRTC_VIDEO_ROTATION_0
                    mirrorType = TRTCCloudDef.TRTC_VIDEO_MIRROR_TYPE_DISABLE
                },
            )
            subscribedUser = user
            subscribedView = view
            firstFrameUser = null
            main.removeCallbacks(retrySubscription)
            main.postDelayed(retrySubscription, RETRY_AFTER_MS)
        } catch (t: Throwable) {
            Log.w(TAG, "startRemoteView failed", t)
            warn("Showing the broadcaster's video failed: ${t.message}")
        }
    }

    private fun unsubscribe() {
        main.removeCallbacks(retrySubscription)
        val user = subscribedUser
        if (user != null) runCatching { cloud?.stopRemoteView(user, TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG) }
        subscribedUser = null
        subscribedView = null
        firstFrameUser = null
    }

    private fun reportRemote() {
        val current = request ?: return
        if (current.host) return
        val shown = subscribedUser
        val on = shown != null && firstFrameUser == shown
        val user = shown ?: if (foreground) pickBroadcaster(current) else null
        if (reportedOn == on && reportedUser == user) return
        reportedOn = on
        reportedUser = user
        emit(mapOf("type" to "remoteVideo", "userId" to user, "on" to on))
    }

    // ---- Stats ----

    /** The `rtc` part of a stats sample. */
    fun stats(): Map<String, Any?> {
        val current = request
        val rtc = HashMap<String, Any?>()
        rtc["inRoom"] = loggedIn
        if (current == null || !loggedIn) return rtc
        rtc["participants"] = remoteUsers.size
        rtc["network"] = networkName(lastQuality)
        val stats = lastStats ?: return rtc
        rtc["rttMs"] = stats.rtt
        rtc["upLossPercent"] = stats.upLoss
        rtc["downLossPercent"] = stats.downLoss
        if (current.host) {
            val local = stats.localArray?.firstOrNull { it.streamType == TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG }
                ?: stats.localArray?.firstOrNull()
            if (local != null) {
                rtc["width"] = local.width
                rtc["height"] = local.height
                rtc["fps"] = local.frameRate
                rtc["videoBitrateKbps"] = local.videoBitrate
                rtc["audioBitrateKbps"] = local.audioBitrate
            }
        } else {
            val remote = stats.remoteArray?.filter { it.userId == subscribedUser }
                ?.let { list -> list.firstOrNull { it.streamType == TRTCCloudDef.TRTC_VIDEO_STREAM_TYPE_BIG } ?: list.firstOrNull() }
            if (remote != null) {
                rtc["width"] = remote.width
                rtc["height"] = remote.height
                rtc["fps"] = remote.frameRate
                rtc["videoBitrateKbps"] = remote.videoBitrate
                rtc["audioBitrateKbps"] = remote.audioBitrate
                rtc["latencyMs"] = remote.point2PointDelay
            }
        }
        return rtc
    }

    // ---- Helpers ----

    private fun resetState() {
        request = null
        source = null
        loggedIn = false
        leaving = false
        micMuted = false
        videoMuted = false
        speakerMuted = false
        foreground = true
        encoder = null
        remoteUsers.clear()
        videoUsers.clear()
        subscribedUser = null
        subscribedView = null
        firstFrameUser = null
        retried = false
        reportedOn = null
        reportedUser = null
        lastStats = null
        lastQuality = TRTCCloudDef.TRTC_QUALITY_UNKNOWN
    }

    private fun warn(message: String) {
        if (request != null) emit(mapOf("type" to "warning", "message" to message))
    }

    private fun networkName(quality: Int): String = when (quality) {
        TRTCCloudDef.TRTC_QUALITY_Excellent, TRTCCloudDef.TRTC_QUALITY_Good -> "Good"
        TRTCCloudDef.TRTC_QUALITY_Poor -> "Normal"
        TRTCCloudDef.TRTC_QUALITY_Bad, TRTCCloudDef.TRTC_QUALITY_Vbad, TRTCCloudDef.TRTC_QUALITY_Down -> "Bad"
        else -> "Unknown"
    }

    private fun describeEnterError(result: Long): String = when (result.toInt()) {
        -3301 -> "Entering the room failed (-3301). Check the SDKAppID, that the UserSig is valid for this user ID, and the room ID."
        -3308 -> "The room ID is not valid for this SDKAppID (-3308)."
        -100013 -> "The UserSig is invalid or expired (-100013). Generate a new one for this user ID."
        -100018 -> "The UserSig does not match this user ID or SDKAppID (-100018)."
        else -> "Entering the TRTC room failed ($result)."
    }

    /** Runs a TRTC callback body; a bug in it must never crash the app. */
    private inline fun guard(name: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Log.e(TAG, "$name failed", t)
        }
    }

    companion object {
        private const val TAG = TencentLiveRuntime.TAG
        private const val LEAVE_WAIT_MS = 3_000L
        private const val RETRY_AFTER_MS = 8_000L
    }
}
