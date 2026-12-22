import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { LiveRig } from '@/components/live-rig';
import { ThemedText } from '@/components/themed-text';
import { INK } from '@/components/wire';
import { Spacing } from '@/constants/theme';
import { useLivePose } from '@/rig/live-pose';
import { PoseBridge } from '@/rig/pose-bridge';
import { TRACK_MAX_SECONDS } from '@/rig/types';
import { formatTime } from '@/video/timing';

// expo-camera doesn't record video in the browser.
const CAN_RECORD = Platform.OS !== 'web';
const RECORD = '#FF3B30';

// The Character stage: a front camera you record yourself on. Once there's artwork, it's
// rigged onto your body live, before you record; the finished clip goes on to Animate.
export function RecordStage({
  active,
  ready,
  art,
  fullBleed,
  onRecorded,
  onStatus,
}: {
  // The artwork to wear live (the first Character artwork), if any.
  art?: string;
  // Fill the whole screen behind the page; top/bottom mark the open camera area between the
  // title and the controls, where the hint and record button go.
  fullBleed?: { top: number; bottom: number };
  // The stage is on screen; the camera only runs then.
  active: boolean;
  // There's artwork to wear, so recording makes sense.
  ready: boolean;
  onRecorded: (uri: string) => void;
  onStatus: (message: string) => void;
}) {
  const camera = useRef<CameraView>(null);
  const [cameraPermission, requestCamera] = useCameraPermissions();
  const [, requestMicrophone] = useMicrophonePermissions();
  const [cameraReady, setCameraReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const stageRef = useRef<ComponentRef<typeof View>>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  // On iPhone the live rig needs snapshots, which the camera only takes in photo mode, so it
  // switches to video just for recording. The browser reads the video stream directly.
  const [cameraMode, setCameraMode] = useState<'picture' | 'video'>(
    CAN_RECORD ? 'picture' : 'video',
  );
  const readyWaiter = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [recording]);

  // Ask for the camera as soon as the stage is showing, like the Camera tab does.
  const shouldAsk =
    active && cameraPermission?.status === 'undetermined' && cameraPermission.canAskAgain;
  useEffect(() => {
    if (shouldAsk) requestCamera();
  }, [shouldAsk, requestCamera]);

  // Leaving the screen ends a recording rather than leaving the camera running.
  useEffect(() => {
    if (!active && recording) camera.current?.stopRecording();
  }, [active, recording]);

  async function record() {
    if (recording) {
      camera.current?.stopRecording();
      return;
    }
    if (!ready) {
      onStatus('Add a piece of artwork below first, so there’s something to wear.');
      return;
    }
    const microphone = await requestMicrophone();
    if (!microphone.granted) {
      onStatus('Allow the microphone in Settings to record.');
      return;
    }
    onStatus('');
    setElapsed(0);
    setRecording(true);
    try {
      if (cameraMode !== 'video') {
        // Wait for the camera to come back up in video mode before recording.
        const switched = new Promise<void>((resolve) => (readyWaiter.current = resolve));
        setCameraReady(false);
        setCameraMode('video');
        await switched;
      }
      const video = await camera.current?.recordAsync({
        maxDuration: TRACK_MAX_SECONDS,
      });
      if (video) onRecorded(video.uri);
    } catch {
      onStatus('That clip did not record. Try again.');
    } finally {
      setRecording(false);
      if (CAN_RECORD) setCameraMode('picture');
    }
  }

  const granted = cameraPermission?.granted;
  const liveActive =
    active && !!art && !!granted && !recording && (!CAN_RECORD || cameraMode === 'picture');
  const live = useLivePose({ container: stageRef, camera, active: liveActive });

  return (
    <View
      ref={stageRef}
      style={fullBleed ? styles.fullBleed : styles.stage}
      onLayout={({ nativeEvent: { layout } }) =>
        setStage({ width: layout.width, height: layout.height })
      }>
      {granted ? (
        <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing="front"
          mode={cameraMode}
          active={active || recording}
          onCameraReady={() => {
            setCameraReady(true);
            readyWaiter.current?.();
            readyWaiter.current = null;
          }}
        />
      ) : (
        <View style={styles.center}>
          {cameraPermission && !cameraPermission.canAskAgain && (
            <ThemedText type="caption" style={styles.hint}>
              Allow camera access in Settings to see yourself here.
            </ThemedText>
          )}
        </View>
      )}

      {art && live && <LiveRig art={art} live={live} stage={stage} mirrored />}
      {art && active && CAN_RECORD && <PoseBridge />}

      {/* With the camera off, the empty-state hint sits in the middle instead. */}
      {(granted || art || recording) && (
        <View
          style={[styles.top, fullBleed && { top: fullBleed.top + Spacing.two }]}
          pointerEvents="none">
          <ThemedText type="caption" style={styles.hint}>
            {recording
              ? `Recording ${formatTime(elapsed).slice(3)} of 0:${TRACK_MAX_SECONDS}`
              : !art
                ? 'Add artwork and it will wrap around you live.'
                : !live
                  ? 'Step back so your whole body is in view.'
                  : CAN_RECORD
                    ? 'Your artwork follows you. Record when you’re ready.'
                    : 'Your artwork follows you. Recording works in the iPhone app.'}
          </ThemedText>
        </View>
      )}

      {granted && CAN_RECORD && (
        <Pressable
          onPress={record}
          disabled={!cameraReady}
          accessibilityRole="button"
          accessibilityLabel={recording ? 'Stop recording' : 'Record yourself'}
          style={({ pressed }) => [
            styles.shutter,
            fullBleed && { bottom: fullBleed.bottom + Spacing.three },
            !cameraReady && styles.disabled,
            pressed && styles.pressed,
          ]}>
          <View style={[styles.shutterCore, recording && styles.shutterRecording]} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    flex: 1,
    alignSelf: 'stretch',
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#111111',
  },
  // Clear, so the screen's own backdrop shows until the camera is on.
  fullBleed: {
    ...StyleSheet.absoluteFill,
  },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  top: {
    position: 'absolute',
    left: Spacing.three,
    right: Spacing.three,
    top: Spacing.three,
    alignItems: 'center',
  },
  hint: {
    color: INK,
    textAlign: 'center',
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  shutter: {
    position: 'absolute',
    bottom: Spacing.three,
    alignSelf: 'center',
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterCore: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: RECORD,
  },
  shutterRecording: {
    width: 26,
    height: 26,
    borderRadius: 6,
  },
  disabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.7,
  },
});
