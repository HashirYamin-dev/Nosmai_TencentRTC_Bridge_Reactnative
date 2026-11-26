import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { NosmaiLiveStats } from 'react-native-nosmai-tencent-live';

const f = (v: number, digits = 1) => v.toFixed(digits);

/** Compact, monospace diagnostics. Every value is measured: Tencent QoS, the frame counters, CPU and RSS. */
export function statsLines(stats: NosmaiLiveStats, host: boolean): { headline: string; lines: string[] } {
  const headline = host ? `preview ${f(stats.nosmaiFps)} fps   send ${f(stats.sendFps)} fps` : `fps ${stats.fps}`;
  const lines = [
    ...(host
      ? [
          `trtc out ${stats.fps} fps ${stats.width}x${stats.height}  ${stats.videoBitrateKbps} kbps`,
          `path ${stats.transport || '-'}  conv ${f(stats.convertMs, 2)} ms  sent ${stats.framesSent}  drop ${stats.framesDropped}`,
          `rtt ${stats.rttMs} ms  up-loss ${f(stats.upLossPercent, 0)}%`,
          ...(stats.pipelineNote ? [`note ${stats.pipelineNote}`] : []),
        ]
      : [
          `${stats.width}x${stats.height}  ${stats.videoBitrateKbps} kbps`,
          `rtt ${stats.rttMs} ms  down-loss ${f(stats.downLossPercent, 0)}%`,
        ]),
    `CPU ${f(stats.cpuPercent, 0)}% of 1 core  RSS ${f(stats.memoryMb, 0)} MB`,
    `network ${stats.network || '-'}  others ${stats.participants}`,
  ];
  return { headline, lines };
}

export function StatsOverlay({ stats, host }: { stats: NosmaiLiveStats; host: boolean }) {
  const { headline, lines } = statsLines(stats, host);
  return (
    <View style={styles.box}>
      <Text style={styles.headline}>{headline}</Text>
      <Text style={styles.body}>{lines.join('\n')}</Text>
    </View>
  );
}

const mono = { fontFamily: 'monospace', color: '#fff' } as const;
const styles = StyleSheet.create({
  box: { backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6 },
  headline: { ...mono, fontSize: 15, fontWeight: 'bold' },
  body: { ...mono, fontSize: 11, lineHeight: 15 },
});
