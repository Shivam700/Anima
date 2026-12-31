/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CASES, SCENE } from '../scripts/voice-test/cases';
import { knownCharacter } from '../src/features/avatar/characters';
import { FEATURES, isOn, type Feature } from '../src/features/registry';
import type { Things } from '../src/shared/things';
import { fakePhone, settled } from './fake-phone';

const sample = new Uint8Array(4);
const HAS: Things = {
  props: ['mug.png', 'sword.png', 'wolf.png'],
  names: ['red mug', 'pirate sword', 'wolf mask'],
  paintings: SCENE.paintings.map((name) => ({ uri: `${name}.jpg`, name, sample })),
};
function without(...off: Feature[]) {
  const phone = fakePhone(HAS, {
    isOn: (feature) => !off.includes(feature),
    async design(words) {
      phone.did.push(`designed ${words}`);
      return { name: words, look: knownCharacter('fox')!.look };
    },
  });
  return phone;
}

// What the camera draws of each feature.
type Look = ReturnType<ReturnType<typeof fakePhone>['look']>;
const DRAWN: Record<Feature, (look: Look) => boolean> = {
  props: ({ effects, body }) => effects.includes('prop') || effects.includes('fireball') || body.length > 0,
  avatar: ({ effects }) => effects.includes('plum'),
  wearables: ({ effects }) => effects.includes('art') || effects.includes('mask'),
  backdrop: ({ behind }) => behind !== '',
};
const PHRASES = [
  ...CASES.map((c) => c.said),
  ...['give me a fireball', 'put fire on my head', 'throw it', 'make it bigger', 'swap it for the red mug'],
  ...[
    'give me an avatar',
    'give me a fox avatar',
    'give me a platypus avatar',
    'next avatar',
    'previous avatar',
    'full body avatar',
  ],
  ...['starry night face mask', 'put on the mask', 'put fire on my face', "put on shiv's mask"],
  ...['put a cowboy hat on my face', 'put the red mug on my face', 'put a crown on my face', 'avatar number 2'],
  ...['put my painting behind me', 'next background', 'starry night background'],
];

test('every feature is switched on in the app', () => {
  for (const feature of Object.keys(FEATURES) as Feature[]) assert.equal(isOn(feature), true, feature);
});

for (const off of Object.keys(FEATURES) as Feature[]) {
  test(`${off} off: no phrase brings it back or costs anything for it, and the others still work`, async () => {
    const others = new Set<Feature>();
    for (const words of PHRASES) {
      const phone = without(off);
      const look = await phone.hear(words);
      assert.equal(DRAWN[off](look), false, words);
      const costs = { props: /^paid for/, avatar: /^designed/, wearables: undefined, backdrop: undefined }[off];
      assert.ok(!costs || !phone.did.some((did) => costs.test(did)), words);
      for (const other of Object.keys(FEATURES) as Feature[]) if (DRAWN[other](look)) others.add(other);
    }
    assert.equal(others.size, Object.keys(FEATURES).length - 1);
  });

  test(`${off} off: tapping doesn't bring it back`, async () => {
    const phone = without(off);
    const taps = [
      () => phone.scene.wearAvatar(0),
      () => phone.scene.wearAvatar(1),
      () => phone.scene.showBehind(0),
      () => phone.scene.pick('mug', false),
      () => phone.scene.hold('mug.png'),
    ];
    for (const tap of taps) {
      await tap();
      await settled();
      assert.equal(DRAWN[off](phone.look()), false);
    }
  });
}

test('it says what is switched off, and taking off still works', async () => {
  const phone = without('props');
  await phone.hear('give me a cowboy hat');
  assert.equal(phone.line, 'Props are switched off.');
  await phone.hear('take everything off');
  assert.equal(phone.line, '');
});

test('a mask that couldn’t be worn is not paid for', async () => {
  const phone = without('wearables');
  await phone.hear('put a cowboy hat on my face');
  assert.deepEqual([phone.did, phone.line], [[], 'Masks are switched off.']);
});

test('"next avatar" passes over what is switched off', async () => {
  const fox = knownCharacter('fox')!;
  const parts = { characters: () => [{ name: fox.name, look: fox.look }] };
  const noMasks = fakePhone(HAS, { ...parts, isOn: (f) => f !== 'wearables' });
  noMasks.scene.wearAvatar(0);
  await noMasks.hear('next avatar');
  assert.equal(noMasks.scene.snapshot().avatar, 'fox');
  const noCharacters = fakePhone(HAS, { ...parts, isOn: (f) => f !== 'avatar' });
  assert.equal((await noCharacters.hear('next avatar')).face, 'starry night.jpg#whole');
});

test('masks off: a 3D prop still goes on the face, where it stands on the nose', async () => {
  const phone = without('wearables');
  await phone.hear('give me a mug');
  assert.deepEqual((await phone.hear('put the prop on my face')).body, ['model:mug on nose']);
});
