import { Directory, File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';

// Where the app's API routes live. In a development build relative URLs reach the dev server; a
// standalone build needs the server's address, set as EXPO_PUBLIC_API_URL in .env.local
// (for example an ngrok https address that forwards to `npx expo start`).
const API = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';
// ngrok shows a warning page to browsers; this header skips it for app requests.
const HEADERS = { 'ngrok-skip-browser-warning': '1' };

export type MakeRealProgress = 'uploading' | 'queued' | 'running';

async function readJson(response: Response) {
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) throw new Error(String(data?.error ?? `The server answered ${response.status}.`));
  return data ?? {};
}

// Sends a recorded take to be made realistic and resolves with a local file:// URI of the result.
// prompt: what to change (the server has a default for the AR birds). part: only these seconds of
// the take are changed; the rest stays as recorded.
export async function makeReal(
  takeUri: string,
  onProgress: (step: MakeRealProgress) => void,
  prompt?: string,
  part?: { from: number; to: number },
) {
  onProgress('uploading');
  // The take goes up as the raw request body: Expo's fetch rejects React Native's { uri } FormData parts.
  const bytes = await new File(takeUri).bytes();
  const started = await readJson(
    await fetch(
      `${API}/api/make-real?${new URLSearchParams({
        ...(prompt ? { prompt } : {}),
        ...(part ? { from: part.from.toFixed(2), to: part.to.toFixed(2) } : {}),
      }).toString()}`,
      {
        method: 'POST',
        body: bytes,
        headers: { ...HEADERS, 'Content-Type': 'video/mp4' },
      },
    ),
  );
  const id = String(started.id ?? '');
  if (!id) throw new Error('The server did not start the job.');

  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const state = await readJson(
      await fetch(`${API}/api/make-real?id=${encodeURIComponent(id)}`, { headers: HEADERS }),
    );
    if (state.status === 'queued' || state.status === 'running') {
      onProgress(state.status);
      continue;
    }
    if (state.status === 'done' && typeof state.url === 'string') {
      const file = await File.downloadFileAsync(state.url, new File(new Directory(Paths.cache), `real-${id}.mp4`), {
        idempotent: true,
      });
      return file.uri;
    }
    throw new Error(String(state.error ?? 'Making it real failed. Try again.'));
  }
  throw new Error('This is taking longer than 5 minutes. Try again.');
}

export async function saveVideo(uri: string): Promise<'saved' | 'denied'> {
  const { granted } = await requestPermissionsAsync(true);
  if (!granted) return 'denied';
  await Asset.create(uri);
  return 'saved';
}
