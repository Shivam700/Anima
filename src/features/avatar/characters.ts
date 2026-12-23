// The characters an avatar can be ("give me a fox avatar"): one furry head, with other ears, colors and
// markings. The common animals are here, so they are there at once and cost nothing; for anything else
// an AI model picks from the same choices (src/app/api/character+api.ts).

export const EARS = ['round', 'pointed', 'long', 'floppy', 'none'] as const;
export const EYES = ['amber', 'brown', 'blue', 'green', 'red'] as const;
// What can be colored, painted over the fur in this order: LAYERS in scripts/plum/shape.py.
export const MARKS = [
  'light',
  'crown',
  'scales',
  'spots',
  'muzzle',
  'blaze',
  'ear',
  'tips',
  'inner',
  'cheeks',
  'patches',
  'stripes',
  'bolt',
  'mane',
] as const;
export type Mark = (typeof MARKS)[number];
// Colors are hex without the #. A mark without a color isn't there.
export type Look = { ears: (typeof EARS)[number]; eyes: (typeof EYES)[number]; horns?: boolean; fur: string } & Partial<
  Record<Mark, string>
>;
// `name`: what it is asked for by again.
export type Character = { name: string; look: Look };

const WHITE = 'fff6ea',
  BLACK = '2b2326',
  PINK = 'ff9db4';

const ANIMALS: Record<string, Look> = {
  fox: {
    ears: 'pointed',
    eyes: 'amber',
    fur: 'e8702a',
    light: 'f58a3c',
    muzzle: WHITE,
    blaze: WHITE,
    tips: '2c1a16',
    inner: 'ffd9bd',
  },
  wolf: {
    ears: 'pointed',
    eyes: 'amber',
    fur: '7d8794',
    light: '98a2ae',
    crown: '545d69',
    muzzle: 'f2f2f0',
    blaze: 'f2f2f0',
    tips: '3a414b',
    inner: 'd8cfc8',
  },
  cat: {
    ears: 'pointed',
    eyes: 'green',
    fur: 'e9a55c',
    light: 'f3ba78',
    stripes: 'b96a2c',
    muzzle: WHITE,
    inner: 'ffb9a8',
  },
  tiger: {
    ears: 'round',
    eyes: 'green',
    fur: 'f0892b',
    light: 'f79f45',
    muzzle: WHITE,
    blaze: WHITE,
    stripes: '2a1a14',
    tips: '2a1a14',
    inner: 'fff0dc',
  },
  lion: {
    ears: 'round',
    eyes: 'amber',
    fur: 'e0a84c',
    light: 'edbd68',
    muzzle: 'fff0d4',
    mane: '8a4718',
    tips: '8a4718',
    inner: 'f6d3a4',
  },
  leopard: {
    ears: 'round',
    eyes: 'green',
    fur: 'eab25a',
    light: 'f5c878',
    muzzle: WHITE,
    spots: '4a2c1a',
    inner: 'ffe3c0',
    tips: '4a2c1a',
  },
  bear: { ears: 'round', eyes: 'brown', fur: '8a5a36', light: 'a06c43', muzzle: 'e9c9a0', inner: 'd9a878' },
  'polar bear': { ears: 'round', eyes: 'brown', fur: 'f4f3ee', light: 'fdfcf8', muzzle: 'ffffff', inner: 'd9d6d2' },
  panda: { ears: 'round', eyes: 'brown', fur: 'f7f4ee', patches: '26222a', ear: '26222a', inner: '3a3540' },
  koala: { ears: 'round', eyes: 'brown', fur: '9aa3ad', light: 'b3bbc4', muzzle: 'e6e8ea', inner: 'f3e6e6' },
  monkey: {
    ears: 'round',
    eyes: 'brown',
    fur: '6f4428',
    light: '845434',
    muzzle: 'f0c9a0',
    patches: 'f0c9a0',
    inner: 'f0c9a0',
  },
  mouse: { ears: 'round', eyes: 'brown', fur: 'a9a6ad', light: 'c2bfc6', muzzle: 'f3f0f2', inner: PINK },
  hamster: {
    ears: 'round',
    eyes: 'brown',
    fur: 'e6a862',
    light: 'f0bb7a',
    muzzle: 'fffaf2',
    cheeks: 'fff1df',
    inner: 'ffc2ae',
  },
  bunny: {
    ears: 'long',
    eyes: 'blue',
    fur: 'f6e9ec',
    light: 'fffafa',
    muzzle: 'ffffff',
    inner: PINK,
    cheeks: 'ffc0cf',
  },
  donkey: {
    ears: 'long',
    eyes: 'brown',
    fur: '8c8784',
    light: 'a29d99',
    crown: '4c4644',
    muzzle: 'eee9e2',
    inner: 'd8c9bd',
    tips: '4c4644',
  },
  kangaroo: { ears: 'long', eyes: 'brown', fur: 'b9764a', light: 'cb8a5c', muzzle: 'f1dcc2', inner: 'f3c9ae' },
  llama: {
    ears: 'long',
    eyes: 'brown',
    fur: 'f2e5cf',
    light: 'fbf2e2',
    crown: 'd9bd94',
    muzzle: 'fffaf0',
    inner: 'f0c6b4',
  },
  horse: {
    ears: 'pointed',
    eyes: 'brown',
    fur: '8b4f2b',
    light: '9d5f38',
    crown: '3a2116',
    mane: '3a2116',
    blaze: 'fff8ee',
    inner: 'c78f6a',
  },
  zebra: {
    ears: 'pointed',
    eyes: 'brown',
    fur: 'f7f5f2',
    stripes: BLACK,
    muzzle: '4a4146',
    tips: BLACK,
    inner: 'd8d2d0',
  },
  unicorn: {
    ears: 'pointed',
    eyes: 'blue',
    horns: true,
    fur: 'fbf4fb',
    crown: 'ff9ee0',
    mane: 'a98bff',
    cheeks: 'ffc4e4',
    muzzle: 'ffffff',
    inner: 'ffc4e4',
  },
  deer: {
    ears: 'pointed',
    eyes: 'brown',
    horns: true,
    fur: 'b9773f',
    light: 'cb8b52',
    spots: 'f7e6cc',
    muzzle: 'fbeeda',
    inner: 'f8d9bd',
  },
  puppy: {
    ears: 'floppy',
    eyes: 'brown',
    fur: 'c98d55',
    light: 'd9a26c',
    muzzle: WHITE,
    blaze: WHITE,
    tips: '7a4a28',
    ear: 'a8703f',
  },
  dalmatian: { ears: 'floppy', eyes: 'brown', fur: 'faf8f5', spots: BLACK, ear: BLACK, muzzle: 'ffffff' },
  husky: {
    ears: 'pointed',
    eyes: 'blue',
    fur: '59626e',
    light: '7a8490',
    muzzle: 'ffffff',
    blaze: 'ffffff',
    tips: '333a43',
    inner: 'efe6e2',
  },
  cow: { ears: 'floppy', eyes: 'brown', horns: true, fur: 'faf6f0', spots: BLACK, muzzle: 'ffb9b4', tips: BLACK },
  sheep: { ears: 'floppy', eyes: 'brown', fur: 'fbf7ee', light: 'fffdf7', muzzle: 'efdcc8', ear: 'd9bfa6' },
  goat: { ears: 'floppy', eyes: 'amber', horns: true, fur: 'e9e2d6', crown: 'a98f74', muzzle: 'fffaf2', ear: 'bfa78c' },
  pig: {
    ears: 'floppy',
    eyes: 'blue',
    fur: 'ffb3c1',
    light: 'ffc6d0',
    muzzle: 'ff93a9',
    ear: 'ff9fb2',
    cheeks: 'ff8aa3',
  },
  elephant: { ears: 'floppy', eyes: 'brown', fur: '8f9bab', light: 'a7b2c0', muzzle: 'bcc5d0', ear: '7f8b9c' },
  raccoon: {
    ears: 'round',
    eyes: 'brown',
    fur: '8d9096',
    light: 'a4a7ac',
    patches: '2c2d33',
    muzzle: 'f6f5f2',
    blaze: 'f6f5f2',
    tips: '2c2d33',
    inner: 'e6e3e0',
  },
  squirrel: {
    ears: 'pointed',
    eyes: 'brown',
    fur: 'b5602c',
    light: 'c8743c',
    muzzle: 'fff1de',
    tips: '7a3a18',
    inner: 'f3c6a2',
  },
  bat: { ears: 'pointed', eyes: 'red', fur: '4b3f58', light: '5d5069', muzzle: '7d6d8c', inner: 'c98fa8' },
  frog: { ears: 'none', eyes: 'amber', fur: '63b946', light: '86d35e', muzzle: 'eaf5b8', spots: '3f8f33' },
  penguin: { ears: 'none', eyes: 'brown', fur: '2b3340', patches: 'f8f8f5', muzzle: 'f8f8f5', cheeks: 'ffb648' },
  seal: { ears: 'none', eyes: 'brown', fur: '8896a5', light: 'a3b0bd', spots: '6b7886', muzzle: 'd9e0e6' },
  snake: { ears: 'none', eyes: 'red', fur: '6da33a', light: '8dbd52', scales: '3f6d22', muzzle: 'e6edb0' },
  dinosaur: {
    ears: 'none',
    eyes: 'amber',
    horns: true,
    fur: '3fa88a',
    light: '62c2a5',
    scales: '237a62',
    muzzle: 'e3f3c4',
    spots: '2c8a70',
  },
  dragon: {
    ears: 'pointed',
    eyes: 'red',
    horns: true,
    fur: '2f9e6b',
    light: '53bd83',
    crown: '1d6b4c',
    scales: '17694a',
    muzzle: 'dff2b2',
    tips: '1d6b4c',
    inner: 'f2c46a',
  },
  demon: {
    ears: 'pointed',
    eyes: 'amber',
    horns: true,
    fur: 'c4242c',
    light: 'dc3f3f',
    crown: '6d0f1c',
    muzzle: 'e8605a',
    tips: '3a0a12',
    inner: '6d0f1c',
  },
  alien: {
    ears: 'none',
    eyes: 'green',
    horns: true,
    fur: '6fd3c4',
    light: '9be8d8',
    crown: '3f9fb0',
    cheeks: 'e58be0',
  },
  yeti: {
    ears: 'round',
    eyes: 'blue',
    horns: true,
    fur: 'eaf4fb',
    light: 'ffffff',
    crown: 'a9d2ee',
    muzzle: '9cc3dd',
    inner: 'a9d2ee',
  },
  // Our own, for people who ask for a famous yellow one.
  'electric mouse': {
    ears: 'round',
    eyes: 'blue',
    fur: 'ffd23a',
    light: 'ffe27a',
    crown: 'ffb52e',
    muzzle: 'fffaf0',
    tips: '2a6fe0',
    inner: '5cc8ff',
    bolt: '2a6fe0',
  },
};

const SAME: Record<string, string> = {
  kitty: 'cat',
  kitten: 'cat',
  dog: 'puppy',
  doggy: 'puppy',
  pup: 'puppy',
  rabbit: 'bunny',
  'bunny rabbit': 'bunny',
  hare: 'bunny',
  cheetah: 'leopard',
  jaguar: 'leopard',
  'teddy bear': 'bear',
  teddy: 'bear',
  'brown bear': 'bear',
  'grizzly bear': 'bear',
  rat: 'mouse',
  ape: 'monkey',
  chimp: 'monkey',
  bull: 'cow',
  lamb: 'sheep',
  piggy: 'pig',
  piglet: 'pig',
  pony: 'horse',
  reindeer: 'deer',
  dino: 'dinosaur',
  't rex': 'dinosaur',
  devil: 'demon',
  lizard: 'snake',
  toad: 'frog',
  alpaca: 'llama',
  'panda bear': 'panda',
  'koala bear': 'koala',
  'red fox': 'fox',
};

// Its fur color when one is said ("a blue fox"), with a lighter one for the middle of the face.
const FURS: Record<string, [string, string]> = {
  red: ['d8372f', 'ec5a4c'],
  orange: ['f0892b', 'f9a34c'],
  yellow: ['ffd23a', 'ffe27a'],
  gold: ['e3ac2c', 'f3c556'],
  golden: ['e3ac2c', 'f3c556'],
  green: ['4fb04a', '78cb6a'],
  blue: ['3f82e6', '6ba4f5'],
  purple: ['8a5ad6', 'a87cec'],
  violet: ['8a5ad6', 'a87cec'],
  pink: ['ff94bd', 'ffb3d0'],
  black: ['2f2b33', '443f49'],
  white: ['f8f6f2', 'ffffff'],
  brown: ['8a5a36', 'a06c43'],
  gray: ['8f949c', 'a9aeb5'],
  grey: ['8f949c', 'a9aeb5'],
  silver: ['b9c0c9', 'd3d8de'],
  turquoise: ['3cc4bd', '70dcd4'],
  teal: ['1f9a96', '47b8b2'],
};
const SMALL_WORDS =
  /^(?:cute|little|baby|big|cool|funny|nice|fluffy|furry|cuddly|adorable|3d|cartoon|small|tiny|really|very)$/;

// Famous ones we can't copy, however recognition writes them, and what is worn instead.
const FAMOUS: [RegExp, string, string][] = [
  [
    /\b(?:pikachus?|pick ?a ?(?:chu|chew|choo)|peek ?a ?(?:chu|chew|choo)|pika ?(?:chu|chew|choo)|pokemon)\b/,
    'Pikachu',
    'electric mouse',
  ],
];

// `instead`: whose name was asked for, when this is our own instead.
export type Found = Character & { instead?: string };

// The character those words ask for, when it is one of those above. `closest`: also when words are left
// over ("a robot fox" is a fox).
export function knownCharacter(words: string, closest = false): Found | undefined {
  const said = words.toLowerCase().trim();
  for (const [name, instead, ours] of FAMOUS) if (name.test(said)) return { name: ours, look: ANIMALS[ours], instead };
  const left = said.split(' ').filter((w) => !SMALL_WORDS.test(w));
  for (let at = 0; at < left.length; at++) {
    const animal = left.slice(at).join(' ');
    const own = SAME[animal] ?? SAME[animal.replace(/s$/, '')] ?? animal;
    const look = ANIMALS[own] ?? ANIMALS[own.replace(/s$/, '')];
    if (!look) continue;
    const colors = left.slice(0, at),
      fur = colors.length === 1 ? FURS[colors[0]] : undefined;
    if (colors.length && !fur && !closest) return undefined;
    if (!fur) return { name: closest && colors.length ? animal : left.join(' '), look };
    // The marks that are only another shade of the usual fur go with it.
    const { crown: _crown, scales, ...rest } = look;
    return {
      name: left.join(' '),
      look: { ...rest, fur: fur[0], light: fur[1], ...(scales ? { scales: shade(fur[0]) } : {}) },
    };
  }
  return undefined;
}

const shade = (hex: string) =>
  [0, 2, 4]
    .map((i) =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.62)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

// A look made elsewhere (the AI model, a saved file), with anything the head can't do left out.
export function asLook(given: unknown): Look | undefined {
  if (!given || typeof given !== 'object') return undefined;
  const from = given as Record<string, unknown>;
  const color = (value: unknown) =>
    typeof value === 'string' ? value.match(/^#?([0-9a-f]{6})$/i)?.[1].toLowerCase() : undefined;
  const fur = color(from.fur);
  if (!fur) return undefined;
  const look: Look = {
    ears: EARS.find((e) => e === from.ears) ?? 'round',
    eyes: EYES.find((e) => e === from.eyes) ?? 'brown',
    fur,
  };
  if (from.horns === true) look.horns = true;
  for (const mark of MARKS) {
    const own = color(from[mark]);
    if (own) look[mark] = own;
  }
  return look;
}
