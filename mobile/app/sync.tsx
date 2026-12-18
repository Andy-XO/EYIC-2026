/** Push what happened offline. Safe to run as often as you like: the server
 *  derives the reference from the signatures, so a resend is a no-op. */

import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { baseUrl } from '@/api';
import { runSync, type SyncReport } from '@/sync';
import { t } from '@/i18n';
import { C } from '@/theme';
import { Button, Card, Pill, Screen } from '@/ui';

export default function SyncScreen() {
  const [report, setReport] = useState<SyncReport | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try {
      setReport(await runSync(globalThis.__kcLocality ?? null));
    } catch (e) {
      setReport({
        attempted: 0, accepted: 0, duplicates: 0, rejected: 0, offline: false, results: [],
        error: e instanceof Error ? e.message : 'sync failed',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card title={t('sync')}>
        <Text style={st.muted}>
          The server checks both signatures again, confirms the return record is bound to the
          exact offer that was signed, and derives the handover reference from the two signatures
          rather than allocating one. An offline phone and the server therefore arrive at the same
          reference without ever talking to each other, which is also what makes a retry after a
          dropped connection harmless.
        </Text>
        <Button label={busy ? '…' : 'Run sync'} onPress={go} disabled={busy} />
        <Text style={st.tiny}>{baseUrl()}</Text>
      </Card>

      {report ? (
        <Card title="Result">
          {report.offline ? (
            <Pill text={`${t('offline')} · records kept, nothing lost`} tone="warn" />
          ) : null}
          {!report.error && !report.offline && report.attempted === 0 ? (
            <Pill text="Nothing pending — all records are already on the server." tone="ok" />
          ) : null}
          <Text style={st.line}>attempted {report.attempted}</Text>
          <Text style={st.line}>accepted {report.accepted}</Text>
          <Text style={st.line}>already known {report.duplicates}</Text>
          <Text style={st.line}>rejected {report.rejected}</Text>
          {report.error ? <Pill text={report.error} tone="bad" /> : null}

          {report.results.map((r) => (
            <Card key={`${r.lot8}-${r.outcome.reference ?? 'x'}`} title={`lot ${r.lot8}`}>
              {r.outcome.reference ? <Pill text={r.outcome.reference} tone="ok" /> : null}
              {r.outcome.error ? <Pill text={r.outcome.error} tone="bad" /> : null}
              {r.outcome.flags.map((f) => (
                <Pill
                  key={f.code}
                  text={`${f.code}: ${f.detail}`}
                  tone={f.severity === 'high' ? 'bad' : 'warn'}
                />
              ))}
              {r.outcome.accepted && r.outcome.flags.length === 0 ? (
                <Pill text="no anomalies" tone="ok" />
              ) : null}
            </Card>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

const st = StyleSheet.create({
  muted: { color: C.muted, fontSize: 13, lineHeight: 19, marginBottom: 8 },
  tiny: { color: C.muted, fontSize: 11, marginTop: 6 },
  line: { fontSize: 15, color: C.ink, paddingVertical: 2 },
});
