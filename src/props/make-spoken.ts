import { File, Paths } from 'expo-file-system';

import { bytesFromBase64, saveArt } from '@/fx/saved-art';
import { cutOutOnPhone } from '@/props/cut-out';

// Makes a prop from a few spoken words ("mug", "cowboy hat"): the image service draws it (about half
// a cent; only the words are sent), then the phone cuts out its background.

// The Expo server on the Mac (a release build has no origin of its own for relative /api links).
const API = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';
const GIVE_UP_MS = 45_000;
// A stop on spending, should speech from a video or a crowd keep asking.
const MOST_AN_HOUR = 20;
const asked: number[] = [];

export type MakeStep = 'checking' | 'drawing' | 'cutting';

// A failure with a message meant for the person.
export class MakeError extends Error {}

// `picture`: the prop's picture. `saved`: the copy the camera reads, kept under its name.
export async function makeSpoken(name: string, onStep: (step: MakeStep) => void): Promise<{ picture: string; saved: string }> {
  const now = Date.now();
  while (asked.length && now - asked[0] > 3_600_000) asked.shift();
  if (asked.length >= MOST_AN_HOUR) throw new MakeError(`That’s ${MOST_AN_HOUR} new props this hour, the most I’ll make. Use one you have, or try later.`);
  asked.push(now);

  const drawn = await draw(name);
  onStep('cutting');
  // Vision reads pictures from files.
  const file = new File(Paths.cache, `spoken-${now}-${Math.round(Math.random() * 1e6)}.${drawn.startsWith('data:image/png') ? 'png' : 'jpg'}`);
  file.create();
  await file.write(bytesFromBase64(drawn.slice(drawn.indexOf(',') + 1)));
  // No object found: the camera takes the plain background away itself.
  const picture = (await cutOutOnPhone(file.uri)) ?? file.uri;
  return { picture, saved: await saveInTurn(picture, name) };
}

// The list of saved props is one file: two props finished together are written one after the other.
let saving: Promise<unknown> = Promise.resolve();
function saveInTurn(picture: string, name: string) {
  const turn = saving.catch(() => {}).then(() => saveArt(picture, 'fx-props', name));
  saving = turn;
  return turn;
}

// The Expo server prepares this route the first time it is asked, which takes a few seconds: done as the
// camera opens. Nothing is asked for, so nothing is paid.
export function readyMaker() {
  void fetch(`${API}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
}

// The words may have been heard wrong ("coffee mark"): what was most likely asked for ("coffee mug"), or
// null when it makes no sense. A tenth of a cent. When it can't be asked, the words stand.
// `where`: the part of the body it is wanted on ("a crowd" on the head is a crown).
export async function meantBy(name: string, where?: string): Promise<string | null> {
  const stop = new AbortController();
  // A slow answer isn't worth waiting for: then the words stand.
  const timer = setTimeout(() => stop.abort(), 2500);
  try {
    const response = await fetch(`${API}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: name, kind: 'props', check: true, where }),
      signal: stop.signal,
    });
    const result = (await response.json()) as { meant?: string | null };
    return response.ok && result.meant !== undefined ? result.meant : name;
  } catch {
    return name;
  } finally {
    clearTimeout(timer);
  }
}

// Never tried again by itself: each try is paid for.
async function draw(name: string) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), GIVE_UP_MS);
  try {
    const response = await fetch(`${API}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: name, kind: 'props', name }),
      signal: stop.signal,
    });
    const result = (await response.json().catch(() => ({}))) as { uri?: string; error?: string };
    if (!response.ok || !result.uri) throw new MakeError(result.error ?? 'The picture could not be made.');
    return result.uri;
  } catch (problem) {
    if (problem instanceof MakeError) throw problem;
    throw new MakeError(stop.signal.aborted ? 'It took too long.' : 'The picture service can’t be reached.');
  } finally {
    clearTimeout(timer);
  }
}
