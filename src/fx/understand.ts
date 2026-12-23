import { askModel } from './apple-model';
import { isKnownThing } from './prop-size';
import { findCommands, hasWake, isAsking, type VoiceCommand } from './voice-commands';

// When the phrase list (voice-commands.ts) finds nothing in what was said, Apple's language model on the
// phone works out what was meant: "yo, make me look like royalty", "that's way too big", a word heard
// wrong. It fills in a small form (what to do, with what, where), the form is written out as a phrase the
// list knows, and the list reads that. So the model can only ever ask for what the app can do, and the
// rules about sizes, places and spending stay in one place.

const PLACES = [
  'none', 'hand', 'left hand', 'right hand', 'both hands', 'head', 'face', 'forehead', 'eyes', 'nose', 'mouth', 'chin', 'left cheek', 'right cheek',
  'left ear', 'right ear', 'neck', 'left shoulder', 'right shoulder', 'both shoulders', 'chest', 'stomach', 'left elbow', 'right elbow',
  'left wrist', 'right wrist', 'left hip', 'right hip', 'left knee', 'right knee', 'both knees', 'left foot', 'right foot', 'both feet',
];
const COLORS = ['none', 'red', 'orange', 'yellow', 'gold', 'green', 'turquoise', 'blue', 'purple', 'pink', 'white'];
const ACTIONS = [
  'nothing', 'give', 'move', 'take off', 'take everything off', 'throw', 'bigger', 'smaller', 'color', 'swap', 'wear avatar', 'next avatar',
  'flip camera', 'selfie camera', 'back camera', 'start recording', 'stop recording', 'never mind',
] as const;

export const FORM = JSON.stringify([
  { name: 'meant', about: 'What they want from the app in a few plain words, misheard words put right. "chat" if they are not asking the app for anything.' },
  { name: 'action', about: 'What the app should do. "nothing" for chat.', choices: ACTIONS },
  { name: 'thing', about: 'The object alone, 1 to 4 words, no place and no "a". "fire" for any fire. "it" if they don’t name one. "none" if there is none.' },
  { name: 'place', about: 'The part of the body it goes on or comes off. "none" if they don’t say.', choices: PLACES },
  { name: 'color', about: 'Only a color for fire. Otherwise "none".', choices: COLORS },
]);

export const INSTRUCTIONS = `You are the voice control of Anima, a selfie video app. It puts things on the person in the picture: fire, or any object they name. Speech recognition wrote down what they said. Fill in what they want the app to do.

People also chat while filming. If they talk to a friend, tell a story, sing, or ask something the app can't do, the action is "nothing". Do not turn chat into a request.

Words are often heard wrong. When a word makes no sense, use the object that sounds like it. The app's name, Anima, is often written Neymar, animal or enema.

Actions:
give: put a thing on them or in their hand, new or one they have
move: put what is already on them somewhere else
take off: remove a thing or whatever is on a place
swap: a different thing instead of the one on now
bigger, smaller: change its size
color: change the color of the fire
wear avatar: wear Plum (the furry avatar) or one of their paintings on the face

Examples:
"dude it would be so sick to have a viking helmet" -> give, viking helmet, none
"give me a cowboy hut" -> give, cowboy hat, none
"set my hair on fire" -> give, fire, head
"that's huge, tone it down" -> smaller, it
"other shoulder" with a parrot on the left shoulder -> move, it, right shoulder
"I don't want this hat anymore" -> take off, hat
"we had a fire drill at school" -> nothing
"give me a break man" -> nothing`;

// `names`: what can be asked for by name, props then paintings; `paintings`: the paintings' names.
// `on`: what is on the person, the newest last ("fire on left shoulder").
export type Scene = { names: string[]; paintings: string[]; on: string[] };

// The end of a long stretch of speech is enough.
const MOST_WORDS = 25;
export const lastWords = (text: string) => text.trim().split(/\s+/).slice(-MOST_WORDS).join(' ');

export function promptFor(said: string, { names, paintings, on }: Scene) {
  const owned = names.filter((n) => n && !paintings.includes(n)).slice(-30);
  return [
    `Objects they have: ${owned.join(', ') || 'none yet'}.`,
    `Paintings they have: ${paintings.length ? paintings.map((n) => n || 'my painting').slice(-10).join(', ') : 'none'}.`,
    `On them now: ${on.join(', ') || 'nothing'}.`,
    `They said: "${lastWords(said).replace(/"/g, '')}"`,
  ].join('\n');
}

// Speaking to the app, by the words alone. Only this may start what costs money or stops a recording.
const SPOKEN_TO = /\b(?:(?:can|could|would|will) you|(?:can|could|may) i (?:maybe |please |just |also )?(?:have|get|be|wear)|i (?:want|need|wanna)|i(?:'d| would) (?:like|love)|let me|let's|lemme|gimme|please|hook me up|make me|turn me|dress me|stick|slap|throw|pop|chuck|drop|toss|put|give|get rid|take|remove|lose|swap|switch|change|light|set)\b/i;
export const isSpokenTo = (text: string) => hasWake(text) || isAsking(text) || SPOKEN_TO.test(text.replace(/’/g, "'"));

// Whether it is worth asking the model. Chat with nothing on is left alone.
export function worthAsking(text: string, { names, on }: Scene) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  const p = ` ${text.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ')} `;
  return on.length > 0 || isSpokenTo(text) || /\b(?:fire|fireball|flames?|avatar|plum)\b/.test(p) || names.some((n) => n && p.includes(` ${n.toLowerCase()} `));
}

// What the phrase list found but may well have wrong, so the model is asked first. 'list': without its
// answer, the list's stands. 'drop': nothing does. Everything else is done at once.
export function unsure(commands: VoiceCommand[], said: string): 'list' | 'drop' | undefined {
  // Long, and not said to the app: "my mom has a red mug just like it".
  if (!isSpokenTo(said) && said.trim().split(/\s+/).length > 5) return 'drop';
  if (commands.length !== 1) return undefined;
  const [command] = commands;
  // "A crowd on my head", "the captain's thing on my head", "lower on my chest" (the shirt can't be done yet).
  const shaky =
    (command.kind === 'make' && !command.sure && !isKnownThing(command.name)) ||
    ('unnamed' in command && command.unnamed) ||
    (command.kind === 'on' && (command.effect === 'shirt' || command.effect === 'suit'));
  return shaky ? 'list' : undefined;
}

type Answer = { meant: string; action: string; thing: string; place: string; color: string };

function read(json: string): Answer | null {
  try {
    const a = JSON.parse(json) as Record<string, unknown>;
    const text = (key: string) => (typeof a[key] === 'string' ? (a[key] as string).toLowerCase().trim() : '');
    return { meant: text('meant'), action: text('action'), thing: text('thing'), place: text('place'), color: text('color') };
  } catch {
    return null;
  }
}

const NO = /^(?:|none|nothing|no|n\/a|null|unknown|something|anything|chat)$/;
const IT = /^(?:it|this|that|them|thing|this thing|that thing|one)$/;

// The filled-in form as a phrase the list knows. null: nothing to do.
export function phraseFor(answer: Answer, said: string, { names, paintings }: Scene): string | null {
  const { action, color } = answer;
  const theirs = /\b(?:his|her|him|their|them)\b/i.test(said) && !/\b(?:my|me|i)\b/i.test(said);
  const owner = theirs ? 'his' : 'my';
  const thing = answer.thing.replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:an?|the|my|some) /, '');
  const none = NO.test(thing), it = IT.test(thing);
  const fire = /\b(?:fire|fireball|flames?)$/.test(thing);
  const place = NO.test(answer.place) ? '' : answer.place;
  const part = /^both /.test(place) ? `both ${owner} ${place.slice(5)}` : `${owner} ${place}`;
  const on = place ? ` on ${part}` : '';
  const tint = NO.test(color) ? '' : `${color} `;
  const known = names.some((n) => n.toLowerCase() === thing);
  const named = fire ? `${tint}${place ? 'fire' : 'fireball'}` : known ? `the ${thing}` : /[^s]s$/.test(thing) ? thing : `${/^[aeiou]/.test(thing) ? 'an' : 'a'} ${thing}`;
  switch (action) {
    case 'give':
      if (none || it) return place && it ? `move it to ${part}` : null;
      if (/^(?:avatar|plum)$/.test(thing)) return 'give me an avatar';
      return on ? `put ${named}${on}` : `give me ${fire ? `a ${named}` : named}`;
    case 'move':
      return place ? `move ${fire ? 'the fire' : known ? `the ${thing}` : 'it'} to ${part}` : null;
    case 'take off':
      if (/^(?:avatar|plum)$/.test(thing)) return 'take off the avatar';
      if (paintings.some((n) => n.toLowerCase() === thing) || /\bpainting$/.test(thing)) return 'take off my painting';
      // Something it has no name for ("this hat") is what is on there, or the last thing put on.
      return `take ${fire ? 'the fire' : known ? `the ${thing}` : 'it'} off${place ? ` ${part}` : ''}`;
    case 'swap':
      return none || it ? null : `swap it for ${fire ? `${tint}fire` : named}`;
    case 'bigger':
    case 'smaller':
      return `make ${fire ? 'the fire' : known ? `the ${thing}` : 'it'}${on} ${action}`;
    case 'color':
      return tint ? `make it ${color}` : null;
    case 'wear avatar': {
      const painting = paintings.find((n) => n && n.toLowerCase() === thing);
      if (painting || /\b(?:painting|art|artwork|drawing|portrait)\b/.test(thing)) return `give me ${painting ? painting.toLowerCase() : 'my painting'} as a face mask`;
      return 'give me an avatar';
    }
    case 'next avatar': return 'next avatar';
    case 'take everything off': return 'take everything off';
    case 'throw': return 'throw it';
    case 'flip camera': return 'flip the camera';
    case 'selfie camera': return 'front camera';
    case 'back camera': return 'back camera';
    case 'start recording': return 'Anima, action';
    case 'stop recording': return 'Anima, cut';
    case 'never mind': return 'never mind';
    default: return null;
  }
}

const RECORDING = /\b(?:record|recording|film|filming|video|roll|rolling|shoot|shooting|action|cut)\b/i;

// What the answer comes to. `phrase`: how the list says it, shown to the person. `costs`: a new thing
// would have to be made, but it was not clearly asked for.
export type Understood = { commands: VoiceCommand[]; phrase: string; costs?: string };

export function commandsFor(json: string, said: string, scene: Scene): Understood | null {
  const answer = read(json);
  const phrase = answer && phraseFor(answer, said, scene);
  if (!phrase) return null;
  const { commands } = findCommands(phrase, 0, true, scene.names, true, false, scene.paintings);
  const spokenTo = isSpokenTo(said);
  const made = commands.find((c) => c.kind === 'make');
  if (made && !spokenTo) return { commands: [], phrase, costs: made.name };
  const allowed = commands.filter((c) => {
    if (c.kind === 'action' || c.kind === 'cut') return hasWake(said) || RECORDING.test(said);
    if (c.kind === 'clear' || c.kind === 'camera') return spokenTo;
    // "No prop by that name": the list got no further with it.
    return !('unnamed' in c && c.unnamed);
  });
  return allowed.length ? { commands: allowed, phrase } : null;
}

const GIVE_UP_MS = 5000;

// Asks the model. null: nothing was wanted, or it had no answer in time.
export async function understand(said: string, scene: Scene): Promise<Understood | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), GIVE_UP_MS);
  });
  try {
    const json = await Promise.race([askModel(INSTRUCTIONS, promptFor(said, scene), FORM), late]);
    return json ? commandsFor(json, lastWords(said), scene) : null;
  } catch (problem) {
    if (__DEV__) console.log(`[understand] ${String(problem)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
