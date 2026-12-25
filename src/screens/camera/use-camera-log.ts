import { useEffect } from 'react';

import type { Scene } from '@/scene/scene';
import type { FxStats } from '../../../modules/ar-camera';

// Development only: what the camera says about itself, in the dev server's log.
export function useCameraLog(stats: FxStats | null, on: ReturnType<Scene['snapshot']>) {
  const { fireball, face, worn } = on;
  // Development: what the worn face is doing (its picture loading, the face being tracked), in
  // the dev server's log, so a face that doesn't show can be traced.
  const fxArt = stats?.art ?? '';
  const fxMask = stats?.maskState ?? '';
  const fxBall = stats?.fireball ?? '';
  const fxRates = stats
    ? `hands=${Math.round(stats.handsPerSecond)}/s look=${Math.round(stats.visionMs)}ms fps=${Math.round(stats.fps)}`
    : '';
  useEffect(() => {
    if (__DEV__ && fireball) console.log(`[camera fx] fireball=${fxBall} ${fxRates}`);
  }, [fireball, fxBall, fxRates]);
  useEffect(() => {
    if (__DEV__ && (fxArt || fxMask))
      console.log(`[camera fx] face=${typeof face === 'string' ? face : 'prop'} art=${fxArt} mask=${fxMask}`);
  }, [face, fxArt, fxMask]);

  // Development: whether each part of the body with something on it is seen.
  const fxPins = stats?.pins ?? '';
  useEffect(() => {
    if (__DEV__ && fxPins) console.log(`[camera fx] pins ${fxPins}`);
  }, [fxPins]);
  // Development: how fast it runs with Plum or anything worn on, every time it is measured (2 s).
  const dressed = [on.avatar, on.held && 'prop', on.drawn.backdrop && 'backdrop', ...worn.map((w) => w.place)]
    .filter(Boolean)
    .join(' ');
  useEffect(() => {
    if (__DEV__ && dressed && stats)
      console.log(
        `[camera speed] ${dressed}: fps=${Math.round(stats.fps)} longest=${Math.round(stats.longestMs ?? 0)}ms phone=${stats.phone ?? ''} plum=${stats.plum ?? ''} body=${stats.plumBody ?? ''} backdrop=${stats.backdrop ?? ''}`,
      );
  }, [dressed, stats]);
  const fxHandLog = stats?.handLog ?? '';
  useEffect(() => {
    if (__DEV__ && fxHandLog) console.log(`[camera fx] ${fxHandLog}`);
  }, [fxHandLog]);
}
