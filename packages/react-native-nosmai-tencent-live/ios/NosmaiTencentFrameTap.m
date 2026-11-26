#import "NosmaiTencentFrameTap.h"

#import <nosmai/Nosmai.h>
#import <stdatomic.h>

typedef void (^NosmaiTencentFrameBlock)(CVPixelBufferRef pixelBuffer, double timestamp);

/// Lets a wrapper that is already running on Nosmai's thread go quiet after uninstall.
@interface NosmaiTencentTapState : NSObject {
 @public
  atomic_bool active;
}
@end
@implementation NosmaiTencentTapState
@end

static NSLock *sLock;
static NosmaiTencentFrameBlock sInstalled;   // The wrapper currently in Nosmai's slot, if ours.
static NosmaiTencentFrameBlock sPrevious;    // The owner before us (may be nil).
static NosmaiTencentTapState *sState;

@implementation NosmaiTencentFrameTap

+ (void)initialize {
  if (self == [NosmaiTencentFrameTap class]) sLock = [[NSLock alloc] init];
}

+ (void)install:(NosmaiTencentFrameBlock)tap {
  [sLock lock];
  NosmaiCore *core = [NosmaiCore shared];
  // A second install while ours is in place only swaps the tap's state, never chains onto itself.
  if (sInstalled != nil && core.liveFrameStreamCallback == sInstalled) {
    atomic_store(&sState->active, false);
  } else {
    sPrevious = core.liveFrameStreamCallback;
  }
  NosmaiTencentTapState *state = [[NosmaiTencentTapState alloc] init];
  atomic_init(&state->active, true);
  NosmaiTencentFrameBlock previous = sPrevious;
  NosmaiTencentFrameBlock copiedTap = [tap copy];
  NosmaiTencentFrameBlock wrapper = ^(CVPixelBufferRef pixelBuffer, double timestamp) {
    if (previous) previous(pixelBuffer, timestamp);
    if (pixelBuffer && atomic_load(&state->active)) copiedTap(pixelBuffer, timestamp);
  };
  sState = state;
  sInstalled = [wrapper copy];
  core.liveFrameStreamCallback = sInstalled;
  [sLock unlock];
  [self ensureOutputEnabled];
}

+ (void)uninstall {
  [sLock lock];
  if (sState) atomic_store(&sState->active, false);
  NosmaiCore *core = [NosmaiCore shared];
  if (sInstalled != nil && core.liveFrameStreamCallback == sInstalled) {
    core.liveFrameStreamCallback = sPrevious;
  }
  // If the slot no longer holds our wrapper its new owner stays; the tap is already inactive.
  BOOL nobodyElse = (sPrevious == nil);
  sInstalled = nil;
  sPrevious = nil;
  sState = nil;
  [sLock unlock];
  // With no other consumer (no React Native SDK dispatcher) stop Nosmai producing live frames.
  // Recording demand is ORed inside Nosmai, so this cannot interrupt a recording.
  if (nobodyElse) [self setOutputEnabled:NO];
}

+ (void)ensureOutputEnabled {
  [self setOutputEnabled:YES];
}

+ (void)setOutputEnabled:(BOOL)enabled {
  void (^apply)(void) = ^{
    @try {
      [[NosmaiSDK sharedInstance] setLiveFrameOutputEnabled:enabled];
    } @catch (NSException *exception) {
      NSLog(@"[NosmaiTencentLive] Could not set Nosmai live-frame output: %@", exception);
    }
  };
  if ([NSThread isMainThread]) {
    apply();
  } else {
    dispatch_async(dispatch_get_main_queue(), apply);
  }
}

@end
