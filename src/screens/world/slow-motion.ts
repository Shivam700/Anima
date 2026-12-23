// Slow-motion export uses AVFoundation, so it is iPhone-only like the rest of the AR camera.
export async function slowMotion(_uri: string): Promise<string> {
  throw new Error('Slow motion needs an iPhone.');
}
