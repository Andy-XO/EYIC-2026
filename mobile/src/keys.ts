/**
 * Device identity.
 *
 * The private key is written to expo-secure-store, which on Android is backed
 * by the Keystore-encrypted SharedPreferences. It never reaches AsyncStorage,
 * never reaches the SQLite file, and is never uploaded. If the user clears app
 * data the identity is gone and the device re-enrols with a new key, which is
 * the correct behaviour: the old handovers remain valid because they are signed
 * by a key the server already recorded.
 */

import * as SecureStore from './kv';

import { generateKeyPair, fingerprint, type KeyPair } from './protocol';

const PRIV = 'kc.device.private';
const PUB = 'kc.device.public';

let cached: KeyPair | null = null;

export async function deviceKeys(): Promise<KeyPair> {
  if (cached) return cached;

  const privateHex = await SecureStore.getItemAsync(PRIV);
  const publicKey = await SecureStore.getItemAsync(PUB);
  if (privateHex && publicKey) {
    cached = { privateHex, publicKey };
    return cached;
  }

  const fresh = generateKeyPair();
  await SecureStore.setItemAsync(PRIV, fresh.privateHex, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  await SecureStore.setItemAsync(PUB, fresh.publicKey);
  cached = fresh;
  return cached;
}

export async function deviceFingerprint(): Promise<string> {
  return fingerprint((await deviceKeys()).publicKey);
}

/** Only for a clean demo run. Destroys the identity on this device. */
export async function resetIdentity(): Promise<void> {
  await SecureStore.deleteItemAsync(PRIV);
  await SecureStore.deleteItemAsync(PUB);
  cached = null;
}
