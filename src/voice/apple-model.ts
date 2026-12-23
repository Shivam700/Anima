// Apple's language model on the phone is iOS only (apple-model.ios.ts).
export type ModelState = 'ready' | 'off' | 'loading' | 'missing';
export const modelState = (): ModelState => 'missing';
export function warmUp(_instructions: string) {}
export async function askModel(_instructions: string, _prompt: string, _form: string): Promise<string> {
  throw new Error('Apple’s language model needs an iPhone.');
}
