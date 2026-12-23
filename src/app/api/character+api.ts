import { asLook, EARS, EYES, MARKS } from '@/features/avatar/characters';

// "Give me a robot avatar": an AI model on fal chooses the ears, colors and markings of the app's furry
// head that come closest (a tenth of a cent). Only the words asked for are sent. Runs on the Expo server,
// so the key never ships inside the app.

const SYSTEM =
  "You design characters for a camera app. Every character is the same furry cartoon head, worn over a person's own; you choose its ears, " +
  'colors and markings so that it is as clearly as possible what was asked for. The words come from speech recognition and may be misheard: ' +
  'take what was most likely meant. If nothing makes sense, reply {"unknown": true}.\n' +
  'Never copy a character that belongs to someone (from a film, game, show, comic or brand) or a real person. Make an original one in the same ' +
  'spirit instead: another color scheme and other ears and markings than the famous one has, so nobody would take it for that one. Put the ' +
  'famous name in "instead" and describe yours in "name" without using theirs.\n' +
  `Reply as JSON only: {"name": "1-4 lowercase words for the character, no article, without the word avatar", "instead": "the famous name, else leave out", ` +
  `"look": {"ears": one of ${EARS.join('/')}, "eyes": one of ${EYES.join('/')}, "horns": true or false (two small gold ones), "fur": "hex", and any of ` +
  `${MARKS.map((m) => `"${m}": "hex"`).join(', ')}}}\n` +
  'Hex colors have six digits and no #. Leave out every marking it should not have; two to six are enough. What they are: light = a lighter ' +
  'middle of the face; crown = top of the head; scales = rows of scales; spots = spots all over; muzzle = round the mouth and chin; blaze = a ' +
  'stripe between the eyes with two brow dots; ear = the whole ear; tips = the ends of the ears; inner = inside the ears; cheeks = round cheek ' +
  'spots; patches = large patches round the eyes, a mask; stripes = tiger stripes; bolt = a lightning bolt on the forehead; mane = all round the ' +
  'back of the head, also right for hair, a hood or a helmet. Bright, clean, strongly contrasting colors.';

export async function POST(request: Request) {
  const key = process.env.FAL_KEY;
  if (!key) return Response.json({ error: 'Making characters needs a FAL key in .env.local.' }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { words?: unknown } | null;
  const words = typeof body?.words === 'string' ? body.words.trim().slice(0, 80) : '';
  if (!words) return Response.json({ error: 'Say what the avatar should be.' }, { status: 400 });

  const response = await fetch('https://fal.run/fal-ai/any-llm', {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ system_prompt: SYSTEM, prompt: words }),
  }).catch(() => null);
  const result = (await response?.json().catch(() => null)) as { output?: unknown } | null;
  const output = response?.ok && typeof result?.output === 'string' ? result.output : '';
  let made: { name?: unknown; instead?: unknown; unknown?: unknown; look?: unknown };
  try {
    made = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));
  } catch {
    return Response.json({ error: 'The character could not be made. Try again.' }, { status: 502 });
  }
  if (made.unknown === true) return Response.json({ unknown: true });
  const look = asLook(made.look);
  if (!look) return Response.json({ error: 'The character could not be made. Try again.' }, { status: 502 });
  const plain = (text: unknown) =>
    typeof text === 'string'
      ? text
          .replace(/[^\p{L}\p{N}' -]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40)
      : '';
  return Response.json({
    name: plain(made.name).toLowerCase() || words,
    instead: plain(made.instead) || undefined,
    look,
  });
}
