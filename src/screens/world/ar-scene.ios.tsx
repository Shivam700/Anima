import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { ArCameraModule, ArCameraView, type ArCameraViewRef, type TrackingState } from '../../../modules/ar-camera';

export type ArSceneStatus = { supported: boolean; tracking: TrackingState; placed: number };

export function useArScene(model: string) {
  const ref = useRef<ArCameraViewRef>(null);
  const [tracking, setTracking] = useState<TrackingState>('limited');
  const [placed, setPlaced] = useState(0);
  const status: ArSceneStatus = { supported: ArCameraModule.isSupported(), tracking, placed };

  const scene = (
    <ArCameraView
      ref={ref}
      model={model}
      style={StyleSheet.absoluteFill}
      onPlaced={(event) => setPlaced(event.nativeEvent.count)}
      onTrackingChange={(event) => setTracking(event.nativeEvent.state)}
    />
  );

  return {
    scene,
    status,
    clear: () => ref.current?.clear(),
    startRecording: async () => ref.current?.startRecording(),
    // Resolves with the file:// URI of the take.
    stopRecording: async () => {
      const uri = await ref.current?.stopRecording();
      if (!uri) throw new Error('Nothing was recorded.');
      return uri;
    },
  };
}
