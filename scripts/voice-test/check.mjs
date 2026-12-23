import { readFileSync, writeFileSync } from 'node:fs';

import { commandsFor, FORM, INSTRUCTIONS, promptFor, setAlight, unsure, worthAsking } from '../../src/fx/understand';
import { findCommands } from '../../src/fx/voice-commands';
import { CASES, SCENE } from './cases';

// With no argument: writes questions.json, what the model is asked, for run.swift. With the file of its
// answers (one JSON line each: {i, ms, answer}): says how many came out right.
const [out, answersFile] = process.argv.slice(2);

const listed = (said) => findCommands(said, 0, true, SCENE.names, true, false, SCENE.paintings).commands;
const rows = CASES.map((c, i) => {
  const scene = { ...SCENE, on: c.on ?? [] };
  const byList = listed(c.said);
  const doubt = byList.length ? unsure(byList, c.said) : undefined;
  return { ...c, i, scene, byList, doubt, asks: (!byList.length || !!doubt) && worthAsking(c.said, scene) };
});

if (!answersFile) {
  const questions = rows.filter((r) => r.asks).map((r) => ({ i: r.i, prompt: promptFor(r.said, r.scene) }));
  writeFileSync(out, JSON.stringify({ instructions: INSTRUCTIONS, form: FORM, questions }, null, 1));
  console.log(`${CASES.length} phrases: ${rows.filter((r) => r.byList.length && !r.asks).length} by the list, ${questions.length} for the model, the rest left alone`);
}
const answers = new Map(
  answersFile
    ? readFileSync(answersFile, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)).map((a) => [a.i, a])
    : [],
);
let right = 0, before = 0;
const fresh = { right: 0, all: 0 };
for (const r of rows) {
  const got = answers.get(r.i);
  const result = r.asks && setAlight(r.said, r.scene) ? setAlight(r.said, r.scene) : got ? commandsFor(got.answer, r.said, r.scene) : null;
  const instead = r.doubt === 'drop' ? [] : r.byList;
  const commands = JSON.stringify(r.asks ? (result?.commands ?? instead) : instead);
  const ok = (json) => (r.want ? r.want.test(json) : json === '[]');
  if (ok(JSON.stringify(r.byList))) before++;
  if (ok(commands)) right++;
  if (r.fresh) fresh.all++;
  if (r.fresh && ok(commands)) fresh.right++;
  if (answersFile || (r.byList.length && !r.asks)) {
    if (!ok(commands)) console.log(`✗ "${r.said}" ${got?.answer ?? (r.asks ? 'no answer' : 'not asked')} → ${commands}`);
  } else if (!r.asks && r.want) console.log(`✗ "${r.said}" never asked`);
}
const times = [...answers.values()].map((a) => a.ms).sort((a, b) => a - b);
console.log(`the list alone: ${before} of ${rows.length}`);
if (answersFile) console.log(`with the model: ${right} of ${rows.length}; ${times[times.length >> 1]} ms in the middle, ${times.at(-1)} at most`);
if (answersFile) console.log(`of the fresh ones: ${fresh.right} of ${fresh.all}`);
