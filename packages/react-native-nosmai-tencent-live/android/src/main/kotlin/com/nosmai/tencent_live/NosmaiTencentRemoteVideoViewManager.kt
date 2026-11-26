package com.nosmai.tencent_live

import android.content.Context
import android.util.Log
import android.view.View
import android.widget.FrameLayout
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.tencent.rtmp.ui.TXCloudVideoView

/**
 * Hosts TRTC's renderer. React Native swallows `requestLayout` for views it did not create, so a
 * child that asks for a new layout (the video surface does, on every size change) would stay at
 * size 0; the container lays itself out again after each request.
 */
internal class RemoteVideoContainer(context: Context) : FrameLayout(context) {
    var videoView: TXCloudVideoView? = null

    private val relayout = Runnable {
        measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        layout(left, top, right, bottom)
    }

    override fun requestLayout() {
        super.requestLayout()
        post(relayout)
    }
}

/** `NosmaiTencentRemoteVideoView`: shows the broadcaster a viewer session receives. */
class NosmaiTencentRemoteVideoViewManager(private val reactContext: ReactApplicationContext) :
    SimpleViewManager<View>() {

    override fun getName() = REACT_CLASS

    override fun createViewInstance(context: ThemedReactContext): View {
        val container = RemoteVideoContainer(context)
        val video = TXCloudVideoView(context)
        container.videoView = video
        container.addView(video, FrameLayout.LayoutParams(-1, -1))
        // The session binds it to the watched broadcaster as soon as one is known; either may exist first.
        TencentLiveRuntime.session(reactContext).attachRemoteView(video)
        return container
    }

    override fun onDropViewInstance(view: View) {
        (view as? RemoteVideoContainer)?.videoView?.let { TencentLiveRuntime.session(reactContext).detachRemoteView(it) }
        super.onDropViewInstance(view)
    }

    @ReactProp(name = "debugTag")
    fun setDebugTag(view: View, tag: String?) {
        if (tag != null) Log.d(TencentLiveRuntime.TAG, "Remote video view: $tag")
    }

    companion object {
        const val REACT_CLASS = "NosmaiTencentRemoteVideoView"
    }
}
