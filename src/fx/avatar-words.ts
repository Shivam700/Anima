// The avatars worn on the face: Plum, then the person's own paintings (uploaded whole on the
// Collection tab). What asks for one, out loud: "give me my painting as a face mask", "starry night
// face mask", "turn me into the Mona Lisa", "next avatar", "avatar number 2", "take off my painting".

// `painting`: its place among the paintings, from 0; -1: a painting, but there is none yet.
// `step`: the next avatar or the one before.
export type AvatarCommand = { kind: 'avatar'; painting?: number; plum?: boolean; step?: 1 | -1; off?: boolean };

const PAINTING = 'painting|portrait|artwork|art|drawing';
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// What can stand round a painting's name in asking for it. Anything else said means something else
// ("the starry night mug", "I was painting yesterday").
const AROUND = new Set(
  ('a an the my me i i\'m im to into in on onto as of be become am being give put wear show make turn use try switch change go get bring want ' +
    'would like can could let have please now set add hey anima face faces head mask masks facemask avatar avatars is it that this for with over number one new ' +
    'please again instead back then and').split(' '),
);
const WORN = /\b(face|mask|facemask|avatar|head)\b/;
const ASKED = /^(?:give|put|wear|show|make me|turn me|use|try|switch|change|go|get me|bring|i want|i'd like|i would like|can i|could i|let me|be|become|add|set|my|the)\b/;
const OFF = /\b(?:remove|take off|turn off|hide|get rid of|no more)\b|\btake\b.*\boff\b/;

const plain = (t: string) => t.toLowerCase().replace(/[.,!?“”"]/g, ' ').replace(/’/g, "'").replace(/\s+/g, ' ').trim();

export function avatarIn(phrase: string, paintings: string[], props: string[] = []): AvatarCommand | undefined {
  const p = plain(phrase).replace(/^(?:hey )?anima /, '');
  if (!p || /^(?:call|name|rename|make it|move|swap)\b/.test(p)) return undefined;

  // "Next avatar", "give me another painting", "switch avatars".
  const ask = '(?:(?:please|show me|show|give me|try|go to|switch to|change to|use|put on|wear) )?(?:the |a |an |my )?';
  if (new RegExp(`^${ask}(?:next|another|different|other) (?:avatar|painting|face)s?(?: please)?$`).test(p)) return { kind: 'avatar', step: 1 };
  if (/^(?:switch|change|swap) (?:my |the )?(?:avatar|face|painting)s?(?: please)?$/.test(p)) return { kind: 'avatar', step: 1 };
  if (new RegExp(`^${ask}previous (?:avatar|painting|face)$`).test(p)) return { kind: 'avatar', step: -1 };

  // The painting named, by the longest name that was said in full.
  let at = -1, name = '';
  paintings.forEach((own, i) => {
    const n = plain(own);
    if (n && n.length >= name.length && ` ${p} `.includes(` ${n} `)) [at, name] = [i, n];
  });
  // A prop's own name said in full is that prop ("the painting mask"), unless the painting's is longer
  // ("my drawing as a mask" is no prop called just "mask").
  const says = (own: string) => plain(own).split(' ').some((w) => w && !AROUND.has(w));
  if (props.some((own) => says(own) && plain(own).length > name.length && ` ${p} `.includes(` ${plain(own)} `))) return undefined;

  // "Avatar 2" counts them as they stand on the camera, Plum first; "painting 2" the paintings alone.
  const numbered = p.match(new RegExp(`\\b(avatar|${PAINTING})s? (?:number )?(\\d+|${NUMBERS.join('|')}|(?:to|too)$)`));
  let rest = p;
  if (name) rest = ` ${p} `.replace(` ${name} `, ' ');
  else if (numbered) {
    const n = /^\d/.test(numbered[2]) ? Number(numbered[2]) : /^too?$/.test(numbered[2]) ? 2 : NUMBERS.indexOf(numbered[2]) + 1;
    rest = p.replace(numbered[0], ' ');
    at = numbered[1] === 'avatar' ? n - 2 : n - 1;
    if (at >= paintings.length || (at < 0 && numbered[1] !== 'avatar')) return undefined;
  } else if (new RegExp(`\\b(?:${PAINTING})s?\\b`).test(p)) {
    // "My painting": the newest.
    at = paintings.length - 1;
    rest = p.replace(new RegExp(`\\b(?:${PAINTING})s?\\b`), ' ');
  } else return undefined;

  const off = OFF.test(p);
  if (off) rest = rest.replace(/\b(?:remove|take|off|turn|hide|get|rid|of|no|more)\b/g, ' ');
  if (rest.split(' ').some((w) => w && !AROUND.has(w))) return undefined;
  if (off) return { kind: 'avatar', off: true };
  // "Painting" alone is talk; a painting's own name isn't.
  if (!name && !numbered && !ASKED.test(p) && !WORN.test(p)) return undefined;
  // "Give me a painting" with none yet may be a picture to hold.
  if (at < 0 && !numbered && !WORN.test(p) && !/\bmy\b|^wear\b/.test(p)) return undefined;
  if (numbered && !name && at < 0) return { kind: 'avatar', plum: true };
  return { kind: 'avatar', painting: at };
}
