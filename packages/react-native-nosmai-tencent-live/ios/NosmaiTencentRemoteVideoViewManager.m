#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

#import "NosmaiTencentSession.h"

/// Shows the broadcaster through TRTC's own renderer. Attached to the session while it is on screen.
@interface NosmaiTencentManagedRemoteView : UIView
@property(nonatomic, copy) NSString *debugTag;
@end

@implementation NosmaiTencentManagedRemoteView {
  BOOL _attached;
}

- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    self.backgroundColor = UIColor.blackColor;
    self.clipsToBounds = YES;
  }
  return self;
}

// The session holds an attached view strongly, so detaching must not wait for dealloc: React Native
// removes the view from the window when it unmounts. Either the view or the module may exist first:
// the session is a singleton and subscribes as soon as both a broadcaster and a view are known.
- (void)didMoveToWindow {
  [super didMoveToWindow];
  if (self.window && !_attached) {
    _attached = YES;
    [[NosmaiTencentSession shared] attachRemoteView:self];
  } else if (!self.window && _attached) {
    _attached = NO;
    [[NosmaiTencentSession shared] detachRemoteView:self];
  }
}

@end

@interface NosmaiTencentRemoteVideoViewManager : RCTViewManager
@end

@implementation NosmaiTencentRemoteVideoViewManager

RCT_EXPORT_MODULE(NosmaiTencentRemoteVideoView)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

- (UIView *)view {
  return [[NosmaiTencentManagedRemoteView alloc] initWithFrame:CGRectZero];
}

RCT_EXPORT_VIEW_PROPERTY(debugTag, NSString)

@end
