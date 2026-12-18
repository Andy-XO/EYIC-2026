/** Earnings for a collector, lots bought for a recycler. Same table, same
 *  query, different framing, because both sides signed the same record. */

import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { allHandovers, type HandoverRow } from '@/db';
import { categoryIcon, categoryName, rupees, t } from '@/i18n';
import { C } from '@/theme';
import { Card, Pill, Screen } from '@/ui';

export default function LedgerScreen() {
  const [rows, setRows] = useState<HandoverRow[]>([]);
  // Reload every time the screen is focused, not just once on mount: the stack
  // navigator keeps this screen alive, so a handover signed or synced after the
  // first visit would otherwise never appear here.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void allHandovers().then((r) => { if (alive) setRows(r); });
      return () => { alive = false; };
    }, []),
  );

  const isRecycler = globalThis.__kcRole === 'recycler';
  const total = rows.reduce((sum, r) => sum + r.amount_paise, 0);

  return (
    <Screen>
      <Card>
        <Text style={st.muted}>{isRecycler ? t('inbox') : t('total')}</Text>
        <Text style={st.big}>{rupees(total)}</Text>
        <Text style={st.muted}>{rows.length}</Text>
      </Card>

      <Card title={isRecycler ? t('inbox') : t('ledger')}>
        {rows.length === 0 ? (
          <Text style={st.muted}>Nothing yet.</Text>
        ) : (
          rows.map((row) => (
            <View key={`${row.lot8}-${row.created_ts}`} style={st.line}>
              <Text style={st.icon}>{categoryIcon(row.material)}</Text>
              <View style={st.grow}>
                <Text style={st.name}>{categoryName(row.material)}</Text>
                <Text style={st.sub}>
                  {row.measured_kg} kg × {rupees(row.price_paise)}
                </Text>
                {row.reference ? (
                  <Pill text={row.reference} tone="ok" />
                ) : (
                  <Pill text={t('waiting')} />
                )}
                {row.flags && row.flags !== '[]' ? (
                  <Pill text={JSON.parse(row.flags).map((f: { code: string }) => f.code).join(', ')} tone="bad" />
                ) : null}
              </View>
              <Text style={st.amount}>{rupees(row.amount_paise)}</Text>
            </View>
          ))
        )}
      </Card>

      {!isRecycler ? (
        <Card title="Why this list matters">
          <Text style={st.muted}>
            For most collectors this is the first income record that exists anywhere. Each line is
            tied to a reference a recycler can produce under audit, and that a lender could one day
            accept as proof of earnings.
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}

const st = StyleSheet.create({
  line: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line,
  },
  icon: { fontSize: 26 },
  grow: { flex: 1, gap: 4 },
  name: { fontSize: 16, fontWeight: '700', color: C.ink },
  sub: { fontSize: 12, color: C.muted },
  amount: { fontSize: 18, fontWeight: '800', color: C.ink },
  big: { fontSize: 40, fontWeight: '800', color: C.ink, letterSpacing: -1 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
});
