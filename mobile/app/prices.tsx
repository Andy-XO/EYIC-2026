/** The price board. Served from the local cache first, refreshed if a network
 *  happens to be there. A collector who has not seen a tower for three days
 *  still gets a board. */

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { fetchBoard } from '@/api';
import { cacheBoard, cachedBoard, type BoardRow } from '@/db';
import { CATEGORIES, categoryName, rupees, speak, t } from '@/i18n';
import type { Material } from '@/protocol';
import { C, S } from '@/theme';
import { Card, Note, Pill, Screen } from '@/ui';

export default function PricesScreen() {
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [source, setSource] = useState<'cache' | 'live' | 'empty'>('empty');
  const locality = globalThis.__kcLocality ?? 'Pimpri-Chinchwad';

  useEffect(() => {
    let alive = true;

    (async () => {
      const cached = await cachedBoard(locality);
      if (alive && cached.length > 0) { setRows(cached); setSource('cache'); }

      const live = await fetchBoard(locality);
      if (!alive || !live.ok) return;

      const fresh: BoardRow[] = live.data.bands.map((b) => ({
        material: b.material as Material,
        locality: b.locality,
        median_paise: b.median_paise,
        low_paise: b.low_paise,
        high_paise: b.high_paise,
        evidence: b.evidence,
        fetched_at: Math.floor(Date.now() / 1000),
      }));
      await cacheBoard(fresh);
      setRows(fresh);
      setSource('live');
    })();

    return () => { alive = false; };
  }, [locality]);

  const anyDesk = rows.some((r) => r.evidence === 'desk-research');

  return (
    <Screen>
      <Card title={`${t('prices')} · ${t('perKg')}`}>
        {rows.length === 0 ? (
          <Text style={st.muted}>No board cached yet. Connect once to fetch it.</Text>
        ) : (
          rows.map((row) => {
            const cat = CATEGORIES.find((c) => c.code === row.material);
            return (
              <View key={row.material} style={st.line}>
                <Text style={st.icon}>{cat?.icon ?? '📦'}</Text>
                <View style={st.grow}>
                  <Text style={st.name}>{categoryName(row.material)}</Text>
                  <Text style={st.sub}>
                    {t('band')} {rupees(row.low_paise)} – {rupees(row.high_paise)}
                    {row.evidence === 'desk-research' ? '  ·  desk research' : ''}
                  </Text>
                </View>
                <Text style={st.amount}>{rupees(row.median_paise)}</Text>
                <Pressable
                  accessibilityLabel={t('listen')}
                  style={st.speak}
                  onPress={() =>
                    speak(`${categoryName(row.material)}, ${Math.round(row.median_paise / 100)} ${t('perKg')}`)
                  }
                >
                  <Text style={st.speakIcon}>🔊</Text>
                </Pressable>
              </View>
            );
          })
        )}
        <Pill
          text={source === 'live' ? 'fresh from server' : source === 'cache' ? 'from local cache' : 'no data'}
          tone={source === 'live' ? 'ok' : 'neutral'}
        />
      </Card>

      {anyDesk ? <Note>{t('deskResearch')}</Note> : null}

      <Card title="How a band is computed">
        <Text style={st.muted}>
          Median of local observations, then the median absolute deviation scaled by 1.4826 to
          estimate a standard deviation; the band is the median plus and minus 1.5 of those. A mean
          would be dragged around by a single wrong quote, a median will not. Every
          recycler-confirmed price becomes a new observation, so the band tracks the market without
          anyone editing a rate card.
        </Text>
      </Card>
    </Screen>
  );
}

const st = StyleSheet.create({
  line: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line,
  },
  icon: { fontSize: 26 },
  grow: { flex: 1 },
  name: { fontSize: 16, fontWeight: '700', color: C.ink },
  sub: { fontSize: 12, color: C.muted },
  amount: { fontSize: 18, fontWeight: '800', color: C.ink },
  speak: {
    minWidth: 44, minHeight: 44, borderRadius: 999, borderWidth: 2, borderColor: C.line,
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.card,
  },
  speakIcon: { fontSize: 18 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
});
