import type { FxEffect } from '../../modules/ar-camera';
import { avatarIn, type AvatarCommand } from '@/features/avatar/avatar-words';
import { isKnownThing, restsOn } from '@/features/props/prop-size';
import { isOnlyPlace, PLACE_UNFINISHED, placeNext, placesIn, type Place, type Placed } from '@/shared/places';

// Voice commands for Live FX. Two ways to give one:
// - "Anima, …": anything after the wake word ("Anima, fireball", "Anima, action", "Anima, cut").
//   Speech recognition often hears "Anima" as "animal", "anime" or "an ima", so those count too.
// - Without the wake word, a phrase that starts with put / add / give / wear / show / remove /
//   take off / place …: "put the fireball on me", "place the mug on my face", "take off my art".
//   Every effect and every prop is taken off the same way: "remove / take off / get rid of …".
//   Recognition
//   often drops "Anima", and these phrases are clear enough on their own.
// What is put somewhere: fire, or one of the user's props. Neither: "it", the last thing asked for.
export type Thing = { fire?: boolean; color?: string; name?: string; index?: number };
// The suit, the shirt and the gold fire character are still understood, so asking for one is answered
// and never taken for something else, but there is nothing to put on.
type Gone = 'suit' | 'shirt' | 'avatar';
export type VoiceEffect = FxEffect | Gone;
export const isGone = (effect: VoiceEffect): effect is Gone =>
  effect === 'suit' || effect === 'shirt' || effect === 'avatar';
export type VoiceCommand =
  // `source`: for the shirt, which picture: the fire artwork or the user's art.
  // `camera`: who it is for, when the phrase says: "their face" (back camera), "my face" (front).
  // `onFace`: a prop worn on the face ("put the prop on my face") instead of held.
  // `name`: which of the user's props, by its name ("hold my red fireball").
  // `index`: which of the user's props, by its number on the Collection tab ("prop number 1"), from 1.
  // `color`: the fireball's colour, when said ("a blue fireball").
  // `unnamed`: something for the hand, but the phrase never says it is fire ("put it in my hand").
  | {
      kind: 'on';
      effect: VoiceEffect;
      color?: string;
      unnamed?: boolean;
      source?: 'fire' | 'art';
      camera?: 'front' | 'back';
      onFace?: boolean;
      name?: string;
      index?: number;
    }
  | { kind: 'off'; effect: VoiceEffect; name?: string; index?: number }
  | { kind: 'camera'; to: 'front' | 'back' | 'flip' }
  // "Throw it": the fireball in the hand flies off.
  | { kind: 'throw' }
  // "Take everything off": the person as they are.
  | { kind: 'clear' }
  // A thing on parts of the body: "put fire on my left shoulder", "put the mug on my head".
  // `unknown`: a part that can't be followed; `nearest`: one that can.
  | ({
      kind: 'pin';
      places: Place[];
      camera?: 'front' | 'back';
      unnamed?: boolean;
      unknown?: Placed['unknown'];
    } & Thing)
  // "Move it to my elbow"; `also`: "and my knee", there as well. `late`: only a place was said ("on my
  // shoulder"), which means something just after asking for a thing.
  | ({ kind: 'move'; places: Place[]; also?: boolean; late?: boolean; unknown?: Placed['unknown'] } & Thing)
  // "Take it off", "take the fire off my head".
  | ({ kind: 'unpin'; places?: Place[] } & Thing)
  // "Swap it for the mug".
  | ({ kind: 'swap' } & Thing)
  // "Make it bigger": how many times bigger.
  | ({ kind: 'size'; by: number; places?: Place[] } & Thing)
  // "Make it blue": the fire.
  | { kind: 'color'; color: string }
  // "Call this my sword", "name prop 2 lucky cat".
  | { kind: 'name'; name: string; index?: number }
  // "Give me a mug" with no such prop: a picture of it is made (this costs money), then it goes where
  // asked. No `places`: in the hand. `swap`: in place of the last thing asked for. `sure`: checked that it was heard right.
  | {
      kind: 'make';
      name: string;
      places?: Place[];
      onFace?: boolean;
      swap?: boolean;
      camera?: 'front' | 'back';
      unknown?: Placed['unknown'];
      sure?: boolean;
    }
  // One of the person's paintings on the face, or the next avatar.
  | AvatarCommand
  // "Never mind": what is being made isn't wanted.
  | { kind: 'cancel' }
  | { kind: 'action' }
  | { kind: 'cut' };

// "Anima" on the iPhone also comes out as "Neymar", or "I need my" / "I need to" before what is asked.
const WAKE =
  /\b(anima|animal|anime|animo|an ima|in ima|enema|neymar|i need (?:my|to|a|ma)(?=[,.!]? (?:give|get|bring|put|place|stick|add|make|show|clear|remove|take|swap|throw|move|action|cut|roll)\b))\b[,.!]?\s*/gi;
// Whether the text has the wake word in it ("Hey Anima"), for showing it was heard.
export function hasWake(text: string) {
  return new RegExp(WAKE.source, 'i').test(text);
}
const VERB =
  /\b(put|set|place|stick(?= (?:an?|the|my|it|that|this|some|fire|flames?|on (?:an?|the|my|some))\b)|add|give|get(?= me\b)|bring(?= me\b)|wear|show|make|take|hold|grab|switch|flip|use|turn on|switch on|remove|take off|turn off|switch off|hide|get rid of|turn|change|dress|paint|cover|throw|launch|hurl|toss|clear|extinguish|blow out|stop(?= (?:the |that |this |my )?(?:fire|flame))|move|swap|replace|light(?= (?:my|it|the|his|her|their|an?|up)\b)|shrink|grow|call|name|rename)\b/gi;
// ("Take of the fire" is how "off" is often written down.)
const OFF_VERB =
  /\btake of (?:the|my|this|that|it)\b|\b(remove|take off|turn off|switch off|hide|get rid of|clear|extinguish|blow out|stop the)\b|\btake\b.*\boff\b|\bput\b.*\bout\b/;
const EVERYTHING = /\b(everything|it all|all of (it|them|this|that))\b/;

// A verb's word that names a thing instead: "a red light", "the cover", "a hockey stick".
const NOUN_NEXT =
  /\b(?:an?|some|another)\s+(?:(?:big|small|little|tiny|giant|huge|red|orange|yellow|gold|golden|silver|green|blue|purple|pink|black|white|brown|gr[ae]y|new|old)\s+)*$/i;
// "A stuffed animal", "an animal mask": not the wake word.
const REAL_ANIMAL = /\b(?:an?|the|stuffed|toy|balloon|cute|little|big|party|farm|wild|spirit)\s+$/i;

// What speech recognition writes for "fireball" when it mishears it.
const heard = (phrase: string) =>
  phrase
    .toLowerCase()
    .replace(
      /\b(fire|fires|fired|fiery|fibre|fiber|five|flyer|friar|higher)[ -]?(balls?|bowls?|bulls?|bold|bald|bol)\b/g,
      'fireball',
    )
    .replace(/\bfirewalls?\b/g, 'fireball');

// The gold 3D character comes on only when it is asked for in full.
const CHARACTER = /\b(fire|flame|gold|golden) (character|figure|man|person|avatar)\b|\bmidianga\b/;
// Plum, the furry head: by name (and what recognition writes for it), or "an avatar".
const PLUM =
  /\b(plum|plums|plumb|plump|plume)\b|\bavatars?\b|\b(furry|fluffy|3 ?d) (head|face|character|creature|animal|friend|one)\b/;

// Asked for without a verb the list above has: "I want an avatar", "can I be Plum", or just "Plum".
const ASKS_PLUM = new RegExp(
  `^(?:(?:i want|i'd like|i would like|let me|can i|make|be|become)\\b.*?)?(?:an? |the )?(?:${PLUM.source})[.!?]?$`,
  'i',
);

export function effectIn(phrase: string): VoiceEffect | null {
  const p = heard(phrase);
  if (CHARACTER.test(p)) return 'avatar';
  // "Put out Plum's fire": the fire is what is meant.
  if (PLUM.test(p)) return /\b(fire|flames?|burning)\b/.test(p) ? 'fireball' : 'plum';
  // "Make his body art", "put an art suit on him", "turn my clothes into fire".
  if (new RegExp(`\\b${SUIT}\\b`).test(p)) return 'suit';
  if (/\b(t-?shirts?|t shirts?|tshirts?|shirts?|chest|tee)\b/.test(p)) return 'shirt';
  if (/\bprops?\b/.test(p)) return 'prop';
  // "fireball on my face" means fire on the face.
  const face = /\b(face|head|forehead)\b/.test(p);
  if (!face && /\bfire ?balls?\b|\bball\b|\bin (my|their|his|her) hands?\b/.test(p)) return 'fireball';
  // "Give me fire", "fire": the fireball, unless it is for the face. "Fireball" is often heard as just "fire".
  if (!face && !/\bmasks?\b/.test(p) && /\b(fire|flames?|flaming|burning)\b/.test(p)) return 'fireball';
  if (/\b(fire|fire ?balls?|flame|flames|flaming|burning)\b/.test(p)) return 'mask';
  if (/\b(art|arts|artwork|heart|character|drawing)\b/.test(p) || /\bmy mask\b/.test(p)) return 'art';
  if (/\bmask\b/.test(p)) return 'mask';
  return null;
}

// The whole body / outfit (the art suit).
const SUIT = '(body|bodies|suits?|outfits?|clothes|clothing|costumes?|onesie|jumpsuit|uniform)';

function sourceIn(phrase: string): 'fire' | 'art' | undefined {
  const p = phrase.toLowerCase();
  if (/\b(fire|flame|flames|flaming|burning|hot)\b/.test(p)) return 'fire';
  if (/\b(art|arts|artwork|heart|character|drawing|mask)\b/.test(p)) return 'art';
  return undefined;
}

// Whose face / shirt / hand: someone else's is filmed with the back camera, your own with the front.
export function whoIn(phrase: string): 'front' | 'back' | undefined {
  const p = phrase.toLowerCase();
  const place = `(face|head|forehead|t-?shirts?|t shirts?|shirts?|chest|tee|hands?|${SUIT.slice(1, -1)})`;
  if (
    new RegExp(
      `\\b(their|his|her|that (guy|girl|person|man|woman)'?s?|this (guy|girl|person|man|woman)'?s?)\\s+${place}\\b`,
    ).test(p) ||
    /\b(on|to|for) (them|him|her|someone|somebody|that (guy|girl|person|man|woman)|this (guy|girl|person|man|woman)|the other person)\b/.test(
      p,
    )
  )
    return 'back';
  if (new RegExp(`\\bmy\\s+${place}\\b`).test(p) || /\b(on|to|for) me\b/.test(p)) return 'front';
  return undefined;
}

// The user's prop named in the phrase (the longest name that fits). A one-word name that is also an
// effect's word ("fireball") counts only after "my", so "fireball" alone still means the fireball.
// Loose matching for a command ("give me the red fireball" for a prop called "flaming man head"):
// the prop sharing the most words with what was said. Fire words ("flaming", "fireball", "flames")
// count as one, and only when something else describes it ("the red fireball", "the other
// fireball"): plain "the fireball" is still the fireball effect. Ties go to the newest prop.
const FILL = new Set(
  (
    'a an the my me i you can could please give hold put place stick take get rid grab show want use wear ' +
    'on in at to of it its this that his her their them him with and now hey anima honey okay ok so just ' +
    'hand hands face head forehead one some make made turn create start stop let lets want need would like ' +
    'is be do does are was am for up out there here yes yeah no not today tonight'
  ).split(' '),
);
const BUILT_IN = new Set(
  'fire mask ball art arts artwork suit body clothes shirt prop props camera action cut off remove'.split(' '),
);
const word = (w: string) => (/^(flam(e|es|ing)|fier[yi]|fire|fire ?balls?|burning|blaz(e|ing))$/.test(w) ? 'fire' : w);
const wordsOf = (t: string) =>
  t
    .toLowerCase()
    .replace(/fire ball/g, 'fireball')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(word);
// The words that can describe a prop: places like "on my face" are dropped, but "head" stays (it can
// be part of a prop's name).
const saidWords = (phrase: string) =>
  wordsOf(
    phrase.replace(/\b(on|onto|in|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead|hands?)\b/gi, ' '),
  ).filter((w) => !FILL.has(w) || w === 'head');

function closestProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  const described = said.some((w) => !BUILT_IN.has(w));
  let best: string | undefined,
    bestScore = 0;
  names.forEach((name) => {
    const own = new Set(wordsOf(name).filter((w) => !FILL.has(w) || w === 'head'));
    // "handbag" fits "bag", "swords" fits "sword": one word inside the other counts.
    const fits = (w: string) =>
      own.has(w) || [...own].some((o) => o.length >= 3 && w.length >= 3 && (w.includes(o) || o.includes(w)));
    const shared = said.filter((w) => fits(w) && (!BUILT_IN.has(w) || described));
    // "A red fireball" is not the red mug: a color alone picks a prop only when nothing else was said.
    const score = shared.every((w) => FIRE_COLOR.test(w)) && said.includes('fire') ? 0 : shared.length;
    if (score > 0 && score >= bestScore) {
      best = name;
      bestScore = score;
    }
  });
  return best;
}

// Said on its own: "the other red fireball" (a fire word, something describing it, and a prop that fits).
function describedFireProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  return (
    said.includes('fire') &&
    said.some((w) => !BUILT_IN.has(w)) &&
    said.length <= 5 &&
    closestProp(phrase, names) !== undefined
  );
}

// `loose`: also accept a near match (for commands; a bare name must be said in full).
export function propNameIn(phrase: string, names: string[], loose = true): string | undefined {
  const exact = exactPropName(phrase, names);
  return exact ?? (loose ? closestProp(phrase, names) : undefined);
}

function exactPropName(phrase: string, names: string[]): string | undefined {
  const p = phrase.toLowerCase();
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return names
    .filter((name) => name.trim())
    .sort((a, b) => b.length - a.length)
    .find((name) => {
      const n = escape(name.toLowerCase().trim()).replace(/\s+/g, '\\s+');
      // The user's own prop wins over a built-in effect of the same name: with a prop called
      // "mask", "add the mask to my face" is that prop (Shiv's fire mask is asked for by his name).
      return new RegExp(`\\b${n}\\b`).test(p);
    });
}

// "prop number 1", "prop 2", "prop number one", "number three", "the first prop".
const NUMBER_WORDS = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
export function propNumberIn(phrase: string): number | undefined {
  const p = phrase.toLowerCase();
  const said = p.match(/\b(?:props?\s+(?:number\s+|no\.?\s+|#\s*)?|number\s+|#\s*)(\d+|[a-z]+)\b/);
  const ordinal = p.match(/\b([a-z]+)\s+props?\b/);
  const word = said?.[1] ?? '';
  if (/^\d+$/.test(word)) return Number(word) || undefined;
  if (NUMBER_WORDS.includes(word)) return NUMBER_WORDS.indexOf(word) + 1;
  if (ordinal && ORDINALS.includes(ordinal[1])) return ORDINALS.indexOf(ordinal[1]) + 1;
  return undefined;
}

// "The mask" is the user's own mask prop when they have one (the newest named "... mask"); Shiv's
// fire mask only when asked for by his name.
function maskProp(phrase: string, names: string[]) {
  if (effectIn(phrase) !== 'mask' || !/\bmasks?\b/.test(phrase)) return undefined;
  return [...names].reverse().find((n) => /\bmasks?\b/i.test(n));
}

const FIRE_COLOR = /\b(red|orange|yellow|gold|golden|green|turquoise|teal|cyan|blue|purple|violet|pink|white)\b/;

// "A blue fireball" when the props only have a red one: the drawn fireball in blue, not the red prop.
function otherColorFireball(phrase: string, name?: string) {
  const color = /\bfire ?balls?\b/.test(phrase) ? phrase.match(FIRE_COLOR)?.[1] : undefined;
  return !!color && !!name && FIRE_COLOR.test(name.toLowerCase()) && !new RegExp(`\\b${color}\\b`, 'i').test(name);
}

function named(name: string | undefined, phrase: string, index?: number, canMake = false): VoiceCommand {
  if (OFF_VERB.test(phrase.toLowerCase())) return { kind: 'off', effect: 'prop', name, index };
  // A hat goes on top of the head and glasses on the eyes, the same as when they were made.
  const rest = canMake && name && !/\b(face|hands?)\b/i.test(phrase) ? restsOn(name) : undefined;
  if (rest && rest !== 'face') return { kind: 'pin', places: [rest], name, index, camera: whoIn(phrase) };
  const command: VoiceCommand = { kind: 'on', effect: 'prop', camera: whoIn(phrase), name, index };
  // "…on my face" (not a name that has "head" in it). Things worn on the head go there unless the
  // hand is named ("put on the mask").
  if (/\b(on|onto|over|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead)\b/i.test(phrase)) command.onFace = true;
  else if (
    name &&
    /\b(masks?|glasses|sunglasses|goggles|hats?|caps?|crowns?|wigs?|helmets?|tiaras?|beards?|moustaches?|mustaches?)\b/i.test(
      name,
    ) &&
    !/\bhands?\b/i.test(phrase)
  )
    command.onFace = true;
  return command;
}

function on(effect: VoiceEffect, phrase: string): VoiceCommand {
  const command: VoiceCommand = { kind: 'on', effect, camera: whoIn(phrase) };
  if (effect === 'shirt' || effect === 'suit') command.source = sourceIn(phrase);
  if (effect === 'fireball') {
    const color = heard(phrase).match(FIRE_COLOR)?.[1];
    if (color) command.color = color;
    if (!/\b(fire|flam|ball|burning)/.test(heard(phrase))) command.unnamed = true;
  }
  if (effect === 'prop' && /\b(face|head|forehead)\b/i.test(phrase)) command.onFace = true;
  return command;
}

// The phrase says where the effect goes ("…on my face", "…on their T-shirt", "…in my hand"), so it
// is finished: act on it straight away instead of waiting for a pause.
const COMPLETE =
  /\b(face|head|hair|forehead|t-?shirts?|t shirts?|shirts?|chest|tee|hands?|camera|body|suits?|outfits?|clothes|costumes?|(?:throw|launch|hurl|toss) it|bigger|smaller|eyes?|nose|mouth|chin|cheeks?|ears?|neck|shoulders?|stomach|belly|elbows?|arms?|wrists?|hips?|knees?|legs?|foot|feet)\s*[.!?]?\s*$/i;

// "Throw it", "launch the fireball". "Throw me a fireball" asks for one instead. null: some other
// throwing, which is no command. undefined: nothing about throwing.
function throwIn(p: string): VoiceCommand | null | undefined {
  if (!/^(throw|launch|hurl|toss)\b/.test(p) || /^\w+ me\b/.test(p)) return undefined;
  return /^\w+ (it|that|this|(the|my|a|that|this) (\w+ )?(fire|ball|fire ?ball|flames?))\b/.test(p)
    ? { kind: 'throw' }
    : null;
}

// "switch camera", "flip the camera", "back camera", "front camera".
function cameraIn(phrase: string): VoiceCommand | null {
  const p = phrase.toLowerCase();
  if (!/\bcamera\b/.test(p)) return null;
  if (/\b(back|rear)\b/.test(p)) return { kind: 'camera', to: 'back' };
  if (/\b(front|selfie)\b/.test(p)) return { kind: 'camera', to: 'front' };
  if (/\b(switch|flip|turn|change)\b/.test(p)) return { kind: 'camera', to: 'flip' };
  return null;
}

const BIGGER = /\b(big|bigger|larger|huge|massive|giant|grow|enlarge)\b/;
const SMALLER = /\b(small|smaller|tinier|tiny|little|shrink)\b/;
const IT = /\b(it|that|this|them|one)\b/;

// What a phrase means by its words alone (those that say where already taken out).
function thingIn(rest: string, names: string[]): Thing | null {
  const p = heard(rest);
  const index = propNumberIn(p);
  if (index) return { index };
  const exact = exactPropName(p, names);
  if (exact && !otherColorFireball(p, exact)) return { name: exact };
  if (/\b(fire|fire ?balls?|flames?|flaming|burning)\b/.test(p)) return { fire: true, color: p.match(FIRE_COLOR)?.[1] };
  const name = propNameIn(p, names);
  return name ? { name } : null;
}

// Someone else's body is filmed with the back camera, your own with the front. Your own legs can be
// either.
function whose(p: string, places: Place[]) {
  if (/\b(his|her|their)\b/.test(p)) return 'back';
  return /\bmy\b/.test(p) && !places.some((x) => /Hip|Knee|Foot/.test(x)) ? 'front' : undefined;
}

// Plum's parts are the person's own, and Plum alone means the head: "put fire on Plum's ears", "set
// Plum on fire", "put the hat on the avatar", "take the fire off Plum".
const PLUMS = `(?:the |my )?(?:${PLUM.source})`;
function asPerson(p: string) {
  return p
    .replace(
      new RegExp(
        `${PLUMS}(?:'?s)? (?=(?:left |right |both )?(?:head|hair|forehead|eyes?|nose|mouth|chin|cheeks?|ears?|neck|shoulders?|chest|hands?)\\b)`,
        'g',
      ),
      'my ',
    )
    .replace(new RegExp(`^(set|light) ${PLUMS} (?=(?:on|in|with) (?:\\w+ )?(?:fire|flames?)\\b)`), '$1 my head ')
    .replace(new RegExp(`^(\\w+ (?!(?:on|onto|off|from) ).+ (?:on|onto|off|from|of)) ${PLUMS}$`), '$1 my head');
}

// The person's own name for a prop: up to four words.
function nameIn(p: string): VoiceCommand | undefined {
  const said = p.match(/^(?:call|name|rename) (this|that|it|(?:the |my )?(?:last )?props?|number)\b(.*)$/);
  if (!said) return undefined;
  const index = propNumberIn(p);
  const name = said[2]
    .replace(/^\s*(?:props?|one|thing|picture)?\s*(?:number\s+)?/, ' ')
    .replace(index ? /^\s*(?:\d+|[a-z]+)\b/ : '', '')
    .trim()
    .replace(/^(?:as|to)\s+/, '')
    .replace(/^(?:my|the|an?)\s+/, '')
    .replace(/\s+(?:and|please|then)$/, '');
  if (!name || name.split(' ').length > 4 || isOnlyPlace(`my ${name}`)) return undefined;
  return { kind: 'name', name, index };
}

// Things on parts of the body, and changes to what is already there. undefined: none of that.
function wornIn(phrase: string, names: string[]): VoiceCommand | undefined {
  const said = heard(phrase)
    .replace(/[.,!?]/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const naming = nameIn(said);
  if (naming || /^(call|name|rename)\b/.test(said)) return naming;
  const p = asPerson(said);
  const off = OFF_VERB.test(p);
  if (off && EVERYTHING.test(p)) return { kind: 'clear' };
  if (CHARACTER.test(p) || /\bshiv/.test(p)) return undefined;
  const placed = placesIn(p);
  const thing = thingIn(placed ? placed.rest : p, names);
  const it = IT.test(placed ? placed.rest : p);
  if (off) {
    // "Take it off", "take the mug off my head". A thing with no place comes off wherever it is.
    if (placed?.places.length) return { kind: 'unpin', places: placed.places, ...thing };
    if (!thing && (it || /^(take|turn|switch) off$/.test(p))) return { kind: 'unpin' };
    return undefined;
  }
  // "Make it bigger", "a bigger fire", "make the mug on my head smaller".
  const by = BIGGER.test(p) ? 1.4 : SMALLER.test(p) ? 1 / 1.4 : 0;
  if (by && /^(make|turn|change|bigger|larger|smaller|shrink|grow|a bit|a little|much|even)\b/.test(p)) {
    return { kind: 'size', by, places: placed?.places.length ? placed.places : undefined, ...thing };
  }
  const swap = p.match(/^(?:swap|replace|change|switch|turn)\b.*?\b(?:for|with|to|into|by)\b (.+)$/);
  if (swap && !placed) {
    const to = thingIn(swap[1], names);
    if (to) return { kind: 'swap', ...to };
  }
  // "Make it blue", "turn the fire green", "change the color to red".
  const color = p.match(FIRE_COLOR)?.[1];
  if (
    color &&
    !placed &&
    /^(make|turn|change|set)\b/.test(p) &&
    (it || /\b(colou?r|fire|fire ?ball|flames?)\b/.test(p))
  )
    return { kind: 'color', color };
  if (!placed) return undefined;
  const unknown = placed.unknown;
  // Said after the thing itself: "…on my shoulder", "and my knee".
  if (/^(and|also|on|onto|in|to|over|around|my)\b/.test(p)) {
    return thing
      ? undefined
      : { kind: 'move', places: placed.places, also: /^(and|also)\b/.test(p) || undefined, late: true, unknown };
  }
  // A mask on the head is worn on the face.
  if (/\bmasks?\b/.test(placed.rest) && placed.places.every((x) => x === 'head' || x === 'forehead')) return undefined;
  if (
    !/^(put|place|stick|set|light|add|give|wear|show|move|hold|use|make|take|change|switch|throw|want|i want|get|fire|fireball|flames?)\b/.test(
      p,
    ) &&
    !thing
  )
    return undefined;
  // In whichever hand: the fireball and props held in the hand have their own way.
  const inHand = placed.places.length === 1 && placed.places[0] === 'hand';
  if (/^move\b/.test(p) || (it && !thing)) return { kind: 'move', places: placed.places, unknown, ...thing };
  if (inHand) return undefined;
  if (thing) return { kind: 'pin', places: placed.places, camera: whose(p, placed.places), unknown, ...thing };
  // "My art on my chest", "a fire suit": the clothes.
  if (effectIn(placed.rest) || !/^(put|place|stick|add)\b/.test(p)) return undefined;
  return { kind: 'pin', places: placed.places, unnamed: true };
}

// Asked for without a verb the list above has, so only after "Anima": "I want a mug", "a mug please".
const ASKS =
  /^(?:(?:i want|i'd like|i would like|i need|can i have|can i get|could i have|could i get|may i have|let me have)\s+)?(?=(?:an?|some|another)\s)/;
// The same without "Anima", for things known by name: "I want a knife" (not "I need a drink", nor "I want a break").
const WANTS =
  /^(?:i want|i'd like|i would like|can i have|can i get|could i have|could i get|may i have|let me have)\s+(?=(?:an?|some|another)\s)/;
// What follows is a thing. Holding, wearing and the like need an "a": "wear it", "add more" are not.
const GIVES =
  /^(?:(?:please )?(?:give|get|bring|hand|throw|toss|show) (?:me|us) |(?:put on|put|place|stick|add) |(?:make|make me|wear|hold|grab|use) (?=(?:an?|some|another) ))/;
const SWAPS =
  /^(?:swap|replace|change|switch|turn) (?:it|that|this|the [\w ]+?|my [\w ]+?) (?:for|with|to|into|by) (?=(?:an?|some|another) )/;
// Everyday talk that starts the same way: "give me a second", "give me a hand", "take a picture".
const NOT_THINGS = new RegExp(
  '\\b(seconds?|secs?|minutes?|mins?|moments?|hours?|days?|while|time|breaks?|chances?|hints?|clues?|hands?|kiss|hugs?|smiles?|calls?|rides?|lifts?|thumbs? up|' +
    'high five|five|shot|try|go|look|reasons?|ideas?|answers?|questions?|names?|numbers?|lists?|examples?|options?|space|room|money|credit|attention|help|advice|' +
    'feedback|permission|wish|mess|deal|difference|decision|mistakes?|sense|noise|face|video|movie|clip|recording|picture|photo|selfie|bit|lot|little|more|less|one|ones|' +
    'thing|things|something|anything|everything|nothing|stuff|props?|bigger|larger|smaller|better|again)$',
);
const NOT_ALONE =
  /^(?:(?:big|small|little|tiny|giant|huge|nice|cool|really|very|red|orange|yellow|gold|golden|silver|green|blue|purple|violet|pink|black|white|brown|gr[ae]y|turquoise|teal|cyan)\s*)+$/;
// Words of a sentence, not of a thing's name; or the sentence stops partway.
const TALK =
  /\b(i|i'm|me|my|you|your|he|she|we|they|them|it|its|it's|that|that's|this|is|are|was|were|will|would|can|could|do|does|don't|did|if|so|because|but|what|when|where|how|who|why|let's|gonna|uh|um)\b|\b(?:on|in|onto|into|to|with|of|for|and|or|an?|the|from|at|like)$/;
const PLAIN = (w: string) => w.replace(/(?<=[^s])s$/, '');

// "A fire truck", or "fire mark" for a mug heard wrong: not the fireball, whatever "ball" is heard as.
const FIRE_THING = /^(?:\w+ )?fire (?!b|fire|flame|mask|suit|face|head|effect|light|character|avatar|on\b|in\b)\w{3,}$/;

// "I want a knife": the words before the thing.
function wantedIn(said: string) {
  const lead = said.match(WANTS);
  return lead && isKnownThing(said.replace(/(?: (?:please|now|too))+$/, '')) ? lead : null;
}
// "Knife in my hand", "a banana on my shoulder": just the thing, before where it goes. Unless it has an
// "a", only what is known by name ("pain in my knee" is not asked for).
function isBareThing(said: string) {
  return (
    !!said &&
    !TALK.test(said) &&
    said.split(' ').length <= 5 &&
    (/^(?:an?|another) /.test(said) || (isKnownThing(said) && !/^(?:the|my|his|her|their|your|this|that)\b/.test(said)))
  );
}

// A thing nobody has yet: "give me a mug", "put a crown on my head". undefined: something else, or a
// prop already there. Strict, since making one costs money: a phrase that stops partway or reads
// like talk makes nothing.
// `again`: something was asked for a moment ago, so just its name will do ("mug, coffee mug").
function makeIn(
  phrase: string,
  names: string[],
  wake: boolean,
  goesOn: boolean,
  again = false,
): VoiceCommand | undefined {
  const p = heard(phrase)
    .replace(/[.,!?]/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const face = p.match(/^(.*?) (?:on|onto|over|to) (?:my|his|her|their|the) face\b/);
  const placed = face ? null : placesIn(p);
  let said = (face ? face[1] : placed ? placed.rest : p)
    .replace(/^please /, '')
    .replace(/(?: (?:please|now|right now|for me|thanks|thank you|too|as well|instead|again))+$/, '');
  // "Give me a dragon and | put it on my shoulder": the next command starts after the "and".
  if (goesOn) said = said.replace(/ and(?: then)?$/, '');
  const swap = SWAPS.test(said);
  const lead =
    said.match(swap ? SWAPS : GIVES) ??
    (wake ? said.match(ASKS) : null) ??
    wantedIn(said) ??
    (placed?.places.length && !face && isBareThing(said) ? said.match(/^/) : null) ??
    (again && isKnownThing(said) ? said.match(/^/) : null);
  if (!lead) return undefined;
  const somewhere = !!face || !!placed;
  said = said.slice(lead[0].length);
  // "Put a crown on": worn. "Put a mug" says no place yet.
  const puts = /^(?:put|place|stick|add) $/.test(lead[0]);
  const puttingOn = lead[0] === 'put on ' || (puts && / on$/.test(said));
  if (puttingOn) said = said.replace(/ on$/, '');
  const article = said.match(/^(an?|the|some|another|my)\s+/)?.[1];
  // The person's own thing is one they have, not one to make.
  if (article === 'my' || (!article && /^(his|her|their|your|our|back|all|both|up|down)\b/.test(said)))
    return undefined;
  if (article) said = said.slice(article.length + 1);
  const fresh = article === 'another' || /^(new|different|other)\b/.test(said);
  // One thing at a time: "a mug and a crown" is the mug.
  const words = said
    .replace(/^(?:new|different|other)\s+/, '')
    .replace(/\s+and (?:an?|some|the) .*$/, '')
    .replace(/^(?:coffee|fire) (?:mark|mud|mock|muck|bug|marg)$/, 'coffee mug')
    .split(' ')
    .filter(Boolean);
  // Said twice over: "mug coffee mug".
  while (words.length > 1 && words[0] === words.at(-1)) words.shift();
  const name = words.join(' ');
  if (!words.length || words.length > 6 || !/[a-z]{2}/.test(name)) return undefined;
  if (NOT_THINGS.test(name) || NOT_ALONE.test(name) || TALK.test(name) || propNumberIn(p)) return undefined;
  // What the app already has: fire, the avatar, the suit, the masks and the art.
  if (
    !(FIRE_THING.test(name) && (article === 'a' || article === 'an')) &&
    /\b(fire|fire ?balls?|flames?|flaming|burning|cameras?|art|arts|artwork|drawing|character|shiv'?s?)\b/.test(name)
  )
    return undefined;
  if (
    /^(ball|masks?|shirts?|t ?-?shirts?|tee)$/.test(name) ||
    CHARACTER.test(name) ||
    PLUM.test(name) ||
    new RegExp(`\\b${SUIT}$`).test(name)
  )
    return undefined;
  const rest = restsOn(name);
  if ((puts && !somewhere && !puttingOn && article !== 'a' && article !== 'an') || (puttingOn && !somewhere && !rest))
    return undefined;
  if (puts && !somewhere && !puttingOn && !/^add/.test(lead[0])) return undefined;
  // Already among the props: every word asked for is in its name ("a mug" is the red mug, "a blue mug"
  // isn't). "The mug" is whichever comes closest.
  if (!fresh) {
    const has = (prop: string) => {
      const own = wordsOf(prop).map(PLAIN);
      return wordsOf(name).every((w) => own.includes(PLAIN(w)));
    };
    if (names.some((n) => n && has(n)) || (article === 'the' && propNameIn(name, names))) return undefined;
  }
  const command: VoiceCommand = {
    kind: 'make',
    name,
    camera: placed?.places.length ? whose(p, placed.places) : whoIn(p),
  };
  if (swap) command.swap = true;
  if (placed?.unknown) command.unknown = placed.unknown;
  // A mask on the head is worn on the face.
  const mask = rest === 'face' && (!placed || placed.places.every((x) => x === 'head' || x === 'forehead'));
  if (face || mask) command.onFace = true;
  else if (placed) {
    if (!(placed.places.length === 1 && placed.places[0] === 'hand')) command.places = placed.places;
  } else if (rest && !swap) command.places = [rest];
  return command;
}

const CANCEL =
  /^(?:please )?(?:never ?mind|forget it|cancel(?: (?:it|that|this))?|stop making (?:it|that|this|the .+|an? .+)|don't make (?:it|that|this|the .+|an? .+))(?: please)?$/;
function cancelIn(phrase: string): VoiceCommand | undefined {
  return CANCEL.test(
    phrase
      .toLowerCase()
      .replace(/[.,!?]/g, '')
      .replace(/’/g, "'")
      .trim(),
  )
    ? { kind: 'cancel' }
    : undefined;
}

// After "Anima": effects on/off, camera, action, cut.
function parseWake(
  phrase: string,
  names: string[],
  canMake: boolean,
  goesOn: boolean,
  paintings?: string[],
): VoiceCommand | null {
  const p = phrase.toLowerCase();
  const avatar = paintings && avatarIn(phrase, paintings, names);
  if (avatar) return avatar;
  const making = canMake ? (cancelIn(phrase) ?? makeIn(phrase, names, true, goesOn)) : undefined;
  if (making) return making;
  if (EVERYTHING.test(p) && OFF_VERB.test(p)) return { kind: 'clear' };
  const thrown = throwIn(heard(phrase));
  if (thrown !== undefined) return thrown;
  const camera = cameraIn(p);
  if (camera) return camera;
  const worn = wornIn(phrase, names);
  if (worn) return worn;
  if (/^(call|name|rename)\b/.test(p)) return null;
  // Shiv's mask (the fire mask, from his camera) is never one of the user's props.
  const shiv = /\bshiv/.test(p);
  const index = shiv ? undefined : propNumberIn(p);
  const name =
    shiv || ((CHARACTER.test(p) || PLUM.test(p)) && !exactPropName(p, names))
      ? undefined
      : (propNameIn(p, names) ?? maskProp(p, names));
  if (index || (name && !otherColorFireball(p, name))) return named(name, p, index, canMake);
  const effect = effectIn(p);
  if (effect) return OFF_VERB.test(p) || /\b(off|stop|no more)\b/.test(p) ? { kind: 'off', effect } : on(effect, p);
  if (/\b(action|roll|record|start)\b/.test(p)) return { kind: 'action' };
  if (/\b(cut|stop|end|done)\b/.test(p)) return { kind: 'cut' };
  return null;
}

// Starting with a verb, no wake word: effects and the camera.
function parseVerb(
  phrase: string,
  names: string[],
  canMake: boolean,
  goesOn: boolean,
  again: boolean,
  paintings?: string[],
): VoiceCommand | null {
  const p = phrase.toLowerCase();
  const avatar = paintings && avatarIn(phrase, paintings, names);
  if (avatar) return avatar;
  const making = canMake ? (cancelIn(phrase) ?? makeIn(phrase, names, false, goesOn, again)) : undefined;
  if (making) return making;
  if (EVERYTHING.test(p) && OFF_VERB.test(p)) return { kind: 'clear' };
  const thrown = throwIn(heard(phrase));
  if (thrown !== undefined) return thrown;
  const camera = cameraIn(p);
  if (camera) return camera;
  const worn = wornIn(phrase, names);
  if (worn) return worn;
  if (/^(call|name|rename)\b/.test(p)) return null;
  // Shiv's mask (the fire mask, from his camera) is never one of the user's props.
  const shiv = /\bshiv/.test(p);
  const index = shiv ? undefined : propNumberIn(p);
  const name =
    shiv || ((CHARACTER.test(p) || PLUM.test(p)) && !exactPropName(p, names))
      ? undefined
      : (propNameIn(p, names) ?? maskProp(p, names));
  if (index || (name && !otherColorFireball(p, name))) return named(name, p, index, canMake);
  const effect = effectIn(p);
  if (!effect) return null;
  return OFF_VERB.test(p) ? { kind: 'off', effect } : on(effect, p);
}

// "…on my chest and fire on my head": the second thing, after a place, and where it starts.
function anotherThing(phrase: string) {
  for (const m of phrase.matchAll(/\band\s+/gi)) {
    const words = phrase.slice(m.index + m[0].length);
    if (words && !placeNext(words) && placesIn(phrase.slice(0, m.index))?.places.length)
      return { at: m.index, body: m.index + m[0].length, words };
  }
  return null;
}

// The words so far may go on to change what they ask for: "give me a fire…" (ball), "put the mug…"
// (on my shoulder), "make it…" (bigger). Worth a short wait.
export function unfinished(text: string) {
  // "Set my hair on fire" says it all.
  const alight =
    /\b(set|light)\b.*\bon fire\s*$/i.test(text) &&
    !!placesIn(text.slice(text.search(/\b(set|light)\b(?!.*\b(set|light)\b)/i)));
  if (alight) return false;
  if (/\b(fire|make it|turn it|a|the|and)\s*$/i.test(text) || PLACE_UNFINISHED.test(text)) return true;
  const last = [...text.matchAll(/\b(put|place|stick|set|add|move|swap|replace|call|name|rename|take|remove)\b/gi)].at(
    -1,
  );
  // "Put the mug on my chest and fire…" (on my head).
  for (let more = last && anotherThing(text.slice(last.index)); more; more = anotherThing(more.words)) {
    if (!placesIn(more.words)) return true;
  }
  // A name may have more words to come.
  if (last && /^(call|name|rename)$/i.test(last[0])) return true;
  // A place it doesn't know may be half a word.
  const placed = last && placesIn(text.slice(last.index));
  return !!last && !COMPLETE.test(text) && (!placed || !!placed.unknown);
}

// Finds the commands in the new part of a running transcript. Returns them and how much of the
// transcript has been used, so the same words never fire twice.
// Speech arrives word by word, so the last phrase may be unfinished ("…art on my T" before
// "T-shirt"): it is only read once `settled` (the speaker paused). Earlier phrases, already
// followed by another command, are read straight away.
// `canMake`: things nobody has yet can be made ("give me a mug"). Those are only ever read once
// `settled`, wherever they stand, since the words may still change and making costs money.
// `again`: something was asked for a moment ago, so a thing's name alone asks for it too.
// `names`: the user's prop names, so "hold my red fireball" picks that prop.
// `paintings`: the names of the user's paintings ('' for one without), where those can be worn.
export function findCommands(
  transcript: string,
  from: number,
  settled = false,
  names: string[] = [],
  canMake = false,
  again = false,
  paintings?: string[],
) {
  const commands: VoiceCommand[] = [];
  let used = from;
  const text = transcript.slice(from);
  const isNoun = (at: number) => NOUN_NEXT.test(text.slice(0, at));
  const starts = [
    // Words before any verb or wake word still count when they say what and where on their own
    // ("Art on my face", "fire mask on my face"): recognition often drops "put" or "Anima".
    { at: 0, body: 0, wake: false, bare: true },
    ...[...text.matchAll(WAKE)]
      .filter((m) => !(/^anim(al|e)/i.test(m[0]) && REAL_ANIMAL.test(text.slice(0, m.index))))
      .map((m) => ({ at: m.index, body: m.index + m[0].length, wake: true })),
    ...[...text.matchAll(VERB)]
      .filter((m) => !isNoun(m.index))
      .map((m) => ({ at: m.index, body: m.index, wake: false, bare: false })),
  ]
    .map((s) => ({ bare: false, verb: '', ...s }))
    .sort((a, b) => a.at - b.at || Number(a.bare) - Number(b.bare))
    .filter((s, i, all) => !(s.bare && all.some((o, j) => j !== i && o.at === 0)));
  // One verb for several things: "put the mug on my chest and fire on my head and a hat on my knee".
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const next = anotherThing(text.slice(start.body, starts[i + 1]?.at ?? text.length));
    const verb = start.verb || (text.slice(start.body).match(/^(put|place|stick|add|set|take|remove)\b/i)?.[1] ?? '');
    if (next && verb) {
      starts.splice(i + 1, 0, {
        at: start.body + next.at,
        body: start.body + next.body,
        wake: false,
        bare: false,
        verb,
      });
    }
  }
  let held = false;
  starts.forEach((start, i) => {
    if (held) return;
    const end = i + 1 < starts.length ? starts[i + 1].at : text.length;
    // "Anima, put the fireball on me": the verb phrase right after the wake word carries the command.
    let words = text.slice(start.body, end).trim();
    // "Put fire on… my head", written down in halves the wrong way round ("my head put fire on"): the
    // two belong together. Not "…my chest and fire on", which goes on to say where.
    const before = transcript.slice(0, from + start.at).match(/\b(my (?:(?:left|right) )?\w+)\s*$/i)?.[1];
    if (before && /^(put|place|stick|add|set)\b.*\b(on|onto)$/i.test(words) && placesIn(`on ${before}`)?.places.length)
      words += ` ${before}`;
    // Said right after something was asked for: "…my head", "on my shoulder", "and my knee".
    // The first one was done as it was heard; this is the rest of the sentence.
    if (start.bare && from > 0 && /^and\s/i.test(words) && !placeNext(words.slice(4)) && placesIn(words)) {
      words = `${/\b(off|from)\b/i.test(words) ? 'remove' : 'put'} ${words.slice(4)}`;
    }
    if (start.verb) words = `${start.verb} ${words}`;
    const onlyPlace = start.bare && isOnlyPlace(words);
    const goesOn = onlyPlace && from > 0;
    if (onlyPlace && !goesOn) return;
    if (goesOn && !/^(and|also|on|onto|in|to|over|around)\b/i.test(words)) words = `on ${words}`;
    // Still being spoken and could change meaning ("put the fire…" may become "fireball"): wait,
    // unless it already ends with where the effect goes.
    const early = end === text.length && !settled;
    // A prop's name on its own ("my flame man") is a whole command once the speaker pauses.
    const sayingName =
      !early &&
      (propNameIn(words, names, false) !== undefined ||
        describedFireProp(words, names) ||
        ASKS_PLUM.test(words) ||
        !!(paintings && avatarIn(words, paintings, names)) ||
        (canMake &&
          (!!cancelIn(words) ||
            !!wantedIn(
              words
                .toLowerCase()
                .replace(/[.,!?]/g, '')
                .replace(/’/g, "'")
                .trim(),
            ))));
    // Nothing but the thing's name was said.
    const saysAgain = again && canMake && start.bare && !early && end === text.length && words.split(' ').length <= 4;
    const resizing = !early && /^(a (bit|little) |much |even )?(bigger|larger|smaller)$/i.test(words);
    if ((early || start.bare) && !COMPLETE.test(words) && !sayingName && !goesOn && !resizing && !saysAgain) return;
    const command = start.wake
      ? parseWake(words, names, canMake, end < text.length, paintings)
      : parseVerb(words, names, canMake, end < text.length, saysAgain, paintings);
    // "…as a face" may have "mask" to come.
    if (early && command?.kind === 'avatar') return;
    // Paid for, so only once the speaker has paused; what comes after it waits its turn.
    if (command?.kind === 'make' && !settled) {
      held = true;
      return;
    }
    // "make my T-shirt…" / "make his body…" may go on to say what with ("…hot", "…an art").
    if (early && command?.kind === 'on' && (command.effect === 'shirt' || command.effect === 'suit') && !command.source)
      return;
    // "Give me a mug and make it blue": a blue mug.
    const asked = commands.at(-1);
    if (command?.kind === 'color' && asked?.kind === 'make') {
      asked.name = `${command.color} ${asked.name}`;
      used = from + end;
      return;
    }
    if (command) {
      commands.push(command);
      used = from + end;
    }
  });
  return { commands, used };
}

// Why to wait for more words before acting. 'make': something would be made, which is paid for.
// 'more': a prop is guessed from part of its name ("give me a red…" is the red mug, unless "apple" follows).
export function waitFor(
  transcript: string,
  from: number,
  names: string[],
  again = false,
  paintings?: string[],
): 'make' | 'more' | undefined {
  const { commands } = findCommands(transcript, from, true, names, true, again, paintings);
  if (commands.some((c) => c.kind === 'make')) return 'make';
  const last = commands.at(-1);
  // "Give me my painting…" (of a cat), "switch avatar…" (to Plum).
  // "Avatar…" (number two).
  if (paintings?.length && /(?:^|\b(?:anima|to|wear|use|be)\W+)avatar\W*$/i.test(transcript.slice(from))) return 'more';
  if (last?.kind === 'avatar') return /\bmasks?\W*$/i.test(transcript) ? undefined : 'more';
  if (!last || !('name' in last) || !last.name || last.kind === 'name' || COMPLETE.test(transcript)) return undefined;
  const ends = (t: string) => PLAIN(wordsOf(t).at(-1) ?? '');
  return ends(transcript) === ends(last.name) ? undefined : 'more';
}

// Sounds like someone asking for something, whether or not it made sense.
const ASKING =
  /\b(?:give|get|bring|hand|show|make) me\b\s*(.*)$|\b(?:put|place|stick|add) (?=(?:an?|some|the|my|another)\b)(.*)$/i;
export function isAsking(text: string) {
  return ASKING.test(text);
}

// Asked for and not done: what to tell the person. undefined: just talk, or it was done.
export function whyNothing(
  transcript: string,
  from: number,
  names: string[],
  paintings?: string[],
): string | undefined {
  const text = transcript
    .slice(from)
    .replace(/[.,!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || findCommands(transcript, from, true, names, true, false, paintings).commands.length) return undefined;
  const said = text.match(/.*(\b(?:give|get|bring|hand|show|make|put|place|stick|add)\b.*)$/i)?.[1] ?? '';
  const asked = said.match(ASKING);
  const wake = [...text.matchAll(WAKE)].at(-1);
  const rest = asked ? (asked[1] ?? asked[2] ?? '').trim() : wake ? text.slice(wake.index + wake[0].length).trim() : '';
  if (!asked && !rest) return undefined;
  // Everyday talk, not meant for the app.
  if (!wake && (rest.split(' ').length > 6 || NOT_THINGS.test(rest))) return undefined;
  if (!rest || /^(?:an?|some|the|my|another)$/i.test(rest)) return 'I didn’t catch what you want. Try “give me a mug”.';
  const mine = rest.match(/^my ([\w' ]+?)(?: (?:on|in|to)\b.*)?$/i)?.[1];
  if (asked && mine) return `You don’t have “${mine}” yet. Say “give me a ${mine}”.`;
  const thing = rest.replace(/^(?:an?|some|the|another) /i, '');
  if (/^(put|place|stick)\b/i.test(said) && !/ (?:on|in|to)\b/i.test(thing))
    return `Where should the ${thing} go? Say “put a ${thing} on my head”.`;
  return `I heard “${asked ? said : rest}”, but can’t do that. Try “give me a mug”.`;
}

// The recognizer sometimes rewrites or restarts its transcript without starting a new segment
// ("Anima put the art on my face" becomes "Put the fire on my face"). Returns how much of the new
// text is already used: the same point if the used words are still there, otherwise 0.
export function carryUsed(oldText: string, used: number, newText: string): number {
  if (used <= 0) return 0;
  const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, '');
  const usedWords = oldText.slice(0, used).split(/\s+/).filter(Boolean).map(norm);
  const words = [...newText.matchAll(/\S+/g)];
  const n = Math.min(usedWords.length, words.length);
  let same = 0;
  for (let i = 0; i < n; i++) if (norm(words[i][0]) === usedWords[i]) same++;
  if (n === 0 || same / usedWords.length < 0.6) return 0;
  const last = words[n - 1];
  return last.index + last[0].length;
}
