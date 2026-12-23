// "Make it real": takes a clip recorded in the AR camera and asks a video-edit model on fal to turn
// the 3D stand-ins into realistic ones. Runs on the Expo server so the fal key never ships in the app.
//
// POST  ?prompt=&from=&to=  (body: the mp4) -> { id }   starts the job; with from/to (seconds) only
//       that part is changed and then put back into the whole take
// GET   ?id=<id>                     -> { status, url? }  'queued' | 'running' | 'done' | 'failed'
// GET   ?file=<id>                   -> the finished mp4 (when it was put back together here)
import { fal } from '@fal-ai/client';

// FLUX video edit: about $0.03 a second of video; a 10 s clip took 44 s in testing (2026-11-27).
const MODEL = 'blackforestlabs/flux-3/edit-video';
const MAX_BYTES = 50e6;

const DEFAULT_PROMPT =
  'Turn the 3D objects in the scene into real, living versions of themselves: birds flap their wings ' +
  'naturally, with realistic feathers, natural lighting and slight motion blur. ' +
  'Keep everything else in the video exactly the same.';

// Node helpers (the project has no Node type definitions, so they are typed by hand here).
type ChildProcess = { execFileSync(file: string, args: string[], options?: object): Uint8Array };
type NodeFs = {
  writeFileSync(path: string, data: Uint8Array | string): void;
  readFileSync(path: string): Uint8Array;
  existsSync(path: string): boolean;
  rmSync(path: string, options?: object): void;
};
/* eslint-disable @typescript-eslint/no-require-imports */
const node = () => ({
  run: (require('node:child_process') as ChildProcess).execFileSync,
  fs: require('node:fs') as NodeFs,
  tmp: (require('node:os') as { tmpdir(): string }).tmpdir(),
});
/* eslint-enable @typescript-eslint/no-require-imports */
const ffmpeg = (args: string[]) => node().run('ffmpeg', ['-v', 'error', '-y', ...args], { timeout: 120_000 });

// The part of the take to send: from..to seconds (the model takes clips under 15 s). Cut with the
// Mac's ffmpeg when there is one (the dev server); otherwise the clip goes as it is.
function cut(video: Uint8Array, stamp: string, from: number, to: number): Uint8Array {
  try {
    const { fs, tmp } = node();
    const input = `${tmp}/make-real-${stamp}-in.mp4`,
      output = `${tmp}/make-real-${stamp}-cut.mp4`;
    fs.writeFileSync(input, video);
    try {
      const length = Math.min(to - from, 14.5);
      // Re-encoded, so the cut lands on the exact frame (a copy would start at the nearest keyframe).
      ffmpeg([
        '-ss',
        String(from),
        '-i',
        input,
        '-t',
        String(length),
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        output,
      ]);
      return fs.readFileSync(output);
    } finally {
      fs.rmSync(output, { force: true });
    }
  } catch {
    return video;
  }
}

// Puts the made part back into the whole take, in place of from..from+its length, keeping the take's
// own sound. Returns the finished file's path, or null (then the made part is used as it is).
function splice(id: string, made: Uint8Array): string | null {
  try {
    const { fs, tmp } = node();
    const job = `${tmp}/make-real-${id}.json`;
    if (!fs.existsSync(job)) return null;
    const { input, from } = JSON.parse(new TextDecoder().decode(fs.readFileSync(job))) as {
      input: string;
      from: number;
    };
    const madePath = `${tmp}/make-real-${id}-made.mp4`,
      output = `${tmp}/make-real-${id}-final.mp4`;
    fs.writeFileSync(madePath, made);
    const probe = (file: string, entries: string) =>
      new TextDecoder()
        .decode(
          node().run('ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            entries,
            '-of',
            'csv=p=0',
            file,
          ]),
        )
        .trim();
    const [w, h] = probe(input, 'stream=width,height').split(',').map(Number);
    const total = Number(
      new TextDecoder()
        .decode(node().run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', input]))
        .trim(),
    );
    const madeLength = Number(
      new TextDecoder()
        .decode(node().run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', madePath]))
        .trim(),
    );
    const after = from + madeLength;
    const look = `scale=${w}:${h},setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS`;
    const parts: string[] = [],
      labels: string[] = [];
    if (from > 0.05) {
      parts.push(`[0:v]trim=0:${from},${look}[a]`);
      labels.push('[a]');
    }
    parts.push(`[1:v]${look}[b]`);
    labels.push('[b]');
    if (total - after > 0.05) {
      parts.push(`[0:v]trim=start=${after},${look}[c]`);
      labels.push('[c]');
    }
    const graph = `${parts.join(';')};${labels.join('')}concat=n=${labels.length}:v=1:a=0[v]`;
    ffmpeg([
      '-i',
      input,
      '-i',
      madePath,
      '-filter_complex',
      graph,
      '-map',
      '[v]',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-c:a',
      'aac',
      '-shortest',
      output,
    ]);
    fs.rmSync(madePath, { force: true });
    return output;
  } catch {
    return null;
  }
}

function setUp() {
  const key = process.env.FAL_KEY;
  if (!key) return false;
  fal.config({ credentials: key });
  return true;
}

export async function POST(request: Request) {
  if (!setUp()) {
    return Response.json({ error: 'Make it real is not set up yet. Add FAL_KEY to .env.local.' }, { status: 503 });
  }
  const video = await request.arrayBuffer().catch(() => null);
  if (!video || video.byteLength === 0) {
    return Response.json({ error: 'No video was sent.' }, { status: 400 });
  }
  if (video.byteLength > MAX_BYTES) {
    return Response.json({ error: 'That clip is too big. Keep takes under 10 seconds.' }, { status: 413 });
  }
  const asked = new URL(request.url).searchParams.get('prompt')?.trim();
  const prompt = asked ? asked.slice(0, 800) : DEFAULT_PROMPT;
  const params = new URL(request.url).searchParams;
  const from = Math.max(0, Number(params.get('from')) || 0);
  const to = Number(params.get('to')) || 14.5;
  const whole = new Uint8Array(video);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const part = cut(whole, stamp, from, to) as Uint8Array<ArrayBuffer>;
    const videoUrl = await fal.storage.upload(new Blob([part], { type: 'video/mp4' }));
    const { request_id } = await fal.queue.submit(MODEL, { input: { prompt, video_url: videoUrl } });
    // A part of the take: keep the whole take to put the made part back into.
    if (params.has('from')) {
      const { fs, tmp } = node();
      const input = `${tmp}/make-real-${stamp}-in.mp4`;
      if (fs.existsSync(input))
        fs.writeFileSync(`${tmp}/make-real-${request_id}.json`, JSON.stringify({ input, from }));
    } else {
      node().fs.rmSync(`${node().tmp}/make-real-${stamp}-in.mp4`, { force: true });
    }
    return Response.json({ id: request_id });
  } catch (error) {
    return Response.json({ error: describe(error) }, { status: 502 });
  }
}

export async function GET(request: Request) {
  if (!setUp()) {
    return Response.json({ error: 'Make it real is not set up yet. Add FAL_KEY to .env.local.' }, { status: 503 });
  }
  const file = new URL(request.url).searchParams.get('file');
  if (file) {
    const path = `${node().tmp}/make-real-${file.replace(/[^a-z0-9-]/gi, '')}-final.mp4`;
    if (!node().fs.existsSync(path)) return Response.json({ error: 'Not found.' }, { status: 404 });
    return new Response(node().fs.readFileSync(path) as Uint8Array<ArrayBuffer>, {
      headers: { 'Content-Type': 'video/mp4' },
    });
  }
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'Missing id.' }, { status: 400 });

  try {
    const status = await fal.queue.status(MODEL, { requestId: id });
    if (status.status === 'IN_QUEUE') return Response.json({ status: 'queued' });
    if (status.status === 'IN_PROGRESS') return Response.json({ status: 'running' });
    const result = await fal.queue.result(MODEL, { requestId: id });
    const data = result.data as { video?: { url?: string } };
    const url = data?.video?.url;
    if (url && node().fs.existsSync(`${node().tmp}/make-real-${id}.json`)) {
      const made = new Uint8Array(await (await fetch(url)).arrayBuffer());
      if (splice(id, made)) {
        const base = new URL(request.url);
        return Response.json({ status: 'done', url: `${base.origin}/api/make-real?file=${id}` });
      }
    }
    return url
      ? Response.json({ status: 'done', url })
      : Response.json({ status: 'failed', error: 'The model returned no video.' });
  } catch (error) {
    return Response.json({ status: 'failed', error: describe(error) });
  }
}

function describe(error: unknown) {
  const detail = (error as { body?: { detail?: unknown } })?.body?.detail;
  if (typeof detail === 'string') return detail;
  // Validation errors come as a list, e.g. [{ msg: 'Video duration exceeds the maximum allowed…' }].
  if (Array.isArray(detail)) {
    const messages = detail.map((d) => (d as { msg?: unknown })?.msg).filter((m) => typeof m === 'string');
    if (messages.length) return messages.join(' ');
  }
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
