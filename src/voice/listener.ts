// Listens to the running words and does what they ask, once each. The phrase list (voice-commands.ts) answers
// what it knows at once; the rest goes to the phone's language model (understand.ts), or the screen says why
// nothing happened. It is handed the camera, the screen and the model.
import { isSpokenTo, unsure, worthAsking, type Scene, type Understood } from './understand';
import {
  carryUsed,
  findCommands,
  hasWake,
  isAsking,
  unfinished,
  waitFor,
  whyNothing,
  type VoiceCommand,
} from './voice-commands';

// How long the words must stay the same before something is made: it costs money.
const SURE_MS = 1300;
// How long to wait for the rest of a phrase that may go on.
const MORE_MS = 700;
// How soon the phone's language model is asked what was meant by words the phrase list doesn't know, or
// without it, why nothing happened is said; and for how long after asking a thing's name alone will do.
const UNDERSTAND_MS = 700;
const EXPLAIN_MS = 1800;
const AGAIN_MS = 12_000;
// The same command again within this time is the same words, rewritten. ("Bigger, bigger" is meant.)
const SAME_MS = 4000;
const SAME_SIZE_MS = 900;

export type ListenerParts = {
  // What can be asked for by name, and what is on the person.
  known: () => Scene;
  obey: (command: VoiceCommand, said: string) => Promise<void>;
  say: (text: string) => void;
  // The words on the screen; `understood`: something came of them.
  heard: (words: string, understood?: boolean) => void;
  // The app was spoken to: lights up for that long.
  glow: (ms: number) => void;
  // Something was understood: no need to show what to say any more.
  gotIt: () => void;
  // The phone's language model: whether it can be asked, and asking it.
  modelState: () => 'ready' | 'off' | 'loading' | 'missing';
  understand: (said: string, scene: Scene) => Promise<Understood | null>;
  // Apple Intelligence is turned off. Whether that was new to the person, and so was said.
  tellModelOff: () => boolean;
  log: (text: string) => void;
};

type Timer = ReturnType<typeof setTimeout>;

export function createListener(parts: ListenerParts) {
  const transcript = { segment: -1, used: 0, text: '' };
  // Words that may go on ("give me a fire…"), held back briefly for the rest.
  let waiting: { text: string; timer: Timer } | null = null;
  let explain: Timer | null = null;
  // When something was last asked for, and last done; and the last command, so as not to do it twice.
  let lastAsk = 0;
  let lastDone = 0;
  let lastCommand = { key: '', at: 0 };
  // The language model is working out what was meant (one question at a time).
  let thinking = false;

  const justAsked = () => Date.now() - lastAsk < AGAIN_MS;

  // The transcript so far. `segment` goes up each time recognition starts a new one.
  function hear(text: string, segment: number) {
    if (waiting?.text === text && segment === transcript.segment) return;
    if (segment !== transcript.segment) {
      // A new stretch of speech: finish reading the last one first.
      if (waiting) read(waiting.text, true);
      if (explain && transcript.text) workOut();
      Object.assign(transcript, { segment, used: 0, text: '' });
    }
    // The recognizer may have rewritten the words already used ("Give me fire" becomes "Oh give
    // me a fireball"): find where the new ones start, or a command would be cut in half.
    transcript.used = carryUsed(transcript.text, transcript.used, text);
    transcript.text = text;
    if (waiting) clearTimeout(waiting.timer);
    waiting = null;
    // "Give me a fire…" may be about to become "fireball", "put fire on…" to name a place: wait a
    // moment for the rest.
    // Something to be made is paid for: wait until the words have settled.
    const { names, paintings } = parts.known();
    const wait = waitFor(text, transcript.used, names, justAsked(), paintings);
    if (isAsking(text.slice(transcript.used))) lastAsk = Date.now();
    const more = !!wait || unfinished(text);
    if (more) {
      const timer = setTimeout(
        () => {
          waiting = null;
          read(text, true);
        },
        wait === 'make' ? SURE_MS : MORE_MS,
      );
      waiting = { text, timer };
    }
    read(text, !more);
    // Nothing came of it: see what was meant, or say why.
    if (explain) clearTimeout(explain);
    explain = setTimeout(workOut, parts.modelState() === 'ready' ? UNDERSTAND_MS : EXPLAIN_MS);
  }

  // Does what the new words in the transcript ask for. `settled`: the last phrase is finished.
  function read(text: string, settled: boolean) {
    const from = transcript.used;
    const { names, paintings } = parts.known();
    const { commands, used } = findCommands(text, from, settled, names, true, justAsked(), paintings);
    if (commands.length)
      parts.log(`[voice] "${text.slice(from)}" → ${JSON.stringify(commands)} names=${JSON.stringify(names)}`);
    const asked = text.slice(from, used);
    // What was heard, on screen, so a word heard wrong can be told from one not understood.
    if (commands.length) parts.heard(asked, true);
    else parts.heard(text.slice(used));
    transcript.used = used;
    if (commands.length) {
      parts.glow(700);
      parts.gotIt();
    } else if (hasWake(text.slice(from))) parts.glow(2500);
    // Something came of it, but maybe not what was meant ("a crowd on my head"): ask first.
    const doubt = commands.length && !thinking && parts.modelState() === 'ready' ? unsure(commands, asked) : undefined;
    if (doubt) void ask(asked, () => doubt === 'list' && act(commands, text));
    else act(commands, text);
  }

  function act(commands: VoiceCommand[], said: string) {
    for (const command of commands) {
      // A rewritten transcript can bring back a command already done: once is enough.
      const key = JSON.stringify(command),
        now = Date.now();
      if (key === lastCommand.key && now - lastCommand.at < (command.kind === 'size' ? SAME_SIZE_MS : SAME_MS))
        continue;
      lastCommand = { key, at: now };
      lastDone = now;
      void parts.obey(command, said).catch(() => parts.say('That didn’t work. Try again.'));
    }
  }

  // The speaker paused, and some of what was said led to nothing.
  function workOut() {
    explain = null;
    // Understood, and only waiting for more words.
    if (waiting) return;
    if (thinking) {
      explain = setTimeout(workOut, 300);
      return;
    }
    const { text, used } = transcript;
    void ask(text.slice(used), () => {
      const { names, paintings } = parts.known();
      const why = whyNothing(text, used, names, paintings);
      if (why && transcript.text === text) parts.say(why);
    });
  }

  // Asks the phone's language model what was meant and does it. `otherwise`: when it can't tell.
  async function ask(said: string, otherwise: () => void) {
    const state = parts.modelState();
    const known = parts.known();
    if (state !== 'ready' || !worthAsking(said, known)) {
      if (!(state === 'off' && isSpokenTo(said) && parts.tellModelOff())) otherwise();
      return;
    }
    const at = Date.now(),
      { text, segment } = transcript;
    thinking = true;
    const understood = await parts.understand(said, known);
    thinking = false;
    parts.log(`[understand] ${Date.now() - at} ms "${said}" → ${JSON.stringify(understood)}`);
    // Something else was asked for and done meanwhile.
    if (lastDone > at) return;
    if (!understood) return otherwise();
    if (understood.costs) return parts.say(`Say “Anima, ${understood.phrase}” and I’ll make one.`);
    const same = transcript.segment === segment;
    // Paid for, so only if nothing was added to what was said: the whole of it is asked about next.
    if (same && transcript.text !== text && understood.commands.some((c) => c.kind === 'make')) return;
    if (same) transcript.used = Math.max(transcript.used, carryUsed(text, text.length, transcript.text));
    parts.heard(understood.phrase, true);
    parts.glow(700);
    parts.gotIt();
    act(understood.commands, understood.phrase);
  }

  return {
    hear,
    // Drops what is still waiting to be read.
    quiet() {
      if (waiting) clearTimeout(waiting.timer);
      if (explain) clearTimeout(explain);
      waiting = null;
      explain = null;
    },
  };
}
