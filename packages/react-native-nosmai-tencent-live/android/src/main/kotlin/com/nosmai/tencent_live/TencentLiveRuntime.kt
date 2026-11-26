package com.nosmai.tencent_live

import android.content.Context
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Process-wide state shared by the native module and the video view manager: TRTC and Nosmai are
 * process singletons, and Nosmai keeps its GL share group for the life of the process.
 */
internal object TencentLiveRuntime {
    const val TAG = "NosmaiTencentLive"
    val LOCK = Any()

    var sharedGl: SharedGlContext? = null
    var forwarder: FrameForwarder? = null
    private var session: TencentSession? = null

    /** Nosmai/GL setup and teardown run on this one thread so they neither block the UI nor reorder. */
    val commands: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "nosmai-tencent-live") }

    fun currentForwarder(): FrameForwarder? = synchronized(LOCK) { forwarder }

    fun forwarderOrCreate(context: Context): FrameForwarder = synchronized(LOCK) {
        // Without prepare (Nosmai initialized directly) frames still flow, as I420.
        forwarder ?: FrameForwarder(context.applicationContext, sharedGl).also { forwarder = it }
    }

    fun session(context: Context): TencentSession = synchronized(LOCK) {
        session ?: TencentSession(context.applicationContext).also { session = it }
    }
}
