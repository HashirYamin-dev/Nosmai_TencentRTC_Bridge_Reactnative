// One place for the Tencent TRTC imports. The pod ships the SDK as TXLiteAVSDK_Professional; an app that
// uses the TRTC-only distribution exposes the same headers under another framework name.
#if __has_include(<TXLiteAVSDK_TRTC/TRTCCloud.h>)
#import <TXLiteAVSDK_TRTC/TRTCCloud.h>
#import <TXLiteAVSDK_TRTC/TRTCCloudDef.h>
#import <TXLiteAVSDK_TRTC/TRTCCloudDelegate.h>
#import <TXLiteAVSDK_TRTC/TRTCStatistics.h>
#elif __has_include(<TXLiteAVSDK_Professional/TRTCCloud.h>)
#import <TXLiteAVSDK_Professional/TRTCCloud.h>
#import <TXLiteAVSDK_Professional/TRTCCloudDef.h>
#import <TXLiteAVSDK_Professional/TRTCCloudDelegate.h>
#import <TXLiteAVSDK_Professional/TRTCStatistics.h>
#else
#error Tencent TRTC public headers not found; check the resolved CocoaPod/framework.
#endif
