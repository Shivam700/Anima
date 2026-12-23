/// <reference types="node" />
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

import { createListener, type ListenerParts } from '../src/voice/listener';

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

function listening(parts: Partial<ListenerParts> = {}) {
  const did: string[] = [];
  const said: string[] = [];
  const { hear, quiet } = createListener({
    known: () => ({ names: ['red mug'], paintings: [], on: [] }),
    obey: async (command) => void did.push('name' in command ? `${command.kind} ${command.name}` : command.kind),
    say: (text) => said.push(text),
    heard: () => {},
    glow: () => {},
    gotIt: () => {},
    modelState: () => 'missing',
    understand: async () => null,
    tellModelOff: () => false,
    log: () => {},
    ...parts,
  });
  let segment = 0;
  return {
    did,
    said,
    quiet,
    hear,
    // One word after another, as recognition writes them down, then a pause.
    speak(words: string, pause = 2500) {
      segment++;
      const all = words.split(' ');
      all.forEach((_, i) => {
        hear(all.slice(0, i + 1).join(' '), segment);
        mock.timers.tick(120);
      });
      mock.timers.tick(pause);
    },
  };
}

test('nothing is made until the words have stood still, and then once', () => {
  const ear = listening();
  ear.speak('give me a cowboy hat', 500);
  assert.deepEqual(ear.did, []);
  mock.timers.tick(1000);
  assert.deepEqual(ear.did, ['make cowboy hat']);
  mock.timers.tick(10_000);
  assert.equal(ear.did.length, 1);
});

test('words rewritten by the recognizer do not do it twice', () => {
  const ear = listening();
  ear.hear('flip the camera', 1);
  ear.hear('Flip the camera please', 1);
  mock.timers.tick(100);
  ear.hear('flip the camera', 2);
  mock.timers.tick(3000);
  assert.deepEqual(ear.did, ['camera']);
});

test('"bigger, bigger" is meant twice', () => {
  const ear = listening();
  ear.speak('make it bigger', 1000);
  ear.speak('make it bigger', 1000);
  assert.deepEqual(ear.did, ['size', 'size']);
});

test('asked for and not understood: it says why. Just talk: it says nothing', () => {
  const ear = listening();
  ear.speak('give me my hat');
  assert.deepEqual(ear.said, ['You don’t have “hat” yet. Say “give me a hat”.']);
  ear.speak('so today I went to the shop');
  assert.equal(ear.said.length, 1);
  assert.deepEqual(ear.did, []);
});

test('leaving the camera drops what was still waiting', () => {
  const ear = listening();
  ear.speak('give me a cowboy hat', 100);
  ear.quiet();
  mock.timers.tick(5000);
  assert.deepEqual(ear.did, []);
});

test('what the language model works out too late is dropped', async () => {
  let answer = (_: null) => {};
  const ear = listening({
    modelState: () => 'ready',
    understand: () => new Promise((resolve) => (answer = resolve)),
  });
  ear.speak('yo make me look like royalty', 800);
  ear.speak('flip the camera', 100);
  answer(null);
  await Promise.resolve();
  assert.deepEqual(ear.did, ['camera']);
  assert.deepEqual(ear.said, []);
});
