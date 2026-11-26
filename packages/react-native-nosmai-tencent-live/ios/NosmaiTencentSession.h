#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

@class NosmaiTencentVideoSource;

NS_ASSUME_NONNULL_BEGIN

/// What JavaScript asked for when joining.
@interface NosmaiTencentJoinRequest : NSObject
@property(nonatomic) BOOL host;
@property(nonatomic) uint32_t sdkAppId;
@property(nonatomic, copy) NSString *userId;
@property(nonatomic, copy) NSString *userSig;
/// Numeric room (1...4294967294); 0 when [strRoomId] is used.
@property(nonatomic) uint32_t roomId;
@property(nonatomic, copy, nullable) NSString *strRoomId;
@property(nonatomic, copy, nullable) NSString *hostUserId;
@property(nonatomic) BOOL micMuted;
@property(nonatomic) BOOL videoMuted;
@property(nonatomic) BOOL speakerMuted;
@property(nonatomic) BOOL keepScreenOn;
@property(nonatomic) BOOL publishAudio;
@property(nonatomic) NSInteger maxLongSide;
@property(nonatomic) NSInteger fps;
@property(nonatomic) NSInteger bitrateKbps;
@property(nonatomic) NSInteger minBitrateKbps;
@property(nonatomic) BOOL adaptResolutionToNetwork;
@property(nonatomic) BOOL adaptToThermalState;
@end

/// The process-wide TRTC room session: one broadcaster (publishes a NosmaiTencentVideoSource) or one
/// viewer (renders the broadcaster into a UIView).
///
/// Main thread only: TRTC delivers its delegate callbacks there. Outcomes reach JavaScript through
/// `emit`: `joined`, `left {reason}`, `reconnecting`, `reconnected`, `error {code, message, fatal}`,
/// `warning {message}`, `remoteVideo {userId, on}`, `remoteLeft {userId}` and `sending {on}`.
@interface NosmaiTencentSession : NSObject

+ (instancetype)shared;

@property(nonatomic, copy) void (^emit)(NSDictionary<NSString *, id> *event);

/// Told after a session ended, with the request that was active (the module stops the frame source).
@property(nonatomic, copy, nullable) void (^onLeft)(NosmaiTencentJoinRequest *request);

@property(nonatomic, readonly, nullable) NosmaiTencentJoinRequest *request;

- (NSString *)sdkVersion;

/// Joins the room asynchronously; success arrives as the `joined` event. A broadcaster passes
/// [source] so Nosmai's processed frames are published.
- (BOOL)join:(NosmaiTencentJoinRequest *)request
      source:(nullable NosmaiTencentVideoSource *)source
       error:(NSError **)error;

/// Leaves the room; `left` follows. A session that never got into the room ends at once.
- (void)leave;

- (void)setMicMuted:(BOOL)muted;
- (void)setVideoMuted:(BOOL)muted;
- (void)setSpeakerMuted:(BOOL)muted;
- (void)setForeground:(BOOL)foreground;
- (void)setMaxFps:(NSInteger)fps;

- (void)attachRemoteView:(UIView *)view;
- (void)detachRemoteView:(UIView *)view;

/// The `rtc` part of a stats sample.
- (NSDictionary<NSString *, id> *)stats;

@end

/// Error domain of NSErrors from this library; the JavaScript error code is in userInfo[@"code"].
extern NSString *const NosmaiTencentLiveErrorDomain;
NSError *NosmaiTencentLiveError(NSString *code, NSString *message);

NS_ASSUME_NONNULL_END
