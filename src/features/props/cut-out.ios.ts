import { ArCameraModule } from '../../../modules/ar-camera';

// Cuts the main object out of a photo, on the phone: no key, no cost, and the photo stays here.
// Resolves with a see-through PNG's file:// URI, or null when no object stands out.
export async function cutOutOnPhone(uri: string): Promise<string | null> {
  try {
    return await ArCameraModule.cutOut(uri);
  } catch (problem) {
    if (__DEV__) console.log(`[cutout] on the phone: ${String(problem)}`);
    return null;
  }
}
