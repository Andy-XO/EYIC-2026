/**
 * Marathi, Hindi, English.
 *
 * Marathi is first in the list because the pilot cohort is in Pune and the
 * default a user never changes is the one that shapes the product.
 *
 * Speech: expo-speech wraps the handset's own engine. Many budget Android
 * phones ship a Hindi voice but no Marathi one, so the chain falls back
 * mr-IN, hi-IN, en-IN. If none is installed the app stays fully usable and
 * simply stops talking; nothing in the flow depends on audio.
 */

import * as Speech from 'expo-speech';

import type { Material } from './protocol';

export type Lang = 'mr' | 'hi' | 'en';

type Dict = Record<string, string>;

const STRINGS: Record<Lang, Dict> = {
  mr: {
    app: 'कबाडीचेन',
    pickRole: 'तुम्ही कोण आहात?',
    collector: 'मी कबाडीवाला',
    recycler: 'मी रिसायकलर',
    prices: 'आजचे भाव',
    newLot: 'नवीन माल',
    handover: 'माल देणे',
    ledger: 'माझी कमाई',
    sync: 'सर्व्हर तपासणी',
    inbox: 'घेतलेला माल',
    scan: 'QR स्कॅन करा',
    showQr: 'QR दाखवा',
    perKg: 'प्रति किलो',
    band: 'भावाची पट्टी',
    material: 'मालाचा प्रकार',
    takePhoto: 'फोटो काढा',
    weight: 'वजन (किलो)',
    estimate: 'अंदाजे रक्कम',
    save: 'माल साठवा',
    measured: 'मोजलेले वजन (किलो)',
    rate: 'ठरलेला भाव (प्रति किलो)',
    countersign: 'सही करून QR द्या',
    verifyReturn: 'परतीचा QR तपासा',
    verified: 'पडताळणी झाली',
    notVerified: 'पडताळणी अयशस्वी',
    total: 'एकूण कमाई',
    offline: 'नेटवर्क नाही',
    listen: 'ऐका',
    deskResearch: 'हे भाव डेस्क रिसर्चचे आहेत, प्रत्यक्ष सर्वेक्षण बाकी',
    waiting: 'सर्व्हरची वाट',
  },
  hi: {
    app: 'कबाड़ीचेन',
    pickRole: 'आप कौन हैं?',
    collector: 'मैं कबाड़ीवाला हूँ',
    recycler: 'मैं रीसाइकलर हूँ',
    prices: 'आज के भाव',
    newLot: 'नया माल',
    handover: 'माल देना',
    ledger: 'मेरी कमाई',
    sync: 'सर्वर जाँच',
    inbox: 'लिया हुआ माल',
    scan: 'QR स्कैन करें',
    showQr: 'QR दिखाएँ',
    perKg: 'प्रति किलो',
    band: 'भाव सीमा',
    material: 'माल का प्रकार',
    takePhoto: 'फ़ोटो लें',
    weight: 'वज़न (किलो)',
    estimate: 'अनुमानित रकम',
    save: 'माल सेव करें',
    measured: 'तौला गया वज़न (किलो)',
    rate: 'तय भाव (प्रति किलो)',
    countersign: 'हस्ताक्षर कर QR दें',
    verifyReturn: 'वापसी QR जाँचें',
    verified: 'सत्यापित',
    notVerified: 'सत्यापन विफल',
    total: 'कुल कमाई',
    offline: 'नेटवर्क नहीं',
    listen: 'सुनें',
    deskResearch: 'ये भाव डेस्क रिसर्च से हैं, फ़ील्ड सर्वे बाकी है',
    waiting: 'सर्वर का इंतज़ार',
  },
  en: {
    app: 'KabadiChain',
    pickRole: 'Who are you?',
    collector: 'I am a collector',
    recycler: 'I am a recycler',
    prices: 'Prices today',
    newLot: 'New lot',
    handover: 'Handover',
    ledger: 'My earnings',
    sync: 'Server check',
    inbox: 'Lots bought',
    scan: 'Scan QR',
    showQr: 'Show QR',
    perKg: 'per kg',
    band: 'Local band',
    material: 'Material',
    takePhoto: 'Take photo',
    weight: 'Weight (kg)',
    estimate: 'Estimated value',
    save: 'Save lot',
    measured: 'Measured weight (kg)',
    rate: 'Agreed rate (per kg)',
    countersign: 'Counter-sign and show QR',
    verifyReturn: 'Verify return QR',
    verified: 'Verified',
    notVerified: 'Verification failed',
    total: 'Total earned',
    offline: 'No network',
    listen: 'Listen',
    deskResearch: 'Desk research prices, field price walk pending',
    waiting: 'Awaiting server',
  },
};

/** The icon is the primary label. The grid is usable without reading anything. */
export const CATEGORIES: { code: Material; icon: string; mr: string; hi: string; en: string }[] = [
  { code: 'PCB', icon: '🔲', mr: 'सर्किट बोर्ड', hi: 'सर्किट बोर्ड', en: 'Circuit board' },
  { code: 'CABLE', icon: '🔌', mr: 'तांब्याची तार', hi: 'तांबे का तार', en: 'Copper cable' },
  { code: 'LION', icon: '🔋', mr: 'लिथियम बॅटरी', hi: 'लिथियम बैटरी', en: 'Li-ion battery' },
  { code: 'PBACID', icon: '🪫', mr: 'शिसे बॅटरी', hi: 'लेड बैटरी', en: 'Lead-acid battery' },
  { code: 'CRT', icon: '📺', mr: 'जुना टीव्ही', hi: 'पुराना टीवी', en: 'CRT monitor' },
  { code: 'LCD', icon: '🖥️', mr: 'एलसीडी स्क्रीन', hi: 'एलसीडी स्क्रीन', en: 'LCD panel' },
  { code: 'MOTOR', icon: '⚙️', mr: 'मोटर, चुंबक', hi: 'मोटर, चुंबक', en: 'Motor and magnet' },
  { code: 'PLAST', icon: '🧴', mr: 'प्लास्टिक', hi: 'प्लास्टिक', en: 'Mixed plastic' },
];

const VOICE: Record<Lang, string[]> = {
  mr: ['mr-IN', 'hi-IN', 'en-IN'],
  hi: ['hi-IN', 'en-IN'],
  en: ['en-IN', 'en-US'],
};

let current: Lang = 'mr';

export const setLang = (l: Lang): void => { current = l; };
export const getLang = (): Lang => current;

export const t = (key: string): string =>
  STRINGS[current][key] ?? STRINGS.en[key] ?? key;

export function categoryName(code: Material): string {
  const row = CATEGORIES.find((c) => c.code === code);
  if (!row) return code;
  return row[current];
}

export const categoryIcon = (code: Material): string =>
  CATEGORIES.find((c) => c.code === code)?.icon ?? '📦';

/**
 * Prices are the one thing a non-reading user has to get exactly right, so the
 * digits are spoken rather than only shown.
 */
export async function speak(text: string): Promise<void> {
  try {
    const installed = await Speech.getAvailableVoicesAsync();
    const wanted = VOICE[current];
    const match = wanted
      .map((tag) => installed.find((v) => v.language?.replace('_', '-') === tag))
      .find(Boolean);
    Speech.stop();
    Speech.speak(text, {
      language: match?.language ?? wanted[0],
      voice: match?.identifier,
      rate: 0.9,
    });
  } catch {
    // Audio is an enhancement. Never a dependency.
  }
}

export const rupees = (paise: number): string =>
  `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
