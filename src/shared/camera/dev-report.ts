import { File } from 'expo-file-system';

import type { FxStats } from '../../../modules/ar-camera';

// During development, Live FX sends its frame-rate stats and a copy of each recording to the dev
// server on the Mac (fx-takes/), so problems can be checked without passing the phone around.
// Only when EXPO_PUBLIC_FX_REPORT=1 is set in .env.local (testing); otherwise nothing is sent.
const API = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';
const ON = process.env.EXPO_PUBLIC_FX_REPORT === '1' && API !== '';

// `heard`: what speech recognition heard since the last report, to check voice commands.
// `did`: what the voice commands / camera button did since the last report.
export function reportStats(session: string, effects: string[], stats: FxStats, heard?: string, did?: string) {
  if (!ON) return;
  void fetch(`${API}/api/fx-report?session=${session}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ effects, ...stats, heard, did }),
  }).catch(() => {});
}

export async function reportTake(session: string, uri: string) {
  if (!ON) return;
  const bytes = await new File(uri).bytes();
  await fetch(`${API}/api/fx-report?session=${session}&take=1`, {
    method: 'POST',
    headers: { 'Content-Type': 'video/mp4' },
    body: bytes,
  }).catch(() => {});
}
