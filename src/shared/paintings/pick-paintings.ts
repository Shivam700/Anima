import * as ImagePicker from 'expo-image-picker';

import { useStudio } from '@/shared/storage/studio';
import { sampleArtwork } from './sample-artwork';

// Opens the person's photos to add paintings of theirs, kept whole. Resolves with those added, by the address
// each is known by from then on; `failed`: how many couldn't be read. None of either: closed without picking.
export function usePickPaintings() {
  const { artworks, addPainting } = useStudio();
  return async function pick(several: boolean) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: several,
      quality: 0.9,
    });
    const added: { uri: string; name: string }[] = [];
    let failed = 0;
    const taken = new Set(artworks.map((a) => a.name));
    for (const { uri } of result.assets ?? []) {
      let name = 'painting';
      for (let n = 2; taken.has(name); n++) name = `painting ${n}`;
      try {
        const sample = await sampleArtwork(uri);
        taken.add(name);
        added.push({ uri: await addPainting({ uri, sample, name }), name });
      } catch {
        failed++;
      }
    }
    return { added, failed };
  };
}
