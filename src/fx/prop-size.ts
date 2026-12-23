import type { Place } from './places';
import { restsOn } from './voice-commands';

// How big a prop is drawn, from what it is called: a picture alone doesn't say whether it is a mug or a
// guitar. Times the usual size of a thing on that part of the body (`card` in BodyPins.swift: 14 cm
// in the hand, 16 on a shoulder, 20 on the head). By the last word: a "dragon mug" is a mug.
const SMALL =
  /^(mug|cup|glass|teacup|coffee|tea|soda|drink|can|phone|apple|orange|banana|lemon|strawberry|cherry|egg|donut|doughnut|cookie|cupcake|muffin|candy|lollipop|taco|key|coin|ring|watch|die|dice|pen|pencil|marker|lipstick|card|candle|flower|rose|tulip|mushroom|shell|gem|diamond|crystal|lighter|ball|egg|duck|mouse|butterfly|bee|bug|ladybug|spider|frog|star|heart)s?$/;
const BIG =
  /^(sword|saber|sabre|lightsaber|katana|axe|hammer|spear|staff|stick|bat|racket|guitar|ukulele|violin|saxophone|trumpet|umbrella|broom|bow|shield|surfboard|skateboard|balloon|flag|fishing rod|rod|lamp|chair|bouquet|torch|sign)s?$/;
const CREATURE =
  /^(dragon|parrot|bird|owl|eagle|hawk|falcon|raven|crow|cat|kitten|dog|puppy|monkey|fox|bear|panda|koala|bunny|rabbit|penguin|dinosaur|unicorn|sloth|squirrel|raccoon|lizard|snake|animal|monster|alien|robot|ghost|angel|devil|fairy|wing|wings)s?$/;

export function sizeFor(name: string, place: Place): number {
  const last = name.toLowerCase().trim().split(/\s+/).at(-1) ?? '';
  // Worn where it belongs, on a small part of the face, or a picture of fire: as it is.
  if (restsOn(name) || /^(eyes|leftEye|rightEye|nose|mouth|chin|forehead|(left|right)(Ear|Cheek|Wrist))$/.test(place) || /^(fire|fireball|flames?)$/.test(last)) return 1;
  const hand = /hand$/i.test(place);
  if (SMALL.test(last)) return hand ? 0.5 : 0.65;
  if (BIG.test(last)) return hand ? 2 : 1.5;
  if (CREATURE.test(last)) return hand ? 1.2 : 1.8;
  return hand ? 0.75 : 1;
}
