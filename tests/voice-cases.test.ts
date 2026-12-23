/// <reference types="node" />
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { isRight, outcome, ROWS } from '../scripts/voice-test/score';

// Every phrase of scripts/voice-test/cases.ts, with the answers Apple's model gave on a Mac played back.
// It shows whether the phrase list and our checks on the model still work, not how good the model is now.
const FIELDS = ['saidTo', 'meant', 'action', 'thing', 'place'];
const answers = new Map(
  readFileSync('tests/fixtures/model-answers.txt', 'utf8')
    .split('\n')
    .filter((line) => /^\d/.test(line))
    .map((line) => {
      const [i, , ...values] = line.split('|');
      return [Number(i), JSON.stringify(Object.fromEntries(FIELDS.map((field, at) => [field, values[at]])))] as const;
    }),
);

// Wrong today. Take a phrase out once it works; never add one to make the tests pass.
const KNOWN_WRONG = [
  'make me look like royalty',
  'Neymar I would like a sore',
  'put a crowd on my head',
  'it would be cool if I had a samurai sword',
  'I wanna look like a detective',
  'Neymar put a parent on my shoulder',
  'put it on my tab',
  // Only because the Mac run has no answer for it: it became a question later.
  'I feel like holding a magic wand',
];

for (const row of ROWS) {
  const known = KNOWN_WRONG.includes(row.said);
  test(`"${row.said}"${row.on ? ` with ${row.on.join(' and ')}` : ''}${known ? ' (known wrong)' : ''}`, () => {
    const commands = outcome(row, answers.get(row.i));
    assert.equal(
      isRight(row, commands),
      !known,
      known ? 'this works now: take it out of KNOWN_WRONG' : `came out as ${JSON.stringify(commands)}`,
    );
  });
}
