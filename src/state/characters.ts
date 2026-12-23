import { Directory, File, Paths } from 'expo-file-system';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';

import { asLook, type Character } from '@/fx/characters';

// The characters asked for so far, newest last, kept on the device: they stand in the camera's drawer
// and are asked for again by name.
const MOST = 12;
const file = () => new File(new Directory(Paths.document, 'camera'), 'characters.json');

function read(): Character[] {
  try {
    if (Platform.OS === 'web' || !file().exists) return [];
    const saved = JSON.parse(file().textSync()) as { name?: unknown; look?: unknown }[];
    return saved.flatMap(({ name, look: given }) => {
      const look = asLook(given);
      return typeof name === 'string' && look ? [{ name, look }] : [];
    });
  } catch {
    return [];
  }
}

function write(characters: Character[]) {
  try {
    if (Platform.OS === 'web') return;
    const folder = new Directory(Paths.document, 'camera');
    if (!folder.exists) folder.create({ idempotent: true, intermediates: true });
    if (!file().exists) file().create();
    file().write(JSON.stringify(characters));
  } catch {
    // Not kept: it can be asked for again.
  }
}

export function useCharacters() {
  const [characters, setCharacters] = useState(read);
  // One of each name.
  const keep = useCallback((character: Character) => {
    setCharacters((current) => {
      if (current.some((c) => c.name === character.name)) return current;
      const next = [...current, character].slice(-MOST);
      write(next);
      return next;
    });
  }, []);
  return { characters, keep };
}
