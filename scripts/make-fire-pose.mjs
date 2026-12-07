// Redraws the fire character painting standing in a neutral A-pose (arms out, legs apart), the
// same character in every other way. Rigging a model made from the painting's own dance pose (a
// hand resting on the thigh, an arm bent overhead) fuses those parts together and tears the mesh
// when the body moves; a model made from this picture has every limb free.
// Uses Google's Nano Banana Pro on Replicate (about $0.15 a picture).
//
// Run:  node --env-file=.env.local scripts/make-fire-pose.mjs [how many, default 1]
// with REPLICATE_API_TOKEN=... in .env.local (git-ignored). Saves assets/images/fire/fire-pose-<n>.png;
// copy the best one to assets/images/fire/fire-pose.png for scripts/make-fire-model.mjs.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.replicate.com/v1';
const TOKEN = process.env.REPLICATE_API_TOKEN;
const ROOT = path.resolve(import.meta.dirname, '..');
const PAINTING = path.join(ROOT, 'assets/images/fire/fire-figure.png');
const HOW_MANY = Number(process.argv[2] ?? 1);

if (!TOKEN) {
  console.error('Add REPLICATE_API_TOKEN=... to .env.local, then run: node --env-file=.env.local scripts/make-fire-pose.mjs');
  process.exit(1);
}
const auth = { Authorization: `Bearer ${TOKEN}` };

const PROMPT = [
  'Redraw this exact same character, identical in every detail: the same face with the same blue eyes,',
  'the same spiky crown of flame hair, the same small head, the same long slender limbs and narrow',
  'waist, and the same dense orange and yellow feather-like flame texture covering the whole body,',
  'in the same painting style and the same colours.',
  'Change only the pose: standing straight and upright, facing the viewer directly, perfectly',
  'symmetrical, in a neutral A-pose. Both arms straight and held out from the sides at about 40',
  'degrees from the body, not touching the body anywhere, palms facing down, fingers straight and',
  'slightly apart. Both legs straight, slightly apart with the feet about shoulder width apart,',
  'the feet flat and pointing forward. Head level, looking straight ahead.',
  'The whole figure from the top of the flame hair to the feet fits in the frame with a margin.',
  'Plain pure white background, no shadow, no ground. The silhouette is smooth and continuous like',
  'the original: no extra flames, sparks or fire coming off the body.',
].join(' ');

const upload = new FormData();
upload.append('content', new Blob([await readFile(PAINTING)], { type: 'image/png' }), 'fire-figure.png');
const file = await (await fetch(`${API}/files`, { method: 'POST', headers: auth, body: upload })).json();
if (!file.urls?.get) throw new Error(`Upload failed: ${JSON.stringify(file).slice(0, 300)}`);
console.log('Uploaded the painting.');

async function make(n) {
  let prediction;
  // Throttled (an account under $5 of credit gets one request at a time): wait as asked and retry.
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${API}/models/google/nano-banana-pro/predictions`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'wait=60' },
      body: JSON.stringify({
        input: { prompt: PROMPT, image_input: [file.urls.get], aspect_ratio: '3:4', resolution: '2K', output_format: 'png' },
      }),
    });
    prediction = await response.json();
    if (response.status !== 429 || attempt >= 6) break;
    const wait = Number(response.headers.get('retry-after') ?? prediction.retry_after ?? 10);
    console.log(`Picture ${n}: throttled (${prediction.detail ?? 'rate limit'}), retrying in ${wait}s`);
    await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
  }
  while (prediction.status === 'starting' || prediction.status === 'processing') {
    await new Promise((r) => setTimeout(r, 2000));
    prediction = await (await fetch(prediction.urls.get, { headers: auth })).json();
  }
  const url = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output;
  if (prediction.status !== 'succeeded' || !url) {
    throw new Error(`Picture ${n} failed: ${prediction.error ?? prediction.detail ?? prediction.status}`);
  }
  const out = path.join(ROOT, `assets/images/fire/fire-pose-${n}.png`);
  await writeFile(out, Buffer.from(await (await fetch(url)).arrayBuffer()));
  console.log(`Saved ${path.relative(ROOT, out)}`);
}

// One after another: throttled accounts can't run two at once.
for (let i = 1; i <= HOW_MANY; i++) await make(i);
