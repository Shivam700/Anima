// Cleans up a photo so it can be a prop: Google's Nano Banana (on Replicate) cuts out only the
// object, unchanged, on solid black (the camera keys the black away, holes and all), and Gemini
// Flash names it ("mask", "red mug") so it can be asked for by voice. About $0.04 a photo. Runs on
// the Expo server so the token never ships inside the app. Failures are logged in the server's
// output (the app only shows a short message).

const API = 'https://api.replicate.com/v1';

const CUTOUT =
  'Cut out the main object in this photo, and ONLY that object. Keep the object exactly as it is: the ' +
  'same shape, colours, materials, details and angle. Remove everything else: the background, the ' +
  'surface it sits on, any hands or person holding or wearing it, and any other things. Show the cut-out ' +
  'object alone, centred and whole, on a solid pure black background (#000000) with a small margin ' +
  'around it. Any holes or openings in the object (the eye holes of a mask, the gap in a handle) show the ' +
  'black background through them. No shadow, no reflection, no glow, no text.';

const NAMING =
  'Name the main object in this photo the way someone would ask for it by voice: 1 to 3 lowercase ' +
  'words (for example "red mug", "mask", "teddy bear"). Reply with the name only, no punctuation.';

type Prediction = { status?: string; output?: unknown; error?: string; detail?: string; urls?: { get?: string } };

async function run(token: string, model: string, input: object): Promise<Prediction> {
  const auth = { Authorization: `Bearer ${token}` };
  const response = await fetch(`${API}/models/${model}/predictions`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'wait=60' },
    body: JSON.stringify({ input }),
  });
  let prediction = (await response.json().catch(() => ({}))) as Prediction;
  // Still going after the wait: check every second, for up to two minutes.
  for (let i = 0; i < 120 && (prediction.status === 'starting' || prediction.status === 'processing'); i++) {
    if (!prediction.urls?.get) break;
    await new Promise((r) => setTimeout(r, 1000));
    prediction = (await (await fetch(prediction.urls.get, { headers: auth })).json().catch(() => ({}))) as Prediction;
  }
  return prediction;
}

// `image`: the photo itself, as a data: URI (Gemini can't open a Replicate file link: it fails with
// "An unexpected error occurred"). google/gemini-2.5-flash was retired on Replicate.
async function nameOf(token: string, image: string) {
  const named = await run(token, 'google/gemini-3-flash', {
    prompt: NAMING,
    images: [image],
    max_output_tokens: 20,
    thinking_level: 'none',
  }).catch((error: unknown) => ({ error: String(error) }) as Prediction);
  const output = Array.isArray(named.output)
    ? named.output.join('')
    : typeof named.output === 'string'
      ? named.output
      : '';
  const name = output
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name.split(' ').length > 4) {
    console.warn(`[cutout] naming failed: ${named.error ?? named.detail ?? `got "${output}"`}`);
    return '';
  }
  return name;
}

export async function POST(request: Request) {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    return Response.json({ error: 'Cleaning up photos needs a Replicate token in .env.local.' }, { status: 503 });
  }
  // `nameOnly`: just name a prop that is already clean (one added before props were named).
  const body = (await request.json().catch(() => null)) as { image?: unknown; nameOnly?: unknown } | null;
  const image = typeof body?.image === 'string' && body.image.startsWith('data:image/') ? body.image : null;
  if (!image) return Response.json({ error: 'Send the photo as a picture.' }, { status: 400 });

  const naming = nameOf(token, image);
  if (body?.nameOnly === true) return Response.json({ name: await naming });

  // The photo goes up to Replicate for the cutout (too big to send inline).
  const upload = new FormData();
  const base64 = image.slice(image.indexOf(',') + 1);
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  upload.append('content', new Blob([bytes], { type: image.slice(5, image.indexOf(';')) }), 'photo.jpg');
  const file = (await (
    await fetch(`${API}/files`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: upload })
  )
    .json()
    .catch(() => ({}))) as { urls?: { get?: string }; detail?: string };
  const photo = file.urls?.get;
  if (!photo) {
    console.warn(`[cutout] upload failed: ${file.detail ?? 'no link'}`);
    return Response.json({ error: file.detail ?? 'The photo could not be sent. Try again.' }, { status: 502 });
  }

  const made = await run(token, 'google/nano-banana', { prompt: CUTOUT, image_input: [photo], output_format: 'png' });
  const url = Array.isArray(made.output) ? made.output[0] : made.output;
  if (made.status !== 'succeeded' || typeof url !== 'string') {
    console.warn(`[cutout] cutout failed: ${made.error ?? made.detail ?? made.status}`);
    return Response.json(
      { error: made.error ?? made.detail ?? 'The photo could not be cleaned up. Try again.' },
      { status: 502 },
    );
  }

  // Replicate's file links expire, so the picture comes back inline.
  const picture = await fetch(url);
  if (!picture.ok)
    return Response.json({ error: 'The cleaned-up photo could not be downloaded. Try again.' }, { status: 502 });
  const out = new Uint8Array(await picture.arrayBuffer());
  let binary = '';
  for (let i = 0; i < out.length; i += 0x8000) binary += String.fromCharCode(...out.subarray(i, i + 0x8000));
  const type = picture.headers.get('content-type')?.startsWith('image/png') ? 'png' : 'jpeg';
  return Response.json({ uri: `data:image/${type};base64,${btoa(binary)}`, name: await naming });
}
