#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Feeds Nosmai's processed camera frames into TRTC's custom video capture. Nosmai owns the camera;
/// TRTC never opens it.
///
/// Nosmai hands over one CVPixelBuffer (BGRA or NV12) per processed frame, and TRTC takes that
/// buffer as it is, so nothing is converted or copied. At most one frame is in flight: a busy
/// encoder drops the newest frame instead of building a queue.
///
/// Lifecycle (same as the Android FrameForwarder): -arm enables custom capture and must run before
/// entering the room (otherwise TRTC opens its own camera); -publish starts taking frames from
/// Nosmai once the room is joined; -stop undoes both.
@interface NosmaiTencentVideoSource : NSObject

/// Called on the main queue: YES when the first processed frame reached TRTC, NO when stopped.
@property(nonatomic, copy, nullable) void (^onSendingChanged)(BOOL sending);

- (void)armWithFps:(NSInteger)fps adaptToThermalState:(BOOL)adapt;
- (void)publish;
- (void)setMaxFps:(NSInteger)fps;

/// Detaches from Nosmai, drains the in-flight frame and disables custom capture. Safe to call
/// repeatedly; blocks briefly, so keep it off the main thread.
- (void)stop;

/// Pipeline counters; call about once per second.
- (NSDictionary<NSString *, id> *)stats;

@end

NS_ASSUME_NONNULL_END
