/// <reference types="node" />
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { EARS, knownCharacter } from '../src/features/avatar/characters';
import { MODELS, modelFor } from '../src/features/props/prop-size';
import { findCommands, waitFor } from '../src/voice/voice-commands';

// One test for every bug found on the iPhone that shows in the JavaScript. When something breaks on the
// phone, add what was really said here first, see it fail, then fix it.

// What the camera does once the speaker pauses.
const hear = (said: string, props: string[] = []) => findCommands(said, 0, true, props, true, false, []).commands;
// The same while they are still speaking.
const hearSoFar = (said: string) => findCommands(said, 0, false, [], true, false, []).commands;

test('"knife in my hand" is a knife, not fire', () => {
  for (const said of ['Knife in my hand', 'Give me a knife in my hand', 'I want a knife']) {
    const [command, ...more] = hear(said);
    assert.equal(command?.kind, 'make', said);
    assert.equal('name' in command && command.name, 'knife', said);
    assert.equal(more.length, 0, said);
  }
});

test('"Pikachu avatar" is its own character, not Plum', () => {
  for (const said of ['Give me a Pikachu avatar', 'No no Pikachu avatar']) {
    assert.deepEqual(hear(said), [{ kind: 'avatar', character: 'pikachu' }], said);
  }
  // Ours in the same spirit: the famous one is never copied.
  const worn = knownCharacter('pikachu');
  assert.equal(worn?.name, 'electric mouse');
  assert.equal(worn?.instead, 'Pikachu');
});

// The phone's half of this (the selfie picture is a mirror) is `mirrored` in BodyPins.swift, which these
// tests can't run. Here: the side that was said is the side that is passed on, never swapped.
test('left stays left and right stays right', () => {
  for (const side of ['left', 'right']) {
    for (const [part, place] of [
      ['hand', 'Hand'],
      ['shoulder', 'Shoulder'],
      ['knee', 'Knee'],
      ['ear', 'Ear'],
    ]) {
      const said = `put fire on my ${side} ${part}`;
      const [command] = hear(said);
      assert.equal(command?.kind, 'pin', said);
      assert.deepEqual('places' in command && command.places, [side + place], said);
    }
  }
  const [both] = hear('put fire on my left shoulder and right knee');
  assert.deepEqual('places' in both && both.places, ['leftShoulder', 'rightKnee']);
});

test('"give me a mug" makes a mug, also when Anima is heard wrong', () => {
  for (const said of ['Give me a mug', 'Anima give me a mug', 'Neymar give me a mug', 'I need my give me a mug']) {
    assert.deepEqual(hear(said), [{ kind: 'make', name: 'mug', camera: undefined }], said);
  }
});

test('nothing is paid for before the speaker pauses', () => {
  for (const said of ['Give me a mug', 'Knife in my hand', 'Give me a dragon and put it on my shoulder']) {
    assert.ok(!hearSoFar(said).some((c) => c.kind === 'make'), said);
    assert.equal(waitFor(said, 0, [], false, []), 'make', said);
  }
});

test('"give me a suit" is a suit, not the fire face', () => {
  assert.deepEqual(
    hear('give me a suit').map((c) => 'effect' in c && c.effect),
    ['suit'],
  );
});

test('the fire character comes on only when asked for by name', () => {
  const isCharacter = (said: string) => hear(said).some((c) => c.kind === 'on' && c.effect === 'avatar');
  assert.ok(isCharacter('put on the fire character'));
  for (const said of [
    'give me a fireball',
    'give me fire',
    'give me an avatar',
    'give me a suit',
    'put the mask on my face',
    'set my hair on fire',
  ]) {
    assert.ok(!isCharacter(said), said);
  }
});

test('common things are 3D, not a flat picture, and their files are in the app', () => {
  for (const name of ['mug', 'coffee mug', 'knife', 'scissors', 'scissor', 'sword', 'crown']) {
    assert.match(modelFor(name) ?? '', /^model:/, name);
  }
  // Model files are git-ignored by default, so a new one is easily left out.
  const files = [...MODELS.map((m) => `prop-${m}`), ...EARS.map((e) => `head-${e}`)];
  for (const file of files) assert.ok(existsSync(`modules/ar-camera/ios/assets/${file}.usdz`), file);
});
