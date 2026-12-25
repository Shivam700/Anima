/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakePhone } from './fake-phone';

const sample = new Uint8Array(4);

test('a painting is worn whole, and "take off" shows the face again', async () => {
  const phone = fakePhone({ paintings: [{ uri: 'a.jpg', sample }] });
  assert.equal((await phone.hear('give me my painting as a face mask')).face, 'a.jpg#whole');
  assert.deepEqual((await phone.hear('take off my painting')).effects, []);
});

test('without a painting, and none picked, it says so', async () => {
  const phone = fakePhone();
  await phone.hear('give me my painting as a face mask');
  assert.match(phone.line, /^No painting picked/);
});

test('"the mask" is a mask among the props, and Shiv’s only when he is named', async () => {
  const phone = fakePhone({ props: ['p.png'], names: ['wolf mask'] });
  assert.deepEqual((await phone.hear('put on the mask')).face, 'saved p.png');
  assert.deepEqual((await phone.hear("put on shiv's mask")).effects, ['mask']);
  assert.deepEqual((await phone.hear('remove the mask')).effects, []);
});

test('"take everything off" leaves the person as they are', async () => {
  const phone = fakePhone({ paintings: [{ uri: 'a.jpg', name: 'starry night', sample }] });
  await phone.hear('starry night face mask');
  await phone.hear('give me a fireball');
  await phone.hear('put a crown on my head');
  const left = await phone.hear('take everything off');
  assert.deepEqual([left.effects, left.body], [[], []]);
});
