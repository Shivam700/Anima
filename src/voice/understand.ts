import { askModel } from './apple-model';
import { isKnownThing } from '@/features/props/prop-size';
import { findCommands, hasWake, isAsking, type VoiceCommand } from './voice-commands';

// When the phrase list (voice-commands.ts) finds nothing in what was said, Apple's language model on the
// phone works out what was meant: "yo, make me look like royalty", "that's way too big", a word heard
// wrong. It fills in a small form (what to do, with what, where), the form is written out as a phrase the
// list knows, and the list reads that. So the model can only ever ask for what the app can do, and the
// rules about sizes, places and spending stay in one place.

const PLACES = [
  'none',
  'hand',
  'left hand',
  'right hand',
  'both hands',
  'head',
  'face',
  'forehead',
  'eyes',
  'nose',
  'mouth',
  'chin',
  'left cheek',
  'right cheek',
  'left ear',
  'right ear',
  'neck',
  'left shoulder',
  'right shoulder',
  'both shoulders',
  'chest',
  'stomach',
  'left elbow',
  'right elbow',
  'left wrist',
  'right wrist',
  'left hip',
  'right hip',
  'left knee',
  'right knee',
  'both knees',
  'left foot',
  'right foot',
  'both feet',
];
const ACTIONS = [
  'nothing',
  'give',
  'move',
  'take off',
  'take everything off',
  'throw',
  'bigger',
  'smaller',
  'color',
  'swap',
  'wear avatar',
  'next avatar',
  'flip camera',
  'selfie camera',
  'back camera',
  'start recording',
  'stop recording',
  'never mind',
] as const;

export const FORM = JSON.stringify([
  { name: 'saidTo', about: 'Who they are talking to: the app, or people around them.', choices: ['app', 'people'] },
  { name: 'meant', about: 'What they want the app to do, in full, with misheard words put right.' },
  { name: 'action', about: 'What the app should do.', choices: ACTIONS },
  {
    name: 'thing',
    about: 'The object they want or mean, 1 to 4 words, without where it goes. "it" if they name none.',
  },
  { name: 'place', about: 'The part of the body they say. "none" if they say none.', choices: PLACES },
]);

export const INSTRUCTIONS = `You are the voice control of Anima, a selfie video app. It puts things on the person in the picture: fire, or any object they name. Speech recognition wrote down what they said. Fill in what they want the app to do.

People also chat while filming. Then saidTo is "people" and the action is "nothing": a story, a compliment, small talk, asking a friend for something real ("hand me my keys"), things to buy or do later.

Words are often heard wrong. When a word makes no sense, use the object that sounds like it. The app's name, Anima, is often written Neymar, animal or enema.

Actions:
give: put a thing on them or in their hand, new or one they have
move: put what is already on them somewhere else
take off: remove a thing or whatever is on a place
swap: a different thing instead of the one on now
bigger, smaller: change its size
color: change the color of the fire
wear avatar: wear Plum (the furry avatar) or one of their paintings on the face

If they want to look like someone, give the one thing that person wears: a chef's hat for a chef.
Give fire only if they ask for fire, flames or something burning.

Examples:
"dude it would be so sick to have a viking helmet" -> app, give, viking helmet, none
"give me a cowboy hut" -> app, give, cowboy hat, none
"put a tire on my head" -> app, give, tiara, head
"set my hair on fire" -> app, give, fire, head
"that's huge, tone it down" -> app, smaller, it, none
"not there, on my knee" -> app, move, it, right knee
"I don't want this scarf anymore" -> app, take off, scarf, none
"we had a fire drill at school" -> people, nothing
"your shoes are fire" -> people, nothing
"give me a break man" -> people, nothing
"I have to get new glasses tomorrow" -> people, nothing`;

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
    `Paintings they have: ${
      paintings.length
        ? paintings
            .map((n) => n || 'my painting')
            .slice(-10)
            .join(', ')
        : 'none'
    }.`,
    `On them now: ${on.join(', ') || 'nothing'}.`,
    `They said: "${lastWords(said).replace(/"/g, '')}"`,
  ].join('\n');
}

// Speaking to the app, by the words alone. Only this may start what costs money or stops a recording.
const SPOKEN_TO =
  /\b(?:(?:can|could|would|will) you|(?:can|could|may) i (?:maybe |please |just |also )?(?:have|get|be|wear)|i (?:wanna|(?:want|need)(?! to (?!be |look|wear|hold|have |see |get )))|i(?:'d| would) (?:like|love|rather)|i feel like|let me|let's|lemme|gimme|get (?:all|this|that|it|these|everything)|please|hook me up|make me|turn me|dress me|stick|slap|throw|pop|chuck|drop|toss|put|give|get rid|take|remove|lose|swap|trade|exchange|switch|change|light|set)\b/i;
export const isSpokenTo = (text: string) => hasWake(text) || isAsking(text) || SPOKEN_TO.test(text.replace(/’/g, "'"));

// Whether it is worth asking the model. Chat with nothing on is left alone.
export function worthAsking(text: string, { names, on }: Scene) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  const p = ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9' ]/g, ' ')
    .replace(/\s+/g, ' ')} `;
  return (
    on.length > 0 ||
    isSpokenTo(text) ||
    /\b(?:fire|fireball|flames?|avatar|plum)\b/.test(p) ||
    names.some((n) => n && p.includes(` ${n.toLowerCase()} `))
  );
}

// What the phrase list found but may well have wrong, so the model is asked first. 'list': without its
// answer, the list's stands. 'drop': nothing does. Everything else is done at once.
export function unsure(commands: VoiceCommand[], said: string): 'list' | 'drop' | undefined {
  // A painting behind them is only ever found in words that say nothing else.
  if (commands.every((c) => c.kind === 'backdrop') && commands.length) return undefined;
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

type Answer = { saidTo: string; meant: string; action: string; thing: string; place: string };

function read(json: string): Answer | null {
  try {
    const a = JSON.parse(json) as Record<string, unknown>;
    const text = (key: string) => (typeof a[key] === 'string' ? (a[key] as string).toLowerCase().trim() : '');
    return {
      saidTo: text('saidTo'),
      meant: text('meant'),
      action: text('action'),
      thing: text('thing'),
      place: text('place'),
    };
  } catch {
    return null;
  }
}

const NO = /^(?:|none|nothing|no|n\/a|null|unknown|something|anything|chat)$/;
const IT = /^(?:it|this|that|them|thing|this thing|that thing|one)$/;

// The filled-in form as a phrase the list knows. null: nothing to do.
// The model fills in every line, also with what was never said (fire, mostly, and a place): what
// it says is only believed where the words bear it out.
const SAYS_FIRE = /\b(?:fire\w*|flam\w+|burn\w*|blaz\w+|lit|light|heat|hot|torch|ignite|inferno)\b/i;
const SAYS_PLACE = new RegExp(
  `\\b(?:${[...PLACES.flatMap((p) => p.split(' ')), 'hair', 'brow', 'lips?', 'ice', 'arms?', 'legs?', 'feet', 'belly', 'tummy', 'throat', 'back', 'skull', 'lap', 'palm', 'fingers?'].filter((w) => !/^(?:none|left|right|both)$/.test(w)).join('|')})s?\\b`,
  'i',
);
const COLOR = /\b(red|orange|yellow|gold|golden|green|turquoise|teal|blue|purple|violet|pink|white)\b/i;
const OTHER = /\b(?:other|wrong|opposite)\b/i;

const REMOVES =
  /\b(?:off|away|out|remove|without|rid|lose|done|sick|tired|hate|enough|drop|gone|stop|clear|clean|ditch|(?:don't|do not|no longer) (?:want|need|like)|not? (?:more|longer))\b/i;
const EVERYTHING = /\b(?:everything|all)\b/i;
const SOMEONE =
  /\b(?:avatars?|plum\w*|furry|fluffy|creature|character|monster|painting|portrait|art\w*|drawing|face|mask|one|picture)\b/i;

// The action, put right where the words settle it.
function actionFor(answer: Answer, said: string, worn: string[]): string {
  const { action, thing } = answer;
  if (/^(?:bigger|smaller)$/.test(action)) {
    if (/\btoo (?:big|large|huge|much)\b/i.test(said)) return 'smaller';
    if (/\btoo (?:small|tiny|little)\b/i.test(said)) return 'bigger';
    if (/\b(?:bigger|larger|huge|giant)\b/i.test(said)) return 'bigger';
    if (/\b(?:smaller|tinier|shrink)\b/i.test(said)) return 'smaller';
  }
  if (action === 'swap' && !worn.length) return 'give';
  if (action === 'move' && /\b(?:fly|flies|flying)\b/i.test(said) && worn.some((w) => /^fire/.test(w))) return 'throw';
  if (action === 'take off') {
    if (OTHER.test(said) && !REMOVES.test(said)) return 'move';
    // "My shoulder hurts", or nothing is on to come off.
    if (!worn.length || !REMOVES.test(said)) return 'nothing';
    if (EVERYTHING.test(said) || thing.includes(',')) return 'take everything off';
  }
  // Nobody asked to be Plum: "make me look like a detective".
  if (action === 'wear avatar' && !SOMEONE.test(said)) return 'nothing';
  return action;
}

export function phraseFor(answer: Answer, said: string, { names, paintings, on: worn }: Scene): string | null {
  const action = actionFor(answer, said, worn);
  const theirs = /\b(?:his|her|him|their|them)\b/i.test(said) && !/\b(?:my|me|i)\b/i.test(said);
  const owner = theirs ? 'his' : 'my';
  const thing = answer.thing
    .replace(/[^a-z0-9' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:an?|the|my|some) /, '');
  const none = NO.test(thing);
  const saysFire = /\b(?:fire|fireball|flames?)$/.test(thing);
  const fire = saysFire && SAYS_FIRE.test(said);
  // Fire that was never mentioned: no thing was named.
  const it = IT.test(thing) || (saysFire && !fire);
  let place = NO.test(answer.place) || (action !== 'move' && !SAYS_PLACE.test(said)) ? '' : answer.place;
  // "Wrong shoulder": the other one from where the last thing is.
  const side = action === 'move' && OTHER.test(said) ? worn.at(-1)?.match(/ on (left|right) (.+)$/) : undefined;
  if (side) place = `${side[1] === 'left' ? 'right' : 'left'} ${side[2]}`;
  const color = said.match(COLOR)?.[1].toLowerCase();
  const part = /^both /.test(place) ? `both ${owner} ${place.slice(5)}` : `${owner} ${place}`;
  const on = place ? ` on ${part}` : '';
  const tint = color ? `${color} ` : '';
  const known = names.some((n) => n.toLowerCase() === thing);
  const named = fire
    ? `${tint}${place ? 'fire' : 'fireball'}`
    : known
      ? `the ${thing}`
      : /[^s]s$/.test(thing)
        ? thing
        : `${/^[aeiou]/.test(thing) ? 'an' : 'a'} ${thing}`;
  switch (action) {
    case 'give':
      // The app's own name, heard wrong once more.
      if (hasWake(thing)) return null;
      if (saysFire && !fire) return null;
      if (none || it) return place && it ? `move it to ${part}` : null;
      if (/\b(?:avatar|plum)$/.test(thing)) return 'give me an avatar';
      return on ? `put ${named}${on}` : `give me ${fire ? `a ${named}` : named}`;
    case 'move':
      return place ? `move ${fire ? 'the fire' : known ? `the ${thing}` : 'it'} to ${part}` : null;
    case 'take off':
      if (/^(?:avatar|plum)$/.test(thing)) return 'take off the avatar';
      if (paintings.some((n) => n.toLowerCase() === thing) || /\bpainting$/.test(thing)) return 'take off my painting';
      // Something it has no name for ("this hat") is what is on there, or the last thing put on.
      return `take ${fire ? 'the fire' : known ? `the ${thing}` : 'it'} off${place ? ` ${part}` : ''}`;
    case 'swap':
      return none || it
        ? null
        : `swap it for ${fire ? `${tint}fire` : /^(?:an?|the) /.test(named) ? named : `some ${named}`}`;
    case 'bigger':
    case 'smaller':
      return `make ${fire ? 'the fire' : known ? `the ${thing}` : 'it'}${on} ${action}`;
    case 'color':
      return tint ? `make it ${color}` : null;
    case 'wear avatar': {
      const painting = paintings.find((n) => n && n.toLowerCase() === thing);
      if (painting || /\b(?:painting|art|artwork|drawing|portrait)\b/.test(thing))
        return `give me ${painting ? painting.toLowerCase() : 'my painting'} as a face mask`;
      return 'give me an avatar';
    }
    case 'next avatar':
      return 'next avatar';
    case 'take everything off':
      return 'take everything off';
    case 'throw':
      return 'throw it';
    case 'flip camera':
      return 'flip the camera';
    case 'selfie camera':
      return 'front camera';
    case 'back camera':
      return 'back camera';
    case 'start recording':
      return 'Anima, action';
    case 'stop recording':
      return 'Anima, cut';
    case 'never mind':
      return 'never mind';
    default:
      return null;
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
  if (answer.saidTo === 'people' && !hasWake(said)) return null;
  const made = commands.find((c) => c.kind === 'make');
  // "Pass me the salt", "grab my jacket": a real thing in the room. One that isn't there yet is "a" thing.
  if (
    made &&
    !hasWake(said) &&
    new RegExp(`\\b(?:the|your|his|her|their|our|my) (?:\\w+ )?${made.name.split(' ').at(-1)}\\b`, 'i').test(said)
  )
    return null;
  if (made && !spokenTo) return { commands: [], phrase, costs: made.name };
  const allowed = commands.filter((c) => {
    // Remarks that only mention a thing or a place: "this song is fire", "my shoulder hurts".
    if (!spokenTo && answer.action === 'give' && c.kind !== 'move')
      return /\b(?:my|me)\b/i.test(said) && SAYS_PLACE.test(said);
    if (!spokenTo && c.kind === 'move')
      return /\b(?:not|meant|mean|other|wrong|opposite|on|onto|to|lower|higher|up|down|over|here|there|instead)\b/i.test(
        said,
      );
    if (c.kind === 'action' || c.kind === 'cut') return hasWake(said) || RECORDING.test(said);
    if (c.kind === 'clear') return spokenTo;
    // "Let's take a picture together" is not about which camera.
    if (c.kind === 'camera') return spokenTo && !/\b(?:picture|photo|selfie)s?\b/i.test(said);
    // "No prop by that name": the list got no further with it.
    return !('unnamed' in c && c.unnamed);
  });
  return allowed.length ? { commands: allowed, phrase } : null;
}

// "My head should be on fire", "make my hand burn": the model refuses these as dangerous.
const ALIGHT = /\bmy ((?:(?:left|right) )?[a-z]+)\b.*\b(?:on fire|burn|burning|in flames|catch fire)\b/i;
export function setAlight(said: string, scene: Scene): Understood | null {
  const part = /\b(?:make|let|want|should|could|can you|need)\b/i.test(said) ? said.match(ALIGHT)?.[1] : undefined;
  if (!part || !SAYS_PLACE.test(part)) return null;
  const phrase = `put fire on my ${part.toLowerCase()}`;
  const { commands } = findCommands(phrase, 0, true, scene.names, true, false, scene.paintings);
  return commands.length ? { commands, phrase } : null;
}

const GIVE_UP_MS = 5000;

// Asks the model. null: nothing was wanted, or it had no answer in time.
export async function understand(said: string, scene: Scene): Promise<Understood | null> {
  const alight = setAlight(lastWords(said), scene);
  if (alight) return alight;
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
