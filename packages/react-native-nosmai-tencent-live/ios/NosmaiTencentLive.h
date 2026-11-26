#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

/// React Native side of react-native-nosmai-tencent-live on iOS: module `NosmaiTencentLive` (commands),
/// device event `NosmaiTencentLiveEvent` (session events). The remote video view is
/// `NosmaiTencentRemoteVideoView` (see NosmaiTencentRemoteVideoViewManager.m).
@interface NosmaiTencentLive : RCTEventEmitter <RCTBridgeModule>
@end
