/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fakePhone, settled } from './fake-phone';

const MINE = { props: ['p1.png', 'p2.png'], names: ['red mug', 'lucky cat'] };

test('one thing in the hand at a time', async () => {
  const phone = fakePhone(MINE);
  assert.deepEqual((await phone.hear('give me a fireball')).effects, ['fireball']);
  const held = await phone.hear('hold the lucky cat');
  assert.deepEqual(held.effects, ['prop']);
  assert.match(held.hand ?? '', /^saved p2\.png#hold=/);
  assert.deepEqual((await phone.hear('give me fire')).effects, ['fireball']);
});

test('any thing goes on any part of the body, and moves as "it"', async () => {
  const phone = fakePhone(MINE);
  assert.deepEqual((await phone.hear('put the lucky cat on my left shoulder')).body, ['saved p2.png on leftShoulder']);
  assert.deepEqual((await phone.hear('put it on my head')).body, ['saved p2.png on head']);
  assert.deepEqual((await phone.hear('put fire on my right knee')).body, ['saved p2.png on head', 'fire on rightKnee']);
  assert.deepEqual((await phone.hear('take it off')).body, ['saved p2.png on head']);
});

test('a new thing on a part takes the place of what was there, and eight is the most', async () => {
  const phone = fakePhone();
  await phone.hear('put a crown on my head');
  assert.deepEqual((await phone.hear('put fire on my head')).body, ['fire on head']);
  for (const part of ['nose', 'chin', 'neck', 'chest', 'stomach', 'left knee', 'right knee', 'left foot'])
    await phone.hear(`put fire on my ${part}`);
  const { body } = phone.look();
  assert.equal(body.length, 8);
  assert.ok(!body.includes('fire on head'));
});

test('"give me a mug" is the 3D one, free', async () => {
  const phone = fakePhone();
  assert.equal((await phone.hear('give me a mug')).hand, 'model:mug#hold=auto');
  assert.deepEqual(phone.did, []);
});

test('a new prop is paid for once, however often it is asked for while it is made', async () => {
  const phone = fakePhone();
  const first = phone.hear('give me a cowboy hat');
  await phone.hear('give me a cowboy hat');
  await first;
  assert.deepEqual(phone.did, ['paid for cowboy hat']);
});

test('a prop still being made goes where it was last asked for', async () => {
  let ready = () => {};
  const drawn = new Promise<void>((resolve) => (ready = resolve));
  const phone = fakePhone(
    {},
    {
      async draw(name) {
        await drawn;
        return { picture: name, saved: `saved ${name}` };
      },
    },
  );
  const made = phone.hear('give me a parrot');
  await phone.hear('put it on my left shoulder');
  assert.equal(phone.line, 'Your parrot will go on your left shoulder.');
  ready();
  await made;
  assert.deepEqual(phone.look().body, ['saved parrot on leftShoulder']);
});

test('"never mind" keeps what is being made out of the picture, but it is not lost', async () => {
  let ready = () => {};
  const drawn = new Promise<void>((resolve) => (ready = resolve));
  const phone = fakePhone(
    {},
    {
      async draw(name) {
        await drawn;
        return { picture: name, saved: name };
      },
    },
  );
  const made = phone.hear('give me a teddy bear');
  await settled();
  await phone.hear('never mind');
  ready();
  await made;
  assert.deepEqual(phone.look().effects, []);
  assert.equal(phone.line, 'Your teddy bear is in your props.');
});

test('"throw it" takes the fire out of the hand, and bigger and smaller undo each other', async () => {
  const phone = fakePhone();
  await phone.hear('give me a fireball');
  assert.ok((await phone.hear('make it bigger')).handSize > 1);
  assert.equal((await phone.hear('make it smaller')).handSize, 1);
  assert.deepEqual((await phone.hear('throw it')).effects, []);
  assert.deepEqual(phone.did, ['threw']);
});

test('a fireball the camera has not drawn yet can not be thrown away', async () => {
  const phone = fakePhone();
  assert.deepEqual((await phone.hear('give me a fireball and throw it')).effects, ['fireball']);
  assert.deepEqual(phone.did, []);
});
