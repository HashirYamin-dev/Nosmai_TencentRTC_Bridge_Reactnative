#import "NosmaiTencentLive.h"

#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>

#import "NosmaiTencentSession.h"
#import "NosmaiTencentVideoSource.h"

static NSString *const kEventName = @"NosmaiTencentLiveEvent";

@implementation NosmaiTencentLive {
  BOOL _hasListeners;
  BOOL _screenOn;
  void (^_emitter)(NSDictionary<NSString *, id> *);
  // Process CPU sampling.
  CFAbsoluteTime _lastCpuAt;
  double _lastCpuSeconds;
}

// Process-wide, like TRTC and Nosmai themselves.
static NosmaiTencentVideoSource *sSource;
/// Frame-source starts and stops run here, in order, so a quick restart never has the old session's teardown
/// stop the new session's frames.
static dispatch_queue_t sCommands;

RCT_EXPORT_MODULE(NosmaiTencentLive)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

/// TRTC delivers its callbacks on the main thread; run every command there too.
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ kEventName ];
}

- (instancetype)init {
  if ((self = [super init])) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      sCommands = dispatch_queue_create("com.nosmai.tencent_live.commands", DISPATCH_QUEUE_SERIAL);
    });
    __weak NosmaiTencentLive *weakSelf = self;
    _emitter = ^(NSDictionary<NSString *, id> *event) {
      void (^deliver)(void) = ^{ [weakSelf onSessionEvent:event]; };
      if ([NSThread isMainThread]) {
        deliver();
      } else {
        dispatch_async(dispatch_get_main_queue(), deliver);
      }
    };
    NosmaiTencentSession *session = [NosmaiTencentSession shared];
    session.emit = _emitter;
    session.onLeft = ^(NosmaiTencentJoinRequest *request) {
      if (!request.host) return;
      // Stopping drains the send queue: never on the main thread.
      NosmaiTencentVideoSource *source = sSource;
      dispatch_async(sCommands, ^{ [source stop]; });
    };
  }
  return self;
}

/// JS reload or app teardown: never leave a room or the frame stream running.
- (void)invalidate {
  NosmaiTencentSession *session = [NosmaiTencentSession shared];
  void (^emitter)(NSDictionary *) = _emitter;
  void (^leave)(void) = ^{
    // A new module instance (reload) may already own the session; leave it alone then.
    if (session.emit != emitter) return;
    session.emit = ^(NSDictionary *event) {};
    [session leave];
  };
  if ([NSThread isMainThread]) {
    leave();
  } else {
    dispatch_async(dispatch_get_main_queue(), leave);
  }
  NosmaiTencentVideoSource *source = sSource;
  if (source) dispatch_async(sCommands, ^{ [source stop]; });
  [self setScreenOn:NO];
  [super invalidate];
}

#pragma mark - Events

- (void)startObserving {
  _hasListeners = YES;
}

- (void)stopObserving {
  _hasListeners = NO;
}

- (void)onSessionEvent:(NSDictionary<NSString *, id> *)event {
  NSString *type = event[@"type"];
  if ([type isEqualToString:@"joined"]) {
    if ([NosmaiTencentSession shared].request.keepScreenOn) [self setScreenOn:YES];
  } else if ([type isEqualToString:@"left"]) {
    [self setScreenOn:NO];
  }
  if (_hasListeners) [self sendEventWithName:kEventName body:event];
}

#pragma mark - Methods

RCT_EXPORT_METHOD(prepare
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  // iOS needs no shared GPU context: Nosmai hands over CVPixelBuffers.
  resolve(@{@"sharedContext" : @NO, @"nosmaiAlreadyInitialized" : @NO});
}

RCT_EXPORT_METHOD(requestPermissions
                  : (BOOL)camera resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  void (^askMicrophone)(BOOL) = ^(BOOL cameraGranted) {
    [self requestAccessFor:AVMediaTypeAudio
                completion:^(BOOL microphone) {
                  resolve(@{@"camera" : @(cameraGranted), @"microphone" : @(microphone)});
                }];
  };
  if (!camera) {
    askMicrophone([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] ==
                  AVAuthorizationStatusAuthorized);
    return;
  }
  [self requestAccessFor:AVMediaTypeVideo completion:askMicrophone];
}

RCT_EXPORT_METHOD(join
                  : (NSDictionary *)args resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  @try {
    [self joinWithArguments:args resolve:resolve reject:reject];
  } @catch (NSException *exception) {
    NSLog(@"[NosmaiTencentLive] join failed: %@", exception);
    reject(@"native_error", exception.reason ?: @"join failed", nil);
  }
}

RCT_EXPORT_METHOD(leave
                  : (BOOL)endSession resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] leave];
  resolve(nil);
}

RCT_EXPORT_METHOD(setMicMuted
                  : (BOOL)muted resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] setMicMuted:muted];
  resolve(nil);
}

RCT_EXPORT_METHOD(setVideoMuted
                  : (BOOL)muted resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] setVideoMuted:muted];
  resolve(nil);
}

RCT_EXPORT_METHOD(setSpeakerMuted
                  : (BOOL)muted resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] setSpeakerMuted:muted];
  resolve(nil);
}

RCT_EXPORT_METHOD(setForeground
                  : (BOOL)foreground resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] setForeground:foreground];
  resolve(nil);
}

RCT_EXPORT_METHOD(setMaxFps
                  : (double)fps resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [[NosmaiTencentSession shared] setMaxFps:(NSInteger)fps];
  resolve(nil);
}

RCT_EXPORT_METHOD(stats
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  NosmaiTencentSession *session = [NosmaiTencentSession shared];
  BOOL host = session.request.host;
  resolve(@{
    @"rtc" : [session stats],
    @"source" : (host && sSource) ? [sSource stats] : [NSNull null],
    @"process" : [self processSample],
  });
}

// Lets an app write a line to the native log (visible with `devicectl ... --console`, where JS logs are not).
RCT_EXPORT_METHOD(debugLog : (NSString *)message) {
  NSLog(@"[NosmaiTencentExample] %@", message);
}

RCT_EXPORT_METHOD(version
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  resolve(@{@"rtc" : [[NosmaiTencentSession shared] sdkVersion], @"sharedContext" : @NO});
}

#pragma mark - Join

/// A trimmed, non-empty string argument, or nil.
static NSString *TextArg(NSDictionary *args, NSString *key) {
  id value = args[key];
  if (![value isKindOfClass:[NSString class]]) return nil;
  NSString *trimmed = [(NSString *)value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  return trimmed.length > 0 ? (NSString *)value : nil;
}

static NSNumber *NumberArg(NSDictionary *args, NSString *key) {
  id value = args[key];
  return [value isKindOfClass:[NSNumber class]] ? value : nil;
}

static BOOL FlagArg(NSDictionary *args, NSString *key, BOOL fallback) {
  id value = args[key];
  return [value isKindOfClass:[NSNumber class]] ? [value boolValue] : fallback;
}

static NSInteger IntArg(NSDictionary *args, NSString *key, NSInteger fallback) {
  NSNumber *value = NumberArg(args, key);
  return value ? value.integerValue : fallback;
}

- (void)joinWithArguments:(NSDictionary *)args
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject {
  NSNumber *appId = NumberArg(args, @"sdkAppId");
  if (appId == nil || appId.doubleValue < 1 || appId.doubleValue > 4294967295.0) {
    reject(@"invalid_config", @"sdkAppId must be your Tencent RTC SDKAppID.", nil);
    return;
  }
  NSString *userId = TextArg(args, @"userId");
  if (userId == nil) {
    reject(@"invalid_config", @"Missing userId.", nil);
    return;
  }
  NSString *userSig = TextArg(args, @"userSig");
  if (userSig == nil) {
    reject(@"invalid_config", @"Missing userSig.", nil);
    return;
  }
  NSNumber *roomNumber = NumberArg(args, @"roomId");
  NSString *roomName = TextArg(args, @"strRoomId");
  if ((roomNumber == nil) == (roomName == nil)) {
    reject(@"invalid_config", @"Pass either roomId or strRoomId.", nil);
    return;
  }
  if (roomNumber != nil && (roomNumber.doubleValue < 1 || roomNumber.doubleValue > 4294967294.0)) {
    reject(@"invalid_config", @"A numeric roomId must be between 1 and 4294967294.", nil);
    return;
  }
  BOOL host = FlagArg(args, @"host", NO);
  NSString *hostUserId = TextArg(args, @"hostUserId");
  if (!host && [hostUserId isEqualToString:userId]) {
    reject(@"invalid_config", @"A viewer's userId must differ from the broadcaster's.", nil);
    return;
  }

  NosmaiTencentJoinRequest *request = [[NosmaiTencentJoinRequest alloc] init];
  request.host = host;
  request.sdkAppId = (uint32_t)appId.unsignedLongLongValue;
  request.userId = userId;
  request.userSig = userSig;
  request.roomId = roomNumber ? (uint32_t)roomNumber.unsignedLongLongValue : 0;
  request.strRoomId = roomName;
  request.hostUserId = hostUserId;
  request.micMuted = FlagArg(args, @"micMuted", NO);
  request.videoMuted = FlagArg(args, @"videoMuted", NO);
  request.speakerMuted = FlagArg(args, @"speakerMuted", NO);
  request.keepScreenOn = FlagArg(args, @"keepScreenOn", YES);
  request.publishAudio = FlagArg(args, @"publishAudio", YES);
  request.maxLongSide = IntArg(args, @"maxLongSide", 960);
  request.fps = MAX(1, MIN(30, IntArg(args, @"fps", 24)));
  request.bitrateKbps = MAX(100, MIN(8000, IntArg(args, @"bitrateKbps", 1200)));
  request.minBitrateKbps = MAX(0, MIN(8000, IntArg(args, @"minBitrateKbps", 400)));
  request.adaptResolutionToNetwork = FlagArg(args, @"adaptResolutionToNetwork", YES);
  request.adaptToThermalState = FlagArg(args, @"adaptToThermalState", YES);

  if (!request.host) {
    NSError *error = nil;
    if (![[NosmaiTencentSession shared] join:request source:nil error:&error]) {
      reject(error.userInfo[@"code"] ?: @"start_failed", error.localizedDescription, error);
      return;
    }
    resolve(@{@"sharedContext" : @NO});
    return;
  }

  if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] != AVAuthorizationStatusAuthorized) {
    reject(@"permission_denied", @"Camera access is required to broadcast.", nil);
    return;
  }
  // Behind any earlier frame-source stop on the command queue, so a quick restart never has the old
  // session's teardown stop the new session's frames.
  dispatch_async(sCommands, ^{
    dispatch_async(dispatch_get_main_queue(), ^{
      @try {
        if (sSource == nil) sSource = [[NosmaiTencentVideoSource alloc] init];
        NSError *error = nil;
        if (![[NosmaiTencentSession shared] join:request source:sSource error:&error]) {
          reject(error.userInfo[@"code"] ?: @"start_failed", error.localizedDescription, error);
          return;
        }
        resolve(@{@"sharedContext" : @NO});
      } @catch (NSException *exception) {
        NSLog(@"[NosmaiTencentLive] join failed: %@", exception);
        reject(@"native_error", exception.reason ?: @"join failed", nil);
      }
    });
  });
}

- (void)setScreenOn:(BOOL)on {
  if (_screenOn == on) return;
  _screenOn = on;
  dispatch_async(dispatch_get_main_queue(), ^{ [UIApplication sharedApplication].idleTimerDisabled = on; });
}

#pragma mark - Permissions

- (void)requestAccessFor:(AVMediaType)type completion:(void (^)(BOOL))completion {
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:type];
  if (status != AVAuthorizationStatusNotDetermined) {
    completion(status == AVAuthorizationStatusAuthorized);
    return;
  }
  [AVCaptureDevice requestAccessForMediaType:type
                           completionHandler:^(BOOL granted) {
                             dispatch_async(dispatch_get_main_queue(), ^{ completion(granted); });
                           }];
}

#pragma mark - Process diagnostics

/// App CPU (percent of one core, like `top`) and memory footprint.
- (NSDictionary<NSString *, id> *)processSample {
  double cpuSeconds = 0;
  struct task_thread_times_info threadTimes;
  mach_msg_type_number_t count = TASK_THREAD_TIMES_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_THREAD_TIMES_INFO, (task_info_t)&threadTimes, &count) == KERN_SUCCESS) {
    cpuSeconds += threadTimes.user_time.seconds + threadTimes.user_time.microseconds / 1e6;
    cpuSeconds += threadTimes.system_time.seconds + threadTimes.system_time.microseconds / 1e6;
  }
  struct task_basic_info_64 basic;
  count = TASK_BASIC_INFO_64_COUNT;
  if (task_info(mach_task_self(), TASK_BASIC_INFO_64, (task_info_t)&basic, &count) == KERN_SUCCESS) {
    // Threads that already exited.
    cpuSeconds += basic.user_time.seconds + basic.user_time.microseconds / 1e6;
    cpuSeconds += basic.system_time.seconds + basic.system_time.microseconds / 1e6;
  }
  CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
  double cpuPercent = 0;
  if (_lastCpuAt > 0 && now > _lastCpuAt) {
    cpuPercent = MAX(0, (cpuSeconds - _lastCpuSeconds) / (now - _lastCpuAt) * 100.0);
  }
  _lastCpuAt = now;
  _lastCpuSeconds = cpuSeconds;

  double memoryMb = 0;
  task_vm_info_data_t vm;
  count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&vm, &count) == KERN_SUCCESS) {
    memoryMb = vm.phys_footprint / (1024.0 * 1024.0);
  }
  return @{@"cpuPercent" : @(cpuPercent), @"rssMb" : @(memoryMb)};
}

@end
