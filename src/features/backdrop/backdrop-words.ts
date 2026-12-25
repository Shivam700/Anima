// What puts a painting behind the person, out loud: "put my painting behind me", "starry night as the
// background", "put me in my painting", "next background", "take off the background".

// `painting`: its place among the paintings, from 0; -1: a painting, but there is none yet. `step`: the next
// one or the one before. `unknown`: something else as the background ("a beach background").
export type BackdropCommand = { kind: 'backdrop'; painting?: number; step?: 1 | -1; off?: boolean; unknown?: string };

const PAINTING = 'paintings?|portraits?|artworks?|art|drawings?';
const GROUND = '(?:back ?ground|back ?drop)s?';
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

const LEAD =
  /^(?:(?:hey|anima|ok|okay|please|now|and|then|so|actually|yes)\s+)*(?:(?:can|could|would|will) (?:you|i|we)\s+)?(?:please\s+)?/;
const ASK =
  "(?:put|place|stick|set|show me|show|use|add|give me|make|have|get me|bring|try|turn on|switch to|change to|go to|i want|i'd like|i would like|let me have|can i have|i need)";
const MY = '(?:(?:my|the|a|an|this|that|some) )?';

// Where the painting stands in what is said: `(.+)` is which one.
const ON = [
  // "Put my painting behind me", "starry night behind me".
  `(?:${ASK} )?${MY}(.+?) (?:in the back |right )?behind (?:me|us)`,
  // "Use my painting as the background", "make starry night my background".
  `(?:${ASK} )?${MY}(.+?) (?:as|in|on|for|into|to be) ${MY}${GROUND}`,
  `make ${MY}(.+?) (?:my|the) ${GROUND}`,
  // "Change the background to my painting".
  `(?:${ASK}|change|switch|turn|swap|replace) ${MY}(?:real )?${GROUND} (?:to|into|for|with|as|be|like) ${MY}(.+?)`,
  // "Background painting".
  `(?:${ASK} )?${MY}${GROUND} (${PAINTING})`,
  // "Make the background my painting".
  `(?:make|have) ${MY}${GROUND} (?:be )?${MY}(.+?)`,
  // "Put me in my painting", "put me in front of starry night".
  `(?:put|place|show|stick) me (?:in front of|inside|inside of|into|in) ${MY}(.+?)`,
  // "Give me a starry night background", "painting background".
  `(?:${ASK} )?${MY}(.+?) ${GROUND}`,
].map((p) => new RegExp(`^${p}$`));

// Here `(.+)` must be a painting: not "stop the music in the background", "remove the car behind me".
const OFF = [
  new RegExp(
    `^(?:remove|take off|take away|turn off|switch off|hide|get rid of|clear|no more|no|stop) ${MY}(?:(.+) )?${GROUND}(?: off)?$`,
  ),
  new RegExp(`^(?:take|turn|switch) ${MY}(?:(.+) )?${GROUND} (?:off|away)$`),
  new RegExp(`^${GROUND} off$`),
  new RegExp(
    `^(?:(?:${ASK}|go back to|back to|bring back|show me) )?${MY}(?:real|normal|original|actual) ${GROUND}(?: back)?$`,
  ),
  new RegExp(`^(?:remove|take|take off|get rid of|hide) ${MY}(?:(.+?) )?(?:from )?behind (?:me|us)(?: off| away)?$`),
];
const NEXT = new RegExp(
  `^(?:(?:give me|show me|show|try|use|go to|switch to|change to) )?${MY}(?:next|another|different|other|new) ${GROUND}$|^(?:change|switch|swap|give me|turn on|add|i want) ${MY}(?:(?:different|new) )?${GROUND}$`,
);
const BEFORE = new RegExp(`^(?:(?:give me|show me|show|try|go to|switch to) )?${MY}(?:previous|last) ${GROUND}$`);
// "Make the background…" (as my painting): which one is still to come.
const GOES_ON = new RegExp(`^(?:make|set|turn|have) ${MY}${GROUND}(?: (?:as|into|to|be|like|with|the|my|a))*$`);
// A sentence about something else: "there is a car behind me".
const TALK =
  /\b(?:i|i'm|he|she|we|they|it|its|it's|is|are|was|were|be|there|there's|here|here's|what|who|look|someone|somebody|people|because|if|but|so|not|don't)\b/;

const plain = (t: string) =>
  t
    .toLowerCase()
    .replace(/[.,!?“”"]/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

// Which painting those words name. -1: a painting, but there is none. undefined: something else.
function whichOne(words: string, paintings: string[]): number | undefined {
  const name = words.replace(new RegExp(` (?:${PAINTING})$`), '');
  // "My painting": the newest. Before the names, since the app itself calls the first one "painting".
  if (new RegExp(`^(?:(?:own|new|newest|latest|last) )?(?:${PAINTING})$`).test(words)) return paintings.length - 1;
  const named = paintings.findLastIndex((own) => own && [words, name].includes(plain(own)));
  if (named >= 0) return named;
  const numbered = words.match(new RegExp(`^(?:${PAINTING}) (?:number )?(\\d+|${NUMBERS.join('|')})$`));
  if (!numbered) return undefined;
  const at = (/^\d/.test(numbered[1]) ? Number(numbered[1]) : NUMBERS.indexOf(numbered[1]) + 1) - 1;
  return at >= 0 && at < paintings.length ? at : undefined;
}

// Someone else did it: "my mom" put a painting behind me, "who" put that there. Not "can you" put one there.
const SOMEONE =
  /(?:^|\s)(?:i|he|she|they|we|who|it|that|someone|somebody|(?<!\b(?:can|could|would|will) )you|(?:my|the|a|his|her|your|our|their) \w+)(?: (?:just|has|have|had|already|always))?\s*$/i;
export const didBySomeone = (before: string) => SOMEONE.test(before);

export function backdropIn(phrase: string, paintings: string[]): BackdropCommand | undefined {
  const p = plain(phrase)
    .replace(LEAD, '')
    .replace(/(?: (?:please|now|again|instead|and|then|for me))+$/, '');
  if (!new RegExp(`\\bbehind (?:me|us)\\b|\\b${GROUND}\\b|\\bme in`).test(p)) return undefined;
  const off = OFF.map((o) => p.match(o)).find((m) => m && (!m[1] || whichOne(m[1], paintings) !== undefined));
  if (off) return { kind: 'backdrop', off: true };
  if (GOES_ON.test(p)) return undefined;
  if (NEXT.test(p)) return { kind: 'backdrop', step: 1 };
  if (BEFORE.test(p)) return { kind: 'backdrop', step: -1 };
  let other: string | undefined;
  for (const on of ON) {
    const words = p.match(on)?.[1];
    if (!words) continue;
    const painting = whichOne(words, paintings);
    if (painting !== undefined) return { kind: 'backdrop', painting };
    other ??= words;
  }
  // "Give me a beach background": said to be not possible, so that it isn't drawn as a prop, which costs money.
  // "Put a mug behind me" is left to whoever else understands it.
  if (!other || TALK.test(other) || !new RegExp(`\\b${GROUND}\\b`).test(p)) return undefined;
  return new RegExp(`^(?:${ASK}|change|switch|turn|swap|replace)\\b`).test(p)
    ? { kind: 'backdrop', unknown: other }
    : undefined;
}
