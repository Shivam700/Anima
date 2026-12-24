import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import {
  ArCameraModule,
  ArCameraView,
  type ArCameraViewRef,
  type FxEffect,
  type FxStats,
  type Turn,
} from '../../../modules/ar-camera';

const NO_HINTS: string[] = [];

// The front camera with live selfie effects (fire mask, fireball in hand), drawn natively.
export function useFxScene(
  effects: FxEffect[],
  onStats?: (stats: FxStats) => void,
  voice?: { listening: boolean; onText: (text: string, segment: number) => void; onState: (state: string) => void },
  art?: string,
  prop?: string,
  camera: 'front' | 'back' = 'front',
  fireColors = '',
  pins = '',
  handSize = 1,
  voiceHints = NO_HINTS,
  look = '',
  backdrop = '',
) {
  const ref = useRef<ArCameraViewRef>(null);
  const [stats, setStats] = useState<FxStats | null>(null);
  const [turn, setTurn] = useState<Turn>(0);

  const scene = (
    <ArCameraView
      ref={ref}
      effects={effects}
      art={art ?? ''}
      prop={prop ?? ''}
      camera={camera}
      fireColors={fireColors}
      pins={pins}
      handSize={handSize}
      look={look}
      backdrop={backdrop}
      style={StyleSheet.absoluteFill}
      voiceHints={voiceHints}
      listening={voice?.listening ?? false}
      onSpeech={(event) => voice?.onText(event.nativeEvent.text, event.nativeEvent.segment)}
      onSpeechState={(event) => voice?.onState(event.nativeEvent.state)}
      onTurn={(event) => setTurn(event.nativeEvent.turn)}
      onFxStats={(event) => {
        setStats(event.nativeEvent);
        onStats?.(event.nativeEvent);
      }}
    />
  );

  return {
    scene,
    supported: ArCameraModule.isFaceSupported(),
    stats,
    turn,
    throwFireball: async () => ref.current?.throwFireball(),
    startRecording: async () => ref.current?.startRecording(),
    // Resolves with the file:// URI of the recording.
    stopRecording: async () => {
      const uri = await ref.current?.stopRecording();
      if (!uri) throw new Error('Nothing was recorded.');
      return uri;
    },
  };
}
