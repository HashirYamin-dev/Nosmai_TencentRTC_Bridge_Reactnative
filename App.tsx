import React, { useState } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { appConfig } from './src/config';
import { HomeScreen, type JoinParams } from './src/HomeScreen';
import { HostScreen } from './src/HostScreen';
import { ViewerScreen } from './src/ViewerScreen';

type Route = { name: 'home' } | { name: 'host' | 'viewer'; params: JoinParams };

/** No navigation library: three screens, one piece of state. */
export default function App() {
  const [route, setRoute] = useState<Route>(() =>
    appConfig.autoRole
      ? {
          name: appConfig.autoRole,
          params: {
            roomId: appConfig.roomId,
            userId: appConfig.autoRole === 'host' ? appConfig.hostUserId : appConfig.viewerUserId,
            hostUserId: appConfig.hostUserId,
          },
        }
      : { name: 'home' },
  );
  const home = () => setRoute({ name: 'home' });
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      {route.name === 'home' ? (
        <HomeScreen config={appConfig} onOpen={(host, params) => setRoute({ name: host ? 'host' : 'viewer', params })} />
      ) : route.name === 'host' ? (
        <HostScreen
          config={appConfig}
          roomId={route.params.roomId}
          userId={route.params.userId}
          autoStart={appConfig.autoStart}
          autoStopAfter={appConfig.autoStopAfter}
          onExit={home}
        />
      ) : (
        <ViewerScreen config={appConfig} {...route.params} onExit={home} />
      )}
    </SafeAreaProvider>
  );
}
