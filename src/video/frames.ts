import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createVideoPlayer } from 'expo-video';

import { frameTimes, type VideoFrame } from '@/video/timing';

// Frames are written out as JPEG files, so the storyboard can save them and bring them back
// after a relaunch.
export async function extractFrames(uri: string): Promise<VideoFrame[]> {
  const player = createVideoPlayer(uri);
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Video took too long to open.')), 15000);
      const finish = (error?: Error) => {
        clearTimeout(timeout);
        subscription.remove();
        if (error) reject(error);
        else resolve();
      };
      const subscription = player.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay') finish();
        if (status === 'error') finish(new Error('Video could not be opened.'));
      });
      if (player.status === 'readyToPlay') finish();
    });
    const times = frameTimes(player.duration);
    const thumbnails = await player.generateThumbnailsAsync(times, { maxWidth: 800 });
    return await Promise.all(
      thumbnails.map(async (thumbnail, i) => {
        const image = await ImageManipulator.manipulate(thumbnail).renderAsync();
        const file = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
        return { source: { uri: file.uri }, time: times[i] };
      }),
    );
  } finally {
    player.release();
  }
}
