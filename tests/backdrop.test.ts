/// <reference types="node" />
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { createListener } from '../src/voice/listener';
import { findCommands } from '../src/voice/voice-commands';
import { fakePhone, settled } from './fake-phone';

const sample = new Uint8Array(4);
const PAINTINGS = [
  { uri: 'a.jpg', name: 'starry night', sample },
  { uri: 'b.jpg', name: 'yellow giant', sample },
];
const paintings = PAINTINGS.map((p) => p.name);

const NEWEST = [
  'put my painting behind me',
  'Anima, put my painting behind me',
  'Hey Anima put my painting behind me please',
  'I want my painting behind me',
  'my painting behind me',
  'use my painting as the background',
  'make my painting the background',
  'change the background to my painting',
  'can you change my background to my painting',
  'put my painting in the background',
  'put me in my painting',
  'put me in front of my painting',
  'give me a painting background',
  'painting background',
  'yellow giant behind me',
];
for (const words of NEWEST)
  test(`"${words}" puts the newest painting behind the person, and nothing on them`, async () => {
    const look = await fakePhone({ paintings: PAINTINGS }).hear(words);
    assert.deepEqual([look.behind, look.effects, look.body], ['b.jpg', [], []]);
  });

for (const words of [
  'put starry night behind me',
  'starry night as the background',
  'give me a starry night background',
  'put the starry night painting behind me',
  'put me in starry night',
  'put painting number one behind me',
  'change the background to starry night',
])
  test(`"${words}" is the one named`, async () => {
    assert.equal((await fakePhone({ paintings: PAINTINGS }).hear(words)).behind, 'a.jpg');
  });

for (const words of [
  'take off the background',
  'remove the background',
  'turn off the background',
  'turn the background off',
  'background off',
  'no background',
  'show the real background',
  'go back to the normal background',
  'remove the painting behind me',
  'take the painting from behind me',
  'take off my painting',
  'take everything off',
])
  test(`"${words}" shows the real background again`, async () => {
    const phone = fakePhone({ paintings: PAINTINGS });
    await phone.hear('put my painting behind me');
    assert.equal((await phone.hear(words)).behind, '');
  });

test('"next background" goes round the paintings', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  const seen = [];
  for (const words of ['next background', 'change the background', 'next background', 'previous background'])
    seen.push((await phone.hear(words)).behind);
  assert.deepEqual(seen, ['a.jpg', 'b.jpg', 'a.jpg', 'b.jpg']);
});

test('without a painting, and none picked, nothing is behind them', async () => {
  for (const words of ['put my painting behind me', 'next background']) {
    const phone = fakePhone();
    assert.equal((await phone.hear(words)).behind, '');
    assert.match(phone.line, /^No painting picked/);
  }
});

test('any other background is refused, and never drawn as a prop, which costs money', async () => {
  for (const words of ['give me a beach background', 'change the background to a forest']) {
    const phone = fakePhone({ paintings: PAINTINGS });
    await phone.hear(words);
    assert.deepEqual([phone.did, phone.look().behind], [[], ''], words);
    assert.match(phone.line, /^Only your own paintings/);
  }
});

test('talk about what is behind them does nothing', async () => {
  for (const words of [
    'this is my painting behind me',
    'there is a guy behind me',
    'look at the car behind me',
    'I was painting in the background',
    'the music in the background is so loud',
    'people keep walking behind me',
  ]) {
    const phone = fakePhone({ paintings: PAINTINGS });
    const look = await phone.hear(words);
    assert.deepEqual([look.behind, look.effects, phone.did], ['', [], []], words);
  }
});

test('it stays with everything else that is on, on either camera, and each comes off alone', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  await phone.hear('put my painting behind me');
  await phone.hear('give me a mug');
  await phone.hear('starry night face mask');
  let look = await phone.hear('flip the camera');
  assert.deepEqual([look.behind, look.hand, look.face], ['b.jpg', 'model:mug#hold=auto', 'a.jpg#whole']);
  // On the face and behind: "my painting" is the one on the face.
  look = await phone.hear('take off my painting');
  assert.deepEqual([look.behind, look.effects], ['b.jpg', ['prop']]);
  look = await phone.hear('take off the background');
  assert.deepEqual([look.behind, look.effects], ['', ['prop']]);
});

test('a tap puts it on and takes it off', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  phone.scene.showBehind(0);
  await settled();
  assert.deepEqual([phone.look().behind, phone.scene.snapshot().behind], ['a.jpg', 0]);
  phone.scene.backdropOff();
  await settled();
  assert.equal(phone.look().behind, '');
});

test('"…behind me" is done at once, without waiting for a pause', () => {
  const { commands } = findCommands('put my painting behind me', 0, false, paintings, true, false, paintings);
  assert.deepEqual(commands, [{ kind: 'backdrop', painting: 1 }]);
});

test('a long way of asking is not taken for chat', async () => {
  const done: string[] = [];
  const listener = createListener({
    known: () => ({ names: paintings, paintings, on: [] }),
    obey: async (command) => void done.push(command.kind),
    say: () => {},
    heard: () => {},
    glow: () => {},
    gotIt: () => {},
    modelState: () => 'ready',
    understand: async () => null,
    tellModelOff: () => false,
    log: () => {},
  });
  listener.hear('use my starry night painting as the background', 1);
  await new Promise((resolve) => setTimeout(resolve, 900));
  listener.quiet();
  assert.deepEqual(done, ['backdrop']);
});

// One word after another, as recognition writes them down, then a pause.
// `,` in it: the speaker stops there for longer.
async function speak(words: string, on = '') {
  const phone = fakePhone({ paintings: PAINTINGS });
  if (on) await phone.hear(on);
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const listener = createListener({
    known: () => ({ names: phone.scene.snapshot().names, paintings: phone.scene.snapshot().paintings, on: [] }),
    obey: phone.scene.obey,
    say: (text) => (phone.line = text),
    heard: () => {},
    glow: () => {},
    gotIt: () => {},
    modelState: () => 'missing',
    understand: async () => null,
    tellModelOff: () => false,
    log: () => {},
  });
  const all = words.split(' ');
  for (let i = 1; i <= all.length; i++) {
    listener.hear(all.slice(0, i).join(' ').replaceAll(',', ''), 1);
    mock.timers.tick(all[i - 1].endsWith(',') ? 2500 : 250);
  }
  mock.timers.tick(3000);
  mock.timers.reset();
  await settled();
  return { ...phone.look(), line: phone.line };
}

for (const [words, behind] of [
  ['change the background to starry night', 'a.jpg'],
  ['switch the background to yellow giant', 'b.jpg'],
  ['change the background to painting 1', 'a.jpg'],
  ['change the background to my painting', 'b.jpg'],
  ['change the background', 'a.jpg'],
  ['use starry night as my background', 'a.jpg'],
  ['put my painting behind me', 'b.jpg'],
  ['can you put my painting behind me', 'b.jpg'],
  ['show me my painting in the background', 'b.jpg'],
  ['give me a background', 'a.jpg'],
  // Shiv, on the iPhone: the first half was refused, and the second made no sense alone.
  ['make the background as the painting', 'b.jpg'],
  ['make the background, as the painting', 'b.jpg'],
  ['make the background as, my painting', 'b.jpg'],
  ['make the background my painting', 'b.jpg'],
])
  test(`"${words}", said word by word, puts that one behind and nothing on the face`, async () => {
    const look = await speak(words);
    assert.deepEqual([look.behind, look.effects], [behind, []]);
  });

for (const words of [
  'my mom put a painting behind me',
  'who put that painting behind me',
  'change the background color',
])
  test(`"${words}" puts nothing behind the person`, async () => {
    assert.equal((await speak(words)).behind, '');
  });

for (const words of [
  'stop the music in the background',
  'turn off the music in the background',
  'remove the guy behind me',
  'remove the car behind me',
  'take off the avatar',
])
  test(`"${words}" leaves the painting where it is`, async () => {
    assert.equal((await speak(words, 'put my painting behind me')).behind, 'b.jpg');
  });

test('"my painting" is the newest, also with the names the app gives them', async () => {
  const phone = fakePhone({ paintings: PAINTINGS.map((p, i) => ({ ...p, name: ['painting', 'painting 2'][i] })) });
  assert.equal((await phone.hear('put my painting behind me')).behind, 'b.jpg');
  assert.equal((await phone.hear('put painting one behind me')).behind, 'a.jpg');
});

test('a painting that was deleted is no longer behind the person', async () => {
  const things = { paintings: [...PAINTINGS] };
  const phone = fakePhone({}, { things: () => ({ props: [], names: [], ...things }) });
  await phone.hear('put my painting behind me');
  things.paintings.pop();
  phone.scene.changed();
  await settled();
  assert.equal(phone.look().behind, '');
});

// Shiv's first try on the iPhone: four requests, no painting in the app yet, and nothing ever came.
for (const words of [
  'I need to put the painting in my background',
  'Anima put the painting in my background',
  'Give me put the painting in my background',
  'Put the painting behind me',
])
  test(`"${words}" with no painting yet lets them pick one, and puts it behind them`, async () => {
    const things = { paintings: [] as typeof PAINTINGS };
    const phone = fakePhone(
      {},
      {
        things: () => ({ props: [], names: [], ...things }),
        pickPainting: async () => {
          things.paintings = [PAINTINGS[0]];
          return 'a.jpg';
        },
      },
    );
    assert.equal((await phone.hear(words)).behind, 'a.jpg');
  });

test('nothing opens over the camera while filming, and closing the photos changes nothing', async () => {
  let opened = 0;
  let recording = true;
  const phone = fakePhone({}, { isRecording: () => recording, pickPainting: async () => (opened++, null) });
  await phone.hear('put my painting behind me');
  assert.equal(opened, 0);
  recording = false;
  await phone.hear('put my painting behind me');
  assert.deepEqual([opened, phone.look().behind, phone.line], [1, '', 'No painting picked.']);
});

test('what it says is a sentence, and does not claim the painting is there before it is drawn', async () => {
  for (const words of ['put my painting behind me', 'put starry night behind me']) {
    const phone = fakePhone({ paintings: PAINTINGS });
    await phone.hear(words);
    assert.match(phone.line, /^Putting .+ behind you\.$/, words);
  }
});

test('it says the painting is behind them once the camera has drawn it, and only once', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  phone.scene.backdropState('on cut-out 60 looks');
  assert.equal(phone.line, '');
  await phone.hear('put my painting behind me');
  phone.scene.backdropState('loading cut-out 0 looks');
  assert.match(phone.line, /^Putting /);
  phone.scene.backdropState('on cut-out 7 looks');
  assert.equal(phone.line, 'Your painting is behind you.');
  phone.line = '';
  phone.scene.backdropState('on cut-out 60 looks');
  assert.equal(phone.line, '');
});

test('taken off, or failed, before it was drawn: it never says the painting is there', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  await phone.hear('put my painting behind me');
  await phone.hear('remove the background');
  const line = phone.line;
  phone.scene.backdropState('on cut-out 3 looks');
  assert.equal(phone.line, line);
  await phone.hear('put my painting behind me');
  phone.scene.backdropState('failed: no shader');
  phone.scene.backdropState('on cut-out 3 looks');
  assert.match(phone.line, /^That painting couldn't be shown/);
  await settled();
  assert.equal(phone.look().behind, '');
});

test('one painting in place of another: the old one still showing is not taken for the new one', async () => {
  const phone = fakePhone({ paintings: PAINTINGS });
  await phone.hear('put my painting behind me');
  phone.scene.backdropState('on cut-out 7 looks');
  await phone.hear('next background');
  phone.scene.backdropState('on cut-out 9 looks');
  assert.match(phone.line, /^Putting /);
  phone.scene.backdropState('failed: could not read the painting');
  assert.match(phone.line, /^That painting couldn't be shown/);
});

test('one without a name of its own is "your painting"', async () => {
  const phone = fakePhone({ paintings: [{ ...PAINTINGS[0], name: 'painting' }] });
  await phone.hear('put the painting behind me');
  assert.equal(phone.line, 'Putting your painting behind you.');
});
