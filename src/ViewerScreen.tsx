import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  NosmaiLiveException,
  NosmaiLiveRoom,
  NosmaiLiveViewer,
  NosmaiLiveViewerView,
  useNosmaiLive,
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
  /** The broadcaster to watch. */
  hostUserId: string;
  onExit: () => void;
}

/** Joins the Tencent RTC room and shows the broadcaster's filtered video. Viewers need no Nosmai license. */
export function ViewerScreen({ config, roomId, userId, hostUserId, onExit }: Props) {
  const [viewer, setViewer] = useState<NosmaiLiveViewer | null>(null);
  const [status, setStatus] = useState('Getting UserSig…');
  const [leaving, setLeaving] = useState(false);
  const viewerRef = useRef<NosmaiLiveViewer | null>(null);
  const alive = useRef(true);
  useNosmaiLive(viewer);

  const statusFor = useCallback(
    (state: NosmaiLiveState, client: NosmaiLiveViewer): string => {
      switch (state) {
        case 'connecting':
          return `Joining room ${roomId}…`;
        case 'waitingForHost':
          return 'Connected — waiting for the broadcaster';
        case 'live':
          return `Watching ${client.watchingUserId ?? 'broadcaster'}`;
        case 'reconnecting':
          return 'Reconnecting…';
        case 'paused':
          return 'Paused in background';
        case 'stopping':
          return 'Leaving…';
        case 'stopped':
          return client.endedByHost ? 'The broadcaster ended the live' : 'Left';
        case 'failed':
          return `Failed: ${client.error}`;
        default:
          return status;
      }
    },
    [roomId, status],
  );

  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        const credentials = await resolveCredentials({ config, host: false, userId });
        if (!alive.current) return;
        const client = new NosmaiLiveViewer({
          credentials,
          room: new NosmaiLiveRoom(roomFromText(roomId)),
          hostUserId,
        });
        client.addListener(() => {
          const st = client.stats;
          debugLog(
            `viewer state=${client.state} endedByHost=${client.endedByHost} video=${client.hasVideo} ` +
              `fps=${st.fps} ${st.width}x${st.height} ${st.videoBitrateKbps}kbps rtt=${st.rttMs}ms loss=${st.downLossPercent.toFixed(1)}%`,
          );
          if (alive.current) setStatus(statusFor(client.state, client));
        });
        viewerRef.current = client;
        setViewer(client);
        setStatus(`Joining room ${roomId}…`);
        await client.start();
      } catch (e) {
        if (!alive.current) return;
        if (e instanceof CredentialsError) setStatus(e.message);
        else if (e instanceof NosmaiLiveException) setStatus(`${e.code}: ${e.message}`);
        else setStatus(`Failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
    return () => {
      alive.current = false;
      viewerRef.current?.dispose();
    };
    // Joins once per screen; statusFor only formats text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leave = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    await viewerRef.current?.stop();
    onExit();
  }, [leaving, onExit]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  const active = viewer?.isActive ?? false;
  const warning = viewer?.warning;
  return (
    <View style={styles.root}>
      {viewer && active && !leaving ? (
        <NosmaiLiveViewerView viewer={viewer} placeholder={<Text style={styles.placeholder}>📺</Text>} />
      ) : null}
      <SafeAreaView style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <RoundButton label="‹" onPress={leave} />
          <View style={styles.stateChip}>
            <Text style={styles.stateText}>{viewer?.state ?? 'idle'}</Text>
          </View>
          <View style={styles.spacer} />
          {viewer ? (
            <RoundButton
              label={viewer.speakerMuted ? '🔇' : '🔊'}
              onPress={() => viewer.setSpeakerMuted(!viewer.speakerMuted)}
            />
          ) : null}
        </View>
        {viewer && active ? (
          <View style={styles.stats} pointerEvents="none">
            <StatsOverlay stats={viewer.stats} host={false} />
          </View>
        ) : null}
        <View style={styles.spacer} pointerEvents="none" />
        <Text style={styles.status}>{warning && active ? `${status}\n${warning}` : status}</Text>
        <View style={styles.bottom}>
          <BigButton label="Leave" color={colors.red} disabled={leaving} onPress={leave} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
  spacer: { flex: 1 },
  stateChip: { backgroundColor: colors.card, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  stateText: { color: '#fff', fontSize: 12 },
  stats: { paddingHorizontal: 8, alignSelf: 'flex-start' },
  placeholder: { fontSize: 64, opacity: 0.3 },
  status: { color: '#fff', fontSize: 12, padding: 12 },
  bottom: { paddingHorizontal: 16, paddingBottom: 12 },
});
