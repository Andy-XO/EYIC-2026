/** Role and language. The first screen anyone sees, and the only one that
 *  writes the device identity. */

import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { enrol } from '@/api';
import { deviceFingerprint } from '@/keys';
import { getLang, setLang, t, type Lang } from '@/i18n';
import { C, S } from '@/theme';
import { Button, Card, Pill } from '@/ui';

const LANGS: { code: Lang; label: string }[] = [
  { code: 'mr', label: 'मराठी' },
  { code: 'hi', label: 'हिंदी' },
  { code: 'en', label: 'English' },
];

const DEFAULT_LOCALITY = 'Pimpri-Chinchwad';

export default function RoleScreen() {
  const router = useRouter();
  const [lang, setLangState] = useState<Lang>(getLang());
  const [fp, setFp] = useState('…');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Generating the key pair is the first thing the app ever does, before any
    // network call, so the device has an identity even if it never goes online.
    deviceFingerprint().then(setFp).catch(() => setFp('unavailable'));
  }, []);

  const choose = async (role: 'collector' | 'recycler') => {
    setBusy(true);
    globalThis.__kcRole = role;
    globalThis.__kcLocality = DEFAULT_LOCALITY;

    // Enrolment is attempted, not required. A device that never reaches the
    // server can still raise lots and complete handovers; the records sync
    // whenever it next sees a network.
    const result = await enrol(role, DEFAULT_LOCALITY,
      role === 'recycler' ? 'MPCB-EW-SAMPLE-001' : undefined);
    if (!result.ok) {
      setStatus(result.offline
        ? 'Server not reachable. Working offline, records will sync later.'
        : `Enrolment refused: ${result.error}`);
    }
    setBusy(false);
    router.replace(role === 'collector' ? '/prices' : '/scan');
  };

  return (
    <View style={st.wrap}>
      <Card title={t('app')}>
        <View style={st.langRow}>
          {LANGS.map((l) => (
            <Pressable
              key={l.code}
              onPress={() => { setLang(l.code); setLangState(l.code); }}
              style={[st.langBtn, lang === l.code && st.langActive]}
            >
              <Text style={[st.langText, lang === l.code && st.langTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={st.muted}>{t('pickRole')}</Text>
        <Button label={`🧹 ${t('collector')}`} onPress={() => choose('collector')} disabled={busy} />
        <Button label={`🏭 ${t('recycler')}`} kind="secondary" onPress={() => choose('recycler')} disabled={busy} />
        {status ? <Pill text={status} tone="warn" /> : null}
      </Card>

      <Card title="Device identity">
        <Text style={st.muted}>
          A P-256 key pair was generated on this device the first time the app opened. The
          private key sits in the Android Keystore through expo-secure-store; it is never
          uploaded and nothing in this codebase can read it out, it can only be asked to sign.
          There is no password anywhere in this system: this key is the identity.
        </Text>
        <Text style={st.fingerprint}>{fp}</Text>
      </Card>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, padding: S.gap, backgroundColor: C.bg },
  langRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  langBtn: {
    flex: 1, minHeight: 52, borderRadius: S.radius, borderWidth: 2, borderColor: C.line,
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.card,
  },
  langActive: { borderColor: C.brand, backgroundColor: C.ok },
  langText: { fontSize: 16, fontWeight: '700', color: C.ink },
  langTextActive: { color: C.brandDark },
  muted: { color: C.muted, fontSize: 14, marginBottom: 6 },
  fingerprint: { fontSize: 24, fontWeight: '800', color: C.ink, marginTop: 8, letterSpacing: 1 },
});
