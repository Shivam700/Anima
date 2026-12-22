import { SymbolView } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';

// SF Symbol on iOS, Material Symbol on Android and web.
const ICONS = {
  back: ['chevron.left', 'arrow_back_ios_new'],
  camera: ['camera', 'photo_camera'],
  flip: ['camera.rotate', 'cameraswitch'],
  // Just the two turning arrows (no camera body).
  turn: ['arrow.triangle.2.circlepath', 'sync'],
  light: ['flashlight.on.fill', 'flashlight_on'],
  add: ['plus', 'add'],
  frame: ['square.dashed', 'crop_free'],
  close: ['xmark', 'close'],
  more: ['ellipsis', 'more_horiz'],
  save: ['square.and.arrow.down', 'download'],
  share: ['square.and.arrow.up', 'ios_share'],
  sparkles: ['sparkles', 'auto_awesome'],
  upload: ['arrow.up.circle', 'upload'],
  video: ['video', 'videocam'],
  photo: ['photo', 'image'],
  play: ['play.fill', 'play_arrow'],
  earlier: ['chevron.left', 'chevron_left'],
  later: ['chevron.right', 'chevron_right'],
  remove: ['trash', 'delete'],
  avatar: ['person.crop.circle', 'account_circle'],
  artwork: ['paintpalette', 'palette'],
  board: ['rectangle.stack', 'view_carousel'],
  style: ['slider.horizontal.3', 'tune'],
  check: ['checkmark', 'check'],
  animate: ['figure.walk.motion', 'directions_run'],
  pause: ['pause.fill', 'pause'],
  rig: ['figure.arms.open', 'accessibility_new'],
  up: ['chevron.up', 'expand_less'],
  down: ['chevron.down', 'expand_more'],
  note: ['text.bubble', 'chat_bubble_outline'],
  trim: ['scissors', 'content_cut'],
  speed: ['speedometer', 'speed'],
  look: ['camera.filters', 'filter_vintage'],
  crop: ['crop', 'crop'],
  transition: ['rectangle.on.rectangle', 'animation'],
  cube: ['cube', 'view_in_ar'],
  ar: ['arkit', 'view_in_ar'],
  slow: ['tortoise', 'slow_motion_video'],
  flame: ['flame', 'local_fire_department'],
  mic: ['mic.fill', 'mic'],
  micOff: ['mic.slash', 'mic_off'],
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 22,
  color = Colors.text,
  weight = 'medium',
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
  // Stroke weight; the tab bar uses a light, line-drawn look.
  weight?: 'ultraLight' | 'thin' | 'light' | 'regular' | 'medium';
}) {
  const [ios, material] = ICONS[name];
  return (
    <SymbolView
      name={{ ios, android: material, web: material }}
      size={size}
      tintColor={color}
      weight={weight}
    />
  );
}
