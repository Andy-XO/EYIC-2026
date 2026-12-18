/** Raise a lot: icon grid, photograph, weight, instant value. Entirely offline. */

import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { cachedBoard, insertLot, type BoardRow } from '@/db';
import { CATEGORIES, categoryName, rupees, speak, t } from '@/i18n';
import { sha256Hex, type Material } from '@/protocol';
import { C, S } from '@/theme';
import { Button, Card, Pill, Screen } from '@/ui';

const PUNE = { lat: 18.5204, lon: 73.8567 };

export default function NewLotScreen() {
  const router = useRouter();
  const camera = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const [material, setMaterial] = useState<Material | null>(null);
  const [kg, setKg] = useState('');
  const [photoHash, setPhotoHash] = useState<string | null>(null);
  const [shooting, setShooting] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [board, setBoard] = useState<BoardRow[]>([]);
  const [saving, setSaving] = useState(false);

  // Ask for the camera up front so the CameraView is mounted and initialised by
  // the time the user taps the shutter. Without this the view does not exist on
  // the first tap, camera.current is null, and the photo is silently skipped.
  useEffect(() => {
    if (!permission) return;
    if (!permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);

  const locality = globalThis.__kcLocality ?? 'Pimpri-Chinchwad';
  if (board.length === 0) void cachedBoard(locality).then(setBoard);

  const median = material
    ? board.find((b) => b.material === material)?.median_paise ?? 0
    : 0;
  const weight = Number.parseFloat(kg);
  const valuePaise = median && weight > 0 ? Math.round(median * weight) : 0;
  const ready = Boolean(material && weight > 0 && photoHash);

  const takePhoto = async () => {
    setCamError(null);
    if (!permission?.granted) {
      const asked = await requestPermission();
      if (!asked.granted) {
        setCamError('Camera permission is needed to photograph the lot.');
        return;
      }
      // Permission was just granted this tap; the camera needs a moment to mount
      // and initialise. Tell the user to tap again rather than failing silently.
      setCamError('Camera starting — tap again in a moment.');
      return;
    }
    if (!camera.current || !camReady) {
      setCamError('Camera still starting — try again in a moment.');
      return;
    }
    setShooting(true);
    try {
      const shot = await camera.current.takePictureAsync({ base64: true, quality: 0.5 });
      if (shot?.base64) {
        // The image stays on the phone. Only this digest ever travels, and only
        // its first 16 hex characters go into the QR.
        setPhotoHash(sha256Hex(shot.base64));
      } else {
        setCamError('No image came back from the camera. Try again.');
      }
    } catch (e) {
      setCamError(e instanceof Error ? e.message : 'Could not take the photo.');
    } finally {
      setShooting(false);
    }
  };

  const save = async () => {
    if (!material || !photoHash || !(weight > 0)) return;
    setSaving(true);

    let where = PUNE;
    try {
      const granted = await Location.requestForegroundPermissionsAsync();
      if (granted.status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        where = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      }
    } catch {
      // A lot without a precise fix is still a valid lot.
    }

    const uid = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    await insertLot({
      lot_uid: uid,
      lot8: sha256Hex(uid).slice(0, 8),
      material,
      est_kg: weight,
      photo_sha256: photoHash,
      lat: where.lat,
      lon: where.lon,
      locality,
      created_ts: Math.floor(Date.now() / 1000),
    });

    setSaving(false);
    router.replace('/handover');
  };

  return (
    <Screen>
      <Card title={t('material')}>
        <View style={st.grid}>
          {CATEGORIES.map((cat) => {
            const price = board.find((b) => b.material === cat.code)?.median_paise;
            const on = material === cat.code;
            return (
              <Pressable
                key={cat.code}
                onPress={() => setMaterial(cat.code)}
                style={[st.cell, on && st.cellOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={st.cellIcon}>{cat.icon}</Text>
                <Text style={st.cellName}>{categoryName(cat.code)}</Text>
                {price ? <Text style={st.cellPrice}>{rupees(price)}/kg</Text> : null}
              </Pressable>
            );
          })}
        </View>
        <Text style={st.muted}>
          Icons, no typing. This grid is also the baseline the on-device classifier has to beat
          before it earns a place on this screen.
        </Text>
        <Pill text="classifier: sprint 3" tone="warn" />
      </Card>

      <Card title={t('takePhoto')}>
        {permission?.granted ? (
          <CameraView
            ref={camera}
            style={st.camera}
            facing="back"
            onCameraReady={() => setCamReady(true)}
            onMountError={(e) => setCamError(e?.message ?? 'Camera failed to start.')}
          />
        ) : (
          <Text style={st.muted}>Camera permission is needed to photograph the lot.</Text>
        )}
        <Button
          label={shooting ? '…' : t('takePhoto')}
          onPress={takePhoto}
          kind="secondary"
          disabled={shooting}
        />
        {camError ? <Pill text={camError} tone="warn" /> : null}
        {photoHash ? (
          <>
            <Pill text={`SHA-256 ${photoHash.slice(0, 16)}`} tone="ok" />
            <Text style={st.muted}>
              The image never enters the QR. Only this digest does, truncated to 16 hex
              characters, which is enough to catch a photograph reused on a second lot.
            </Text>
          </>
        ) : null}
      </Card>

      <Card title={t('weight')}>
        <TextInput
          style={st.input}
          keyboardType="decimal-pad"
          value={kg}
          onChangeText={setKg}
          placeholder="0.0"
          placeholderTextColor={C.muted}
        />
        {valuePaise > 0 ? (
          <>
            <Text style={st.muted}>{t('estimate')}</Text>
            <Text style={st.big}>{rupees(valuePaise)}</Text>
            <Button
              label={`🔊 ${t('listen')}`}
              kind="ghost"
              onPress={() =>
                speak(`${categoryName(material!)}, ${weight} kg, ${Math.round(valuePaise / 100)} rupees`)
              }
            />
          </>
        ) : null}
        <Button label={t('save')} onPress={save} disabled={!ready || saving} />
      </Card>
    </Screen>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: S.gap },
  cell: {
    width: '47%', minHeight: 96, borderWidth: 2, borderColor: C.line, borderRadius: S.radius,
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.card, padding: 8,
  },
  cellOn: { borderColor: C.brand, backgroundColor: C.ok },
  cellIcon: { fontSize: 30 },
  cellName: { fontSize: 13, fontWeight: '600', color: C.ink, textAlign: 'center', marginTop: 4 },
  cellPrice: { fontSize: 12, fontWeight: '700', color: C.brand, marginTop: 2 },
  camera: { height: 220, borderRadius: S.radius, overflow: 'hidden', marginBottom: 8 },
  input: {
    minHeight: S.touch, borderWidth: 2, borderColor: C.line, borderRadius: S.radius,
    paddingHorizontal: 12, fontSize: 18, color: C.ink, backgroundColor: C.card,
  },
  big: { fontSize: 40, fontWeight: '800', color: C.ink, letterSpacing: -1 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19, marginVertical: 6 },
});
