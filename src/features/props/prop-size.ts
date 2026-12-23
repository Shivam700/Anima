import type { Place } from '@/shared/places';

// How big a prop is drawn, from what it is called: a picture alone doesn't say whether it is a mug or a
// guitar. Times the usual size of a thing on that part of the body (`card` in BodyPins.swift: 14 cm
// in the hand, 16 on a shoulder, 20 on the head). By the last word: a "dragon mug" is a mug.
const SMALL =
  /^(mug|cup|glass|teacup|coffee|tea|soda|drink|can|phone|apple|orange|banana|lemon|strawberry|cherry|egg|donut|doughnut|cookie|cupcake|muffin|candy|lollipop|taco|key|coin|ring|watch|die|dice|pen|pencil|marker|lipstick|card|candle|flower|rose|tulip|mushroom|shell|gem|diamond|crystal|lighter|ball|egg|duck|mouse|butterfly|bee|bug|ladybug|spider|frog|star|heart)s?$/;
const BIG =
  /^(sword|saber|sabre|lightsaber|katana|axe|hammer|spear|staff|stick|bat|racket|guitar|ukulele|violin|saxophone|trumpet|umbrella|broom|bow|shield|surfboard|skateboard|balloon|flag|fishing rod|rod|lamp|chair|bouquet|torch|sign)s?$/;
const CREATURE =
  /^(dragon|parrot|bird|owl|eagle|hawk|falcon|raven|crow|cat|kitten|dog|puppy|monkey|fox|bear|panda|koala|bunny|rabbit|penguin|dinosaur|unicorn|sloth|squirrel|raccoon|lizard|snake|animal|monster|alien|robot|ghost|angel|devil|fairy|wing|wings)s?$/;
// Of the usual size, and well enough known to be asked for in passing ("knife in my hand").
const ORDINARY =
  /^(knife|knive|spoon|fork|scissor|brush|flashlight|feather|leaf|pizza|burger|sandwich|salad|bowl|book|bottle|wand|microphone|chainsaw|basketball|football|teddy)s?$/;

// Where a thing is worn when nobody says where. 'face': as a mask. undefined: held in the hand.
export function restsOn(name: string): Place | 'face' | undefined {
  if (/\bmasks?$/i.test(name)) return 'face';
  if (
    /\b(hats?|caps?|crowns?|tiaras?|helmets?|wigs?|halos?|beanies?|berets?|headbands?|sombreros?|fedoras?|turbans?|antlers|horns|(?:bunny|cat|dog|mouse|rabbit|fox) ears)$/i.test(
      name,
    )
  )
    return 'head';
  if (/\b(glasses|sunglasses|goggles|shades|spectacles|monocle)$/i.test(name)) return 'eyes';
  if (/\b(moustaches?|mustaches?)$/i.test(name)) return 'mouth';
  if (/\bbeards?$/i.test(name)) return 'chin';
  if (/\b(necklaces?|scarf|scarves|bow ?ties?|neckties?|pendants?|medals?)$/i.test(name)) return 'neck';
  return undefined;
}

// A thing by its last word, sure enough not to be a word heard wrong.
export function isKnownThing(name: string): boolean {
  const last = name.toLowerCase().trim().split(/\s+/).at(-1) ?? '';
  return !!restsOn(name) || SMALL.test(last) || BIG.test(last) || CREATURE.test(last) || ORDINARY.test(last);
}

// How a thing is held in the hand, from its last words: a `Hold` in HandGrip.swift, which looks at the
// picture for the rest. 'auto': a long thing near its end, anything else round its middle.
const HOLDS: [string, RegExp][] = [
  [
    'handle',
    /\b(mug|cup|teacup|teapot|jug|pitcher|kettle|basket|bucket|lantern|purse|bag|handbag|briefcase|suitcase)s?$/,
  ],
  ['loops', /\b(scissors?|shears|pliers)$/],
  ['hilt', /\b(sword|saber|sabre|lightsaber|katana|knife|dagger|machete|screwdriver)s?$/],
  [
    'stem',
    /\b(umbrella|axe|hammer|spear|staff|stick|wand|broom|mop|racket|bat|flower|rose|tulip|bouquet|lollipop|balloon|torch|microphone|mic|spoon|fork|spatula|pan|brush|paintbrush|pen|pencil|candle|sign|flag|fan|guitar|ukulele|violin|key|rod|pole|club|mace|cone|ice cream|magnifying glass|mirror)s?$/,
  ],
  ['tray', /\b(plate|bowl|salad|cake|cupcake|pizza|sandwich|burger|sushi|tray)s?$/],
];
export function holdFor(name: string): string {
  const said = name.toLowerCase().trim();
  const hold = HOLDS.find(([, words]) => words.test(said));
  if (hold) return hold[0];
  return CREATURE.test(said.split(/\s+/).at(-1) ?? '') ? 'tray' : 'auto';
}

// Without its color.
export const modelBase = (thing: string) => thing.split('#')[0];

// The 3D props that come with the app (modules/ar-camera/ios/Features/Props/PropModel.swift), by the names they go by.
// A plain one, or one in a colour: a "dragon mug" is still drawn.
export const MODELS = ['mug', 'knife', 'scissors', 'sword', 'crown'] as const;
const MODEL_WORDS: Record<(typeof MODELS)[number], RegExp> = {
  mug: /^(mug|coffee|tea ?cup|cup|(coffee|tea) (mug|cup)|(cup|mug) of (coffee|tea))$/,
  knife: /^((kitchen|chef'?s?|chefs|cooking) )?knife$/,
  scissors: /^((pair of|kitchen) )?scissors?$/,
  sword: /^((knight'?s?|knights|steel|metal) )?sword$/,
  crown: /^((king'?s?|queen'?s?|kings|queens|royal|gold|golden) )?crown$/,
};
const TINTS: Record<string, string> = {
  red: 'C8202B',
  orange: 'F07818',
  yellow: 'F2C230',
  green: '2F9E4F',
  blue: '2563D9',
  purple: '7A3CC8',
  pink: 'EE6FA8',
  black: '16161A',
  white: 'F4F2EC',
  brown: '6B4226',
  gray: '85888E',
  grey: '85888E',
  silver: 'C4C8CE',
  turquoise: '2BB8B0',
};
const COLOR = new RegExp(`\\b(${Object.keys(TINTS).join('|')})\\b`);
export const isModel = (thing: string) => thing.startsWith('model:');
export function modelFor(name: string): string | undefined {
  const said = name.toLowerCase().trim(),
    color = said.match(COLOR)?.[1];
  const plain = said
    .replace(COLOR, ' ')
    .replace(/\b(big|small|little|nice|real|3d)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const model = MODELS.find((m) => MODEL_WORDS[m].test(plain));
  return model && `model:${model}${color ? `#tint=${TINTS[color]}` : ''}`;
}
// What it is called: "model:mug#tint=…" is a "blue mug".
export function modelName(thing: string): string {
  const [model, tint] = thing.slice('model:'.length).split('#tint=');
  const color = Object.keys(TINTS).find((word) => TINTS[word] === tint);
  return color ? `${color} ${model}` : model;
}

export function sizeFor(name: string, place: Place, model = false): number {
  // Those are life size; a sword that long wouldn't fit in the picture.
  if (model) return /sword/.test(name) ? 0.75 : 1;
  const last = name.toLowerCase().trim().split(/\s+/).at(-1) ?? '';
  // Worn where it belongs, on a small part of the face, or a picture of fire: as it is.
  if (
    restsOn(name) ||
    /^(eyes|leftEye|rightEye|nose|mouth|chin|forehead|(left|right)(Ear|Cheek|Wrist))$/.test(place) ||
    /^(fire|fireball|flames?)$/.test(last)
  )
    return 1;
  const hand = /hand$/i.test(place);
  if (SMALL.test(last)) return hand ? 0.5 : 0.65;
  if (BIG.test(last)) return hand ? 2 : 1.5;
  if (CREATURE.test(last)) return hand ? 1.2 : 1.8;
  return hand ? 0.75 : 1;
}
