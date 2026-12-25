// The avatars worn on the face: Plum, then the person's own paintings (uploaded whole on the
// Collection tab). What asks for one, out loud: "give me my painting as a face mask", "starry night
// face mask", "turn me into the Mona Lisa", "next avatar", "avatar number 2", "take off my painting". And any
// character described: "give me a fox avatar", "turn me into a blue dragon". All but the paintings also have
// a body: "full body avatar", "just the head".

import { knownCharacter } from './characters';

// `painting`: its place among the paintings, from 0; -1: a painting, but there is none yet.
// `step`: the next avatar or the one before. `character`: the one described, in the words said (characters.ts).
// `body`: with the whole body, or the head alone.
export type AvatarCommand = {
  kind: 'avatar';
  painting?: number;
  plum?: boolean;
  step?: 1 | -1;
  off?: boolean;
  character?: string;
  body?: boolean;
};

const PAINTING = 'painting|portrait|artwork|art|drawing';
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// What can stand round a painting's name in asking for it. Anything else said means something else
// ("the starry night mug", "I was painting yesterday").
const AROUND = new Set(
  (
    "a an the my me i i'm im to into in on onto as of be become am being give put wear show make turn use try switch change go get bring want " +
    'would like can could let have please now set add hey anima face faces head mask masks facemask avatar avatars is it that this for with over number one new ' +
    'please again instead back then and'
  ).split(' '),
);
const WORN = /\b(face|mask|facemask|avatar|head)\b/;
const ASKED =
  /^(?:give|put|wear|show|make me|turn me|use|try|switch|change|go|get me|bring|i want|i'd like|i would like|can i|could i|let me|be|become|add|set|my|the)\b/;
const OFF = /\b(?:remove|take off|turn off|hide|get rid of|no more)\b|\btake\b.*\b(?:off|out|away)\b/;

// Plum's body. Nothing else may be said: "put fire on my whole body" is about something else.
const ASK =
  "(?:(?:please|can i have|can i get|can i|i want|i'd like|i would like|let me have|give me|get me|show me|show|put on|wear|use|add|make it|turn on|bring back|switch to|go to|be) )*";
const PLUM = "(?:plum|plum's|plums|avatar|avatar's|avatars)";
const END = '(?: (?:on|back|too|again|now|please))*$';
const FULL = new RegExp(
  `^${ASK}(?:a |an |the )?(?:(?:${PLUM} )?(?:full|whole|entire) body(?: ${PLUM}| character)?|${PLUM} body|${PLUM} with (?:a |the |its |her |his )?(?:(?:full|whole|entire) )?body)${END}`,
);
const THE_BODY = new RegExp(`^(?:give me|show me|show|put on|turn on|bring back|add|i want) (?:a |the )?body${END}`);
const NO_BODY = new RegExp(
  `^(?:take off|remove|hide|turn off|get rid of|no more|no) (?:the |${PLUM} )?(?:(?:full|whole|entire) )?body${END}|^take (?:the |${PLUM} )(?:(?:full|whole|entire) )?body off${END}`,
);
const HEAD_ONLY = new RegExp(
  `^${ASK}(?:(?:just|only) (?:the |a |${PLUM} )?(?:head|${PLUM} head)|(?:the |${PLUM} )?head only)${END}`,
);

const plain = (t: string) =>
  t
    .toLowerCase()
    .replace(/[.,!?“”"]/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

export function avatarIn(phrase: string, paintings: string[], props: string[] = []): AvatarCommand | undefined {
  return ownIn(phrase, paintings, props) ?? describedIn(phrase);
}

// Said before what the avatar should be.
const LEAD =
  /^(?:(?:no|yes|yeah|ok|okay|please|now|and|then|but|so|actually|hey|anima|instead|wait)\s+)*(?:(?:can|could|may|will|would) (?:you|i|we)\s+)?(?:please\s+)?/;
const WANTS =
  /^(?:give|get|bring|show|find|make|put|try|wear|use|switch|change|turn|swap|add|have|do|want|i want|i'd like|i would like|i need|let me have|let me try|let's try|let's do)(?: (?:me|us|on|to|into|in|with|my|the|avatar|for|it|this|that))*\s+/;
const BECOMES =
  /^(?:(?:turn|change|transform|make) me (?:in ?to|look like)|(?:i want to|i wanna|i'd like to|i would like to|let me|i) (?:be|become|look like)|be|become|(?:make|turn|change|switch|swap) (?:my |the |this )?avatar (?:in ?to|to|for|with|look like)|(?:make|give) me an avatar (?:of|like|that looks like|that's|that is)|(?:an )?avatar (?:of|like))\s+/;
// No character's name has these in it: a sentence about something else.
const TALK =
  /\b(?:i|i'm|me|my|mine|you|your|he|she|we|they|them|it|its|it's|that|that's|this|these|is|are|was|were|on|onto|off|in|into|to|if|so|because|but|what|when|where|how|who|why|not|don't|avatars?|remove|take|hide|stop|size|bigger|smaller|camera|props?|and)\b/;
// Words that say no more than "an avatar": Plum. The gold character is asked for by its own words.
const NO_ONE =
  /^(?:(?:new|another|different|other|next|previous|nice|good|cool|real|actual|cute|proper|first|second|furry|fluffy|3 ?d|one|some|any|same|normal|own|face|head|body|full|plums?|plumb|plump|plume|fire|flame|gold|golden|midianga|character|creature|picture|image|painting|portrait|artwork|art|drawing|number|\d+)\s*)+$/;
const THINGS_AFTER = /^(?:an?|the|some|another)(?:\s+|$)/;

function describedIn(phrase: string): AvatarCommand | undefined {
  let p = plain(phrase)
    .replace(/^(?:hey )?anima /, '')
    .replace(LEAD, '')
    .replace(/\s+(?:please|now|instead|again|for me|and|then)$/, '');
  const becomes = p.match(BECOMES);
  let said: string | undefined;
  if (becomes) said = p.slice(becomes[0].length).replace(/\s+avatar$/, '');
  else {
    // "...a fox avatar", "a fox head avatar", "fox avatar on my face".
    const named = p.match(/^(.*?)\s+avatars?(?: (?:on|for) (?:me|my face|my head|the face))?$/);
    if (!named) return undefined;
    p = named[1];
    // "A mug and a fox avatar": the last thing said.
    said = `${p} `.replace(WANTS, '').replace(/^.* and (?=an? )/, '');
  }
  // "A full body fox avatar", "a fox with a body".
  const WHOLE =
    /^(?:full|whole|entire) body\s+|\s+(?:(?:full|whole|entire) body|with (?:a |the |its )?(?:(?:full|whole|entire) )?body)$/;
  const body = WHOLE.test(said.replace(THINGS_AFTER, '')) || undefined;
  const who = said
    .replace(THINGS_AFTER, '')
    .replace(WHOLE, '')
    .replace(/\s+(?:face|head|character|mask)$/, '')
    .trim();
  if (!who || !/[a-z]{2}/.test(who) || who.split(' ').length > 6 || TALK.test(who) || NO_ONE.test(who))
    return undefined;
  // "Be quiet", "make me look like a mess": only with "a", unless it is one the app knows.
  if (becomes && !THINGS_AFTER.test(said) && !/\bavatar\b/.test(plain(phrase)) && !knownCharacter(who))
    return undefined;
  if (/^(?:mess|star|minute|second|part|picture|video|person|human)\b/.test(who)) return undefined;
  return { kind: 'avatar', character: who, ...(body && { body }) };
}

function ownIn(phrase: string, paintings: string[], props: string[]): AvatarCommand | undefined {
  const p = plain(phrase).replace(/^(?:hey )?anima /, '');
  if (!p || /^(?:call|name|rename|make it|move|swap)\b/.test(p)) return undefined;

  if (NO_BODY.test(p)) return { kind: 'avatar', body: false };
  if (HEAD_ONLY.test(p)) return { kind: 'avatar', plum: true, body: false };
  if (FULL.test(p) || THE_BODY.test(p)) return { kind: 'avatar', plum: true, body: true };

  // "Next avatar", "give me another painting", "switch avatars".
  const ask = '(?:(?:please|show me|show|give me|try|go to|switch to|change to|use|put on|wear) )?(?:the |a |an |my )?';
  if (new RegExp(`^${ask}(?:next|another|different|other) (?:avatar|painting|face)s?(?: please)?$`).test(p))
    return { kind: 'avatar', step: 1 };
  if (/^(?:switch|change|swap) (?:my |the )?(?:avatar|face|painting)s?(?: please)?$/.test(p))
    return { kind: 'avatar', step: 1 };
  if (new RegExp(`^${ask}previous (?:avatar|painting|face)$`).test(p)) return { kind: 'avatar', step: -1 };

  // The painting named, by the longest name that was said in full.
  let at = -1,
    name = '';
  paintings.forEach((own, i) => {
    const n = plain(own);
    if (n && n.length >= name.length && ` ${p} `.includes(` ${n} `)) [at, name] = [i, n];
  });
  // A prop's own name said in full is that prop ("the painting mask"), unless the painting's is longer
  // ("my drawing as a mask" is no prop called just "mask").
  const says = (own: string) =>
    plain(own)
      .split(' ')
      .some((w) => w && !AROUND.has(w));
  if (props.some((own) => says(own) && plain(own).length > name.length && ` ${p} `.includes(` ${plain(own)} `)))
    return undefined;

  // "Avatar 2" counts them as they stand on the camera, Plum first; "painting 2" the paintings alone.
  const numbered = p.match(new RegExp(`\\b(avatar|${PAINTING})s? (?:number )?(\\d+|${NUMBERS.join('|')}|(?:to|too)$)`));
  let rest = p;
  if (name) rest = ` ${p} `.replace(` ${name} `, ' ');
  else if (numbered) {
    const n = /^\d/.test(numbered[2])
      ? Number(numbered[2])
      : /^too?$/.test(numbered[2])
        ? 2
        : NUMBERS.indexOf(numbered[2]) + 1;
    rest = p.replace(numbered[0], ' ');
    at = numbered[1] === 'avatar' ? n - 2 : n - 1;
    if (at >= paintings.length || (at < 0 && numbered[1] !== 'avatar')) return undefined;
  } else if (new RegExp(`\\b(?:${PAINTING})s?\\b`).test(p)) {
    // "My painting": the newest.
    at = paintings.length - 1;
    rest = p.replace(new RegExp(`\\b(?:${PAINTING})s?\\b`), ' ');
  } else return undefined;

  const off = OFF.test(p);
  if (off) rest = rest.replace(/\b(?:remove|take|off|out|away|turn|hide|get|rid|of|no|more)\b/g, ' ');
  if (rest.split(' ').some((w) => w && !AROUND.has(w))) return undefined;
  if (off) return { kind: 'avatar', off: true };
  // "Painting" alone is talk; a painting's own name isn't.
  if (!name && !numbered && !ASKED.test(p) && !WORN.test(p)) return undefined;
  // "Give me a painting" with none yet may be a picture to hold.
  if (at < 0 && !numbered && !WORN.test(p) && !/\bmy\b|^wear\b/.test(p)) return undefined;
  if (numbered && !name && at < 0) return { kind: 'avatar', plum: true };
  return { kind: 'avatar', painting: at };
}
