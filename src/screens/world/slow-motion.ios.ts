import { ArCameraModule } from '../../../modules/ar-camera';

// Writes a half-speed copy of a video on the phone and resolves with its file:// URI.
export function slowMotion(uri: string) {
  return ArCameraModule.slowMotion(uri, 0.5);
}
