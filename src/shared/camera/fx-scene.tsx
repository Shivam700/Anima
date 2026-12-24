import type { FxEffect, FxStats, Turn } from '../../../modules/ar-camera';

// Live FX uses ARKit face tracking, so it only exists on iPhone.
export function useFxScene(
  _effects: FxEffect[],
  _onStats?: (stats: FxStats) => void,
  _voice?: { listening: boolean; onText: (text: string, segment: number) => void; onState: (state: string) => void },
  _art?: string,
  _prop?: string,
  _camera?: 'front' | 'back',
  _fireColors?: string,
  _pins?: string,
  _handSize?: number,
  _voiceHints?: string[],
  _look?: string,
  _backdrop?: string,
) {
  return {
    scene: null,
    supported: false,
    stats: null as FxStats | null,
    turn: 0 as Turn,
    throwFireball: async () => {},
    startRecording: async (): Promise<boolean | undefined> => undefined,
    stopRecording: async (): Promise<string> => {
      throw new Error('Live FX needs an iPhone.');
    },
  };
}
