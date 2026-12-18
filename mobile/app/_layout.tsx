// Polyfill Web Crypto's getRandomValues before any @noble crypto runs.
// Hermes has no crypto.getRandomValues; @noble/curves key generation needs it.
import 'react-native-get-random-values';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { C } from '@/theme';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.brand },
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: C.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="prices" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="new-lot" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="handover" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="scan" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="ledger" options={{ title: 'KabadiChain' }} />
        <Stack.Screen name="sync" options={{ title: 'KabadiChain' }} />
      </Stack>
    </>
  );
}
