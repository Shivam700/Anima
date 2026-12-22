import type { FxEffect } from '../../modules/ar-camera';
import { isOnlyPlace, PLACE_UNFINISHED, placeNext, placesIn, type Place, type Placed } from './places';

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
export type VoiceCommand =
  // `source`: for the shirt, which picture: the fire artwork or the user's art.
  // `camera`: who it is for, when the phrase says: "their face" (back camera), "my face" (front).
  // `onFace`: a prop worn on the face ("put the prop on my face") instead of held.
  // `name`: which of the user's props, by its name ("hold my red fireball").
  // `index`: which of the user's props, by its number on the Collection tab ("prop number 1"), from 1.
  // `color`: the fireball's colour, when said ("a blue fireball").
  // `unnamed`: something for the hand, but the phrase never says it is fire ("put it in my hand").
  | { kind: 'on'; effect: FxEffect; color?: string; unnamed?: boolean; source?: 'fire' | 'art'; camera?: 'front' | 'back'; onFace?: boolean; name?: string; index?: number }
  | { kind: 'off'; effect: FxEffect; name?: string; index?: number }
  | { kind: 'camera'; to: 'front' | 'back' | 'flip' }
  // "Throw it": the fireball in the hand flies off.
  | { kind: 'throw' }
  // "Take everything off": the person as they are.
  | { kind: 'clear' }
  // A thing on parts of the body: "put fire on my left shoulder", "put the mug on my head".
  // `unknown`: a part that can't be followed; `nearest`: one that can.
  | ({ kind: 'pin'; places: Place[]; camera?: 'front' | 'back'; unnamed?: boolean; unknown?: Placed['unknown'] } & Thing)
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
  | { kind: 'action' }
  | { kind: 'cut' };

const WAKE = /\b(anima|animal|anime|animo|an ima|in ima|enema)\b[,.!]?\s*/gi;
// Whether the text has the wake word in it ("Hey Anima"), for showing it was heard.
export function hasWake(text: string) {
  return new RegExp(WAKE.source, 'i').test(text);
}
const VERB = /\b(put|set|place|stick|add|give|wear|show|make|take|hold|grab|switch|flip|use|turn on|switch on|remove|take off|turn off|switch off|hide|get rid of|turn|change|dress|paint|cover|throw|launch|hurl|toss|clear|extinguish|blow out|stop(?= (?:the |that |this |my )?(?:fire|flame))|move|swap|replace|light|shrink|grow|call|name|rename)\b/gi;
const OFF_VERB = /\b(remove|take off|turn off|switch off|hide|get rid of|clear|extinguish|blow out|stop the)\b|\btake\b.*\boff\b|\bput\b.*\bout\b/;
const EVERYTHING = /\b(everything|it all|all of (it|them|this|that))\b/;

// What speech recognition writes for "fireball" when it mishears it.
const heard = (phrase: string) =>
  phrase
    .toLowerCase()
    .replace(/\b(fire|fires|fired|fiery|fibre|fiber|five|flyer|friar|higher)[ -]?(balls?|bowls?|bulls?|bold|bald|bol)\b/g, 'fireball')
    .replace(/\bfirewalls?\b/g, 'fireball');

// The gold 3D character comes on only when it is asked for in full.
const CHARACTER = /\b(fire|flame|gold|golden) (character|figure|man|person|avatar)\b|\bmidianga\b/;
// Plum, the furry head: by name (and what recognition writes for it), or "an avatar".
const PLUM = /\b(plum|plums|plumb|plump|plume)\b|\bavatars?\b|\b(furry|fluffy|3 ?d) (head|face|character|creature|animal|friend|one)\b/;

// Asked for without a verb the list above has: "I want an avatar", "can I be Plum", or just "Plum".
const ASKS_PLUM = new RegExp(`^(?:(?:i want|i'd like|i would like|let me|can i|make|be|become)\\b.*?)?(?:an? |the )?(?:${PLUM.source})[.!?]?$`, 'i');

export function effectIn(phrase: string): FxEffect | null {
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
    new RegExp(`\\b(their|his|her|that (guy|girl|person|man|woman)'?s?|this (guy|girl|person|man|woman)'?s?)\\s+${place}\\b`).test(p) ||
    /\b(on|to|for) (them|him|her|someone|somebody|that (guy|girl|person|man|woman)|this (guy|girl|person|man|woman)|the other person)\b/.test(p)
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
const FILL = new Set(('a an the my me i you can could please give hold put place stick take get rid grab show want use wear ' +
  'on in at to of it its this that his her their them him with and now hey anima honey okay ok so just ' +
  'hand hands face head forehead one some make made turn create start stop let lets want need would like ' +
  'is be do does are was am for up out there here yes yeah no not').split(' '));
const BUILT_IN = new Set('fire mask ball art arts artwork suit body clothes shirt prop props camera action cut off remove'.split(' '));
const word = (w: string) => (/^(flam(e|es|ing)|fier[yi]|fire|fire ?balls?|burning|blaz(e|ing))$/.test(w) ? 'fire' : w);
const wordsOf = (t: string) =>
  t.toLowerCase().replace(/fire ball/g, 'fireball').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map(word);
// The words that can describe a prop: places like "on my face" are dropped, but "head" stays (it can
// be part of a prop's name).
const saidWords = (phrase: string) =>
  wordsOf(phrase.replace(/\b(on|onto|in|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead|hands?)\b/gi, ' '))
    .filter((w) => !FILL.has(w) || w === 'head');

function closestProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  const described = said.some((w) => !BUILT_IN.has(w));
  let best: string | undefined, bestScore = 0;
  names.forEach((name) => {
    const own = new Set(wordsOf(name).filter((w) => !FILL.has(w) || w === 'head'));
    // "handbag" fits "bag", "swords" fits "sword": one word inside the other counts.
    const fits = (w: string) => own.has(w) || [...own].some((o) => o.length >= 3 && w.length >= 3 && (w.includes(o) || o.includes(w)));
    const score = said.filter((w) => fits(w) && (!BUILT_IN.has(w) || described)).length;
    if (score > 0 && score >= bestScore) { best = name; bestScore = score; }
  });
  return best;
}

// Said on its own: "the other red fireball" (a fire word, something describing it, and a prop that fits).
function describedFireProp(phrase: string, names: string[]) {
  const said = saidWords(phrase);
  return said.includes('fire') && said.some((w) => !BUILT_IN.has(w)) && said.length <= 5 && closestProp(phrase, names) !== undefined;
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
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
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

function named(name: string | undefined, phrase: string, index?: number): VoiceCommand {
  if (OFF_VERB.test(phrase.toLowerCase())) return { kind: 'off', effect: 'prop', name, index };
  const command: VoiceCommand = { kind: 'on', effect: 'prop', camera: whoIn(phrase), name, index };
  // "…on my face" (not a name that has "head" in it). Things worn on the head go there unless the
  // hand is named ("put on the mask").
  if (/\b(on|onto|over|to)\s+(my|his|her|their|the|your)\s+(face|head|forehead)\b/i.test(phrase)) command.onFace = true;
  else if (
    name &&
    /\b(masks?|glasses|sunglasses|goggles|hats?|caps?|crowns?|wigs?|helmets?|tiaras?|beards?|moustaches?|mustaches?)\b/i.test(name) &&
    !/\bhands?\b/i.test(phrase)
  )
    command.onFace = true;
  return command;
}

function on(effect: FxEffect, phrase: string): VoiceCommand {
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
const COMPLETE = /\b(face|head|hair|forehead|t-?shirts?|t shirts?|shirts?|chest|tee|hands?|camera|body|suits?|outfits?|clothes|costumes?|(?:throw|launch|hurl|toss) it|bigger|smaller|eyes?|nose|mouth|chin|cheeks?|ears?|neck|shoulders?|stomach|belly|elbows?|arms?|wrists?|hips?|knees?|legs?|foot|feet)\s*[.!?]?\s*$/i;

// "Throw it", "launch the fireball". "Throw me a fireball" asks for one instead. null: some other
// throwing, which is no command. undefined: nothing about throwing.
function throwIn(p: string): VoiceCommand | null | undefined {
  if (!/^(throw|launch|hurl|toss)\b/.test(p) || /^\w+ me\b/.test(p)) return undefined;
  return /^\w+ (it|that|this|(the|my|a|that|this) (\w+ )?(fire|ball|fire ?ball|flames?))\b/.test(p) ? { kind: 'throw' } : null;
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
    .replace(new RegExp(`${PLUMS}(?:'?s)? (?=(?:left |right |both )?(?:head|hair|forehead|eyes?|nose|mouth|chin|cheeks?|ears?|neck|shoulders?|chest|hands?)\\b)`, 'g'), 'my ')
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
  const said = heard(phrase).replace(/[.,!?]/g, ' ').replace(/’/g, "'").replace(/\s+/g, ' ').trim();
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
  if (color && !placed && /^(make|turn|change|set)\b/.test(p) && (it || /\b(colou?r|fire|fire ?ball|flames?)\b/.test(p))) return { kind: 'color', color };
  if (!placed) return undefined;
  const unknown = placed.unknown;
  // Said after the thing itself: "…on my shoulder", "and my knee".
  if (/^(and|also|on|onto|in|to|over|around|my)\b/.test(p)) {
    return thing ? undefined : { kind: 'move', places: placed.places, also: /^(and|also)\b/.test(p) || undefined, late: true, unknown };
  }
  // A mask on the head is worn on the face.
  if (/\bmasks?\b/.test(placed.rest) && placed.places.every((x) => x === 'head' || x === 'forehead')) return undefined;
  if (!/^(put|place|stick|set|light|add|give|wear|show|move|hold|use|make|take|change|switch|throw|want|i want|get|fire|fireball|flames?)\b/.test(p) && !thing) return undefined;
  // In whichever hand: the fireball and props held in the hand have their own way.
  const inHand = placed.places.length === 1 && placed.places[0] === 'hand';
  if (/^move\b/.test(p) || (it && !thing)) return { kind: 'move', places: placed.places, unknown, ...thing };
  if (inHand) return undefined;
  if (thing) return { kind: 'pin', places: placed.places, camera: whose(p, placed.places), unknown, ...thing };
  // "My art on my chest", "a fire suit": the clothes.
  if (effectIn(placed.rest) || !/^(put|place|stick|add)\b/.test(p)) return undefined;
  return { kind: 'pin', places: placed.places, unnamed: true };
}

// After "Anima": effects on/off, camera, action, cut.
function parseWake(phrase: string, names: string[]): VoiceCommand | null {
  const p = phrase.toLowerCase();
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
  const name = shiv || ((CHARACTER.test(p) || PLUM.test(p)) && !exactPropName(p, names)) ? undefined : (propNameIn(p, names) ?? maskProp(p, names));
  if (index || (name && !otherColorFireball(p, name))) return named(name, p, index);
  const effect = effectIn(p);
  if (effect) return OFF_VERB.test(p) || /\b(off|stop|no more)\b/.test(p) ? { kind: 'off', effect } : on(effect, p);
  if (/\b(action|roll|record|start)\b/.test(p)) return { kind: 'action' };
  if (/\b(cut|stop|end|done)\b/.test(p)) return { kind: 'cut' };
  return null;
}

// Starting with a verb, no wake word: effects and the camera.
function parseVerb(phrase: string, names: string[]): VoiceCommand | null {
  const p = phrase.toLowerCase();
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
  const name = shiv || ((CHARACTER.test(p) || PLUM.test(p)) && !exactPropName(p, names)) ? undefined : (propNameIn(p, names) ?? maskProp(p, names));
  if (index || (name && !otherColorFireball(p, name))) return named(name, p, index);
  const effect = effectIn(p);
  if (!effect) return null;
  return OFF_VERB.test(p) ? { kind: 'off', effect } : on(effect, p);
}

// "…on my chest and fire on my head": the second thing, after a place, and where it starts.
function anotherThing(phrase: string) {
  for (const m of phrase.matchAll(/\band\s+/gi)) {
    const words = phrase.slice(m.index + m[0].length);
    if (words && !placeNext(words) && placesIn(phrase.slice(0, m.index))?.places.length) return { at: m.index, body: m.index + m[0].length, words };
  }
  return null;
}

// The words so far may go on to change what they ask for: "give me a fire…" (ball), "put the mug…"
// (on my shoulder), "make it…" (bigger). Worth a short wait.
export function unfinished(text: string) {
  // "Set my hair on fire" says it all.
  const alight = /\b(set|light)\b.*\bon fire\s*$/i.test(text) && !!placesIn(text.slice(text.search(/\b(set|light)\b(?!.*\b(set|light)\b)/i)));
  if (alight) return false;
  if (/\b(fire|make it|turn it|a|the|and)\s*$/i.test(text) || PLACE_UNFINISHED.test(text)) return true;
  const last = [...text.matchAll(/\b(put|place|stick|set|add|move|swap|replace|call|name|rename|take|remove)\b/gi)].at(-1);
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
// `names`: the user's prop names, so "hold my red fireball" picks that prop.
export function findCommands(transcript: string, from: number, settled = false, names: string[] = []) {
  const commands: VoiceCommand[] = [];
  let used = from;
  const text = transcript.slice(from);
  const starts = [
    // Words before any verb or wake word still count when they say what and where on their own
    // ("Art on my face", "fire mask on my face"): recognition often drops "put" or "Anima".
    { at: 0, body: 0, wake: false, bare: true },
    ...[...text.matchAll(WAKE)].map((m) => ({ at: m.index, body: m.index + m[0].length, wake: true })),
    ...[...text.matchAll(VERB)].map((m) => ({ at: m.index, body: m.index, wake: false, bare: false })),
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
      starts.splice(i + 1, 0, { at: start.body + next.at, body: start.body + next.body, wake: false, bare: false, verb });
    }
  }
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].at : text.length;
    // "Anima, put the fireball on me": the verb phrase right after the wake word carries the command.
    let words = text.slice(start.body, end).trim();
    // "Put fire on… my head", written down in halves the wrong way round ("my head put fire on"): the
    // two belong together. Not "…my chest and fire on", which goes on to say where.
    const before = transcript.slice(0, from + start.at).match(/\b(my (?:(?:left|right) )?\w+)\s*$/i)?.[1];
    if (before && /^(put|place|stick|add|set)\b.*\b(on|onto)$/i.test(words) && placesIn(`on ${before}`)?.places.length) words += ` ${before}`;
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
    const sayingName = !early && (propNameIn(words, names, false) !== undefined || describedFireProp(words, names) || ASKS_PLUM.test(words));
    const resizing = !early && /^(a (bit|little) |much |even )?(bigger|larger|smaller)$/i.test(words);
    if ((early || start.bare) && !COMPLETE.test(words) && !sayingName && !goesOn && !resizing) return;
    const command = start.wake ? parseWake(words, names) : parseVerb(words, names);
    // "make my T-shirt…" / "make his body…" may go on to say what with ("…hot", "…an art").
    if (early && command?.kind === 'on' && (command.effect === 'shirt' || command.effect === 'suit') && !command.source) return;
    if (command) {
      commands.push(command);
      used = from + end;
    }
  });
  return { commands, used };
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
