import { ArCameraModule } from '../../modules/ar-camera';
import type { ModelState } from './apple-model';

// Apple's language model on the phone (modules/ar-camera/ios/Listening/Understand.swift).
export const modelState = (): ModelState => ArCameraModule.understandState();
export const warmUp = (instructions: string) => ArCameraModule.understandWarmUp(instructions);
export const askModel = (instructions: string, prompt: string, form: string) =>
  ArCameraModule.understand(instructions, prompt, form);
