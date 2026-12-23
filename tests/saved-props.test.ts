/// <reference types="node" />
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

// The phone's files are stood in for by tests/fake-files.ts.
registerHooks({
  resolve: (name, context, next) =>
    name === 'expo-file-system' ? next(pathToFileURL('tests/fake-files.ts').href, context) : next(name, context),
});
const art = import('../src/shared/storage/saved-art');

const picture = (name: string) => `file:///app/Caches/${name}.png`;

test('props saved at the same moment all keep their names', async () => {
  const { namesOf, saveArt } = await art;
  const names = ['mug', 'sword', 'cowboy hat'];
  await Promise.all(names.map((name) => saveArt(picture(name), 'fx-props', name)));
  assert.deepEqual(await namesOf(names.map(picture)), names);
});

test('a prop that moves or goes while another is saved loses nothing', async () => {
  const { aliasArt, forgetArt, namesOf, saveArt } = await art;
  await Promise.all([saveArt(picture('fan'), 'fx-props', 'fan'), saveArt(picture('old'), 'fx-props', 'old')]);
  await Promise.all([
    aliasArt(picture('fan'), picture('fan-kept')),
    saveArt(picture('book'), 'fx-props', 'book'),
    forgetArt(picture('old'), 'fx-props'),
  ]);
  assert.deepEqual(await namesOf(['fan', 'fan-kept', 'book', 'old'].map(picture)), ['fan', 'fan', 'book', '']);
});

test('one that fails does not stop the next', async () => {
  const { namesOf, saveArt } = await art;
  const failing = saveArt(undefined as unknown as string, 'fx-props', 'broken');
  const fine = saveArt(picture('crown'), 'fx-props', 'crown');
  await assert.rejects(failing);
  await fine;
  assert.deepEqual(await namesOf([picture('crown')]), ['crown']);
});
