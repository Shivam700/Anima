// The parts of the body things can be put on, by voice. One list for everything: fire and every prop
// go wherever a part here is named. The camera side is `fits` in modules/ar-camera/ios/Features/Props/BodyPins.swift.
export type Place = string; // 'head', 'leftShoulder', …; 'hand' is whichever hand is raised

// `sided`: there is a left and a right one.
const PARTS: { words: string; place: string; sided?: boolean }[] = [
  { words: 'head|hair|crown of my head', place: 'head' },
  { words: 'forehead|brow', place: 'forehead' },
  { words: 'eyes?|eyeballs?', place: 'Eye', sided: true },
  { words: 'nose', place: 'nose' },
  { words: 'mouth|lips?|teeth|tongue|moustache|mustache', place: 'mouth' },
  { words: 'chin|beard|jaw', place: 'chin' },
  { words: 'cheeks?', place: 'Cheek', sided: true },
  { words: 'ears?', place: 'Ear', sided: true },
  { words: 'neck|throat|collar', place: 'neck' },
  { words: 'shoulders?', place: 'Shoulder', sided: true },
  { words: 'chest|heart|shirt|t ?shirt', place: 'chest' },
  { words: 'stomach|belly|tummy|abs|waist', place: 'stomach' },
  { words: 'elbows?|arms?|forearms?|biceps?', place: 'Elbow', sided: true },
  { words: 'wrists?', place: 'Wrist', sided: true },
  { words: 'hands?|palms?', place: 'Hand', sided: true },
  { words: 'hips?', place: 'Hip', sided: true },
  { words: 'knees?|legs?', place: 'Knee', sided: true },
  { words: 'foot|feet|ankles?|shoes?', place: 'Foot', sided: true },
];
// Parts the camera can't tell apart or can't see, and the nearest one it can.
const NEAREST: [RegExp, string][] = [
  [/^(fingers?|thumbs?|knuckles?|nails?|fingernails?)$/, 'hand'],
  [/^(back|spine|upper back|armpits?)$/, 'shoulder'],
  [/^(toes?|heels?|soles?)$/, 'foot'],
  [/^(thighs?|calf|calves|shins?|lap)$/, 'knee'],
  [/^(bum|butt|bottom|behind)$/, 'hip'],
  [/^(eyebrows?|eyelids?|eyelashes)$/, 'forehead'],
  [/^(nostrils?)$/, 'nose'],
];

const OWNER = '(?:my|his|her|their|your|the)';
const ALL = PARTS.map((p) => p.words).join('|');
// "my left shoulder", "both my hands", "the head", "my shoulder and elbow".
const PART = new RegExp(
  `\\b(?:(both|each)(?: of)? )?(?:${OWNER} )?(?:(left|right|both|other) )?(${ALL})\\b(?! (?:mask|paint|prop|camera|band|phones?)\\b)`,
  'g',
);
// Where the place is said: after "on", "in", "to", "from", "off" …, or "set my hair on fire".
const WHERE = new RegExp(
  `\\b(?:on|onto|in|into|to|over|around|at|from|off|of|against|and|under)(?: top of)? (?=(?:(?:both|each)(?: of)? )?(?:${OWNER} )?(?:(?:left|right|both|other) )?(?:${ALL})\\b)`,
  'g',
);
const ALIGHT = new RegExp(`\\b(?:set|light|get)\\b (.*?\\b(?:${ALL})\\b) (?:on|in|with) (?:\\w+ )?(?:fire|flames?)\\b`);

export type Placed = {
  places: Place[];
  // The phrase without the words that say where, to find what is meant in it.
  rest: string;
  // A part of the body that can't be done, and the nearest that can.
  unknown?: { part: string; nearest?: string };
};

// Speech arrives in pieces: "on my right should" is the start of "shoulder".
const WHOLE = [
  'head',
  'forehead',
  'eyes',
  'mouth',
  'cheek',
  'neck',
  'throat',
  'shoulder',
  'chest',
  'stomach',
  'belly',
  'tummy',
  'elbow',
  'wrist',
  'knee',
  'ankle',
];
const LAST = new RegExp(`\\b((?:my|his|her|their) (?:(?:left|right|both) )?)(\\w{4,})$`);
function wholeWord(p: string) {
  return p.replace(LAST, (all: string, before: string, word: string) => {
    const whole = WHOLE.find((w) => w !== word && w.startsWith(word));
    return whole ? before + whole : all;
  });
}

// Where a phrase says something goes. null: it names no place. The whole face is not one of these: a
// thing on the face is worn as a mask.
export function placesIn(phrase: string): Placed | null {
  const p = wholeWord(
    phrase
      .toLowerCase()
      .replace(/[^a-z0-9' -]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const alight = p.match(ALIGHT);
  let from = -1,
    said = '';
  if (alight) said = alight[1];
  else {
    WHERE.lastIndex = 0;
    const first = WHERE.exec(p);
    if (first) {
      from = first.index;
      said = p.slice(from);
    }
  }
  if (!said) {
    // "On my back": a place it has no way to follow.
    const other = p.match(
      /\b(?:on|onto|in|to|over|around|at|under)(?: top of)? (?:my|his|her|their)(?: (?:left|right|both))? (\w+)\b/,
    );
    if (!other || /^(face|own|prop|props|camera|art|mask)$/.test(other[1])) return null;
    const nearest = NEAREST.find(([words]) => words.test(other[1]))?.[1];
    return { places: [], rest: p.slice(0, other.index).trim(), unknown: { part: other[1], nearest } };
  }
  const places: Place[] = [];
  for (const [, before, side, word] of said.matchAll(PART)) {
    const part = PARTS.find((x) => new RegExp(`^(?:${x.words})$`).test(word));
    if (!part) continue;
    if (!part.sided) places.push(part.place);
    else {
      const both =
        !!before ||
        side === 'both' ||
        (/(s|feet)$/.test(word) && side !== 'left' && side !== 'right' && part.place !== 'Hand');
      // One pair of glasses for two eyes. (Fire burns on each: see `eachPlace`.)
      if (both && part.place === 'Eye') places.push('eyes');
      else if (both) places.push(`left${part.place}`, `right${part.place}`);
      else if (side === 'left' || side === 'right') places.push(side + part.place);
      // Which hand doesn't matter: the one that is raised.
      else places.push(part.place === 'Hand' ? 'hand' : `right${part.place}`);
    }
  }
  if (!places.length) return null;
  const rest = alight ? 'fire' : p.slice(0, from).trim();
  return { places: [...new Set(places)], rest };
}

// Ends partway through saying where: "put fire on my", "on my left", "on my shoulder and".
export const PLACE_UNFINISHED = new RegExp(
  `\\b(?:on|onto|in|into|to|over|around|from|off|and)(?: ${OWNER})?(?: (?:left|right|both|other))?\\s*$`,
  'i',
);

// The parts as people say them ("my left shoulder", "my head"), for speech recognition to expect.
export const PLACE_WORDS = PARTS.flatMap(({ words, sided }) => {
  const word = words.split('|')[0].replace('s?', '');
  return sided ? [`my left ${word}`, `my right ${word}`] : [`my ${word}`];
});

// Where a thing named for these places really goes: fire on the eyes is one on each.
export function eachPlace(places: Place[], fire: boolean): Place[] {
  return fire ? places.flatMap((p) => (p === 'eyes' ? ['leftEye', 'rightEye'] : [p])) : places;
}
// Whether a place is one of those named: either eye belongs to "my eyes".
export function isAmong(place: Place, places: Place[]) {
  return (
    places.includes(place) ||
    (/Eye$/.test(place) && places.includes('eyes')) ||
    (place === 'eyes' && places.some((p) => /Eye$/.test(p)))
  );
}

// Goes on with another place ("my head", "on my left knee", "elbow") rather than with another thing.
const PLACE_NEXT = new RegExp(
  `^(?:(?:on|onto|in|into|to|over|around|also)\\b|(?:(?:both|each)(?: of)? )?(?:${OWNER} )?(?:(?:left|right|both|other)\\b|(?:${ALL})\\b)|(?:${OWNER})?\\s*$)`,
  'i',
);
export function placeNext(words: string) {
  return PLACE_NEXT.test(words.trim());
}

// Nothing but a place: "my head", "on my left shoulder", "and my knee please".
const ONLY = new RegExp(
  `^(?:(?:and|also|on|onto|in|to|over|around) )*(?:(?:both|each)(?: of)? )?${OWNER} (?:(?:left|right|both|other) )?(?:${ALL})(?: (?:too|please|as well))?$`,
);
export function isOnlyPlace(phrase: string) {
  return ONLY.test(
    phrase
      .toLowerCase()
      .replace(/[^a-z ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

// "left shoulder".
export function placeLabel(place: Place) {
  return place.replace(/([A-Z])/, ' $1').toLowerCase();
}
