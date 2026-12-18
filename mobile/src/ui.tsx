/** Shared presentational pieces. Kept small on purpose; the screens carry the logic. */

import { useRouter, usePathname } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { t } from './i18n';
import { C, S } from './theme';

export function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={st.card}>
      {title ? <Text style={st.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function Button({
  label, onPress, kind = 'primary', disabled,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
}) {
  const style = kind === 'primary' ? st.btnPrimary : kind === 'secondary' ? st.btnSecondary : st.btnGhost;
  const text = kind === 'primary' ? st.btnTextLight : st.btnTextDark;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [st.btn, style, pressed && st.pressed, disabled && st.disabled]}
    >
      <Text style={[st.btnText, text]}>{label}</Text>
    </Pressable>
  );
}

export function Pill({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'ok' | 'bad' | 'warn' }) {
  const bg = tone === 'ok' ? C.ok : tone === 'bad' ? C.bad : tone === 'warn' ? C.warn : C.card;
  const fg = tone === 'ok' ? C.brandDark : tone === 'bad' ? C.red : tone === 'warn' ? C.amber : C.muted;
  return <Text style={[st.pill, { backgroundColor: bg, color: fg, borderColor: fg }]}>{text}</Text>;
}

export function Note({ children }: { children: React.ReactNode }) {
  return <Text style={st.note}>{children}</Text>;
}

export function Screen({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView style={st.safe} edges={['top']}>
      <ScrollView contentContainerStyle={st.scroll} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      <BottomNav />
    </SafeAreaView>
  );
}

const COLLECTOR_TABS = [
  { href: '/prices', icon: '₹', key: 'prices' },
  { href: '/new-lot', icon: '📦', key: 'newLot' },
  { href: '/handover', icon: '🔄', key: 'handover' },
  { href: '/ledger', icon: '📒', key: 'ledger' },
  { href: '/sync', icon: '✔', key: 'sync' },
] as const;

const RECYCLER_TABS = [
  { href: '/scan', icon: '📷', key: 'scan' },
  { href: '/ledger', icon: '📥', key: 'inbox' },
  { href: '/prices', icon: '₹', key: 'prices' },
  { href: '/sync', icon: '✔', key: 'sync' },
] as const;

export function BottomNav() {
  const router = useRouter();
  const path = usePathname();
  const role = globalThis.__kcRole ?? 'collector';
  const tabs = role === 'recycler' ? RECYCLER_TABS : COLLECTOR_TABS;

  return (
    <View style={st.nav}>
      {tabs.map((tab) => {
        const active = path === tab.href;
        return (
          <Pressable
            key={tab.href}
            accessibilityRole="tab"
            onPress={() => router.replace(tab.href)}
            style={st.navItem}
          >
            <Text style={st.navIcon}>{tab.icon}</Text>
            <Text style={[st.navLabel, active && st.navLabelActive]} numberOfLines={1}>
              {t(tab.key)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: S.gap, paddingBottom: 90 },
  card: {
    backgroundColor: C.card, borderColor: C.line, borderWidth: 1,
    borderRadius: S.radius, padding: S.pad, marginVertical: 6,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: C.ink, marginBottom: 8 },
  btn: {
    minHeight: S.touch, borderRadius: S.radius, justifyContent: 'center',
    alignItems: 'center', paddingHorizontal: 16, marginVertical: 6,
  },
  btnPrimary: { backgroundColor: C.brand },
  btnSecondary: { backgroundColor: C.card, borderWidth: 2, borderColor: C.line },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 2, borderStyle: 'dashed', borderColor: C.line },
  btnText: { fontSize: 18, fontWeight: '700' },
  btnTextLight: { color: '#FFFFFF' },
  btnTextDark: { color: C.ink },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.45 },
  pill: {
    alignSelf: 'flex-start', fontSize: 12, fontWeight: '700', borderWidth: 1,
    borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden',
  },
  note: {
    fontSize: 12, color: C.muted, backgroundColor: C.warn, borderColor: '#E7CF9E',
    borderWidth: 1, borderRadius: 9, padding: 9, marginVertical: 6,
  },
  nav: {
    flexDirection: 'row', backgroundColor: C.card, borderTopWidth: 1,
    borderTopColor: C.line, paddingBottom: 6,
  },
  navItem: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  navIcon: { fontSize: 20 },
  navLabel: { fontSize: 10, fontWeight: '700', color: C.muted },
  navLabelActive: { color: C.brand },
});
