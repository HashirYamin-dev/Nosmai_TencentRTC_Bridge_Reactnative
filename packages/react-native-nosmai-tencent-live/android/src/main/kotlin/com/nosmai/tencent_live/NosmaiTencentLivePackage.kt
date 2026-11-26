package com.nosmai.tencent_live

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class NosmaiTencentLivePackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == NosmaiTencentLiveModule.NAME) NosmaiTencentLiveModule(reactContext) else null

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(
            NosmaiTencentLiveModule.NAME to ReactModuleInfo(
                NosmaiTencentLiveModule.NAME,
                NosmaiTencentLiveModule::class.java.name,
                false, // canOverrideExistingModule
                false, // needsEagerInit
                false, // isCxxModule
                false, // isTurboModule: a legacy module, served through the interop layer on the new architecture
            ),
        )
    }

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        listOf(NosmaiTencentRemoteVideoViewManager(reactContext))
}
