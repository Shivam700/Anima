import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { makeCharacter } from '@/features/avatar/make-character';
import type { Character } from '@/features/avatar/characters';
import { useCharacters } from '@/features/avatar/saved-characters';
import { makeSpoken, meantBy } from '@/features/props/make-spoken';
import { isOn } from '@/features/registry';
import { createScene, type SceneParts } from '@/scene/scene';
import { nameProp } from '@/screens/collection/describe-sheet';
import { usePickPaintings } from '@/shared/paintings/pick-paintings';
import { namesOf, saveArt } from '@/shared/storage/saved-art';
import type { Things } from '@/shared/things';
import { useStudio } from '@/shared/storage/studio';

type Bound = Pick<SceneParts, 'throwFire' | 'record' | 'stop' | 'isRecording'>;
type Has = { things: Things; characters: Character[]; fireFace: string };
type Does = Pick<
  SceneParts,
  'say' | 'knowsHow' | 'keep' | 'keepCharacter' | 'nameProp' | 'namePainting' | 'allNames' | 'pickPainting'
>;

// The scene lives as long as the screen does; what the person has and what the screen can do change under it.
function createPhone(has: Has) {
  let does: Does | undefined;
  let bound: Bound | undefined;
  const scene = createScene({
    things: () => has.things,
    characters: () => has.characters,
    fireFace: () => has.fireFace,
    isOn,
    log: (text) => __DEV__ && console.log(text),
    saved: (uri) => saveArt(uri, 'fx-props'),
    draw: makeSpoken,
    meantBy,
    design: makeCharacter,
    say: (text) => does?.say(text),
    knowsHow: () => does?.knowsHow(),
    keep: async (picture) => does?.keep(picture) ?? picture,
    keepCharacter: (character) => does?.keepCharacter(character),
    nameProp: async (uri, name) => does?.nameProp(uri, name),
    namePainting: (at, name) => does?.namePainting(at, name),
    allNames: async () => does?.allNames() ?? [],
    pickPainting: async () => does?.pickPainting() ?? null,
    throwFire: async () => bound?.throwFire(),
    record: () => bound?.record(),
    stop: () => bound?.stop(),
    isRecording: () => bound?.isRecording() ?? false,
  });
  return {
    scene,
    have(next: Has) {
      has = next;
      scene.changed();
    },
    do(next: Does) {
      does = next;
    },
    bind(next: Bound) {
      bound = next;
    },
  };
}

// What is on the person (src/scene), given the phone's own ways of saving, drawing and naming things.
// `bind`: how the camera throws the fire and records, once there is one.
export function useScene(isFocused: boolean, fireFace: string, say: (text: string) => void, knowsHow: () => void) {
  const { props, addProp, artworks, setArtworks } = useStudio();
  const pickPaintings = usePickPaintings();
  const { characters, keep } = useCharacters();

  // The props' names ("red mug"), for voice: "Hey Anima, place the red mug in my hand".
  // Props added before they were named get a name once (asked of the image service, then kept).
  // Kept by picture, not by number: props come and go while a name is still being found.
  const [nameOf, setNameOf] = useState<Record<string, string>>({});
  const names = useMemo(() => props.map((uri) => nameOf[uri] ?? ''), [props, nameOf]);
  // One request per prop at a time; a failed one is asked again next time.
  const naming = useRef(new Map<string, Promise<string>>());
  function nameOnce(uri: string) {
    let pending = naming.current.get(uri);
    if (!pending) {
      pending = nameProp(uri)
        .catch(() => '')
        .then((name) => {
          if (!name) naming.current.delete(uri);
          else setNameOf((current) => ({ ...current, [uri]: name }));
          return name;
        });
      naming.current.set(uri, pending);
    }
    return pending;
  }
  useEffect(() => {
    let alive = true;
    void (async () => {
      const found = await namesOf(props, 'fx-props').catch(() => props.map(() => ''));
      if (!alive) return;
      setNameOf((current) => ({
        ...current,
        ...Object.fromEntries(props.flatMap((uri, i) => (found[i] ? [[uri, found[i]]] : []))),
      }));
      for (const [i, uri] of props.entries()) {
        // Names are asked of a paid service: only for what they can be said to.
        if (!found[i] && (isOn('props') || isOn('wearables'))) await nameOnce(uri);
        if (!alive) return;
      }
    })();
    return () => {
      alive = false;
    };
    // Names are read again when the props change or the tab opens (the Collection names new props)
  }, [props, isFocused]);

  const has = useMemo(
    () => ({ things: { props, names, paintings: artworks }, characters, fireFace }),
    [props, names, artworks, characters, fireFace],
  );
  const [phone] = useState(() => createPhone(has));
  useEffect(() => phone.have(has), [phone, has]);
  useEffect(() =>
    phone.do({
      say,
      knowsHow,
      keep: addProp,
      keepCharacter: keep,
      async nameProp(uri, name) {
        await saveArt(uri, 'fx-props', name);
        setNameOf((current) => ({ ...current, [uri]: name }));
      },
      namePainting: (at, name) => setArtworks((current) => current.map((a, i) => (i === at ? { ...a, name } : a))),
      async pickPainting() {
        const { added, failed } = await pickPaintings(false);
        if (failed) throw new Error('That picture could not be read.');
        return added[0]?.uri ?? null;
      },
      allNames: () => Promise.all(props.map((uri, i) => names[i] || nameOnce(uri))),
    }),
  );
  const { scene, bind } = phone;
  return { scene, on: useSyncExternalStore(scene.subscribe, scene.snapshot), names, characters, bind };
}
