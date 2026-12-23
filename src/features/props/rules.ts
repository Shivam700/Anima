// Props and fire: what is in the hand, what is on the body, and what is being made. No React, no Expo and
// no camera in here.
import type { Host } from '@/shared/host';
import { makeId } from '@/shared/ids';
import { eachPlace, isAmong, placeLabel, type Place } from '@/shared/places';
import { labelOf, wholePicture } from '@/shared/things';
import type { MakeCommand, PropCommand, Thing } from './commands';
import { fireColors } from './fire-colors';
import { holdFor, isKnownThing, isModel, modelBase, modelFor, modelName, MODELS, restsOn, sizeFor } from './prop-size';

// `thing`: 'fire', a 3D model, or a picture as the camera reads it. `source`: the prop it is ('' for fire).
type What = { thing: string; colors: string; source: string };
type Sized = What & { size: number };
// On a part of the body.
export type Worn = Sized & { id: string; place: Place };
export type MakeStep = 'checking' | 'drawing' | 'cutting';
// A failure with a message meant for the person.
export class MakeError extends Error {}

export type PropsParts = {
  // Draws a prop from its name. This costs money, so it is never tried again by itself.
  draw: (name: string, onStep: (step: MakeStep) => void) => Promise<{ picture: string; saved: string }>;
  // What a name heard wrong was meant to be. null: it makes no sense.
  meantBy: (name: string, where?: string) => Promise<string | null>;
  // Adds a new prop to the person's own; resolves with its lasting address.
  keep: (picture: string) => Promise<string>;
  // Something was made out as other words than those heard: they are read afresh.
  hearAgain: (words: string, was: MakeCommand) => void;
  // A picture on the face is worn as a mask, which is not for the props to do.
  mask: { wear: (source: string, saved: string) => void; takeOff: () => void };
};

// The most that can be on at once; the first one put on makes way.
const MAX_WORN = 8;
const MOST_AT_ONCE = 2;
// How long after asking for a thing a place said on its own ("on my shoulder") is about that thing.
const LATE_MS = 6000;
const clampSize = (size: number) => Math.min(3, Math.max(0.4, size));
const isThing = (thing: Thing) => !!(thing.fire || thing.name || thing.index);
const onPlaces = (places: Place[]) => `on your ${places.map(placeLabel).join(' and ')}`;
const NO_SUCH = 'No prop by that name yet: say “give me a mug” and I’ll make one.';

export function createProps(host: Host, { draw, meantBy, keep, hearAgain, mask }: PropsParts) {
  const painted = (color?: string) => fireColors(color, host.things().paintings.at(-1)?.sample);
  // In the hand: a prop (`held`: which; `heldUri`: what the camera reads, a moment later), or a fireball.
  let held: string | null = null;
  let heldUri = '';
  let fireball = false;
  let ballColors = painted();
  let handSize = 1;
  // On the body, the last one put on (what "it" means) at the end.
  let worn: Worn[] = [];
  // "It" is in the hand, or on the body; and when it was asked for.
  let latest: { where: 'hand' | 'body'; at: number } = { where: 'hand', at: 0 };
  // Props being made, by name; `want`: where each goes, which can change while it is made.
  const jobs = new Map<string, { want: MakeCommand; at: number; size?: number; dropped?: boolean }>();
  let making: { name: string; step: MakeStep }[] = [];
  let holds = 0;

  function setWorn(next: Worn[]) {
    worn = next;
    host.changed();
  }
  function setMaking(next: typeof making) {
    making = next;
    host.changed();
  }
  const notMaking = (name: string) => setMaking(making.filter((m) => m.name !== name));
  const asked = (where: 'hand' | 'body') => (latest = { where, at: Date.now() });

  // Everything that can be asked for by name: the app's own 3D props, the person's props, then their paintings.
  function all() {
    const { props, names, paintings } = host.things();
    return {
      uris: [...MODELS.map((m) => `model:${m}`), ...props, ...paintings.map((p) => p.uri)],
      names: [...MODELS, ...names, ...paintings.map((p) => p.name ?? '')],
    };
  }
  const label = (uri: string) => (isModel(uri) ? modelName(uri) : labelOf(uri, host.things()));
  const thingLabel = (source: string) => (source ? label(source) : 'Fire');
  // From its name; fire ('') has its own.
  const usualSize = (source: string, place: Place) => (source ? sizeFor(label(source), place, isModel(source)) : 1);

  // The prop a command means: by its number on the Collection tab ("prop 1"), or the newest with
  // that name ("the red mug").
  function meant(command: Thing, said: string) {
    if (command.index) return host.things().props[command.index - 1];
    if (command.name) {
      const { uris, names } = all();
      // A picture called "coffee mug" gives way to the 3D mug, unless it is asked for as "my coffee mug".
      const mine = said.toLowerCase().includes(`my ${command.name}`);
      return (!mine && modelFor(command.name)) || uris[names.lastIndexOf(command.name)];
    }
    return undefined;
  }
  // "The mug" is also the blue one, or a picture of one.
  const isSame = (source: string, other?: string) =>
    source === other ||
    (!!source &&
      !!other &&
      isModel(other) &&
      modelBase(isModel(source) ? source : (modelFor(label(source)) ?? '')) === modelBase(other));
  const isMeant = (what: What, thing: Thing, said: string) =>
    thing.fire ? !what.source : isSame(what.source, meant(thing, said));

  // Holding a prop: the camera is given a saved copy of the picture.
  async function hold(uri: string | null) {
    const ask = ++holds;
    held = uri;
    if (!uri) heldUri = '';
    host.changed();
    if (!uri) return;
    fireball = false;
    if (isModel(uri)) {
      handSize = sizeFor(modelName(uri), 'hand', true);
      heldUri = uri;
      return;
    }
    const { uris, names } = all();
    handSize = sizeFor(names[uris.indexOf(uri)] ?? '', 'hand');
    try {
      const saved = await (host.things().props.includes(uri) ? host.saved(uri) : wholePicture(uri));
      // Unless something else went in the hand meanwhile.
      if (ask === holds) heldUri = saved;
      host.changed();
    } catch {
      host.say('That prop could not be used. Try another.');
    }
  }
  function emptyHand() {
    fireball = false;
    void hold(null);
  }
  // Drawn on the phone, so it is there at once: in the colour asked for, else the colours of the
  // newest painting, else natural fire.
  function lightFireball(color?: string) {
    ballColors = painted(color);
    void hold(null);
    fireball = true;
    handSize = 1;
    asked('hand');
    host.changed();
    host.say(color ? `Your ${color} fireball: raise your hand.` : 'Fireball: raise your hand.');
  }
  // In the hand that is raised, the way "give me a fireball" and "hold the mug" do it.
  async function putInHand(what: What, colors?: string) {
    if (what.source) {
      await hold(what.source);
      host.say(`Holding ${label(what.source)}.`);
    } else {
      lightFireball();
      if (colors !== undefined) ballColors = colors;
      host.changed();
    }
  }

  // The picture of a prop as the camera reads it, or fire.
  async function thingFor(thing: Thing, said: string): Promise<What | null> {
    if (thing.fire) return { thing: 'fire', colors: painted(thing.color), source: '' };
    const uri = meant(thing, said);
    if (!uri) return null;
    if (isModel(uri)) return { thing: uri, colors: '', source: uri };
    const picture = await (host.things().props.includes(uri) ? host.saved(uri) : wholePicture(uri));
    return { thing: picture, colors: '', source: uri };
  }
  // Puts things on the body: one thing on a part at a time.
  function putOn(places: Place[], what: What, sized: (place: Place) => number) {
    const add = eachPlace(places, !what.source).map((place) => ({
      thing: what.thing,
      colors: what.colors,
      source: what.source,
      place,
      size: clampSize(sized(place)),
      id: makeId(),
    }));
    setWorn([...worn.filter((w) => !isAmong(w.place, places)), ...add].slice(-MAX_WORN));
    asked('body');
  }
  const change = (id: string, to: Partial<Worn>) => setWorn(worn.map((w) => (w.id === id ? { ...w, ...to } : w)));

  // What "it" is: the last thing asked for, in the hand or on the body.
  function it(): { where: 'hand'; what: Sized } | { where: 'body'; what: Worn } | null {
    const last = worn.at(-1);
    const inHand =
      held && heldUri
        ? { thing: heldUri, colors: '', source: held, size: handSize }
        : fireball
          ? { thing: 'fire', colors: ballColors, source: '', size: handSize }
          : null;
    if (inHand && (latest.where === 'hand' || !last)) return { where: 'hand', what: inHand };
    return last ? { where: 'body', what: last } : null;
  }
  function cantPlace(unknown: { part: string; nearest?: string }) {
    host.say(
      unknown.nearest
        ? `I can’t follow your ${unknown.part}. Try your ${unknown.nearest}.`
        : 'I can only put things on you: try your head, shoulder or hand.',
    );
  }

  // "Give me a mug" and there is none: its picture is made while the camera and voice carry on, then it
  // goes where it was asked for. From then on it is a prop like any other.
  async function make(command: MakeCommand) {
    if (command.unknown) return cantPlace(command.unknown);
    const { name } = command;
    if (command.camera) host.turnTo(command.camera);
    // One the app has in 3D ("a blue mug") is there at once, and free.
    const model = modelFor(name);
    if (model) return placeMade(command, model, model);
    const running = jobs.get(name);
    if (running) {
      // Asked for again: the same one, wherever was said last.
      jobs.set(name, { ...running, want: command, dropped: false });
      if (running.dropped) setMaking([...making, { name, step: 'drawing' }]);
      return;
    }
    if (jobs.size >= MOST_AT_ONCE) return host.say('Two at a time: ask again when one is ready.');
    jobs.set(name, { want: command, at: Date.now() });
    host.say('');
    const known = command.sure || isKnownThing(name);
    const began = Date.now();
    const log = (step: string) => host.log(`[make] ${name}: ${step} at ${Date.now() - began} ms`);
    log(known ? 'drawing' : 'checking');
    setMaking([...making, { name, step: known ? 'drawing' : 'checking' }]);
    try {
      if (!known) {
        const right = await meantBy(name, command.onFace ? 'face' : command.places?.map(placeLabel).join(' and '));
        log(`checked, ${right ?? 'nothing fits'}`);
        const job = jobs.get(name);
        if (!job || job.dropped || !right) {
          jobs.delete(name);
          notMaking(name);
          if (!right && !job?.dropped) host.say(`I heard “${name}”, but don’t know what that is. Say it again?`);
          return;
        }
        if (right !== name) {
          // Heard right this time: it may be a prop already there, fire, or being made. Asked for afresh.
          jobs.delete(name);
          notMaking(name);
          return hearAgain(right, job.want);
        }
      }
      const { picture, saved } = await draw(name, (step) => {
        log(step);
        setMaking(making.map((m) => (m.name === name ? { ...m, step } : m)));
      });
      log('ready');
      const uri = await keep(picture);
      const job = jobs.get(name);
      if (job && !job.dropped) placeMade(job.want, uri, saved, job.size);
      else host.say(`Your ${name} is in your props.`);
    } catch (problem) {
      host.log(`[make] ${name}: ${String(problem)}`);
      if (!jobs.get(name)?.dropped)
        host.say(`Couldn’t make “${name}”. ${problem instanceof MakeError ? problem.message : 'Ask again to retry.'}`);
    }
    jobs.delete(name);
    notMaking(name);
  }
  // The new prop, put where it was asked for.
  function placeMade(want: MakeCommand, uri: string, saved: string, times = 1) {
    const sized = (place: Place) => times * sizeFor(want.name, place, isModel(uri));
    const what = { thing: saved, colors: '', source: uri };
    const current = want.swap ? it() : null;
    if (want.onFace && isModel(uri)) {
      putOn(['nose'], what, sized);
      host.say(`Your ${want.name}, on your face.`);
    } else if (want.onFace) {
      mask.wear(uri, saved);
      host.say(`Your ${want.name}, on your face.`);
    } else if (current?.where === 'body') {
      change(current.what.id, { ...what, size: sized(current.what.place) });
      asked('body');
      host.say(`Your ${want.name} instead.`);
    } else if (want.places) {
      putOn(want.places, what, sized);
      host.say(`Your ${want.name}, ${onPlaces(want.places)}.`);
    } else {
      fireball = false;
      held = uri;
      heldUri = saved;
      handSize = sized('hand');
      asked('hand');
      host.changed();
      host.say(`Here’s your ${want.name}. Hold up your hand.`);
    }
  }
  // "On my shoulder", "make it bigger", "take it off" while the last thing asked for is still being
  // made: it is what "it" means. False: something else is meant.
  function redirect(command: Extract<PropCommand, { kind: 'move' | 'size' | 'color' | 'unpin' }>) {
    const last = [...jobs].findLast(([, job]) => !job.dropped);
    if (!last || last[1].at < latest.at) return false;
    const [name, job] = last;
    if (command.kind === 'color') {
      host.say(`Your ${name} is already being drawn. Say “give me a ${command.color} ${name}” for another.`);
      return true;
    }
    if (isThing(command)) return false;
    if (command.kind === 'size' || command.kind === 'unpin') {
      if (command.places) return false;
      if (command.kind === 'size') jobs.set(name, { ...job, size: clampSize((job.size ?? 1) * command.by) });
      else {
        jobs.set(name, { ...job, dropped: true });
        notMaking(name);
      }
      host.say(command.kind === 'unpin' ? 'OK, never mind.' : command.by > 1 ? 'Bigger.' : 'Smaller.');
      return true;
    }
    if (command.unknown) {
      cantPlace(command.unknown);
      return true;
    }
    const hand = command.places[0] === 'hand';
    const places = hand
      ? undefined
      : command.also
        ? [...new Set([...(job.want.places ?? []), ...command.places])]
        : command.places;
    jobs.set(name, { ...job, want: { ...job.want, places, onFace: undefined, swap: undefined } });
    host.say(`Your ${name} will go ${onPlaces(places ?? ['hand'])}.`);
    return true;
  }

  // Things on parts of the body: put on, moved, swapped, resized, coloured, taken off. `said`: the words.
  async function dress(command: PropCommand, said: string) {
    const current = it();
    if (command.kind !== 'pin' && command.kind !== 'swap' && redirect(command)) return;
    if (command.kind === 'pin') {
      if (command.unknown) return cantPlace(command.unknown);
      const what = command.unnamed ? null : await thingFor(command, said);
      if (!what) return host.say(NO_SUCH);
      if (command.camera) host.turnTo(command.camera);
      // "Put the fireball on my right hand": the one being held goes there. ("Put fire on …" is another.)
      const which = [...said.matchAll(/\b(\w+) (?:fire ?balls?|fire|flames?)\b/gi)].at(-1)?.[1];
      if (command.fire && fireball && /^(the|my|this|that)$/i.test(which ?? '')) emptyHand();
      putOn(command.places, what, (place) => usualSize(what.source, place));
      host.say(`${thingLabel(what.source)} ${onPlaces(command.places)}.`);
    } else if (command.kind === 'move') {
      // A place said on its own only means something just after asking for a thing.
      if (command.late && Date.now() - latest.at > LATE_MS) return;
      if (command.unknown) return cantPlace(command.unknown);
      const named = isThing(command) ? worn.findLast((w) => isMeant(w, command, said)) : undefined;
      const from = named ? { where: 'body' as const, what: named } : current;
      if (!from || (isThing(command) && !named && !isMeant(from.what, command, said))) {
        return host.say('Nothing to move yet: say “put fire on my head”.');
      }
      const leave = () => {
        if (from.where === 'body') setWorn(worn.filter((w) => w.id !== from.what.id));
      };
      if (command.places[0] === 'hand') {
        if (!command.also) leave();
        await putInHand(from.what, from.what.colors);
        return;
      }
      // As much bigger or smaller than usual as it was where it comes from.
      const times = from.what.size / usualSize(from.what.source, from.where === 'hand' ? 'hand' : from.what.place);
      if (!command.also) {
        if (from.where === 'hand') emptyHand();
        else leave();
      }
      const { source } = from.what;
      putOn(command.places, from.what, (place) => times * usualSize(source, place));
      host.say(`${thingLabel(source)} ${onPlaces(command.places)}.`);
    } else if (command.kind === 'swap') {
      const what = await thingFor(command, said);
      if (!what) return host.say(NO_SUCH);
      if (!current || current.where === 'hand') await putInHand(what, what.source ? undefined : what.colors);
      else {
        change(current.what.id, { ...what, size: usualSize(what.source, current.what.place) });
        asked('body');
        host.say(`${thingLabel(what.source)} instead.`);
      }
    } else if (command.kind === 'size') {
      const those = (w: Worn) => (command.places ? isAmong(w.place, command.places) : isMeant(w, command, said));
      const some = (command.places || isThing(command)) && worn.some(those);
      if (!some && !current) return host.say('Nothing to change yet: say “put fire on my head”.');
      if (!some && current?.where === 'hand') handSize = clampSize(handSize * command.by);
      else {
        const which = some ? those : (w: Worn) => current?.where === 'body' && w.id === current.what.id;
        worn = worn.map((w) => (which(w) ? { ...w, size: clampSize(w.size * command.by) } : w));
      }
      host.changed();
      host.say(command.by > 1 ? 'Bigger.' : 'Smaller.');
    } else if (command.kind === 'color') {
      const colors = fireColors(command.color);
      if (current && isModel(current.what.source)) {
        const other = modelFor(`${command.color} ${modelName(modelBase(current.what.source))}`);
        if (!other) return host.say(`I don’t have that in ${command.color}.`);
        if (current.where === 'hand') held = heldUri = other;
        else change(current.what.id, { thing: other, source: other });
        host.changed();
        return host.say(`${modelName(other)[0].toUpperCase()}${modelName(other).slice(1)}.`);
      }
      if (current?.what.source) return host.say('Only fire and the 3D props can change color.');
      if (current?.where === 'hand') ballColors = colors;
      else if (current) worn = worn.map((w) => (w.source ? w : { ...w, colors }));
      else return host.say('Nothing to color yet: say “give me a fireball”.');
      host.changed();
      host.say(`${command.color[0].toUpperCase()}${command.color.slice(1)} fire.`);
    } else {
      // Off: from the parts named, or the last thing put on.
      const { places } = command;
      if (!places && !current) {
        mask.takeOff();
        return host.say('');
      }
      // A mask is worn on the face, which "off my head" can mean too.
      const masked = places?.includes('head') && !worn.some((w) => w.place === 'head');
      if (places?.some((p) => /hand/i.test(p)) || (!places && current?.where === 'hand')) emptyHand();
      if (places) setWorn(worn.filter((w) => !isAmong(w.place, places)));
      else if (current?.where === 'body') setWorn(worn.filter((w) => w.id !== current.what.id));
      if (masked) mask.takeOff();
      host.say('');
    }
  }

  return {
    all,
    label,
    meant,
    isSame,
    it,
    make,
    dress,
    hold,
    lightFireball,
    held: () => held,
    fireball: () => fireball,
    worn: () => worn,
    making: () => making,
    isMaking: () => jobs.size > 0,
    isLatestInHand: () => latest.where === 'hand',
    // "Hold the red mug".
    async take(uri: string) {
      await hold(uri);
      asked('hand');
      host.say(`Holding ${label(uri)}.`);
    },
    // A 3D prop "on my face" stands on the nose.
    putOnNose: (uri: string) => putOn(['nose'], { thing: uri, colors: '', source: uri }, () => 1),
    // One of the app's 3D props, tapped in the drawer: where such a thing goes, or away again.
    pick(model: string, on: boolean) {
      const uri = `model:${model}`,
        place = restsOn(model);
      if (on) {
        if (held && modelBase(held) === uri) void hold(null);
        setWorn(worn.filter((w) => modelBase(w.source) !== uri));
      } else if (place && place !== 'face') putOn([place], { thing: uri, colors: '', source: uri }, () => 1);
      else void hold(uri);
    },
    // The fire that "throw it" throws; its way out is the camera's to draw. null: there is none.
    toThrow(): { gone: () => void } | null {
      const lit = worn.findLast((w) => !w.source);
      if (fireball)
        return {
          gone() {
            fireball = false;
            host.changed();
          },
        };
      return lit ? { gone: () => setWorn(worn.filter((w) => w.id !== lit.id)) } : null;
    },
    // Every fire, wherever it is.
    putOut() {
      fireball = false;
      // A saved fireball picture held in the hand is "the fireball" too.
      if (held && /\bfire ?ball/i.test(label(held))) void hold(null);
      setWorn(worn.filter((w) => w.source));
    },
    // That prop wherever it is, or without one every prop. Whether there was one to take off.
    takeOff(uri?: string) {
      const inHand = held !== null && (!uri || isSame(held, uri));
      const onBody = !!uri && worn.some((w) => isSame(w.source, uri));
      if (inHand) void hold(null);
      setWorn(worn.filter((w) => (uri ? !isSame(w.source, uri) : !w.source)));
      return inHand || onBody;
    },
    // What is being made is no longer to be put on. It is paid for, so it is kept among the props.
    dropMaking() {
      for (const [name, job] of jobs) jobs.set(name, { ...job, dropped: true });
      setMaking([]);
    },
    clear() {
      emptyHand();
      setWorn([]);
    },
    // For the camera.
    draw() {
      const { props, names } = host.things();
      // How the phone should hold a prop: by its handle, its loops, its grip. (A 3D one knows.)
      const grip = (source: string) => holdFor(names[props.indexOf(source)] ?? '');
      return {
        effects: heldUri ? (['prop'] as const) : fireball ? (['fireball'] as const) : [],
        prop: heldUri ? `${heldUri}#hold=${held ? grip(held) : 'auto'}` : undefined,
        fireColors: ballColors,
        handSize,
        pins: JSON.stringify(
          worn.map(({ id, place, thing, colors, size, source }) => ({
            id,
            place,
            thing,
            colors,
            size,
            hold: grip(source),
          })),
        ),
      };
    },
  };
}
