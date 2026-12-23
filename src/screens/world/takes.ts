import * as Haptics from 'expo-haptics';
import { useSyncExternalStore } from 'react';

import { makeReal, type MakeRealProgress } from './make-real';

// Takes from the AR camera, made real in the background so the person can keep filming. Lives for
// the app session (takes are temporary files; saving one puts it in Photos).

// How long a 5 s take usually takes, upload to result (measured 2026-11-27: about 33 s).
export const ESTIMATE_SECONDS = 35;

export type TakeStatus = MakeRealProgress | 'done' | 'failed';

export type Take = {
  id: string;
  // What was filmed, for messages like "Your pigeon is real".
  subject: string;
  originalUri: string;
  startedAt: number;
  status: TakeStatus;
  realUri?: string;
  error?: string;
  // True once the person has opened it after it was ready.
  seen: boolean;
};

let takes: Take[] = [];
const listeners = new Set<() => void>();

function update(id: string, patch: Partial<Take>) {
  takes = takes.map((take) => (take.id === id ? { ...take, ...patch } : take));
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function run(id: string) {
  const take = takes.find((t) => t.id === id);
  if (!take) return;
  try {
    const realUri = await makeReal(take.originalUri, (status) => update(id, { status }));
    update(id, { status: 'done', realUri });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch (error) {
    update(id, { status: 'failed', error: error instanceof Error ? error.message : 'Something went wrong.' });
  }
}

// Adds a take (newest first) and starts making it real straight away. Returns its id.
export function addTake(originalUri: string, subject: string) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  takes = [{ id, subject, originalUri, startedAt: Date.now(), status: 'uploading', seen: false }, ...takes];
  listeners.forEach((listener) => listener());
  void run(id);
  return id;
}

export function retryTake(id: string) {
  update(id, { status: 'uploading', error: undefined, startedAt: Date.now() });
  void run(id);
}

export function markSeen(id: string) {
  if (takes.find((t) => t.id === id && t.status === 'done' && !t.seen)) update(id, { seen: true });
}

export function isWorking(take: Take) {
  return take.status !== 'done' && take.status !== 'failed';
}

export function useTakes() {
  return useSyncExternalStore(subscribe, () => takes);
}

export function useTake(id: string | undefined) {
  return useTakes().find((take) => take.id === id);
}
