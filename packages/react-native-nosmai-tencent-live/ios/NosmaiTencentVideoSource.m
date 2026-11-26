#import "NosmaiTencentVideoSource.h"

#import <CoreVideo/CoreVideo.h>
#import <QuartzCore/QuartzCore.h>

#import "NosmaiTencentFrameTap.h"
#import "NosmaiTencentTRTC.h"

static const CFTimeInterval kResyncAfter = 0.2;
/// Targets at or above this rate send every Nosmai frame (the camera's own rate) unpaced: pacing at the
/// camera's own rate would only drop frames that arrive with a little jitter.
static const NSInteger kNoPacingFps = 30;

@implementation NosmaiTencentVideoSource {
  NSLock *_lock;
  dispatch_queue_t _sendQueue;
  dispatch_semaphore_t _inFlight;

  // Under _lock.
  BOOL _armed;
  BOOL _publishing;
  BOOL _sendingReported;
  BOOL _adaptToThermalState;
  NSInteger _maxFps;
  CFTimeInterval _nextDeadline;
  uint64_t _framesIn;
  uint64_t _sent;
  uint64_t _dropped;
  uint64_t _paced;
  uint64_t _errors;
  size_t _lastWidth;
  size_t _lastHeight;
  NSString *_lastError;

  // Rate bookkeeping for -stats (under _lock).
  CFTimeInterval _lastStatsAt;
  uint64_t _lastStatsIn;
  uint64_t _lastStatsSent;
}

- (instancetype)init {
  if ((self = [super init])) {
    _lock = [[NSLock alloc] init];
    _sendQueue = dispatch_queue_create("com.nosmai.tencent_live.send", DISPATCH_QUEUE_SERIAL);
    _inFlight = dispatch_semaphore_create(1);
    _maxFps = 24;
    _adaptToThermalState = YES;
    _lastError = @"";
  }
  return self;
}

- (void)dealloc {
  [NosmaiTencentFrameTap uninstall];
}

#pragma mark - Lifecycle

- (void)armWithFps:(NSInteger)fps adaptToThermalState:(BOOL)adapt {
  // A reload can leave a previous session armed.
  if ([self isArmed]) [self stop];
  [_lock lock];
  _maxFps = MAX(1, MIN(60, fps));
  _adaptToThermalState = adapt;
  _nextDeadline = 0;
  _framesIn = _sent = _dropped = _paced = _errors = 0;
  _lastWidth = _lastHeight = 0;
  _lastError = @"";
  _lastStatsAt = 0;
  _lastStatsIn = _lastStatsSent = 0;
  _sendingReported = NO;
  [_lock unlock];
  // Must be enabled before entering the room, or TRTC opens its own camera.
  [[TRTCCloud sharedInstance] enableCustomVideoCapture:TRTCVideoStreamTypeBig enable:YES];
  [_lock lock];
  _armed = YES;
  [_lock unlock];
}

- (void)publish {
  [_lock lock];
  if (!_armed) {
    [_lock unlock];
    [NSException raise:NSInternalInconsistencyException format:@"Call arm before publish"];
  }
  BOOL already = _publishing;
  _publishing = YES;
  _nextDeadline = 0;
  [_lock unlock];
  if (already) return;
  __weak NosmaiTencentVideoSource *weakSelf = self;
  [NosmaiTencentFrameTap install:^(CVPixelBufferRef pixelBuffer, double timestamp) {
    [weakSelf onFrame:pixelBuffer];
  }];
}

- (void)setMaxFps:(NSInteger)fps {
  [_lock lock];
  _maxFps = MAX(1, MIN(60, fps));
  [_lock unlock];
}

- (void)stop {
  [_lock lock];
  BOOL wasArmed = _armed;
  BOOL wasReported = _sendingReported;
  _publishing = NO;
  _armed = NO;
  _sendingReported = NO;
  [_lock unlock];
  // Remove the producer first, then drain the consumer queue.
  [NosmaiTencentFrameTap uninstall];
  dispatch_sync(_sendQueue, ^{});
  if (wasReported) [self notifySending:NO];
  if (wasArmed) {
    @try {
      [[TRTCCloud sharedInstance] enableCustomVideoCapture:TRTCVideoStreamTypeBig enable:NO];
    } @catch (NSException *exception) {
      NSLog(@"[NosmaiTencentLive] Disabling custom capture failed: %@", exception);
    }
  }
}

- (BOOL)isArmed {
  [_lock lock];
  BOOL armed = _armed;
  [_lock unlock];
  return armed;
}

- (void)notifySending:(BOOL)sending {
  void (^callback)(BOOL) = self.onSendingChanged;
  if (!callback) return;
  dispatch_async(dispatch_get_main_queue(), ^{ callback(sending); });
}

#pragma mark - Frames

/// Nosmai's processing thread, once per processed frame. Never blocks.
- (void)onFrame:(CVPixelBufferRef)pixelBuffer {
  if (pixelBuffer == NULL) return;
  CFTimeInterval now = CACurrentMediaTime();
  NSInteger fps = [self effectiveFps];
  [_lock lock];
  _framesIn++;
  if (!_publishing) {
    [_lock unlock];
    return;
  }
  // Even spacing at the target rate; TRTC's encoder expects a steady cadence. A frame may arrive up to a
  // quarter interval early.
  CFTimeInterval interval = 1.0 / (double)fps;
  if (fps < kNoPacingFps && _nextDeadline > 0 && now + interval / 4 < _nextDeadline) {
    _paced++;
    [_lock unlock];
    return;
  }
  if (dispatch_semaphore_wait(_inFlight, DISPATCH_TIME_NOW) != 0) {
    _dropped++;
    [_lock unlock];
    return;
  }
  _nextDeadline = (_nextDeadline == 0 || now - _nextDeadline > kResyncAfter) ? now + interval
                                                                             : _nextDeadline + interval;
  [_lock unlock];

  CVPixelBufferRetain(pixelBuffer);
  dispatch_async(_sendQueue, ^{
    [self submit:pixelBuffer];
    CVPixelBufferRelease(pixelBuffer);
    dispatch_semaphore_signal(self->_inFlight);
  });
}

/// Send queue.
- (void)submit:(CVPixelBufferRef)pixelBuffer {
  [_lock lock];
  BOOL publishing = _publishing;
  [_lock unlock];
  if (!publishing) return;

  OSType type = CVPixelBufferGetPixelFormatType(pixelBuffer);
  TRTCVideoPixelFormat format;
  switch (type) {
    case kCVPixelFormatType_32BGRA:
      format = TRTCVideoPixelFormat_32BGRA;
      break;
    case kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange:
    case kCVPixelFormatType_420YpCbCr8BiPlanarFullRange:
      format = TRTCVideoPixelFormat_NV12;
      break;
    default: {
      [_lock lock];
      _dropped++;
      _errors++;
      _lastError = [NSString stringWithFormat:@"Unsupported pixel format 0x%08X", (unsigned)type];
      [_lock unlock];
      return;
    }
  }

  TRTCVideoFrame *frame = [[TRTCVideoFrame alloc] init];
  frame.pixelFormat = format;
  frame.bufferType = TRTCVideoBufferType_PixelBuffer;
  frame.pixelBuffer = pixelBuffer;
  frame.timestamp = [TRTCCloud generateCustomPTS];
  [[TRTCCloud sharedInstance] sendCustomVideoData:TRTCVideoStreamTypeBig frame:frame];

  [_lock lock];
  _sent++;
  _lastWidth = CVPixelBufferGetWidth(pixelBuffer);
  _lastHeight = CVPixelBufferGetHeight(pixelBuffer);
  BOOL firstFrame = !_sendingReported && _publishing;
  if (firstFrame) _sendingReported = YES;
  [_lock unlock];
  if (firstFrame) [self notifySending:YES];
}

#pragma mark - Rate and stats

- (NSInteger)effectiveFps {
  [_lock lock];
  NSInteger fps = _maxFps;
  BOOL adapt = _adaptToThermalState;
  [_lock unlock];
  if (!adapt) return fps;
  switch ([NSProcessInfo processInfo].thermalState) {
    case NSProcessInfoThermalStateCritical:
      return MIN(fps, 10);
    case NSProcessInfoThermalStateSerious:
      return MIN(fps, 15);
    default:
      return fps;
  }
}

+ (NSString *)thermalName {
  switch ([NSProcessInfo processInfo].thermalState) {
    case NSProcessInfoThermalStateNominal:
      return @"nominal";
    case NSProcessInfoThermalStateFair:
      return @"fair";
    case NSProcessInfoThermalStateSerious:
      return @"serious";
    case NSProcessInfoThermalStateCritical:
      return @"critical";
  }
  return @"unknown";
}

- (NSDictionary<NSString *, id> *)stats {
  NSInteger targetFps = [self effectiveFps];
  CFTimeInterval now = CACurrentMediaTime();
  [_lock lock];
  double elapsed = _lastStatsAt > 0 ? now - _lastStatsAt : 0;
  double inputFps = elapsed > 0 ? (double)(_framesIn - _lastStatsIn) / elapsed : 0;
  double txFps = elapsed > 0 ? (double)(_sent - _lastStatsSent) / elapsed : 0;
  // Publishing, but Nosmai delivered nothing since the last sample: something switched its live-frame
  // output off (e.g. the React Native SDK on a camera switch). Asked again below, outside the lock.
  BOOL stalled = _publishing && elapsed > 0 && _framesIn == _lastStatsIn;
  NSDictionary *stats = @{
    @"armed" : @(_armed),
    @"publishing" : @(_publishing),
    @"transport" : @"pixelBuffer",
    @"sharedContext" : @NO,
    @"framesIn" : @(_framesIn),
    @"sent" : @(_sent),
    @"dropped" : @(_dropped),
    @"paced" : @(_paced),
    @"errors" : @(_errors),
    @"inputFps" : @(inputFps),
    @"txFps" : @(txFps),
    @"targetFps" : @(targetFps),
    @"convertMsAvg" : @0,  // No conversion: TRTC takes Nosmai's pixel buffer as it is.
    @"width" : @(_lastWidth),
    @"height" : @(_lastHeight),
    @"thermal" : [NosmaiTencentVideoSource thermalName],
    @"lastError" : _lastError ?: @"",
  };
  _lastStatsAt = now;
  _lastStatsIn = _framesIn;
  _lastStatsSent = _sent;
  [_lock unlock];
  if (stalled) [NosmaiTencentFrameTap ensureOutputEnabled];
  return stats;
}

@end
