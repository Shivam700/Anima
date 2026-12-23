import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

// What the person has been told once, remembered on the phone by an empty file each.
const folder = () => new Directory(Paths.document, 'camera');
const FILES = {
  // First-time camera: "Say 'Anima! Give me a fireball'" and other examples.
  examples: 'fire-figure-onboarded.json',
  // Apple Intelligence is turned off.
  modelOff: 'told-intelligence-off.json',
};
type Told = keyof typeof FILES;

export function wasTold(what: Told) {
  try {
    return Platform.OS !== 'web' && new File(folder(), FILES[what]).exists;
  } catch {
    return false;
  }
}

export async function markTold(what: Told) {
  try {
    const dir = folder(),
      file = new File(dir, FILES[what]);
    if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
    if (!file.exists) file.create();
    await file.write(JSON.stringify({ at: Date.now() }));
  } catch {
    // Not remembered: it is told again next time, which is harmless.
  }
}
