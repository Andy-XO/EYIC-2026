/** Collector side of the handover: show the signed lot, then verify what comes
 *  back. Both steps work with the handset in flight mode. */

import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { getStoredOffer, insertHandover, openLots, saveOffer, type LotRow } from '@/db';
import { categoryIcon, categoryName, rupees, speak, t } from '@/i18n';
import { deviceKeys } from '@/keys';
import {
  buildOffer, fingerprint, parse, verifyReturn,
  type ParsedOffer, type ParsedReturn,
} from '@/protocol';
import { C, S } from '@/theme';
import { Button, Card, Pill, Screen } from '@/ui';

type Stage =
  | { name: 'list' }
  | { name: 'showing'; lot: LotRow; wire: string; message: string; offer: ParsedOffer }
  | { name: 'scanning'; lot: LotRow; wire: string; message: string; offer: ParsedOffer }
  | { name: 'done'; amountPaise: number; counterparty: string };

export default function HandoverScreen() {
  const [lots, setLots] = useState<LotRow[]>([]);
  const [stage, setStage] = useState<Stage>({ name: 'list' });
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => { void openLots().then(setLots); }, [stage.name]);

  const show = async (lot: LotRow) => {
    // Reuse the lot's existing signed offer if one was already generated, so the
    // QR is identical every time. Rebuilding it would change the timestamp and
    // signature, and a return the recycler already counter-signed would then
    // fail its binding check on this phone.
    let wire: string;
    let message: string;
    const stored = await getStoredOffer(lot.lot_uid);
    if (stored) {
      ({ wire, message } = stored);
    } else {
      const keys = await deviceKeys();
      ({ wire, message } = buildOffer(
        {
          lot8: lot.lot8, material: lot.material, estKg: lot.est_kg,
          photoSha256: lot.photo_sha256, lat: lot.lat, lon: lot.lon,
        },
        keys,
      ));
      await saveOffer(lot.lot_uid, wire, message);
    }
    const offer = parse(wire);
    if (!offer || offer.kind !== 'offer') return;
    setStage({ name: 'showing', lot, wire, message, offer });
  };

  const onScanned = async (raw: string) => {
    if (stage.name !== 'scanning') return;
    const parsed = parse(raw);
    if (!parsed || parsed.kind !== 'return') {
      setError('That is not a KabadiChain return code.');
      return;
    }
    const ret = parsed as ParsedReturn;

    const check = verifyReturn(ret, stage.message);
    if (!check.ok) {
      setError(check.reason === 'binding'
        ? 'This code was signed against a different lot. It cannot be used here.'
        : 'The recycler signature did not verify against the key in the code.');
      setStage({ name: 'showing', lot: stage.lot, wire: stage.wire, message: stage.message, offer: stage.offer });
      return;
    }

    const amountPaise = Math.round(ret.measuredKg * ret.pricePaise);
    await insertHandover({
      lot8: stage.lot.lot8,
      material: stage.lot.material,
      role: 'seller',
      offer_wire: stage.wire,
      offer_message: stage.message,
      return_wire: raw,
      measured_kg: ret.measuredKg,
      price_paise: ret.pricePaise,
      amount_paise: amountPaise,
      created_ts: Math.floor(Date.now() / 1000),
      reference: null,
      flags: null,
      synced_at: null,
    });

    void speak(`${Math.round(amountPaise / 100)} rupees, ${t('verified')}`);
    setError(null);
    setStage({ name: 'done', amountPaise, counterparty: fingerprint(ret.publicKey) });
  };

  if (stage.name === 'done') {
    return (
      <Screen>
        <Card>
          <Pill text={`✔ ${t('verified')}`} tone="ok" />
          <Text style={st.big}>{rupees(stage.amountPaise)}</Text>
          <Text style={st.muted}>counter-signed by {stage.counterparty}</Text>
          <Text style={st.muted}>
            Both phones now hold the same double-signed record. Neither touched a network. The
            reference number is already determined by the two signatures; the server only confirms
            it on the next sync.
          </Text>
          <Button label={t('handover')} onPress={() => setStage({ name: 'list' })} />
        </Card>
      </Screen>
    );
  }

  if (stage.name === 'showing' || stage.name === 'scanning') {
    return (
      <Screen>
        <Card title={t('showQr')}>
          <View style={st.qr}>
            <QRCode value={stage.wire} size={280} ecl="M" />
          </View>
          <Text style={st.muted}>
            {stage.wire.length} bytes. Lot id, material, weight in 100 g units, 16 hex characters
            of the photo digest, coordinates rounded to about 11 m, a timestamp, this phone&apos;s
            public key, and a signature over all of it. No name, no phone number, no address.
          </Text>
        </Card>

        <Card title={t('verifyReturn')}>
          {stage.name === 'scanning' && permission?.granted ? (
            <CameraView
              style={st.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => { void onScanned(data); }}
            />
          ) : null}
          <Button
            label={`📷 ${t('scan')}`}
            onPress={async () => {
              if (!permission?.granted) {
                const asked = await requestPermission();
                if (!asked.granted) { setError('Camera permission refused.'); return; }
              }
              setStage({ ...stage, name: 'scanning' });
            }}
          />
          {error ? <Pill text={error} tone="bad" /> : null}
          <Button label="Back" kind="secondary" onPress={() => setStage({ name: 'list' })} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <Card title={t('handover')}>
        {lots.length === 0 ? (
          <Text style={st.muted}>No open lots. Raise one first.</Text>
        ) : (
          lots.map((lot) => (
            <View key={lot.lot_uid} style={st.row}>
              <Text style={st.icon}>{categoryIcon(lot.material)}</Text>
              <View style={st.grow}>
                <Text style={st.name}>{categoryName(lot.material)}</Text>
                <Text style={st.sub}>{lot.est_kg} kg · {lot.lot8}</Text>
              </View>
              <Button label={t('showQr')} kind="secondary" onPress={() => show(lot)} />
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}

const st = StyleSheet.create({
  qr: { alignItems: 'center', backgroundColor: '#FFFFFF', padding: 10, borderRadius: S.radius },
  camera: { height: 300, borderRadius: S.radius, overflow: 'hidden', marginBottom: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line,
  },
  icon: { fontSize: 26 },
  grow: { flex: 1 },
  name: { fontSize: 16, fontWeight: '700', color: C.ink },
  sub: { fontSize: 12, color: C.muted },
  big: { fontSize: 40, fontWeight: '800', color: C.ink, letterSpacing: -1, marginVertical: 6 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19, marginVertical: 6 },
});
