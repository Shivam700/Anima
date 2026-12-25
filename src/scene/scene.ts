// What is on the person, all features together, and what each command does to it. It gives every command to
// the feature it is for, and settles what is between them: one thing on the head at a time. No React, no
// Expo and no camera in here, so that tests/ can say a phrase and see what the camera would draw.
import type { Found } from '@/features/avatar/characters';
import { createAvatar, type AvatarParts } from '@/features/avatar/rules';
import { createBackdrop } from '@/features/backdrop/rules';
import { isModel, modelFor } from '@/features/props/prop-size';
import { createProps, type PropsParts } from '@/features/props/rules';
import { FEATURES, type Feature } from '@/features/registry';
import { createWearables } from '@/features/wearables/rules';
import type { Camera, Host } from '@/shared/host';
import { placeLabel } from '@/shared/places';
import type { Things } from '@/shared/things';
import { findCommands, type VoiceCommand } from '@/voice/voice-commands';

type On = Extract<VoiceCommand, { kind: 'on' }>;
type Off = Extract<VoiceCommand, { kind: 'off' }>;
type Avatar = Extract<VoiceCommand, { kind: 'avatar' }>;
type Behind = Extract<VoiceCommand, { kind: 'backdrop' }>;

export type SceneParts = Pick<Host, 'things' | 'say' | 'saved' | 'log'> &
  Pick<PropsParts, 'draw' | 'meantBy' | 'keep'> &
  Pick<AvatarParts, 'design' | 'characters'> & {
    // Which features are switched on (src/features/registry.ts).
    isOn: (feature: Feature) => boolean;
    keepCharacter: AvatarParts['keep'];
    // A prop or a painting gets a name.
    nameProp: (uri: string, name: string) => Promise<void>;
    namePainting: (at: number, name: string) => void;
    // The props' names, with those still missing found first (a few seconds).
    allNames: () => Promise<string[]>;
    // The fire face's picture; '' until it is loaded.
    fireFace: () => string;
    // The fireball flies off.
    throwFire: () => Promise<void>;
    // Lets the person add a painting from their photos: its address, or null.
    pickPainting: () => Promise<string | null>;
    record: () => void;
    stop: () => void;
    isRecording: () => boolean;
    // Something was asked for that shows the person knows how.
    knowsHow: () => void;
  };

const NO_PROPS = 'No props yet: add one on the Collection tab.';
const NO_PAINTING = 'No painting yet: add one on the Collection tab.';
const NO_MASK = 'No mask in your props yet: add one on the Collection tab.';

export function createScene(parts: SceneParts) {
  const { things, say } = parts;
  let camera: Camera = 'front';
  const listeners = new Set<() => void>();
  // What is on, as it was when everybody was last told. Several changes at once are told as one.
  let shown: ReturnType<typeof show> | undefined;
  let telling = false;
  function changed() {
    if (telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      shown = show();
      for (const tell of listeners) tell();
    });
  }
  function turnTo(to: Camera) {
    camera = to;
    changed();
  }
  const host: Host = { ...parts, turnTo, changed };

  const wearables = createWearables(host, { takeOver: () => avatar.takeOff() });
  const avatar = createAvatar(host, { ...parts, keep: parts.keepCharacter, takeOver: () => wearables.bare() });
  const backdrop = createBackdrop(host);
  const props = createProps(host, {
    ...parts,
    mask: { wear: wearables.wearMade, takeOff: wearables.bare },
    hearAgain(meant, was) {
      const { names, paintings } = known();
      const where = was.onFace
        ? ' on my face'
        : was.places
          ? ` on ${was.places.map((p) => `my ${placeLabel(p)}`).join(' and ')}`
          : '';
      const words = `${where ? 'put' : 'give me'} a ${meant}${where}`;
      const [asked] = findCommands(words, 0, true, names, true, false, paintings).commands;
      void obey(
        asked?.kind === 'make'
          ? { ...asked, sure: true, swap: was.swap }
          : (asked ?? { ...was, name: meant, sure: true }),
        meant,
      );
    },
  });

  // The names that can be said: everything's, and the paintings' alone. The same lists until the person has
  // something else, since the phone starts listening afresh when the words to expect change.
  let named: { of: Things; names: string[]; paintings: string[] } | undefined;
  function known() {
    const has = things();
    if (named?.of !== has)
      named = { of: has, names: props.all().names, paintings: has.paintings.map((p) => p.name ?? '') };
    return { names: named.names, paintings: named.paintings };
  }

  // "Put the prop on my face": the one named, else the one in the hand, else the newest.
  const propFor = (command: On, said: string) =>
    command.name || command.index ? props.meant(command, said) : (props.held() ?? things().props.at(-1));

  // Which feature a command needs, if it puts something on or changes it. Taking off always works.
  function needs(command: VoiceCommand, said: string): Feature | undefined {
    switch (command.kind) {
      case 'make':
        // One the app has in 3D stands on the nose; any other becomes a mask once it is drawn.
        if (parts.isOn('props') && command.onFace && !modelFor(command.name)) return 'wearables';
        return 'props';
      case 'move':
        // "On my shoulder", said on its own, is only talk when there is nothing to put there.
        return command.late ? undefined : 'props';
      case 'pin':
      case 'swap':
      case 'size':
      case 'color':
      case 'throw':
        return 'props';
      case 'backdrop':
        return command.off ? undefined : 'backdrop';
      case 'avatar':
        // The next one is whichever is on offer.
        if (command.off || command.step || (command.body === false && !command.plum)) return undefined;
        return command.character || command.plum || command.body !== undefined ? 'avatar' : 'wearables';
      case 'on': {
        if (command.effect === 'plum') return 'avatar';
        if (command.effect === 'mask' || command.effect === 'art') return 'wearables';
        if (command.effect === 'fireball') return 'props';
        if (command.effect !== 'prop') return undefined;
        const uri = propFor(command, said);
        return command.onFace && !(uri && isModel(uri)) ? 'wearables' : 'props';
      }
      default:
        return undefined;
    }
  }
  // Whether that may go on. If not, the screen says so.
  function allowed(feature: Feature | undefined) {
    if (!feature || parts.isOn(feature)) return true;
    say(`${FEATURES[feature].called} switched off.`);
    return false;
  }

  // The avatars, in the order they stand in the drawer: Plum, the paintings, then the characters asked
  // for. Which is on (-1: none).
  function avatarOn() {
    const { paintings } = things(),
      who = avatar.character();
    if (!avatar.isOn()) {
      const at = wearables.paintingOn();
      return at < 0 ? -1 : at + 1;
    }
    if (!who) return 0;
    const at = parts.characters().findIndex((c) => c.name === who.name);
    return at < 0 ? -1 : paintings.length + 1 + at;
  }
  const isPainting = (at: number) => at > 0 && at <= things().paintings.length;
  const avatarNeeds = (at: number): Feature => (isPainting(at) ? 'wearables' : 'avatar');
  // The avatar at that place in the drawer.
  function wearAvatar(at: number) {
    if (!allowed(avatarNeeds(at))) return;
    const { paintings } = things();
    const made: Found | undefined = parts.characters()[at - 1 - paintings.length];
    if (made) return avatar.wearCharacter(made);
    if (!paintings[at - 1]) return avatar.wearPlum();
    avatar.forget();
    wearables.wearPainting(at - 1);
  }
  function avatarOff() {
    avatar.forget();
    avatar.takeOff();
    if (wearables.picture()?.painting) wearables.bare();
    say('Avatar off.');
  }

  function backdropOff() {
    if (!backdrop.isOn()) return;
    backdrop.takeOff();
    say('Your real background is back.');
  }
  // The painting at that place behind the person.
  function showBehind(at: number) {
    if (!allowed('backdrop')) return;
    if (!things().paintings[at]) return void chooseBehind();
    backdrop.show(at);
  }
  // The same for one to wear on the face.
  async function choosePainting() {
    if (!allowed('wearables')) return;
    if (parts.isRecording()) return say('Stop recording first, then pick your painting.');
    say('Pick the painting to wear.');
    const uri = await parts.pickPainting().catch(() => null);
    if (!uri) return say('No painting picked.');
    avatar.forget();
    wearables.wearPicked(uri);
  }
  // One picked from their photos, there and then. Not while filming: the photos would cover the camera.
  async function chooseBehind() {
    if (!allowed('backdrop')) return;
    if (parts.isRecording()) return say('Stop recording first, then pick your painting.');
    await backdrop.choose(parts.pickPainting);
  }
  function changeBackdrop(command: Behind) {
    if (command.off) return backdropOff();
    if (command.unknown) return say('Only your own paintings can go behind you. Say “put my painting behind me”.');
    if (!command.step) return showBehind(command.painting ?? -1);
    const count = things().paintings.length,
      at = backdrop.paintingOn();
    // With none on, the next is the first and the one before is the last.
    return showBehind(at < 0 ? (command.step > 0 ? 0 : count - 1) : (at + command.step + count) % count);
  }

  // One voice command. Everything comes off the same way: "remove / take off / get rid of …". `said`: the words.
  async function obey(command: VoiceCommand, said: string): Promise<void> {
    if (!allowed(needs(command, said))) return;
    switch (command.kind) {
      case 'camera': {
        const to = command.to === 'flip' ? (camera === 'front' ? 'back' : 'front') : command.to;
        turnTo(to);
        // Plum needs the front camera's face tracking, and is there again on the way back.
        if (avatar.isOn() && to === 'back')
          say(`${avatar.character() ? 'Your avatar' : 'Plum'} waits on the selfie camera.`);
        return;
      }
      case 'throw': {
        // Only what the camera already shows can fly off: "give me a fireball and throw it" lights it.
        const { fireball, worn } = snapshot();
        const fire = fireball || worn.some((w) => !w.source) ? props.toThrow() : null;
        if (!fire) return say('Nothing to throw yet: say “give me a fireball”.');
        // Thrown first, then let go of: it finishes its flight on its own.
        await parts.throwFire();
        fire.gone();
        return say('');
      }
      case 'make':
        if (!command.unknown) parts.knowsHow();
        return props.make(command);
      case 'cancel': {
        const designing = avatar.designing();
        if (!props.isMaking() && !designing) return;
        avatar.forget();
        props.dropMaking();
        return say('OK, never mind.');
      }
      case 'avatar':
        parts.knowsHow();
        return changeAvatar(command);
      case 'backdrop':
        parts.knowsHow();
        return changeBackdrop(command);
      case 'clear':
        backdrop.takeOff();
        avatar.forget();
        avatar.takeOff();
        wearables.bare();
        props.dropMaking();
        props.clear();
        return say('');
      case 'name':
        return name(command);
      case 'pin':
        if (!command.unknown && !command.unnamed) parts.knowsHow();
        return props.dress(command, said);
      case 'move':
      case 'unpin':
      case 'swap':
      case 'size':
      case 'color':
        return props.dress(command, said);
      case 'action':
        if (!parts.isRecording()) parts.record();
        return;
      case 'cut':
        if (parts.isRecording()) parts.stop();
        return;
      case 'on':
        if (command.camera) turnTo(command.camera);
        parts.knowsHow();
        return putOn(command, said);
      case 'off':
        return takeOff(command, said);
    }
  }

  async function changeAvatar(command: Avatar) {
    if (command.off) {
      // "Take off my painting", which is behind the person and not on the face.
      const onlyBehind = !avatar.isOn() && !wearables.picture() && !avatar.designing() && backdrop.isOn();
      return onlyBehind ? backdropOff() : avatarOff();
    }
    if (command.body !== undefined) {
      avatar.withBody(command.body);
      if (command.character) return avatar.describe(command.character);
      // With whoever is worn already.
      if (command.plum && !avatar.isOn()) avatar.wearPlum();
      return say(command.body ? 'With the whole body.' : 'Just the head.');
    }
    if (command.character) return avatar.describe(command.character);
    if (command.painting === -1) return choosePainting();
    if (command.step) {
      const count = 1 + things().paintings.length + parts.characters().length,
        at = avatarOn();
      let next = at < 0 ? 0 : (at + command.step + count) % count;
      // Past those that are switched off.
      for (let i = 1; i < count && !parts.isOn(avatarNeeds(next)); i++) next = (next + command.step + count) % count;
      return wearAvatar(next);
    }
    return wearAvatar(command.plum ? 0 : (command.painting ?? 0) + 1);
  }

  // This one: the painting on the face, the prop just asked for, else the newest prop.
  async function name({ name: called, index }: Extract<VoiceCommand, { kind: 'name' }>) {
    const it = props.it(),
      painting = wearables.paintingOn(),
      mine = things().props;
    if (!index && painting >= 0 && !it) {
      parts.namePainting(painting, called);
      return say(`Named “${called}”. Say “give me ${called}” to wear it.`);
    }
    const uri = index ? mine[index - 1] : it?.what.source || mine.at(-1);
    if (uri && isModel(uri)) return say('That one keeps its name.');
    if (!uri) return say(mine.length ? 'No prop by that number.' : NO_PROPS);
    await parts.nameProp(uri, called);
    say(`Named “${called}”. Say “put my ${called} on my shoulder”.`);
  }

  async function putOn(command: On, said: string) {
    const mine = things().props;
    switch (command.effect) {
      case 'plum':
        return wearAvatar(0);
      case 'fireball':
        if (command.unnamed) return say('No prop by that name yet: say “give me a mug” and I’ll make one.');
        return props.lightFireball(command.color);
      case 'prop': {
        const uri = propFor(command, said);
        if (!uri) return say(mine.length ? 'No prop by that name or number.' : NO_PROPS);
        if (!command.onFace) return props.take(uri);
        if (isModel(uri)) return props.putOnNose(uri);
        if (mine.includes(uri)) return wearables.wearProp(uri);
        return wearAvatar(things().paintings.findIndex((p) => p.uri === uri) + 1);
      }
      case 'mask': {
        // Shiv's fire mask only when he is named.
        if (/\bshiv/i.test(said)) return wearables.wearShivs();
        if (!/\bmasks?\b/i.test(said)) return wearables.wearFire();
        // "The mask" means a mask among the props (src/voice picks it when one is named so; one still
        // being named is looked for here).
        if (!mine.length) return say(NO_MASK);
        say('Looking for the mask in your props…');
        const at = (await parts.allNames()).findLastIndex((n) => /\bmasks?\b/i.test(n));
        return at < 0 ? say(NO_MASK) : wearables.wearProp(mine[at]);
      }
      case 'suit':
      case 'shirt':
        // The real suit goes here.
        return say('The suit isn’t ready yet.');
      case 'avatar':
        return say('The fire character is gone. Say “give me an avatar”.');
      case 'art':
        return say(NO_PAINTING);
    }
  }

  function takeOff(command: Off, said: string) {
    switch (command.effect) {
      case 'suit':
      case 'shirt':
      case 'avatar':
        return;
      case 'plum':
        return avatarOff();
      case 'fireball':
        props.putOut();
        return say('Fire off.');
      case 'prop': {
        // A named or numbered prop comes off wherever it is; "remove the prop" takes off both.
        const uri = props.meant(command, said),
          face = wearables.on(),
          picture = wearables.picture();
        const onFace = !!picture && (!uri || props.isSame(picture.source, uri));
        const some = props.takeOff(uri);
        // "Remove the mask" with Shiv's mask on (and a prop called mask elsewhere): the face comes clear.
        if (onFace || (!some && face && face !== 'fire')) wearables.bare();
        return say(uri ? `${props.label(uri)} off.` : 'Prop off.');
      }
      default:
        // "Remove the mask": whatever is on the face comes off, and the person's own face shows.
        avatar.takeOff();
        wearables.bare();
        return say('Mask off.');
    }
  }

  const snapshot = () => (shown ??= show());
  function show() {
    const head = avatar.draw(),
      face = wearables.draw(parts.fireFace()),
      { effects, ...hand } = props.draw();
    return {
      ...known(),
      // For the screen.
      camera,
      avatarOn: avatarOn(),
      avatar: avatar.isOn() ? (avatar.character()?.name ?? 'plum') : '',
      designing: avatar.designing(),
      making: props.making(),
      // For the drawer: whether the avatar at that place, and the props, are on offer.
      wearable: (at: number) => parts.isOn(avatarNeeds(at)),
      props: parts.isOn('props'),
      backdrops: parts.isOn('backdrop'),
      behind: backdrop.paintingOn(),
      held: props.held(),
      fireball: props.fireball(),
      worn: props.worn(),
      face: wearables.on(),
      // For the camera, which only draws.
      drawn: {
        ...hand,
        ...backdrop.draw(),
        look: head.look,
        art: face.art,
        effects: [...face.effects, ...head.effects, ...effects],
      },
    };
  }

  return {
    obey,
    // Whether what that command needs is switched on.
    offers(command: VoiceCommand, said: string) {
      const feature = needs(command, said);
      return !feature || parts.isOn(feature);
    },
    turnTo,
    wearAvatar,
    avatarOff,
    showBehind,
    chooseBehind,
    backdropOff,
    backdropState: backdrop.state,
    hold: async (uri: string | null) => {
      if (!uri || allowed('props')) await props.hold(uri);
    },
    pick(model: string, on: boolean) {
      if (on || allowed('props')) props.pick(model, on);
    },
    // The person has more or less than before, or the fire face is there: what is shown may differ.
    changed,
    // For whoever draws: told of every change.
    subscribe(tell: () => void) {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    snapshot,
    // What is on the person, as the language model is told it, the newest last.
    onNow() {
      const list = props.worn().map((w) => `${w.source ? props.label(w.source) : 'fire'} on ${placeLabel(w.place)}`);
      const held = props.held(),
        picture = wearables.picture();
      const hand = held ? `${props.label(held)} in the hand` : props.fireball() ? 'fireball in the hand' : '';
      if (avatar.isOn()) list.unshift('Plum the avatar on the head');
      if (picture) list.unshift(`${props.label(picture.source)} on the face`);
      if (hand && props.isLatestInHand()) list.push(hand);
      else if (hand) list.unshift(hand);
      return list;
    },
  };
}
export type Scene = ReturnType<typeof createScene>;
