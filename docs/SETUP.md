# Setup

Two halves. Start the backend on your laptop, then put the app on the phones. Both phones and the
laptop must be on the same Wi-Fi.

---

## 1. Backend

```bash
cd implementation/backend
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt
python seed.py
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`--host 0.0.0.0` matters. Without it the server only answers on localhost and the phones cannot
reach it.

Check it:

- On the laptop: http://localhost:8000/docs for the interactive API
- From the phone's browser: `http://<laptop-ip>:8000/health` should return JSON

Find your laptop's IP with `ipconfig` and look for the IPv4 address on your Wi-Fi adapter,
something like `192.168.1.5`.

If the phone cannot reach it, it is almost always Windows Defender Firewall blocking inbound 8000.
Allow it for private networks, or run once as administrator:

```powershell
New-NetFirewallRule -DisplayName "KabadiChain API" -Direction Inbound -LocalPort 8000 -Protocol TCP -Action Allow -Profile Private
```

### Tests

```bash
cd implementation/backend
python -m pytest tests/ -q          # 39 tests
```

### PostgreSQL instead of SQLite

Nothing in the models changes. Set one variable and run the migration:

```bash
set KC_DATABASE_URL=postgresql+psycopg://kc:kc@localhost:5432/kabadichain
alembic upgrade head
python seed.py
```

---

## 2. The app on two phones

No Android Studio, no APK, no Play Store.

**On the laptop, once:**

```bash
npm install -g expo-cli      # not strictly needed, npx works too
cd implementation/mobile
npm install
```

**Point the app at your backend.** Open `mobile/app.json` and set `extra.apiBaseUrl` to your
laptop's IP:

```json
"extra": { "apiBaseUrl": "http://192.168.1.5:8000" }
```

This is the one line you must edit. The app works offline without it, but it will never sync.

**Start the dev server:**

```bash
npx expo start
```

A QR code appears in the terminal.

**On each phone:**

1. Install **Expo Go** from the Play Store.
2. Open Expo Go, tap **Scan QR code**, scan the one in your terminal.
3. The app downloads and runs. First load takes a minute, after that it is cached.
4. Phone A: choose a language, then **मी कबाडीवाला**. Phone B: **मी रिसायकलर**.

Allow camera and location when asked. Location is used once per lot and is rounded to about 11 m
before it is signed.

### Running the demo offline

Once both phones have loaded the app at least once, put them in flight mode. Lot capture, the
price board from cache, the QR handover and the ledger all keep working. Only the sync screen
needs a network, and it tells you plainly when there is none rather than failing.

Note: Expo Go reloads the JavaScript bundle from the dev server, so if you force-quit the app in
flight mode it cannot restart. Open it, let it load, then switch flight mode on.

### Common problems

| Symptom | Cause and fix |
|---|---|
| Expo Go cannot find the dev server | Phone and laptop on different networks, or the laptop is on a VPN. Same Wi-Fi, VPN off |
| App loads but sync says offline | `apiBaseUrl` still points at the placeholder IP, or the firewall is blocking 8000 |
| Camera is black | Permission refused. Android Settings, Apps, Expo Go, Permissions, Camera |
| Price board is empty | The phone has never reached the server. Run sync once with a network, the board is then cached |
| Nothing is in Marathi audio | The handset has no Marathi voice. The app falls back to Hindi then English, and stays fully usable without any |

### Building a real APK later

The same codebase, no rewrite:

```bash
npx eas build -p android --profile preview
```

That builds in Expo's cloud and gives an installable APK. It needs an Expo account and takes
roughly fifteen minutes. Not required for a demo, and not something to attempt the night before.

---

## 3. What to check before you rely on it

The app has been typechecked and its crypto has been tested and cross-verified against the
backend, but it has never run on a physical handset. Before you depend on it, confirm these five
on real phones, in this order:

1. The app opens and shows a fingerprint on the role screen. Proves SecureStore and key generation.
2. The camera opens on the new-lot screen and a photo produces a SHA-256. Proves expo-camera.
3. A lot saves and appears on the handover screen. Proves expo-sqlite.
4. The QR renders and the other phone scans it. Proves the QR size is right in practice.
5. Sync returns a reference. Proves the network path and the server agree.

If any of the five fails, the web prototype in the parent folder does the same demo and is known
to work.
