import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ActivityIndicator, ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  NosmaiCameraView,
  NosmaiLiveBroadcaster,
  NosmaiLiveException,
  NosmaiLiveRoom,
  NosmaiLiveVideo,
  NosmaiTencentLive,
  useNosmaiLive,
  type NosmaiFilter,
  type NosmaiLiveState,
} from 'react-native-nosmai-tencent-live';

import { CredentialsError, resolveCredentials, roomFromText, type AppConfig } from './config';
import { StatsOverlay } from './StatsOverlay';
import { debugLog } from './debugLog';
import { BigButton, colors, RoundButton } from './ui';

interface Props {
  config: AppConfig;
  roomId: string;
  userId: string;
  onExit: () => void;
  /** Test automation: go live as soon as the preview is ready. */
  autoStart?: boolean;
  /** Test automation: stop this many seconds after going live (0 or omitted: never). */
  autoStopAfter?: number;
}

const NONE = 'none';

/**
 * Full 9:16 Nosmai preview; Start Live publishes exactly that processed video to the Tencent RTC room.
 * Nosmai owns the camera the whole time.
 */
export function HostScreen({ config, roomId, userId, onExit, autoStart, autoStopAfter }: Props) {
  const [nosmaiReady, setNosmaiReady] = useState(false);
  const [previewMounted, setPreviewMounted] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [status, setStatus] = useState('Starting…');
  const [micMuted, setMicMuted] = useState(false);
  const [showStats, setShowStats] = useState(true);
  // true: the host's preview looks like what viewers get (turn left, the picture turns the same way for both).
  // false (Nosmai's default) flips the preview left-right against the stream. Preview only; the stream never changes.
  const [mirror, setMirror] = useState(true);
  const [filters, setFilters] = useState<NosmaiFilter[]>([]);
  const [activeFilter, setActiveFilter] = useState(NONE);
  const [applying, setApplying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [live, setLive] = useState<NosmaiLiveBroadcaster | null>(null);
  useNosmaiLive(live);
  const liveRef = useRef<NosmaiLiveBroadcaster | null>(null);
  const alive = useRef(true);
  const effects = NosmaiTencentLive.effects;

  // Permissions, then Nosmai (the shared GL context is prepared inside initialize).
  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        const permissions = await NosmaiTencentLive.requestPermissions();
        if (!permissions.camera) throw new Error('Camera permission is required to host.');
        if (!permissions.microphone) setMicMuted(true);
        await NosmaiTencentLive.initialize({
          androidLicenseKey: config.nosmaiLicenseKey,
          iosLicenseKey: config.nosmaiIosLicenseKey,
        });
        if (!alive.current) return;
        setNosmaiReady(true);
        setStatus('Opening camera…');
      } catch (e) {
        if (alive.current) setFatal(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [config.nosmaiLicenseKey, config.nosmaiIosLicenseKey]);

  // Nosmai requires the preview to be mounted before processing starts.
  useEffect(() => {
    if (!nosmaiReady || !previewMounted) return;
    effects.startProcessing().catch(e => {
      if (alive.current) setStatus(`Camera error: ${e instanceof Error ? e.message : String(e)}`);
    });
  }, [nosmaiReady, previewMounted, effects]);

  const loadFilters = useCallback(async () => {
    const found: NosmaiFilter[] = [];
    try {
      found.push(...(await effects.getLocalFilters()));
    } catch (e) {
      console.warn('[NosmaiTencentExample] local filters', e);
    }
    try {
      found.push(...(await effects.getCloudFilters({ page: 1, limit: 30 })).filters);
    } catch (e) {
      console.warn('[NosmaiTencentExample] cloud filters', e);
    }
    if (alive.current) setFilters(found);
  }, [effects]);

  const onCameraReady = useCallback(() => {
    // Nosmai calls this again after every camera switch; only the first one matters here.
    if (cameraReady) return;
    setCameraReady(true);
    setStatus('Preview ready');
    void loadFilters();
  }, [cameraReady, loadFilters]);

  const applyFilter = async (filter: NosmaiFilter | null) => {
    if (applying || !cameraReady) return;
    setApplying(true);
    try {
      if (filter == null) {
        await effects.clearAll();
        setActiveFilter(NONE);
        setStatus('Filters cleared');
      } else {
        let path = filter.path;
        if (filter.location === 'cloud' && (!filter.isDownloaded || !path)) {
          setStatus(`Downloading ${filter.displayName}…`);
          path = (await effects.downloadCloudFilter(filter)).path;
        }
        if (!path) throw new Error('No local .nosmai path');
        if (!(await effects.applyEffect(path))) throw new Error('Nosmai rejected the package');
        setActiveFilter(filter.id);
        setStatus(`Applied ${filter.displayName}`);
      }
    } catch (e) {
      setStatus(`Filter failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setApplying(false);
    }
  };

  const statusFor = (state: NosmaiLiveState, client: NosmaiLiveBroadcaster): string => {
    switch (state) {
      case 'connecting':
        return `Joining room ${roomId}…`;
      case 'live':
        return `LIVE in room ${roomId}`;
      case 'reconnecting':
        return 'Reconnecting…';
      case 'paused':
        return 'Paused in background';
      case 'stopping':
        return 'Stopping…';
      case 'stopped':
        return 'Live ended';
      case 'failed':
        return `Failed: ${client.error}`;
      default:
        return status;
    }
  };

  const toggleLive = async () => {
    const current = liveRef.current;
    if (current?.isActive) {
      setStatus('Stopping…');
      await current.stop();
      return;
    }
    setStarting(true);
    setStatus('Getting UserSig…');
    try {
      const credentials = await resolveCredentials({ config, host: true, userId });
      if (!alive.current) return;
      current?.dispose();
      const client = new NosmaiLiveBroadcaster({
        credentials,
        room: new NosmaiLiveRoom(roomFromText(roomId)),
        // Hold 30 FPS even when the phone reports serious heat.
        video: { ...NosmaiLiveVideo.hd, adaptToThermalState: false },
      });
      client.setMicMuted(micMuted);
      client.addListener(() => {
        if (client.state === 'live' && autoStopAfter && !autoStopTimer.current) {
          autoStopTimer.current = setTimeout(() => {
            debugLog('host auto-stop');
            void client.stop();
          }, autoStopAfter * 1000);
        }
        const st = client.stats;
        debugLog(
          `host state=${client.state} preview=${st.nosmaiFps.toFixed(1)} send=${st.sendFps.toFixed(1)} trtc=${st.fps}fps ` +
            `${st.width}x${st.height} ${st.videoBitrateKbps}kbps sent=${st.framesSent} drop=${st.framesDropped} ` +
            `path=${st.transport || '-'} others=${st.participants}`,
        );
        setStatus(statusFor(client.state, client));
      });
      liveRef.current = client;
      setLive(client);
      setStatus(`Joining room ${roomId}…`);
      await client.start();
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof CredentialsError) setStatus(e.message);
      else if (e instanceof NosmaiLiveException) setStatus(`${e.code}: ${e.message}`);
      else setStatus(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setStarting(false);
    }
  };

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    liveRef.current?.setMicMuted(next);
  };

  const autoStarted = useRef(false);
  const autoStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!autoStart || !cameraReady || autoStarted.current) return;
    autoStarted.current = true;
    debugLog('host auto-start');
    void toggleLive();
    // Runs once when the preview becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, cameraReady]);

  const exit = useCallback(async () => {
    if (closing) return;
    setClosing(true);
    try {
      await liveRef.current?.stop();
      if (NosmaiTencentLive.isInitialized) await effects.stopProcessing();
    } catch {
      /* Leaving anyway. */
    }
    onExit();
  }, [closing, effects, onExit]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void exit();
      return true;
    });
    return () => subscription.remove();
  }, [exit]);

  useEffect(
    () => () => {
      liveRef.current?.dispose();
    },
    [],
  );

  const state = live?.state ?? 'idle';
  const isLive = state === 'live';
  const active = live?.isActive ?? false;
  const busy = starting || state === 'stopping';
  const warning = live?.warning;

  return (
    <View style={styles.root}>
      {fatal != null ? (
        <View style={styles.center}>
          <Text style={styles.message}>{fatal}</Text>
        </View>
      ) : nosmaiReady ? (
        // The whole 9:16 frame, exactly what viewers receive. Filling a taller screen would crop the sides.
        <View style={styles.previewBox}>
          <View style={styles.frame916}>
          <NosmaiCameraView
            style={StyleSheet.absoluteFill}
            cameraPosition="front"
            mirror={mirror}
            onLayout={() => setPreviewMounted(true)}
            onReady={onCameraReady}
            onError={e => setStatus(`Camera error: ${e.message}`)}
          />
          </View>
        </View>
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color="#fff" />
        </View>
      )}

      <SafeAreaView style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <RoundButton label="‹" onPress={exit} />
          {isLive ? (
            <View style={styles.liveChip}>
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          ) : null}
          <View style={styles.spacer} />
          <RoundButton label="🪞" active={mirror} onPress={() => setMirror(v => !v)} />
          <RoundButton label="📊" active={showStats} onPress={() => setShowStats(v => !v)} />
          <RoundButton label={micMuted ? '🔇' : '🎤'} onPress={toggleMic} />
          <RoundButton label="🔄" onPress={() => void (live ?? NosmaiTencentLive.effects).switchCamera().catch(() => {})} />
        </View>
        {showStats && live && active ? (
          <View style={styles.stats} pointerEvents="none">
            <StatsOverlay stats={live.stats} host />
          </View>
        ) : null}
        <View style={styles.spacer} pointerEvents="none" />
        {nosmaiReady && cameraReady ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label="None" selected={activeFilter === NONE} onPress={() => void applyFilter(null)} />
            {filters.map(filter => (
              <Chip
                key={filter.id}
                label={filter.displayName || filter.name}
                selected={activeFilter === filter.id}
                onPress={() => void applyFilter(filter)}
              />
            ))}
          </ScrollView>
        ) : null}
        <Text style={styles.status}>{warning && active ? `${status}\n${warning}` : status}</Text>
        <View style={styles.bottom}>
          <BigButton
            label={active ? 'Stop Live' : 'Start Live'}
            color={active ? colors.red : colors.blue}
            disabled={busy || closing || !cameraReady}
            onPress={toggleLive}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}>
      <Text style={styles.chipText}>{selected ? `✓ ${label}` : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24 },
  message: { color: '#fff', textAlign: 'center' },
  previewBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame916: { width: '100%', aspectRatio: 9 / 16 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingTop: 4 },
  spacer: { flex: 1 },
  liveChip: { backgroundColor: colors.red, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  liveText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
  stats: { paddingHorizontal: 8, paddingTop: 8, alignSelf: 'flex-start' },
  chips: { paddingHorizontal: 8, gap: 8, paddingBottom: 8 },
  chip: { backgroundColor: colors.card, borderRadius: 8, paddingHorizontal: 14, height: 36, justifyContent: 'center' },
  chipSelected: { backgroundColor: 'rgba(45,140,255,0.55)' },
  chipText: { color: '#fff', fontSize: 13 },
  status: { color: '#fff', fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 },
  bottom: { paddingHorizontal: 16, paddingBottom: 12 },
});
