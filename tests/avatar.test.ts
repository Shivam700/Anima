/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { knownCharacter } from '../src/features/avatar/characters';
import { fakePhone, settled } from './fake-phone';

test('nothing is on until it is asked for', () => {
  const phone = fakePhone();
  assert.deepEqual(phone.look().effects, []);
});

test('"give me an avatar" is Plum with the whole body, "just the head" the head alone', async () => {
  const phone = fakePhone();
  assert.deepEqual((await phone.hear('give me an avatar')).effects, ['plum', 'plumbody']);
  assert.deepEqual((await phone.hear('just the head')).effects, ['plum']);
  assert.deepEqual((await phone.hear('take off the avatar')).effects, []);
});

test('an avatar turns to the selfie camera, where the face is followed', async () => {
  const phone = fakePhone();
  await phone.hear('back camera');
  assert.equal((await phone.hear('give me a fox avatar')).camera, 'front');
  await phone.hear('flip the camera');
  assert.equal(phone.line, 'Your avatar waits on the selfie camera.');
});

test('one thing on the head at a time: an avatar, a painting or a mask', async () => {
  const sample = new Uint8Array(4);
  const phone = fakePhone({ paintings: [{ uri: 'a.jpg', name: 'starry night', sample }] });
  await phone.hear('give me an avatar');
  const painted = await phone.hear('starry night face mask');
  assert.deepEqual([painted.effects, painted.face], [['art'], 'a.jpg#whole']);
  assert.deepEqual((await phone.hear('give me a fox avatar')).effects, ['plum', 'plumbody']);
  assert.deepEqual((await phone.hear('put fire on my face')).effects, ['art']);
});

test('a character designed too late is dropped', async () => {
  let ready = () => {};
  const designed = new Promise<void>((resolve) => (ready = resolve));
  const phone = fakePhone(
    {},
    {
      async design(name) {
        await designed;
        return { name, look: knownCharacter('fox')!.look };
      },
    },
  );
  const made = phone.hear('give me a purple goblin avatar');
  await settled();
  assert.equal(phone.scene.snapshot().designing, 'purple goblin');
  await phone.hear('give me an avatar');
  ready();
  await made;
  assert.equal(phone.line, 'You’re Plum.');
  assert.equal(phone.scene.snapshot().avatar, 'plum');
});

test('"put avatar on me" is Plum, not a character called "put"', async () => {
  for (const words of ['Put avatar on me', 'put an avatar on me', 'put the avatar on me']) {
    const phone = fakePhone({}, { design: async (asked) => (phone.did.push(`designed ${asked}`), null) });
    const look = await phone.hear(words);
    assert.deepEqual([phone.did, look.effects.includes('plum')], [[], true], words);
  }
});

// Shiv, on the iPhone: this put the avatar on.
for (const words of ['Anima take the avatar out', 'take the avatar out', 'take out the avatar', 'take the avatar away'])
  test(`"${words}" takes the avatar off`, async () => {
    const phone = fakePhone();
    await phone.hear('give me an avatar');
    assert.deepEqual((await phone.hear(words)).effects, []);
  });

test('a painting asked for on the face, with none yet, is picked there and then', async () => {
  const phone = fakePhone({}, { pickPainting: async () => 'a.jpg' });
  assert.match((await phone.hear('give me my painting as a face mask')).face, /a\.jpg/);
});
