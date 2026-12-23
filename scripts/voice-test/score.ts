import { commandsFor, setAlight, unsure, worthAsking } from '../../src/voice/understand';
import { findCommands } from '../../src/voice/voice-commands';
import { CASES, SCENE } from './cases';

// Each phrase of cases.ts and what the app makes of it. Shared by check.mjs and `npm test`.
export const ROWS = CASES.map((c, i) => {
  const scene = { ...SCENE, on: c.on ?? [] };
  const byList = findCommands(c.said, 0, true, SCENE.names, true, false, SCENE.paintings).commands;
  const doubt = byList.length ? unsure(byList, c.said) : undefined;
  return { ...c, i, scene, byList, doubt, asks: (!byList.length || !!doubt) && worthAsking(c.said, scene) };
});
type Row = (typeof ROWS)[number];

// What is done, given the model's answer (JSON) when it was asked and had one.
export function outcome(row: Row, answer?: string) {
  const instead = row.doubt === 'drop' ? [] : row.byList;
  if (!row.asks) return instead;
  const result = setAlight(row.said, row.scene) ?? (answer ? commandsFor(answer, row.said, row.scene) : null);
  return result?.commands ?? instead;
}

export function isRight(row: Row, commands: unknown[]) {
  const json = JSON.stringify(commands);
  return row.want ? row.want.test(json) : json === '[]';
}
