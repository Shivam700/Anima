// Turns the fire character painting into a rigged 3D model with Tripo (https://developers.tripo3d.ai).
//   1. upload the painting       2. image -> 3D model         3. check it can be rigged
//   4. rig it (biped, Mixamo bone names)                       5. convert to USDZ for RealityKit
// Saves the model to modules/ar-camera/ios/assets/fire-figure.usdz (and a .glb copy to look at).
// Costs roughly $0.65 of Tripo credit a run. Failed tasks are not charged.
//
// Run:  node --env-file=.env.local scripts/make-fire-model.mjs
// with TRIPO_API_KEY=... in .env.local (git-ignored).

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://openapi.tripo3d.ai/v3';
const KEY = process.env.TRIPO_API_KEY;
const ROOT = path.resolve(import.meta.dirname, '..');
// The character standing in an A-pose (scripts/make-fire-pose.mjs), when there is one: a model made
// from the painting's own dance pose has a hand fused to its thigh and tears when it moves.
const POSED = path.join(ROOT, 'assets/images/fire/fire-pose.png');
const PAINTING = existsSync(POSED) ? POSED : path.join(ROOT, 'assets/images/fire/fire-figure.png');
const OUT = path.join(ROOT, 'modules/ar-camera/ios/assets');

if (!KEY) {
  console.error('Add TRIPO_API_KEY=... to .env.local, then run: node --env-file=.env.local scripts/make-fire-model.mjs');
  process.exit(1);
}
const auth = { Authorization: `Bearer ${KEY}` };

// Network hiccups (timeouts, resets) are retried; only Tripo's own answers count as failures.
async function fetchRetry(url, options, tries = 6) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(60_000) });
    } catch (error) {
      if (attempt >= tries) throw error;
      process.stdout.write(` (network hiccup, retrying)`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

async function call(method, route, body) {
  const response = await fetchRetry(`${API}${route}`, {
    method,
    headers: body instanceof FormData ? auth : { ...auth, 'Content-Type': 'application/json' },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.code !== 0) {
    throw new Error(`${method} ${route} failed (${response.status}): ${JSON.stringify(json).slice(0, 400)}`);
  }
  return json.data;
}

// Polls every 2 s (the docs ask for no more than 1 request a second) until the task ends.
async function finish(taskId, label) {
  process.stdout.write(`${label} (task ${taskId})…`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const task = await call('GET', `/tasks/${taskId}`);
    if (task.status === 'success') {
      process.stdout.write(' done\n');
      return task;
    }
    if (['failed', 'cancelled', 'banned', 'expired'].includes(task.status)) {
      throw new Error(`${label} ${task.status}: ${JSON.stringify(task).slice(0, 400)}`);
    }
    process.stdout.write('.');
  }
}

async function download(url, file) {
  const response = await fetchRetry(url, {});
  if (!response.ok) throw new Error(`Download failed (${response.status}) for ${file}`);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
  console.log(`Saved ${path.relative(ROOT, file)}`);
}

const form = new FormData();
form.append('file', new Blob([await readFile(PAINTING)], { type: 'image/png' }), 'fire-figure.png');
const { file_token } = await call('POST', '/files', form);
console.log('Uploaded the painting.');

const made = await finish(
  (await call('POST', '/generation/image-to-model', {
    input: file_token,
    model: 'v3.1-20260211',
    texture: true,
    pbr: true,
    texture_quality: 'detailed',
    // Light enough for a phone to skin and draw every frame.
    face_limit: 30000,
  })).task_id,
  'Making the 3D model',
);

const check = await finish((await call('POST', '/animations/rig-check', { input: made.task_id })).task_id, 'Checking it can be rigged');
if (check.output && check.output.riggable === false) throw new Error('Tripo says this model cannot be rigged.');

const rigged = await finish(
  (await call('POST', '/animations/rig', {
    input: made.task_id,
    model: 'v3.0-20260909',
    rig_type: 'biped',
    // Mixamo bone names (mixamorig:Hips, LeftArm, …): the app maps ARKit's joints onto these.
    spec: 'mixamo',
    out_format: 'glb',
  })).task_id,
  'Rigging the skeleton',
);
await download(rigged.output.model_url, path.join(OUT, 'fire-figure.glb'));

const usdz = await finish(
  (await call('POST', '/models/convert', {
    input: rigged.task_id,
    format: 'USDZ',
    with_animation: true,
    texture_size: 2048,
    pivot_to_center_bottom: true,
  })).task_id,
  'Converting to USDZ',
);
await download(usdz.output.model_url, path.join(OUT, 'fire-figure.usdz'));
console.log('Done. Tell Claude the model is ready.');
