import { plyToSplat } from '@/props/ply-to-splat';

// Turns a prop drawing into a 3D Gaussian splat with TRELLIS on Replicate, then shrinks the
// .ply it returns into the compact .splat layout the viewer reads. Runs on the Expo server so
// the Replicate token never ships inside the app.

const MODEL = 'firtoz/trellis';
const API = 'https://api.replicate.com/v1';
const POLL_MS = 3000;
const GIVE_UP_MS = 5 * 60_000;

type Prediction = {
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  output?: unknown;
  error?: string | null;
  urls?: { get?: string };
};

const fail = (error: string, status = 502) => Response.json({ error }, { status });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// TRELLIS versions name their outputs differently; the splat is whichever link is a .ply.
function findPly(output: unknown): string | null {
  if (typeof output === 'string') return /\.ply(\?|$)/i.test(output) ? output : null;
  if (Array.isArray(output)) {
    for (const item of output) {
      const found = findPly(item);
      if (found) return found;
    }
  } else if (output && typeof output === 'object') {
    for (const value of Object.values(output)) {
      const found = findPly(value);
      if (found) return found;
    }
  }
  return null;
}

export async function POST(request: Request) {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) return fail('3D props are not set up yet. Add a Replicate token to .env.local.', 503);
  const auth = { Authorization: `Bearer ${token}` };

  const body = (await request.json().catch(() => null)) as { image?: unknown } | null;
  const match =
    typeof body?.image === 'string' ? body.image.match(/^data:(image\/[\w.+-]+);base64,(.+)$/) : null;
  if (!match) return fail('Send the prop as an image.', 400);

  // Upload the drawing so the model can fetch it, whatever its size.
  const form = new FormData();
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  form.append('content', new Blob([bytes], { type: match[1] }), `prop.${match[1].split('/')[1]}`);
  const upload = await fetch(`${API}/files`, { method: 'POST', headers: auth, body: form });
  const file = (await upload.json().catch(() => null)) as { urls?: { get?: string } } | null;
  const imageUrl = file?.urls?.get;
  if (!upload.ok || !imageUrl) return fail('The drawing could not be sent to the 3D service.');

  // Read the latest version's inputs so this keeps working as the model's options change.
  const model = await fetch(`${API}/models/${MODEL}`, { headers: auth });
  const info = (await model.json().catch(() => null)) as {
    latest_version?: {
      id: string;
      openapi_schema?: { components?: { schemas?: { Input?: { properties?: Record<string, unknown> } } } };
    };
  } | null;
  const version = info?.latest_version;
  if (!model.ok || !version) return fail('The 3D model could not be found on Replicate.');
  const accepts = version.openapi_schema?.components?.schemas?.Input?.properties ?? {};
  const input: Record<string, unknown> = 'images' in accepts ? { images: [imageUrl] } : { image: imageUrl };
  // Only the splat is needed: skip the mesh and preview videos where the model allows it.
  const options: Record<string, unknown> = {
    save_gaussian_ply: true,
    generate_model: false,
    generate_color: false,
    generate_normal: false,
    randomize_seed: true,
  };
  for (const [name, value] of Object.entries(options)) if (name in accepts) input[name] = value;

  const start = await fetch(`${API}/predictions`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: version.id, input }),
  });
  let prediction = (await start.json().catch(() => null)) as Prediction | null;
  if (!start.ok || !prediction?.urls?.get) {
    return fail(prediction?.error ?? 'The 3D prop could not be started. Try again.');
  }

  const startedAt = Date.now();
  while (prediction.status !== 'succeeded') {
    if (prediction.status === 'failed' || prediction.status === 'canceled') {
      return fail(prediction.error ?? 'The 3D prop could not be made. Try again.');
    }
    if (Date.now() - startedAt > GIVE_UP_MS) return fail('The 3D prop took too long. Try again.', 504);
    await pause(POLL_MS);
    const poll = await fetch(prediction.urls!.get!, { headers: auth });
    const next = (await poll.json().catch(() => null)) as Prediction | null;
    if (poll.ok && next) prediction = { ...next, urls: next.urls ?? prediction.urls };
  }

  const plyUrl = findPly(prediction.output);
  if (!plyUrl) return fail('The 3D service did not return a splat for this drawing.');
  const ply = await fetch(plyUrl);
  if (!ply.ok) return fail('The splat could not be downloaded. Try again.');

  let splat: Uint8Array;
  try {
    splat = plyToSplat(await ply.arrayBuffer());
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'The splat could not be read.');
  }
  let binary = '';
  for (let i = 0; i < splat.length; i += 0x8000) {
    binary += String.fromCharCode(...splat.subarray(i, i + 0x8000));
  }
  return Response.json({ uri: `data:application/octet-stream;base64,${btoa(binary)}` });
}
