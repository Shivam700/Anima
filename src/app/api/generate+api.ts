// Turns a written or dictated description into an image with FLUX Schnell, on Replicate or (when
// there is no Replicate token) on fal. Runs on the Expo server so the keys never ship inside the app.
// With a reference picture attached ("a fireball like my painting"), on fal: a vision LLM looks at
// the picture and writes the art direction, then FLUX Kontext draws it with the picture as its
// style reference (about 10 s, about $0.04).

const MODEL = 'black-forest-labs/flux-schnell';

const FRAMING = {
  character: { aspect: '3:4', size: 'portrait_4_3', lead: 'Full-body character illustration on a plain background' },
  props: { aspect: '1:1', size: 'square_hd', lead: 'A single object, centred on a plain white background' },
  set: { aspect: '16:9', size: 'landscape_16_9', lead: 'A wide background scene with no people in it' },
} as const;

type Kind = keyof typeof FRAMING;

export async function POST(request: Request) {
  const token = process.env.REPLICATE_API_TOKEN;
  const falKey = process.env.FAL_KEY;
  if (!token && !falKey) {
    return Response.json(
      { error: 'Image making is not set up yet. Add a Replicate token or FAL key to .env.local.' },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    prompt?: unknown;
    kind?: unknown;
    reference?: unknown;
    name?: unknown;
    check?: unknown;
    where?: unknown;
  };
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 600) : '';
  const kind = body?.kind as Kind;
  if (!prompt || !(kind in FRAMING)) {
    return Response.json({ error: 'Describe what to make first.' }, { status: 400 });
  }

  if (body?.check === true) {
    const where = typeof body.where === 'string' ? body.where.trim().slice(0, 60) : '';
    return Response.json({ meant: await meantBy(falKey, prompt.slice(0, 80), where) });
  }

  const framing = FRAMING[kind];
  // A short name for the made thing ("red fireball"), so it can be asked for by voice. Worked out
  // alongside the picture.
  // A prop asked for by voice comes with its name, and is drawn to be cut out.
  const given = kind === 'props' && typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
  const naming = given ? Promise.resolve(given) : nameOf(falKey, prompt, kind);
  const drawing = given ? toCutOut(prompt) : `${framing.lead}: ${prompt}`;
  const reference =
    typeof body?.reference === 'string' && body.reference.startsWith('data:image/') ? body.reference : null;
  if (reference) {
    if (!falKey) return Response.json({ error: 'Attaching a picture needs a FAL key in .env.local.' }, { status: 503 });
    return inline(await makeFromReference(falKey, prompt, kind, reference), naming);
  }
  if (!token) return inline(await makeOnFal(falKey!, drawing, framing.size), naming);
  const prediction = await fetch(`https://api.replicate.com/v1/models/${MODEL}/predictions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      // Hold the connection until the image is ready instead of polling.
      Prefer: 'wait',
    },
    body: JSON.stringify({
      input: {
        prompt: drawing,
        aspect_ratio: framing.aspect,
        output_format: 'jpg',
        output_quality: 85,
      },
    }),
  });
  const result = (await prediction.json().catch(() => null)) as {
    output?: string[];
    error?: string;
    detail?: string;
  } | null;
  const imageUrl = result?.output?.[0];
  if (!prediction.ok || !imageUrl) {
    return Response.json(
      { error: result?.error ?? result?.detail ?? 'The image could not be made. Try again.' },
      { status: 502 },
    );
  }

  // Replicate's file links expire within the hour, so hand the image back inline.
  return inline(imageUrl, naming);
}

// What someone most likely asked for, when speech recognition may have written it down wrong. The words
// as they are when the LLM can't be reached; null when no thing fits them.
async function meantBy(key: string | undefined, heard: string, where: string): Promise<string | null> {
  if (!key) return heard;
  const answer = await callFal(key, 'fal-ai/any-llm', {
    system_prompt:
      'Someone asked a camera app out loud for a thing to hold or wear, and speech recognition wrote down the words you ' +
      'are given. Reply with the thing they asked for: 1 to 5 lowercase words, no article. If the words already name ' +
      'something that can be drawn, real or made up, reply with them unchanged ("purple dragon", "fire truck"). If they ' +
      'don\'t, a word was probably heard wrong: reply with the ordinary object that sounds closest ("coffee mark" is ' +
      '"coffee mug", "cowboy hut" is "cowboy hat"; wanted on the head, "crowd" is "crown"). If nothing fits, reply "none". No punctuation, nothing else.',
    prompt: where ? `${heard} (wanted on the ${where})` : heard,
  }).catch(() => null);
  const output = answer?.ok && typeof answer.result?.output === 'string' ? answer.result.output : '';
  const thing = output
    .toLowerCase()
    .replace(/[^a-z0-9' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (thing === 'none') return null;
  return thing && thing.split(' ').length <= 6 ? thing : heard;
}

// Grey, so that white things stand out from it as well as dark ones. Only what should be there: this
// model tends to draw whatever is named, "no hands" included.
const toCutOut = (thing: string) =>
  `Studio product photo of one ${thing}, isolated and complete, upright, seen straight from the front, centred with ` +
  'wide empty margins, sharp, brightly lit from the front, clean vivid colours, floating on a plain, seamless, evenly lit light grey background.';

// fal's synchronous endpoint: returns once the picture is made. A link to it, or an error.
async function makeOnFal(key: string, prompt: string, size: string): Promise<string | Response> {
  const made = await fetch('https://fal.run/fal-ai/flux/schnell', {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, image_size: size, num_images: 1, enable_safety_checker: true }),
  });
  const result = (await made.json().catch(() => null)) as {
    images?: { url?: string }[];
    has_nsfw_concepts?: boolean[];
    detail?: unknown;
  } | null;
  const url = result?.images?.[0]?.url;
  if (!made.ok || !url) {
    const detail = typeof result?.detail === 'string' ? result.detail : 'The image could not be made. Try again.';
    return Response.json({ error: detail }, { status: 502 });
  }
  // The safety check hands back a black picture.
  if (result?.has_nsfw_concepts?.[0]) {
    return Response.json({ error: 'The image service won’t make that one.' }, { status: 422 });
  }
  return url;
}

const WHAT: Record<Kind, string> = {
  character: 'a full-body character, the whole figure in view, on a plain white background',
  props: 'a single isolated object, centred, on a plain white background, with nothing else in the picture',
  set: 'a wide background scene with no people in it',
};

async function callFal(key: string, model: string, input: object) {
  const response = await fetch(`https://fal.run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: response.ok, result };
}

// The LLM reads the request against the picture and writes Kontext's instruction. Two kinds:
// "edit": keep part of the picture as it is and change it ("take his head, keep the face, add flames");
// "style": something new drawn in the picture's style ("a fireball like my painting").
async function makeFromReference(
  key: string,
  request: string,
  kind: Kind,
  reference: string,
): Promise<string | Response> {
  const direction = await callFal(key, 'fal-ai/any-llm/vision', {
    system_prompt:
      'You direct FLUX Kontext, an image EDITING model that is given the reference picture and your instruction. ' +
      'The user, often in rambling speech, asks for something based on the picture. Decide which they want:\n' +
      'EDIT: they want part of the picture kept (a face, a head, a figure, an expression) and changed or added to. ' +
      'Write an edit instruction that says exactly what to keep unchanged (shapes, expression, colours, dots and ' +
      'patterns, the painted look) and what to change or add, and to remove everything else.\n' +
      "STYLE: they want a new thing drawn in the picture's style. Describe the style precisely (medium, brushwork, " +
      "palette, motifs, outlines) and the new thing's shape concretely (a fireball is a glowing ball of fire with " +
      'flames trailing upward, not a sun), and say to remove the original subject.\n' +
      `Either way the result must be ${WHAT[kind]}. Under 120 words. No text or lettering in the picture.\n` +
      'Reply as JSON only: {"mode": "edit" or "style", "instruction": "...", "name": "1-3 lowercase words naming the ' +
      'result as someone would ask for it again, e.g. red fireball"}',
    prompt: request,
    image_url: reference,
  });
  const raw = typeof direction.result?.output === 'string' ? direction.result.output : '';
  let instruction = '';
  try {
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { instruction?: unknown };
    if (typeof parsed.instruction === 'string') instruction = parsed.instruction.trim();
  } catch {
    instruction = raw.trim();
  }
  // Without the LLM, Kontext still gets the request itself.
  const prompt = instruction || `${request}. The result is ${WHAT[kind]}.`;
  const made = await callFal(key, 'fal-ai/flux-pro/kontext', {
    prompt,
    image_url: reference,
    num_images: 1,
    output_format: 'jpeg',
  });
  const images = made.result?.images as { url?: string }[] | undefined;
  const url = images?.[0]?.url;
  if (!made.ok || !url) {
    const detail = made.result?.detail;
    return Response.json(
      { error: typeof detail === 'string' ? detail : 'The image could not be made. Try again.' },
      { status: 502 },
    );
  }
  return url;
}

// Words left when no LLM is reachable: the request without filler, at most 3 words.
const FILLER = new Set(
  'a an the of from that this it me my can you please make give create draw hey and into with to in on as image picture prop props character set some'.split(
    ' ',
  ),
);
function plainName(request: string) {
  const words = request
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w));
  return words.slice(-3).join(' ');
}

async function nameOf(key: string | undefined, request: string, kind: Kind): Promise<string> {
  if (key) {
    const named = await callFal(key, 'fal-ai/any-llm', {
      system_prompt:
        `Someone asked an image maker for a ${kind === 'props' ? 'prop (an object)' : kind}, often in rambling speech. ` +
        'Reply with a short name for the RESULT (what the picture will show), not what it was made from: 1 to 3 ' +
        'lowercase words a person would say to ask for it again (e.g. "take the red man\'s head and make it a ' +
        'fireball" is "red fireball"). No punctuation, nothing else.',
      prompt: request,
    }).catch(() => null);
    const output = typeof named?.result?.output === 'string' ? named.result.output : '';
    const name = output
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (name && name.split(' ').length <= 4) return name;
  }
  return plainName(request);
}

// Downloads the picture and hands it back as a data: URI, with its name.
async function inline(imageUrl: string | Response, naming: Promise<string>) {
  if (typeof imageUrl !== 'string') return imageUrl;
  const image = await fetch(imageUrl);
  if (!image.ok) {
    return Response.json({ error: 'The image could not be downloaded. Try again.' }, { status: 502 });
  }
  const bytes = new Uint8Array(await image.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const base64 = btoa(binary);
  const type = image.headers.get('content-type')?.startsWith('image/png') ? 'png' : 'jpeg';
  return Response.json({ uri: `data:image/${type};base64,${base64}`, name: await naming.catch(() => '') });
}
