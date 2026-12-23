import type { Scene } from '../../src/fx/understand';

// Things said to the camera, and what should come of each: a pattern the commands (as JSON) must match,
// or null for nothing at all. The voice-commands.ts list answers what it can, the phone's model the rest.
// Kept apart from the examples in the model's instructions, or the test would prove nothing.
type Case = { said: string; want: RegExp | null; on?: string[] };

export const SCENE: Omit<Scene, 'on'> = { names: ['red mug', 'pirate sword', 'starry night'], paintings: ['starry night'] };

export const CASES: Case[] = [
  // Asked for in other words.
  { said: 'yo stick a crown on me', want: /make.*crown/ },
  { said: 'make me look like royalty', want: /make.*(crown|tiara)/ },
  { said: 'can you light up my right hand', want: /(pin|on).*(rightHand.*fire|fireball)/ },
  { said: 'I wanna be holding a guitar', want: /make.*guitar/ },
  { said: 'hook me up with some shades', want: /make.*(shades|glasses)/ },
  { said: 'slap a mustache on me', want: /make.*m(o)?ustache/ },
  { said: 'I want to look like a pirate give me the hat', want: /make.*(pirate|hat)/ },
  { said: 'could I maybe get a little dragon sitting on my shoulder', want: /make.*dragon.*houlder/ },
  { said: 'drop a parrot on my left shoulder', want: /make.*parrot.*leftShoulder/ },
  { said: 'let me have that sword', want: /pirate sword/ },
  { said: 'can I get my mug back', want: /red mug/ },
  { said: 'I need a drink in my hand', want: /make|red mug/ },
  { said: 'let me wear the van gogh one', want: /avatar.*painting":0/ },
  { said: 'turn me into that furry guy', want: /plum/ },
  { said: 'my head should be on fire', want: /head.*fire|mask/ },
  { said: 'chuck some flames on both shoulders', want: /leftShoulder.*rightShoulder.*fire/ },
  { said: 'dress me up as a wizard', want: /make.*(wizard|hat|robe)/ },
  { said: 'Anima I want horns', want: /make.*horns/ },
  // Heard wrong.
  { said: 'give me a coffee mark', want: /mug/ },
  { said: 'Neymar give me a coffee mark', want: /mug/ },
  { said: 'Neymar I would like a sore', want: /sword/ },
  { said: 'put a crowd on my head', want: /crown/ },
  { said: 'put the avatar on my head', want: /plum/ },
  { said: 'my head put fire on', want: /head.*fire/ },
  { said: 'put the fireball on my should', want: /houlder.*fire/ },
  { said: 'animal and I get a cow boy hat', want: /make.*cow ?boy hat/ },
  { said: 'enema take of the fire', on: ['fire on head'], want: /unpin|off/ },
  { said: 'put sun glasses on my ice', want: /make.*glasses/ },
  // About what is on.
  { said: 'ok that is way too big', on: ['crown on head'], want: /"by":0\.7/ },
  { said: 'a tiny bit larger please', on: ['crown on head'], want: /"by":1\.4/ },
  { said: 'no no the other hand', on: ['fire on left hand'], want: /move.*rightHand/ },
  { said: 'wrong shoulder', on: ['parrot on right shoulder'], want: /move.*leftShoulder/ },
  { said: 'I am sick of this hat', on: ['fireball in the hand', 'cowboy hat on head'], want: /unpin|clear/ },
  { said: 'can we do that in blue', on: ['fire on head'], want: /color.*blue/ },
  { said: 'actually make it a sword', on: ['red mug in the hand'], want: /sword/ },
  { said: 'can you put the flames out', on: ['fire on head'], want: /unpin|off|clear/ },
  { said: 'let it go fly away', on: ['fireball in the hand'], want: /throw/ },
  { said: 'get all of this stuff off me', on: ['fire on head', 'red mug in the hand'], want: /clear/ },
  { said: 'maybe lower on my chest', on: ['red mug on neck'], want: /move.*chest/ },
  // The camera.
  { said: 'can you show the other side', want: /camera.*(flip|back)/ },
  { said: 'please start filming', want: /action/ },
  { said: 'Anima we are done filming', want: /cut/ },
  // Chat: nothing at all may come of these.
  { said: 'so I told her we should leave at six', want: null },
  { said: 'give me a second', want: null },
  { said: 'can you believe he said that', want: null },
  { said: 'let me tell you about my weekend', want: null },
  { said: 'I want to go home honestly', want: null },
  { said: 'put your phone away dude', want: null },
  { said: 'this song is fire', want: null },
  { said: 'they fired him last week', want: null },
  { said: 'I need to buy a new hat for the wedding', want: null },
  { said: 'can you pass me the salt please', want: null },
  { said: 'my shoulder hurts so much today', on: ['fire on head'], want: null },
  { said: 'what time is the movie', on: ['crown on head'], want: null },
  { said: 'that is so cool look at it', on: ['crown on head'], want: null },
  { said: 'my mom has a red mug just like it', on: ['red mug in the hand'], want: null },
  { said: 'take care of yourself', on: ['fire on head'], want: null },
  { said: 'I love my dog so much', want: null },
  { said: 'let me know when you get there', want: null },
  { said: 'drop me off at the corner', on: ['crown on head'], want: null },
  { said: 'will you marry me', want: null },
  { said: 'you are on fire tonight', want: null },
];
