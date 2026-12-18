/** Recycler side: scan a lot, verify the seller signature before anything else,
 *  weigh it, counter-sign, hand back a return code. */

import { CameraView, useCameraPermissions } from 'expo-camera';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { cachedBoard, insertHandover, type BoardRow } from '@/db';
import { categoryIcon, categoryName, rupees, t } from '@/i18n';
import { deviceKeys } from '@/keys';
import { buildReturn, parse, verifyOffer, type ParsedOffer } from '@/protocol';
import { C, S } from '@/theme';
import { Button, Card, Pill, Screen } from '@/ui';

type Stage =
  | { name: 'idle' }
  | { name: 'scanning' }
  | { name: 'weighing'; offer: ParsedOffer; wire: string }
  | { name: 'returning'; wire: string; amountPaise: number };

export default function ScanScreen() {
  const [stage, setStage] = useState<Stage>({ name: 'idle' });
  const [permission, requestPermission] = useCameraPermissions();
  const [error, setError] = useState<string | null>(null);
  const [kg, setKg] = useState('');
  const [rate, setRate] = useState('');
  const [board, setBoard] = useState<BoardRow[]>([]);

  const locality = globalThis.__kcLocality ?? 'Pimpri-Chinchwad';
  if (board.length === 0) void cachedBoard(locality).then(setBoard);

  const onScanned = (raw: string) => {
    if (stage.name !== 'scanning') return;
    const parsed = parse(raw);
    if (!parsed || parsed.kind !== 'offer') {
      setError('Not a lot code. Ask for the collector QR.');
      return;
    }
    // Before any weight is entered, before money changes hands, offline.
    if (!verifyOffer(parsed)) {
      setError('Seller signature invalid. Do not buy against this code.');
      setStage({ name: 'idle' });
      return;
    }
    const band = board.find((b) => b.material === parsed.material);
    setKg(String(parsed.estKg));
    setRate(band ? String(Math.round(band.median_paise / 100)) : '');
    setError(null);
    setStage({ name: 'weighing', offer: parsed, wire: raw });
  };

  const countersign = async () => {
    if (stage.name !== 'weighing') return;
    const measured = Number.parseFloat(kg);
    const rupeesPerKg = Number.parseFloat(rate);
    if (!(measured > 0) || !(rupeesPerKg > 0)) return;

    const keys = await deviceKeys();
    const { wire, message } = buildReturn(stage.offer, measured, rupeesPerKg, keys);
    const amountPaise = Math.round(measured * Math.round(rupeesPerKg * 100));

    await insertHandover({
      lot8: stage.offer.lot8,
      material: stage.offer.material,
      role: 'recycler',
      offer_wire: stage.wire,
      offer_message: stage.offer.message,
      return_wire: wire,
      measured_kg: measured,
      price_paise: Math.round(rupeesPerKg * 100),
      amount_paise: amountPaise,
      created_ts: Math.floor(Date.now() / 1000),
      reference: null,
      flags: null,
      synced_at: null,
    });
    void message;
    setStage({ name: 'returning', wire, amountPaise });
  };

  if (stage.name === 'returning') {
    return (
      <Screen>
        <Card title={t('countersign')}>
          <View style={st.qr}>
            <QRCode value={stage.wire} size={280} ecl="M" />
          </View>
          <Text style={st.muted}>
            {stage.wire.length} bytes. It carries the digest of the exact offer that was signed, so
            this code cannot be replayed against any other lot.
          </Text>
          <Text style={st.big}>{rupees(stage.amountPaise)}</Text>
          <Button label="Done" onPress={() => setStage({ name: 'idle' })} />
        </Card>
      </Screen>
    );
  }

  if (stage.name === 'weighing') {
    const band = board.find((b) => b.material === stage.offer.material);
    const typedRate = Number.parseFloat(rate);
    const measured = Number.parseFloat(kg);
    const underweight = measured > 0 && measured < 0.5 * stage.offer.estKg;
    const outOfBand = Boolean(
      band && typedRate > 0 &&
      (typedRate * 100 < band.low_paise || typedRate * 100 > band.high_paise),
    );

    return (
      <Screen>
        <Card>
          <Pill text="✔ seller signature valid" tone="ok" />
          <Text style={st.title}>
            {categoryIcon(stage.offer.material)} {categoryName(stage.offer.material)}
          </Text>
          <Text style={st.muted}>
            lot {stage.offer.lot8} · claimed {stage.offer.estKg} kg · photo digest {stage.offer.photo16}
          </Text>

          <Text style={st.label}>{t('measured')}</Text>
          <TextInput style={st.input} keyboardType="decimal-pad" value={kg} onChangeText={setKg} />

          <Text style={st.label}>{t('rate')}</Text>
          <TextInput style={st.input} keyboardType="decimal-pad" value={rate} onChangeText={setRate} />
          {band ? (
            <Text style={st.muted}>
              {t('band')} {rupees(band.low_paise)} – {rupees(band.high_paise)}
            </Text>
          ) : null}

          {underweight ? (
            <Pill text="Weight gap: under half the estimate. This will be flagged on sync." tone="bad" />
          ) : null}
          {outOfBand ? (
            <Pill text="Rate outside the local band. Allowed, but flagged." tone="warn" />
          ) : null}

          <Button label={t('countersign')} onPress={countersign} />
          <Button label="Cancel" kind="secondary" onPress={() => setStage({ name: 'idle' })} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <Card title={t('scan')}>
        {stage.name === 'scanning' && permission?.granted ? (
          <CameraView
            style={st.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => onScanned(data)}
          />
        ) : null}
        <Button
          label={`📷 ${t('scan')}`}
          onPress={async () => {
            if (!permission?.granted) {
              const asked = await requestPermission();
              if (!asked.granted) { setError('Camera permission refused.'); return; }
            }
            setError(null);
            setStage({ name: 'scanning' });
          }}
        />
        {error ? <Pill text={error} tone="bad" /> : null}
      </Card>

      <Card title="What the scan proves">
        <Text style={st.muted}>
          Before any weight is entered, this device checks the seller signature against the public
          key carried in the code. A lot that was edited after it was signed fails here, offline,
          before money changes hands.
        </Text>
      </Card>
    </Screen>
  );
}

const st = StyleSheet.create({
  qr: { alignItems: 'center', backgroundColor: '#FFFFFF', padding: 10, borderRadius: S.radius },
  camera: { height: 320, borderRadius: S.radius, overflow: 'hidden', marginBottom: 8 },
  title: { fontSize: 20, fontWeight: '700', color: C.ink, marginTop: 8 },
  label: { fontSize: 14, fontWeight: '600', color: C.ink, marginTop: 12, marginBottom: 4 },
  input: {
    minHeight: S.touch, borderWidth: 2, borderColor: C.line, borderRadius: S.radius,
    paddingHorizontal: 12, fontSize: 18, color: C.ink, backgroundColor: C.card,
  },
  big: { fontSize: 40, fontWeight: '800', color: C.ink, letterSpacing: -1, marginVertical: 6 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19, marginVertical: 6 },
});
