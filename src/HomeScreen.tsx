import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { credentialsHint, type AppConfig } from './config';
import { BigButton, colors } from './ui';

export interface JoinParams {
  roomId: string;
  userId: string;
  /** Viewer: the broadcaster to watch. */
  hostUserId: string;
}

interface Props {
  config: AppConfig;
  onOpen: (host: boolean, params: JoinParams) => void;
}

export function HomeScreen({ config, onOpen }: Props) {
  const [room, setRoom] = useState(config.roomId);
  const [hostId, setHostId] = useState(config.hostUserId);
  const [viewerId, setViewerId] = useState(config.viewerUserId);

  const open = (host: boolean) => {
    const userId = (host ? hostId : viewerId).trim();
    if (!room.trim() || !userId || !hostId.trim()) {
      Alert.alert('Enter a room and the user IDs.');
      return;
    }
    onOpen(host, { roomId: room.trim(), userId, hostUserId: hostId.trim() });
  };

  const hostHint = credentialsHint(config, true, hostId.trim());
  const viewerHint = credentialsHint(config, false, viewerId.trim());
  const source = config.userSigUrl ? `UserSig server ${config.userSigUrl}` : 'config/local.json';
  return (
    <SafeAreaView style={styles.root}>
      <Text style={styles.title}>Nosmai × Tencent RTC Live</Text>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Room (number or name)</Text>
        <TextInput style={styles.input} value={room} onChangeText={setRoom} autoCapitalize="none" />
        <Text style={styles.label}>Host user ID</Text>
        <TextInput style={styles.input} value={hostId} onChangeText={setHostId} autoCapitalize="none" />
        <Text style={styles.label}>Viewer user ID (never share one between two devices)</Text>
        <TextInput style={styles.input} value={viewerId} onChangeText={setViewerId} autoCapitalize="none" />
        <Text style={styles.small}>SDKAppID {config.sdkAppId || '-'} · UserSig source: {source}</Text>
        {hostHint ? <Text style={styles.hint}>Host: {hostHint}</Text> : null}
        {viewerHint ? <Text style={styles.hint}>Viewer: {viewerHint}</Text> : null}
        <View style={styles.buttons}>
          <BigButton label="Host (Nosmai filters → Tencent)" onPress={() => open(true)} />
          <BigButton label="Viewer" outline onPress={() => open(false)} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  title: { color: '#fff', fontSize: 20, fontWeight: '600', padding: 16 },
  form: { padding: 16, gap: 8 },
  label: { color: '#9AA4B2', fontSize: 12, marginTop: 8 },
  input: { borderWidth: 1, borderColor: '#3A414D', borderRadius: 8, color: '#fff', paddingHorizontal: 12, height: 46 },
  small: { color: '#9AA4B2', fontSize: 12, marginTop: 8 },
  hint: { color: colors.warn, fontSize: 12 },
  buttons: { gap: 12, marginTop: 24 },
});
