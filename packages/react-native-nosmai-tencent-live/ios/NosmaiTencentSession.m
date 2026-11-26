#import "NosmaiTencentSession.h"

#import "NosmaiTencentTRTC.h"
#import "NosmaiTencentVideoSource.h"

NSString *const NosmaiTencentLiveErrorDomain = @"com.nosmai.tencent_live";

NSError *NosmaiTencentLiveError(NSString *code, NSString *message) {
  return [NSError errorWithDomain:NosmaiTencentLiveErrorDomain
                             code:1
                         userInfo:@{NSLocalizedDescriptionKey : message, @"code" : code}];
}

static const NSTimeInterval kLeaveWait = 3.0;
static const NSTimeInterval kRetryAfter = 8.0;

@implementation NosmaiTencentJoinRequest
@end

@interface NosmaiTencentSession () <TRTCCloudDelegate>
@end

@implementation NosmaiTencentSession {
  NosmaiTencentJoinRequest *_request;
  TRTCCloud *_cloud;
  NosmaiTencentVideoSource *_source;
  BOOL _loggedIn;
  BOOL _leaving;
  NSUInteger _leaveToken;

  BOOL _micMuted;
  BOOL _videoMuted;
  BOOL _speakerMuted;
  BOOL _foreground;
  TRTCVideoEncParam *_encoder;

  // Viewer state.
  NSMutableOrderedSet<NSString *> *_remoteUsers;
  NSMutableOrderedSet<NSString *> *_videoUsers;
  UIView *_remoteView;
  NSString *_subscribedUser;
  UIView *_subscribedView;
  NSString *_firstFrameUser;
  BOOL _retried;
  NSNumber *_reportedOn;
  NSString *_reportedUser;
  BOOL _didReport;
  NSUInteger _retryToken;

  TRTCStatistics *_lastStats;
  TRTCQuality _lastQuality;
}

+ (instancetype)shared {
  static NosmaiTencentSession *instance;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ instance = [[NosmaiTencentSession alloc] init]; });
  return instance;
}

- (instancetype)init {
  if ((self = [super init])) {
    _remoteUsers = [NSMutableOrderedSet orderedSet];
    _videoUsers = [NSMutableOrderedSet orderedSet];
    _foreground = YES;
    _lastQuality = TRTCQuality_Unknown;
    self.emit = ^(NSDictionary *event) {};
  }
  return self;
}

- (NosmaiTencentJoinRequest *)request {
  return _request;
}

- (NSString *)sdkVersion {
  @try {
    return [TRTCCloud getSDKVersion] ?: @"";
  } @catch (NSException *exception) {
    return @"";
  }
}

#pragma mark - Join / leave

- (BOOL)join:(NosmaiTencentJoinRequest *)join source:(NosmaiTencentVideoSource *)source error:(NSError **)error {
  if (_request != nil) {
    if (error) {
      *error = NosmaiTencentLiveError(@"already_active", @"Another TRTC session is active. Leave it first.");
    }
    return NO;
  }
  TRTCCloud *trtc = [TRTCCloud sharedInstance];
  [self resetState];
  _request = join;
  _cloud = trtc;
  _source = join.host ? source : nil;
  _micMuted = join.micMuted;
  _videoMuted = join.videoMuted;
  _speakerMuted = join.speakerMuted;
  @try {
    [trtc addDelegate:self];
    if (join.host) {
      if (source == nil) {
        [NSException raise:NSInvalidArgumentException format:@"No frame source."];
      }
      [self configureBroadcaster:trtc join:join source:source];
    } else {
      [trtc muteAllRemoteAudio:join.speakerMuted];
    }
    TRTCParams *params = [[TRTCParams alloc] init];
    params.sdkAppId = join.sdkAppId;
    params.userId = join.userId;
    params.userSig = join.userSig;
    if (join.strRoomId.length > 0) {
      params.strRoomId = join.strRoomId;
    } else {
      params.roomId = join.roomId;
    }
    params.role = join.host ? TRTCRoleAnchor : TRTCRoleAudience;
    [trtc enterRoom:params appScene:TRTCAppSceneLIVE];
  } @catch (NSException *exception) {
    NSLog(@"[NosmaiTencentLive] join failed: %@", exception);
    [self cleanUp];
    void (^onLeft)(NosmaiTencentJoinRequest *) = self.onLeft;
    if (onLeft) onLeft(join);
    if (error) {
      *error = NosmaiTencentLiveError(@"start_failed", exception.reason ?: exception.name);
    }
    return NO;
  }
  return YES;
}

- (void)configureBroadcaster:(TRTCCloud *)trtc
                        join:(NosmaiTencentJoinRequest *)join
                      source:(NosmaiTencentVideoSource *)source {
  TRTCVideoEncParam *enc = [[TRTCVideoEncParam alloc] init];
  if (join.maxLongSide >= 1920) {
    enc.videoResolution = TRTCVideoResolution_1920_1080;
  } else if (join.maxLongSide >= 1280) {
    enc.videoResolution = TRTCVideoResolution_1280_720;
  } else if (join.maxLongSide >= 960) {
    enc.videoResolution = TRTCVideoResolution_960_540;
  } else {
    enc.videoResolution = TRTCVideoResolution_640_360;
  }
  enc.resMode = TRTCVideoResolutionModePortrait;
  enc.videoFps = (int)join.fps;
  enc.videoBitrate = (int)join.bitrateKbps;
  enc.minVideoBitrate = (int)join.minBitrateKbps;
  enc.enableAdjustRes = join.adaptResolutionToNetwork;
  _encoder = enc;
  [trtc setVideoEncoderParam:enc];

  __weak NosmaiTencentSession *weakSelf = self;
  source.onSendingChanged = ^(BOOL on) {
    NosmaiTencentSession *strongSelf = weakSelf;
    if (strongSelf != nil && strongSelf->_request.host) {
      strongSelf.emit(@{@"type" : @"sending", @"on" : @(on)});
    }
  };
  // Enables custom video capture; must precede enterRoom.
  [source armWithFps:join.fps adaptToThermalState:join.adaptToThermalState];
  if (join.publishAudio) [trtc startLocalAudio:TRTCAudioQualityDefault];
  [trtc muteLocalAudio:(join.micMuted || !join.publishAudio)];
  [trtc muteLocalVideo:TRTCVideoStreamTypeBig mute:join.videoMuted];
}

- (void)leave {
  NosmaiTencentJoinRequest *current = _request;
  if (current == nil) {
    // Already over (or never started): confirm at once so JavaScript never waits.
    self.emit(@{@"type" : @"left", @"reason" : @"BySelf"});
    return;
  }
  if (_leaving) return;
  if (!_loggedIn) {
    // Still entering: cancel the request, then end at once.
    @try {
      [_cloud exitRoom];
    } @catch (NSException *exception) {
    }
    [self finishLeave:@"BySelf"];
    return;
  }
  _leaving = YES;
  @try {
    [_cloud exitRoom];
  } @catch (NSException *exception) {
    NSLog(@"[NosmaiTencentLive] exitRoom failed: %@", exception);
  }
  // onExitRoom confirms; never wait for it for long.
  NSUInteger token = ++_leaveToken;
  __weak NosmaiTencentSession *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kLeaveWait * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    NosmaiTencentSession *strongSelf = weakSelf;
    if (strongSelf != nil && strongSelf->_leaveToken == token && strongSelf->_leaving) {
      [strongSelf finishLeave:@"BySelf"];
    }
  });
}

- (void)finishLeave:(NSString *)reason {
  NosmaiTencentJoinRequest *current = _request;
  if (current == nil) return;
  [self cleanUp];
  self.emit(@{@"type" : @"left", @"reason" : reason});
  void (^onLeft)(NosmaiTencentJoinRequest *) = self.onLeft;
  if (onLeft) onLeft(current);
}

/// Releases everything this session set up (the frame source is stopped by `onLeft`).
- (void)cleanUp {
  _leaveToken++;
  _retryToken++;
  NosmaiTencentJoinRequest *current = _request;
  TRTCCloud *trtc = _cloud;
  if (trtc != nil) {
    @try {
      [self unsubscribe];
      if (current.host) {
        [trtc stopLocalAudio];
        [trtc muteLocalAudio:NO];
        [trtc muteLocalVideo:TRTCVideoStreamTypeBig mute:NO];
      } else {
        [trtc muteAllRemoteAudio:NO];
      }
      [trtc removeDelegate:self];
    } @catch (NSException *exception) {
      NSLog(@"[NosmaiTencentLive] Leaving the TRTC room failed: %@", exception);
    }
  }
  _source.onSendingChanged = nil;
  [self resetState];
}

#pragma mark - Mute / foreground

- (void)setMicMuted:(BOOL)muted {
  _micMuted = muted;
  [self applyMedia];
}

- (void)setVideoMuted:(BOOL)muted {
  _videoMuted = muted;
  [self applyMedia];
}

- (void)setSpeakerMuted:(BOOL)muted {
  _speakerMuted = muted;
  [self applyMedia];
}

- (void)setForeground:(BOOL)foreground {
  if (_foreground == foreground) return;
  _foreground = foreground;
  [self applyMedia];
  if (_request != nil && !_request.host) [self refreshSubscriptions];
}

- (void)setMaxFps:(NSInteger)fps {
  NSInteger value = MAX(1, MIN(30, fps));
  [_source setMaxFps:value];
  if (_encoder != nil) {
    _encoder.videoFps = (int)value;
    @try {
      [_cloud setVideoEncoderParam:_encoder];
    } @catch (NSException *exception) {
    }
  }
}

- (void)applyMedia {
  NosmaiTencentJoinRequest *current = _request;
  TRTCCloud *trtc = _cloud;
  if (current == nil || trtc == nil) return;
  if (current.host) {
    [trtc muteLocalAudio:(_micMuted || !current.publishAudio)];
    // Nothing is sent from the background (the camera belongs to the foreground app).
    [trtc muteLocalVideo:TRTCVideoStreamTypeBig mute:(_videoMuted || !_foreground)];
  } else {
    [trtc muteAllRemoteAudio:_speakerMuted];
  }
}

#pragma mark - Remote video (viewer)

- (void)attachRemoteView:(UIView *)view {
  if (_remoteView != view) {
    if (_subscribedView != nil) [self unsubscribe];
    _remoteView = view;
  }
  [self refreshSubscriptions];
}

- (void)detachRemoteView:(UIView *)view {
  if (_remoteView != view) return;
  [self unsubscribe];
  _remoteView = nil;
  [self reportRemote];
}

/// Shows the broadcaster in the attached view, and reports what is shown.
- (void)refreshSubscriptions {
  NosmaiTencentJoinRequest *current = _request;
  if (current == nil || current.host || !_loggedIn || _leaving) return;
  NSString *target = _foreground ? [self pickBroadcaster:current] : nil;
  UIView *view = _remoteView;
  if (_subscribedUser != nil && (![_subscribedUser isEqualToString:target ?: @""] || _subscribedView != view)) {
    [self unsubscribe];
  }
  if (target != nil && view != nil && _subscribedUser == nil) [self subscribe:target view:view];
  [self reportRemote];
}

/// The named broadcaster, else the one already watched, else the first remote user with video.
- (NSString *)pickBroadcaster:(NosmaiTencentJoinRequest *)current {
  if (current.hostUserId.length > 0) {
    NSString *wanted = current.hostUserId;
    return ([_videoUsers containsObject:wanted] && [_remoteUsers containsObject:wanted]) ? wanted : nil;
  }
  if (_subscribedUser != nil && [_videoUsers containsObject:_subscribedUser] &&
      [_remoteUsers containsObject:_subscribedUser]) {
    return _subscribedUser;
  }
  for (NSString *user in _videoUsers) {
    if ([_remoteUsers containsObject:user]) return user;
  }
  return nil;
}

- (void)subscribe:(NSString *)user view:(UIView *)view {
  TRTCCloud *trtc = _cloud;
  if (trtc == nil) return;
  @try {
    [trtc startRemoteView:user streamType:TRTCVideoStreamTypeBig view:view];
    // The whole portrait frame, upright and unmirrored, letterboxed instead of cropped.
    TRTCRenderParams *params = [[TRTCRenderParams alloc] init];
    params.fillMode = TRTCVideoFillMode_Fit;
    params.rotation = TRTCVideoRotation_0;
    params.mirrorType = TRTCVideoMirrorTypeDisable;
    [trtc setRemoteRenderParams:user streamType:TRTCVideoStreamTypeBig params:params];
    _subscribedUser = user;
    _subscribedView = view;
    _firstFrameUser = nil;
    NSUInteger token = ++_retryToken;
    __weak NosmaiTencentSession *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kRetryAfter * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [weakSelf retrySubscription:token];
    });
  } @catch (NSException *exception) {
    NSLog(@"[NosmaiTencentLive] startRemoteView failed: %@", exception);
    [self warn:[NSString stringWithFormat:@"Showing the broadcaster's video failed: %@", exception.reason]];
  }
}

/// One-time recovery only: never loops if the broadcaster has no video.
- (void)retrySubscription:(NSUInteger)token {
  if (token != _retryToken) return;
  NSString *user = _subscribedUser;
  if (user != nil && ![_firstFrameUser isEqualToString:user] && !_retried) {
    _retried = YES;
    [self warn:@"No first frame after 8 s; subscribing again once"];
    [self unsubscribe];
    [self refreshSubscriptions];
  }
}

- (void)unsubscribe {
  _retryToken++;
  NSString *user = _subscribedUser;
  if (user != nil) {
    @try {
      [_cloud stopRemoteView:user streamType:TRTCVideoStreamTypeBig];
    } @catch (NSException *exception) {
    }
  }
  _subscribedUser = nil;
  _subscribedView = nil;
  _firstFrameUser = nil;
}

- (void)reportRemote {
  NosmaiTencentJoinRequest *current = _request;
  if (current == nil || current.host) return;
  NSString *shown = _subscribedUser;
  BOOL on = shown != nil && [_firstFrameUser isEqualToString:shown];
  NSString *user = shown ?: (_foreground ? [self pickBroadcaster:current] : nil);
  BOOL sameUser = (user == nil && _reportedUser == nil) || [user isEqualToString:_reportedUser ?: @"\0"];
  if (_didReport && _reportedOn.boolValue == on && sameUser) return;
  _didReport = YES;
  _reportedOn = @(on);
  _reportedUser = user;
  self.emit(@{@"type" : @"remoteVideo", @"userId" : (id)user ?: (id)[NSNull null], @"on" : @(on)});
}

#pragma mark - TRTCCloudDelegate

- (void)onEnterRoom:(NSInteger)result {
  NosmaiTencentJoinRequest *join = _request;
  if (join == nil) return;
  if (result > 0) {
    _loggedIn = YES;
    self.emit(@{@"type" : @"joined"});
    if (join.host) [self publishSource];
  } else {
    NSLog(@"[NosmaiTencentLive] enterRoom failed: %ld", (long)result);
    NSString *message = [self describeEnterError:result];
    [self cleanUp];
    void (^onLeft)(NosmaiTencentJoinRequest *) = self.onLeft;
    if (onLeft) onLeft(join);
    self.emit(@{@"type" : @"error", @"code" : @(result), @"message" : message, @"fatal" : @YES});
  }
}

- (void)publishSource {
  @try {
    [_source publish];
  } @catch (NSException *exception) {
    NSLog(@"[NosmaiTencentLive] publish failed: %@", exception);
    [self warn:[NSString stringWithFormat:@"Publishing Nosmai frames failed: %@", exception.reason]];
  }
}

- (void)onExitRoom:(NSInteger)reason {
  if (_request == nil) return;
  NSString *name = reason == 0 ? @"BySelf" : reason == 1 ? @"Kicked" : reason == 2 ? @"RoomDismissed" : @"Unknown";
  [self finishLeave:name];
}

- (void)onError:(TXLiteAVError)errCode errMsg:(NSString *)errMsg extInfo:(NSDictionary *)extInfo {
  if (_request == nil) return;
  NSInteger code = (NSInteger)errCode;
  NSString *message = [NSString stringWithFormat:@"TRTC %ld: %@", (long)code, errMsg ?: @""];
  // Camera/microphone device errors (-1300..-1399) do not end the room session.
  BOOL fatal = !(code >= -1399 && code <= -1300);
  self.emit(@{@"type" : @"error", @"code" : @(code), @"message" : message, @"fatal" : @(fatal)});
}

- (void)onWarning:(TXLiteAVWarning)warningCode warningMsg:(NSString *)warningMsg extInfo:(NSDictionary *)extInfo {
  if (_request == nil) return;
  NSLog(@"[NosmaiTencentLive] TRTC warning %ld: %@", (long)warningCode, warningMsg);
}

- (void)onConnectionLost {
  if (_request != nil && _loggedIn) self.emit(@{@"type" : @"reconnecting"});
}

- (void)onConnectionRecovery {
  if (_request != nil && _loggedIn) self.emit(@{@"type" : @"reconnected"});
}

- (void)onRemoteUserEnterRoom:(NSString *)userId {
  if (userId == nil || _request == nil) return;
  [_remoteUsers addObject:userId];
  [self refreshSubscriptions];
}

- (void)onRemoteUserLeaveRoom:(NSString *)userId reason:(NSInteger)reason {
  NosmaiTencentJoinRequest *join = _request;
  if (join == nil || userId == nil) return;
  BOOL wasWatched = [userId isEqualToString:_subscribedUser ?: @"\0"] ||
                    [userId isEqualToString:join.hostUserId ?: @"\0"] ||
                    [userId isEqualToString:_reportedUser ?: @"\0"];
  [_remoteUsers removeObject:userId];
  [_videoUsers removeObject:userId];
  if (!join.host && wasWatched) self.emit(@{@"type" : @"remoteLeft", @"userId" : userId});
  if ([userId isEqualToString:_subscribedUser ?: @"\0"]) [self unsubscribe];
  [self refreshSubscriptions];
}

- (void)onUserVideoAvailable:(NSString *)userId available:(BOOL)available {
  if (userId == nil || _request == nil) return;
  if (available) {
    [_remoteUsers addObject:userId];
    [_videoUsers addObject:userId];
  } else {
    [_videoUsers removeObject:userId];
    if ([userId isEqualToString:_subscribedUser ?: @"\0"]) [self unsubscribe];
  }
  [self refreshSubscriptions];
}

- (void)onFirstVideoFrame:(NSString *)userId streamType:(TRTCVideoStreamType)streamType width:(int)width height:(int)height {
  if (userId != nil && [userId isEqualToString:_subscribedUser ?: @"\0"]) {
    _firstFrameUser = userId;
    _retryToken++;  // Cancels the pending retry.
    [self reportRemote];
  }
}

- (void)onNetworkQuality:(TRTCQualityInfo *)localQuality remoteQuality:(NSArray<TRTCQualityInfo *> *)remoteQuality {
  if (localQuality != nil) _lastQuality = localQuality.quality;
}

- (void)onStatistics:(TRTCStatistics *)statistics {
  _lastStats = statistics;
}

#pragma mark - Stats

- (NSDictionary<NSString *, id> *)stats {
  NosmaiTencentJoinRequest *current = _request;
  NSMutableDictionary<NSString *, id> *rtc = [NSMutableDictionary dictionary];
  rtc[@"inRoom"] = @(_loggedIn);
  if (current == nil || !_loggedIn) return rtc;
  rtc[@"participants"] = @(_remoteUsers.count);
  rtc[@"network"] = [self networkName:_lastQuality];
  TRTCStatistics *stats = _lastStats;
  if (stats == nil) return rtc;
  rtc[@"rttMs"] = @(stats.rtt);
  rtc[@"upLossPercent"] = @(stats.upLoss);
  rtc[@"downLossPercent"] = @(stats.downLoss);
  if (current.host) {
    TRTCLocalStatistics *local = nil;
    for (TRTCLocalStatistics *item in stats.localStatistics) {
      if (item.streamType == TRTCVideoStreamTypeBig) {
        local = item;
        break;
      }
    }
    if (local == nil) local = stats.localStatistics.firstObject;
    if (local != nil) {
      rtc[@"width"] = @(local.width);
      rtc[@"height"] = @(local.height);
      rtc[@"fps"] = @(local.frameRate);
      rtc[@"videoBitrateKbps"] = @(local.videoBitrate);
      rtc[@"audioBitrateKbps"] = @(local.audioBitrate);
    }
  } else {
    TRTCRemoteStatistics *remote = nil;
    for (TRTCRemoteStatistics *item in stats.remoteStatistics) {
      if (![item.userId isEqualToString:_subscribedUser ?: @"\0"]) continue;
      if (remote == nil || item.streamType == TRTCVideoStreamTypeBig) remote = item;
    }
    if (remote != nil) {
      rtc[@"width"] = @(remote.width);
      rtc[@"height"] = @(remote.height);
      rtc[@"fps"] = @(remote.frameRate);
      rtc[@"videoBitrateKbps"] = @(remote.videoBitrate);
      rtc[@"audioBitrateKbps"] = @(remote.audioBitrate);
      rtc[@"latencyMs"] = @(remote.point2PointDelay);
    }
  }
  return rtc;
}

#pragma mark - Helpers

- (void)resetState {
  _request = nil;
  _source = nil;
  _loggedIn = NO;
  _leaving = NO;
  _micMuted = NO;
  _videoMuted = NO;
  _speakerMuted = NO;
  _foreground = YES;
  _encoder = nil;
  [_remoteUsers removeAllObjects];
  [_videoUsers removeAllObjects];
  _subscribedUser = nil;
  _subscribedView = nil;
  _firstFrameUser = nil;
  _retried = NO;
  _reportedOn = nil;
  _reportedUser = nil;
  _didReport = NO;
  _lastStats = nil;
  _lastQuality = TRTCQuality_Unknown;
}

- (void)warn:(NSString *)message {
  if (_request != nil) self.emit(@{@"type" : @"warning", @"message" : message});
}

- (NSString *)networkName:(TRTCQuality)quality {
  switch (quality) {
    case TRTCQuality_Excellent:
    case TRTCQuality_Good:
      return @"Good";
    case TRTCQuality_Poor:
      return @"Normal";
    case TRTCQuality_Bad:
    case TRTCQuality_Vbad:
    case TRTCQuality_Down:
      return @"Bad";
    default:
      return @"Unknown";
  }
}

- (NSString *)describeEnterError:(NSInteger)result {
  switch (result) {
    case -3301:
      return @"Entering the room failed (-3301). Check the SDKAppID, that the UserSig is valid for this user ID, and the room ID.";
    case -3308:
      return @"The room ID is not valid for this SDKAppID (-3308).";
    case -100013:
      return @"The UserSig is invalid or expired (-100013). Generate a new one for this user ID.";
    case -100018:
      return @"The UserSig does not match this user ID or SDKAppID (-100018).";
    default:
      return [NSString stringWithFormat:@"Entering the TRTC room failed (%ld).", (long)result];
  }
}

@end
